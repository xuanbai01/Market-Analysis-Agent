"""The watchlist screener (the front-door plan's step 5): tastytrade's
market metrics for the owner's watchlist in one call, with tastytrade
faked. Nothing is stored; the logs carry counts, never a ticker."""
from __future__ import annotations

import logging
import math
from datetime import UTC, date, datetime
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from app.api.v1 import dependencies as deps
from app.core import settings as settings_module
from app.main import app
from app.services import owner_screener as sc
from app.services import tastytrade_client as tt

NOW = datetime(2026, 12, 23, 15, tzinfo=UTC)  # 10:00 New York, a Wednesday
OWNER_KEY = "o" * 40


def metrics(symbol: str, **over: Any) -> dict[str, Any]:
    item = {
        "symbol": symbol,
        "implied-volatility-index": "0.412",
        "implied-volatility-30-day": "41.5",
        "tw-implied-volatility-index-rank": "0.62",
        "implied-volatility-percentile": "0.71",
        "historical-volatility-30-day": "35.2",
        "historical-volatility-60-day": "38.0",
        "historical-volatility-90-day": "40.1",
        "earnings": {"expected-report-date": "2027-01-28", "time-of-day": "AMC", "estimated": True},
    }
    item.update(over)
    return item


class _Tastytrade:
    def __init__(self) -> None:
        self.items: list[Any] = [metrics("SPY", earnings=None), metrics("NVDA"), metrics("BRK/B")]
        self.asked: list[str] = []
        self.fail: Exception | None = None

    async def get(self, path: str, params: dict[str, Any] | None = None, *, op: str) -> Any:
        assert path == "/market-metrics" and params is not None
        self.asked.append(params["symbols"])
        if self.fail:
            raise self.fail
        return {"data": {"items": self.items}}


@pytest.fixture
def account(monkeypatch: pytest.MonkeyPatch) -> _Tastytrade:
    fake = _Tastytrade()
    monkeypatch.setattr(sc.tt, "get", fake.get)
    monkeypatch.setattr(sc.tt, "is_configured", lambda: True)
    monkeypatch.setattr(sc, "_now", lambda: NOW)
    clock = [1000.0]
    monkeypatch.setattr(sc, "_clock", lambda: clock[0])
    fake.clock = clock  # type: ignore[attr-defined]
    sc.reset()
    return fake


async def test_one_call_for_the_whole_watchlist(account: _Tastytrade) -> None:
    screen = await sc.screen(["SPY", "NVDA", "BRK-B"])
    # tastytrade's form of a class share, asked in the sorted order the copy is kept under.
    assert account.asked == ["BRK/B,NVDA,SPY"]
    assert [r.symbol for r in screen.rows] == ["SPY", "NVDA", "BRK-B"]  # the watchlist's order, its own form
    assert screen.missing == [] and screen.source == "tastytrade"


async def test_a_row_carries_tastytrade_s_figures_as_fractions(account: _Tastytrade) -> None:
    row = (await sc.screen(["NVDA"])).rows[0]
    m = row.metrics
    assert (m.iv_index, m.iv30, m.iv_rank, m.iv_percentile) == (0.412, 0.415, 0.62, 0.71)
    assert (m.hv30, m.hv60, m.hv90) == (0.352, 0.38, 0.401)


async def test_the_30_day_move_is_iv30_over_30_calendar_days(account: _Tastytrade) -> None:
    row = (await sc.screen(["NVDA"])).rows[0]
    assert row.expected_move_30d == pytest.approx(0.415 * math.sqrt(30 / 365), abs=1e-5)  # kept to 5 digits


async def test_the_next_report_and_the_days_to_it(account: _Tastytrade) -> None:
    rows = {r.symbol: r for r in (await sc.screen(["SPY", "NVDA"])).rows}
    nvda = rows["NVDA"]
    assert (nvda.next_report, nvda.report_time, nvda.report_estimated) == (date(2027, 1, 28), "AMC", True)
    assert nvda.days_to_report == (date(2027, 1, 28) - date(2026, 12, 23)).days
    assert rows["SPY"].next_report is None and rows["SPY"].days_to_report is None  # a fund reports nothing


@pytest.mark.parametrize(
    "earnings",
    [
        {"expected-report-date": "2026-11-02"},  # past: tastytrade hasn't moved on yet
        {"expected-report-date": "soon"},
        {"expected-report-date": 20270128},
        "2027-01-28",
        [],
    ],
)
async def test_a_report_date_that_isnt_one_ahead_is_none(account: _Tastytrade, earnings: Any) -> None:
    account.items = [metrics("NVDA", earnings=earnings)]
    row = (await sc.screen(["NVDA"])).rows[0]
    assert row.next_report is None and row.days_to_report is None


async def test_a_report_time_is_one_of_tastytrade_s_or_none(account: _Tastytrade) -> None:
    account.items = [metrics("NVDA", earnings={"expected-report-date": "2027-01-28", "time-of-day": "<b>", "estimated": "yes"})]
    row = (await sc.screen(["NVDA"])).rows[0]
    assert row.report_time is None
    assert row.report_estimated is None  # not a boolean: unknown, not "confirmed" (the security review)


