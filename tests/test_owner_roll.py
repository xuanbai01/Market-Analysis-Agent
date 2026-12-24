"""What a roll needs that the positions read doesn't have (ADR 0010,
feature 4; ADR 0009): the expiries tastytrade lists for a symbol, one
expiry's listed strikes, and live quotes for the strikes asked. From the
nested chain the live chain keeps and tastytrade's quotes; in memory only.
tastytrade is faked here.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import UTC, date, datetime
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from app.api.v1 import dependencies as deps
from app.core import settings as settings_module
from app.main import app
from app.services import owner_live_chain as lc
from app.services import owner_roll as roll
from app.services import tastytrade_client as tt

NOW = datetime(2026, 11, 16, 15, 0, tzinfo=UTC)  # Monday, in the session
HELD = date(2026, 12, 18)
LATER = date(2027, 1, 15)
CLOSED = date(2026, 11, 13)  # listed in a stale chain, but over
STRIKES = [600.0 + 5 * i for i in range(29)]  # 600 to 740
OWNER_KEY = "o" * 40  # plainly fake


def _occ(expiry: date, kind: str, strike: float) -> str:
    return f"SPY   {expiry:%y%m%d}{kind}{int(strike * 1000):08d}"


def _expiration(expiry: date) -> dict[str, Any]:
    strikes = [{"strike-price": f"{k:.1f}", "call": _occ(expiry, "C", k), "put": _occ(expiry, "P", k)} for k in STRIKES]
    return {"expiration-date": expiry.isoformat(), "strikes": strikes}


def _quote(symbol: str, mid: float) -> dict[str, Any]:
    return {
        "symbol": symbol, "bid": round(mid - 0.05, 2), "ask": round(mid + 0.05, 2), "mark": mid,
        "volatility": 0.18, "delta": 0.3, "updated-at": "2026-11-16T14:59:58+00:00",
    }


class _Tastytrade:
    def __init__(self) -> None:
        self.quotes: dict[str, dict[str, Any]] = {"SPY": {"symbol": "SPY", "mark": 671.0}}
        for expiry in (HELD, LATER):
            for k in STRIKES:
                self.quotes[_occ(expiry, "C", k)] = _quote(_occ(expiry, "C", k), max(671 - k, 0) + 5)
                self.quotes[_occ(expiry, "P", k)] = _quote(_occ(expiry, "P", k), max(k - 671, 0) + 5)
        self.calls: list[tuple[str, dict[str, Any] | None]] = []
        self.fail: Exception | None = None
        self.refuse_equity = False
        self.listed = [CLOSED, HELD, LATER]

    async def get(self, path: str, params: dict[str, Any] | None = None, *, op: str) -> dict[str, Any]:
        self.calls.append((path, params))
        if self.fail:
            raise self.fail
        await asyncio.sleep(0)  # let concurrent reads overlap
        if path == "/option-chains/SPY/nested":
            return {"data": {"items": [
                {"root-symbol": "SPY", "shares-per-contract": 100,
                 "expirations": [_expiration(e) for e in self.listed]},
                # An adjusted root: not a standard contract, never listed for a roll.
                {"root-symbol": "SPY1", "shares-per-contract": 10, "expirations": [_expiration(date(2027, 2, 19))]},
            ]}}
        if path == "/market-data/by-type":
            if self.refuse_equity and "equity" in (params or {}):
                raise tt.TastytradeUnavailable("tastytrade answered 400", status=400)
            asked = [s for v in (params or {}).values() for s in str(v).split(",")]
            return {"data": {"items": [self.quotes[s] for s in asked if s in self.quotes]}}
        raise AssertionError(path)

    def options_asked(self) -> list[str]:
        return [s for path, p in self.calls if path == "/market-data/by-type"
                for s in str((p or {}).get("equity-option", "")).split(",") if s]


@pytest.fixture
def account(monkeypatch: pytest.MonkeyPatch) -> Any:
    fake = _Tastytrade()
    monkeypatch.setattr(lc.tt, "get", fake.get)
    monkeypatch.setattr(lc.tt, "is_configured", lambda: True)
    monkeypatch.setattr(roll, "_now", lambda: NOW)
    clock = [1000.0]
    monkeypatch.setattr(roll, "_clock", lambda: clock[0])
    monkeypatch.setattr(lc, "_clock", lambda: clock[0])
    fake.clock = clock  # type: ignore[attr-defined]
    lc.reset()
    roll.reset()
    yield fake
    lc.reset()
    roll.reset()


async def test_a_roll_gets_the_expiries_the_strikes_and_the_quotes_asked(account: _Tastytrade) -> None:
    quotes = await roll.roll_quotes("SPY", LATER, [650.0, 655.0])
    assert quotes.expiries == [HELD, LATER]  # not the one that has closed, nor the adjusted root's
    assert quotes.strikes == STRIKES
    assert quotes.spot == 671.0 and quotes.unlisted == []
    assert [q.strike for q in quotes.quotes] == [650.0, 655.0]
    call = quotes.quotes[0].call
    assert call is not None and call.bid == 25.95 and call.ask == 26.05 and call.mark == 26.0
    assert call.iv == 0.18 and call.delta == 0.3 and call.updated_at is not None
    assert quotes.quotes[0].put is not None and quotes.quotes[0].put.mark == 5.0
    assert sorted(account.options_asked()) == sorted(_occ(LATER, kind, k) for kind in "CP" for k in (650.0, 655.0))


async def test_a_strike_not_listed_is_said_so_and_not_asked_for(account: _Tastytrade) -> None:
    quotes = await roll.roll_quotes("SPY", LATER, [652.0, 655.0])
    assert quotes.unlisted == [652.0]
    assert [q.strike for q in quotes.quotes] == [655.0]
    assert all("00652000" not in s for s in account.options_asked())


async def test_with_no_strikes_asked_no_option_is_quoted(account: _Tastytrade) -> None:
    quotes = await roll.roll_quotes("SPY", HELD, [])
    assert quotes.quotes == [] and quotes.strikes == STRIKES
    assert account.options_asked() == []


async def test_a_quote_tastytrade_didnt_send_is_none(account: _Tastytrade) -> None:
    del account.quotes[_occ(LATER, "P", 650.0)]
    account.quotes[_occ(LATER, "C", 650.0)].update({"bid": "n/a", "volatility": 48.0})  # garbled; IV in points
    quotes = await roll.roll_quotes("SPY", LATER, [650.0])
    assert quotes.quotes[0].put is None
    call = quotes.quotes[0].call
    assert call is not None and call.bid is None and call.iv is None and call.ask == 26.05


async def test_concurrent_reads_of_one_symbol_read_its_chain_once(account: _Tastytrade) -> None:
    # Strikes clicked through on a cold chain: SPX's is megabytes, on a 512 MB machine.
    await asyncio.gather(*(roll.roll_quotes("SPY", LATER, [600.0 + 5 * i]) for i in range(5)))
    assert [p for p, _ in account.calls].count("/option-chains/SPY/nested") == 1


async def test_reads_past_their_ten_seconds_leave_memory(account: _Tastytrade) -> None:
    await roll.roll_quotes("SPY", LATER, [650.0])
    account.clock[0] += roll.CACHE_SECONDS + 1  # type: ignore[attr-defined]
    await roll.roll_quotes("SPY", LATER, [655.0])
    assert [key[2] for key in roll._kept] == [(655.0,)]


async def test_a_negative_or_crossed_quote_is_no_price(account: _Tastytrade) -> None:
    account.quotes[_occ(LATER, "P", 650.0)].update({"bid": -0.05, "mark": -1})
    account.quotes[_occ(LATER, "C", 650.0)].update({"bid": 27.0, "ask": 26.0})  # bid over ask
    quotes = await roll.roll_quotes("SPY", LATER, [650.0])
    put = quotes.quotes[0].put
    assert put is not None and put.bid is None and put.mark is None and put.ask == 5.05
    assert quotes.quotes[0].call is None


async def test_the_underlyings_price_is_its_first_positive_mark_or_mid(account: _Tastytrade) -> None:
    for mark, mid, expected in ((-3.0, 670.5, 670.5), (0.0, 670.5, 670.5), (671.0, 670.5, 671.0), (0.0, -1.0, None)):
        roll.reset()
        account.quotes["SPY"] = {"symbol": "SPY", "mark": mark, "mid": mid}
        assert (await roll.roll_quotes("SPY", LATER, [650.0])).spot == expected, (mark, mid)


async def test_the_underlyings_quote_refused_leaves_the_options(account: _Tastytrade) -> None:
    account.refuse_equity = True  # an index such as SPX, asked for as an equity
    quotes = await roll.roll_quotes("SPY", LATER, [650.0])
    assert quotes.spot is None and quotes.quotes[0].call is not None


async def test_an_expiry_listed_since_the_chain_was_read_is_found(account: _Tastytrade) -> None:
    account.listed = [HELD]
    with pytest.raises(roll.NotListed):
        await roll.roll_quotes("SPY", LATER, [650.0])
    account.listed = [HELD, LATER]
    account.clock[0] += lc.CHAIN_RECHECK_SECONDS  # type: ignore[attr-defined]
    assert (await roll.roll_quotes("SPY", LATER, [650.0])).expiry == LATER


async def test_the_service_checks_the_symbol_itself(account: _Tastytrade) -> None:
    for bad in ("SP,Y", "spy/../x", ""):
        with pytest.raises(roll.NotListed):
            await roll.roll_quotes(bad, LATER, [650.0])
    assert account.calls == []


async def test_a_failure_is_logged_without_the_ticker(account: _Tastytrade, caplog: pytest.LogCaptureFixture) -> None:
    account.fail = tt.TastytradeUnavailable("tastytrade answered 503")
    with caplog.at_level(logging.WARNING, logger="app"), pytest.raises(roll.RollUnavailable):
        await roll.roll_quotes("SPY", LATER, [650.0])
    lines = [r.getMessage() for r in caplog.records if r.name.startswith("app.services.owner_roll")]
    assert lines and all("SPY" not in line for line in lines)


async def test_an_expiry_tastytrade_doesnt_list_or_that_has_closed_is_said_so(account: _Tastytrade) -> None:
    for expiry in (date(2027, 1, 16), CLOSED, date(2027, 2, 19)):
        with pytest.raises(roll.NotListed):
            await roll.roll_quotes("SPY", expiry, [650.0])


async def test_a_second_look_within_ten_seconds_asks_nothing(account: _Tastytrade) -> None:
    await roll.roll_quotes("SPY", LATER, [650.0])
    asked = len(account.calls)
    account.clock[0] += roll.CACHE_SECONDS - 1  # type: ignore[attr-defined]
    await roll.roll_quotes("SPY", LATER, [650.0])
    assert len(account.calls) == asked
    account.clock[0] += 2  # type: ignore[attr-defined]
    await roll.roll_quotes("SPY", LATER, [650.0])
    assert len(account.calls) > asked
    assert [p for p, _ in account.calls].count("/option-chains/SPY/nested") == 1  # the strikes are kept longer


async def test_the_reads_kept_are_few(account: _Tastytrade, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(roll, "MAX_KEPT", 2)
    for k in (600.0, 605.0, 610.0):
        await roll.roll_quotes("SPY", LATER, [k])
    assert len(roll._kept) == 2


async def test_without_tastytrade_it_says_why(account: _Tastytrade, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(lc.tt, "is_configured", lambda: False)
    with pytest.raises(roll.RollUnavailable, match="isn't set up"):
        await roll.roll_quotes("SPY", LATER, [650.0])
    monkeypatch.setattr(lc.tt, "is_configured", lambda: True)
    account.fail = tt.TastytradeUnavailable("tastytrade answered 503")
    with pytest.raises(roll.RollUnavailable, match="503"):
        await roll.roll_quotes("SPY", LATER, [650.0])


async def test_it_logs_counts_never_the_ticker_or_the_strikes(account: _Tastytrade, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger="app"):
        await roll.roll_quotes("SPY", LATER, [650.0, 652.0])
    lines = [r.getMessage() for r in caplog.records if r.name.startswith("app.services.owner_roll")]
    assert lines and all("SPY" not in line and "650" not in line and "652" not in line for line in lines)


# ── The route ───────────────────────────────────────────────────────────


async def _get(path: str, headers: dict[str, str]) -> Any:
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        return await client.get(path, headers=headers)


@pytest.fixture
def owner(monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    monkeypatch.setattr(settings_module.settings, "BACKEND_SHARED_SECRET", "")
    monkeypatch.setattr(settings_module.settings, "OWNER_KEY", SecretStr(OWNER_KEY))
    deps.reset_owner_failures_for_tests()
    return {deps.OWNER_HEADER: OWNER_KEY}


async def test_the_route_serves_the_owner_only(account: _Tastytrade, owner: dict[str, str]) -> None:
    path = f"/v1/owner/options/spy/roll/{LATER}?strikes=650,655"
    assert (await _get(path, {})).status_code == 403
    resp = await _get(path, owner)
    assert resp.status_code == 200 and resp.headers["Cache-Control"] == "no-store"
    body = resp.json()
    assert body["expiry"] == LATER.isoformat() and [q["strike"] for q in body["quotes"]] == [650.0, 655.0]
    assert (await _get(f"/v1/owner/options/SPY/roll/{LATER}", owner)).json()["quotes"] == []  # no strikes asked


async def test_the_route_refuses_what_isnt_a_list_of_strikes(account: _Tastytrade, owner: dict[str, str]) -> None:
    too_many = ",".join(str(600 + 5 * i) for i in range(roll.MAX_STRIKES + 1))
    for bad in ("abc", "650,,655", "-5", "0", "nan", "inf", "1e400", "650;655", "1000001", too_many, "\u0666\u0665\u0660"):
        resp = await _get(f"/v1/owner/options/SPY/roll/{LATER}?strikes={bad}", owner)
        assert resp.status_code == 422, bad
    for bad in ("not!a!ticker", "A-B-C"):
        assert (await _get(f"/v1/owner/options/{bad}/roll/{LATER}", owner)).status_code == 422, bad


async def test_the_route_says_when_tastytrade_lists_no_such_expiry(account: _Tastytrade, owner: dict[str, str]) -> None:
    # Not a 404: the page reads a 404 from an owner route as "no owner key on the server".
    resp = await _get("/v1/owner/options/SPY/roll/2027-01-16?strikes=650", owner)
    assert resp.status_code == 422 and "lists no SPY options expiring 2027-01-16" in resp.json()["title"]


async def test_the_route_is_a_503_with_the_reason(account: _Tastytrade, owner: dict[str, str]) -> None:
    account.fail = tt.TastytradeUnavailable("tastytrade answered 503")
    resp = await _get(f"/v1/owner/options/SPY/roll/{LATER}?strikes=650", owner)
    assert resp.status_code == 503 and "503" in resp.json()["title"]


async def test_an_unexpected_error_logs_the_path_without_the_ticker(
    account: _Tastytrade, owner: dict[str, str], monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
) -> None:
    async def broken(*_: Any) -> None:
        raise RuntimeError("boom")

    monkeypatch.setattr("app.api.v1.routers.owner.roll_quotes", broken)
    with caplog.at_level(logging.ERROR):
        resp = await _get(f"/v1/owner/options/SPY/roll/{LATER}?strikes=650", owner)
    assert resp.status_code == 500
    lines = [r.getMessage() for r in caplog.records if "unhandled error" in r.getMessage()]
    assert lines and all("SPY" not in line and "/v1/owner/options/***/roll/" in line for line in lines)