@pytest.mark.parametrize(("raw", "expected"), [(True, True), (False, False), (None, None), ("true", None)])
async def test_the_estimate_flag_is_tastytrade_s_boolean_or_unknown(account: _Tastytrade, raw: Any, expected: bool | None) -> None:
    earnings: dict[str, Any] = {"expected-report-date": "2027-01-28"}
    if raw is not None:
        earnings["estimated"] = raw
    account.items = [metrics("NVDA", earnings=earnings)]
    assert (await sc.screen(["NVDA"])).rows[0].report_estimated is expected


@pytest.mark.parametrize("day", ["2099-12-31", "9999-12-31", "2028-01-01"])
async def test_a_report_date_over_a_year_ahead_is_a_placeholder(account: _Tastytrade, day: str) -> None:
    account.items = [metrics("NVDA", earnings={"expected-report-date": day})]
    row = (await sc.screen(["NVDA"])).rows[0]
    assert row.next_report is None and row.days_to_report is None


@pytest.mark.parametrize("stamp", ["9999-12-31T23:59:59-01:00", "0001-01-01T00:00:00+05:00"])
async def test_a_timestamp_at_the_edge_of_time_is_no_time(account: _Tastytrade, stamp: str) -> None:
    """``astimezone`` raises OverflowError there, which was a 500 for the
    whole list (the security review)."""
    account.items = [metrics("NVDA", **{"implied-volatility-updated-at": stamp})]
    row = (await sc.screen(["NVDA"])).rows[0]
    assert row.metrics.updated_at is None and row.metrics.iv30 == 0.415


@pytest.mark.parametrize("value", ["NaN", "inf", "-5", "abc", None, [1], True])
async def test_a_figure_that_isnt_one_is_none(account: _Tastytrade, value: Any) -> None:
    account.items = [metrics("NVDA", **{"implied-volatility-30-day": value, "tw-implied-volatility-index-rank": value})]
    row = (await sc.screen(["NVDA"])).rows[0]
    assert row.metrics.iv30 is None and row.metrics.iv_rank is None
    assert row.expected_move_30d is None


async def test_one_ticker_in_two_forms_is_one_row(account: _Tastytrade) -> None:
    assert sc.watchlist("BRK-B,brk.b,NVDA") == ["BRK-B", "NVDA"]
    screen = await sc.screen(["BRK-B", "BRK.B"])
    assert [r.symbol for r in screen.rows] == ["BRK-B"] and account.asked == ["BRK/B"]


async def test_a_kept_read_says_when_it_was_read(account: _Tastytrade, monkeypatch: pytest.MonkeyPatch) -> None:
    first = await sc.screen(["NVDA"])
    monkeypatch.setattr(sc, "_now", lambda: datetime(2026, 12, 23, 15, 0, 40, tzinfo=UTC))
    account.clock[0] += 40  # type: ignore[attr-defined]
    again = await sc.screen(["NVDA"])
    assert len(account.asked) == 1 and again.as_of == first.as_of == NOW


async def test_reads_are_limited_a_minute_kept_ones_free(account: _Tastytrade, monkeypatch: pytest.MonkeyPatch) -> None:
    """A watchlist, not a market scan: new lists, one after another, would
    collect across the market on the owner's grant (tastytrade's terms)."""
    monkeypatch.setattr(sc, "READS_PER_MINUTE", 2)
    await sc.screen(["A"])
    await sc.screen(["B"])
    await sc.screen(["A"])  # kept: no read
    with pytest.raises(sc.ScreenerBusy):
        await sc.screen(["C"])
    assert len(account.asked) == 2
    account.clock[0] += 61  # type: ignore[attr-defined]
    await sc.screen(["C"])
    assert len(account.asked) == 3


async def test_a_symbol_tastytrade_sends_nothing_for_is_listed_as_missing(account: _Tastytrade) -> None:
    screen = await sc.screen(["NVDA", "ZZZZ"])
    assert [r.symbol for r in screen.rows] == ["NVDA"]
    assert screen.missing == ["ZZZZ"]


@pytest.mark.parametrize("payload", [None, [], {"data": None}, {"data": {"items": "x"}}, {"data": {"items": [1, "a"]}}])
async def test_a_wrong_shaped_answer_reads_as_nothing_found(account: _Tastytrade, monkeypatch: pytest.MonkeyPatch, payload: Any) -> None:
    async def odd(*_a: Any, **_k: Any) -> Any:
        return payload

    monkeypatch.setattr(sc.tt, "get", odd)
    screen = await sc.screen(["NVDA"])
    assert screen.rows == [] and screen.missing == ["NVDA"]


async def test_a_not_found_reads_as_nothing_found(account: _Tastytrade) -> None:
    account.fail = tt.TastytradeNotFound("/market-metrics")
    assert (await sc.screen(["NVDA"])).missing == ["NVDA"]


async def test_tastytrade_down_is_said_with_the_reason(account: _Tastytrade) -> None:
    account.fail = tt.TastytradeUnavailable("tastytrade answered 503")
    with pytest.raises(sc.ScreenerUnavailable, match="503"):
        await sc.screen(["NVDA"])


async def test_without_tastytrade_it_says_why(account: _Tastytrade, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sc.tt, "is_configured", lambda: False)
    with pytest.raises(sc.ScreenerUnavailable, match="isn't set up"):
        await sc.screen(["NVDA"])


async def test_a_second_look_within_a_minute_asks_nothing(account: _Tastytrade) -> None:
    await sc.screen(["NVDA", "SPY"])
    await sc.screen(["SPY", "NVDA"])  # the same list in another order
    assert len(account.asked) == 1
    account.clock[0] += sc.CACHE_SECONDS + 1  # type: ignore[attr-defined]
    await sc.screen(["NVDA", "SPY"])
    assert len(account.asked) == 2


async def test_only_the_last_few_lists_are_kept(account: _Tastytrade, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sc, "MAX_KEPT", 2)
    for symbols in (["A"], ["B"], ["C"]):
        await sc.screen(symbols)
    assert list(sc._kept) == [("B",), ("C",)]


async def test_a_failed_read_is_not_kept(account: _Tastytrade) -> None:
    account.fail = tt.TastytradeUnavailable("down")
    with pytest.raises(sc.ScreenerUnavailable):
        await sc.screen(["NVDA"])
    account.fail = None
    assert (await sc.screen(["NVDA"])).rows


@pytest.mark.parametrize("symbols", [[], ["nvda; DROP"], ["NVDA,SPY"], ["A" * 11], ["^VIX"]])
async def test_the_service_checks_each_ticker_itself(account: _Tastytrade, symbols: list[str]) -> None:
    with pytest.raises(sc.BadWatchlist):
        await sc.screen(symbols)
    assert account.asked == []


async def test_more_than_the_cap_is_refused(account: _Tastytrade) -> None:
    with pytest.raises(sc.BadWatchlist):
        await sc.screen([f"A{i}" for i in range(sc.MAX_SYMBOLS + 1)])


async def test_the_log_counts_and_never_names_a_ticker(account: _Tastytrade, caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG)
    await sc.screen(["NVDA", "ZZZZ"])
    text = " ".join(r.getMessage() for r in caplog.records if r.name.startswith("app."))
    assert "NVDA" not in text and "ZZZZ" not in text


# ── the route ───────────────────────────────────────────────────────────


async def _get(path: str, params: dict[str, str], headers: dict[str, str]) -> Any:
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        return await client.get(path, params=params, headers=headers)


@pytest.fixture
def owner(monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    monkeypatch.setattr(settings_module.settings, "BACKEND_SHARED_SECRET", "")
    monkeypatch.setattr(settings_module.settings, "OWNER_KEY", SecretStr(OWNER_KEY))
    deps.reset_owner_failures_for_tests()
    return {deps.OWNER_HEADER: OWNER_KEY}


async def test_the_route_serves_the_screen_to_the_owner_only(account: _Tastytrade, owner: dict[str, str]) -> None:
    path, params = "/v1/owner/screener", {"symbols": "nvda, spy ,NVDA"}
    assert (await _get(path, params, {})).status_code == 403
    resp = await _get(path, params, owner)
    assert resp.status_code == 200
    assert resp.headers["cache-control"] == "no-store"
    body = resp.json()
    assert [r["symbol"] for r in body["rows"]] == ["NVDA", "SPY"]  # upper case, once each, in order
    assert account.asked == ["NVDA,SPY"]  # sorted, as kept


@pytest.mark.parametrize("symbols", ["", "NVDA,^VIX", "NVDA,,SPY", ",".join(f"A{i}" for i in range(41))])
async def test_the_route_refuses_a_list_that_isnt_tickers(account: _Tastytrade, owner: dict[str, str], symbols: str) -> None:
    resp = await _get("/v1/owner/screener", {"symbols": symbols}, owner)
    assert resp.status_code == 422  # not 404, which the page reads as no owner key
    assert account.asked == []


async def test_forty_long_tickers_fit_the_query(account: _Tastytrade, owner: dict[str, str]) -> None:
    symbols = ",".join(f"A{i:09d}-B{i:03d}" for i in range(40))  # the longest ticker form, 15 characters
    resp = await _get("/v1/owner/screener", {"symbols": symbols}, owner)
    assert resp.status_code == 200


async def test_the_route_says_when_reads_are_too_many(account: _Tastytrade, owner: dict[str, str], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sc, "READS_PER_MINUTE", 1)
    assert (await _get("/v1/owner/screener", {"symbols": "NVDA"}, owner)).status_code == 200
    resp = await _get("/v1/owner/screener", {"symbols": "SPY"}, owner)
    assert resp.status_code == 429 and resp.headers.get("retry-after")


async def test_the_route_says_when_tastytrade_is_down(account: _Tastytrade, owner: dict[str, str]) -> None:
    account.fail = tt.TastytradeUnavailable("tastytrade answered 503")
    resp = await _get("/v1/owner/screener", {"symbols": "NVDA"}, owner)
    assert resp.status_code == 503
    assert "503" in resp.json()["title"]
