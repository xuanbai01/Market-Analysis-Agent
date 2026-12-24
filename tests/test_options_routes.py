"""GET /v1/options/{symbol}, /chain/{expiry}, /read and /open-interest (ADR 0008), service stubbed."""
from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.api.v1 import dependencies as deps
from app.api.v1.dependencies import get_session
from app.api.v1.routers import options as options_router
from app.core import settings as settings_module
from app.main import app
from app.schemas.options import ExpiryChain, IvHistory, MacroMoves, OptionsRead, OptionsReport
from app.services.options_chain import SymbolNotFound
from app.services.options_open_interest import NotStored
from app.services.options_read import NothingToRead, ReadUnavailable
from app.services.options_report import ExpiryNotListed, NoUsableQuotes

NOW = datetime(2026, 11, 14, 17, tzinfo=UTC)


def _report(symbol: str) -> OptionsReport:
    return OptionsReport(
        symbol=symbol, status="ok", spot=None, quoted_at=NOW, at_close=True, rate=0.04, rate_assumed=False,
        iv30=None, iv30_extrapolated=False, iv90=None, skew25=None, rv20=None, rv60=None,
        put_call_open_interest=None, put_call_volume=None, expiries=[], listed_expiries=[], chain=None,
        earnings=None, history=IvHistory(points=[], sessions=0, since=None, percentile=None, rank=None),
        claims=[], generated_at=NOW,
    )


class _Service:
    def __init__(self) -> None:
        self.symbols: list[str] = []
        self.fail: Exception | None = None
        self.fresh: set[str] = set()
        self.reads: list[str] = []
        self.read_fail: Exception | None = None
        self.read_cached: set[str] = set()
        self.events: list[str] = []
        self.tracks: list[bool] = []

    async def get_read(self, report: OptionsReport) -> OptionsRead:
        self.reads.append(report.symbol)
        self.events.append("read")
        if self.read_fail:
            raise self.read_fail
        return OptionsRead(
            symbol=report.symbol, quoted_at=NOW, at_close=True, headline="A read.", points=[], claims=[], generated_at=NOW
        )

    def has_read(self, report: OptionsReport) -> bool:
        return report.symbol in self.read_cached

    async def get_report(self, _session: Any, symbol: str, *, track: bool = True) -> OptionsReport:
        self.symbols.append(symbol)
        self.tracks.append(track)
        if self.fail:
            raise self.fail
        return _report(symbol)

    async def get_chain(self, _session: Any, symbol: str, expiry: date, *, track: bool = True) -> ExpiryChain:
        self.tracks.append(track)
        if self.fail:
            raise self.fail
        return ExpiryChain(expiry=expiry, days=30.0, forward=100.0, atm_iv=0.25, smile=[], rows=[], open_interest=[])

    def is_fresh(self, symbol: str) -> bool:
        return symbol in self.fresh

    async def get_macro(self, _session: Any, symbol: str, *, track: bool = True) -> MacroMoves:
        self.symbols.append(symbol)
        self.tracks.append(track)
        if self.fail:
            raise self.fail
        return MacroMoves(symbol=symbol, quoted_at=NOW, spot=600.0, events=[], calendar_through=date(2027, 12, 10))

    def macro_fetches(self, symbol: str) -> int:
        return self.fetches.get(symbol, 12 if symbol not in self.fresh else 0)

    fetches: dict[str, int] = {}

    def has_chain(self, symbol: str, expiry: date) -> bool:
        return symbol in self.fresh and expiry in self.chains

    chains: set[date] = set()


@pytest_asyncio.fixture
async def setup(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[tuple[AsyncClient, _Service]]:
    service = _Service()

    class _Session:
        async def close(self) -> None:
            service.events.append("close")

    async def _session() -> AsyncIterator[_Session]:
        yield _Session()

    app.dependency_overrides[get_session] = _session
    monkeypatch.setattr(options_router, "get_report", service.get_report)
    monkeypatch.setattr(options_router, "get_chain", service.get_chain)
    monkeypatch.setattr(options_router, "is_fresh", service.is_fresh)
    monkeypatch.setattr(options_router, "has_chain", service.has_chain)
    monkeypatch.setattr(options_router, "get_read", service.get_read)
    monkeypatch.setattr(options_router, "has_read", service.has_read)
    monkeypatch.setattr(options_router, "get_macro", service.get_macro)
    monkeypatch.setattr(options_router, "macro_fetches", service.macro_fetches)
    monkeypatch.setattr(settings_module.settings, "OPTIONS_READ_RATE_LIMIT_PER_HOUR", 2)
    monkeypatch.setattr(settings_module.settings, "BACKEND_SHARED_SECRET", "")
    monkeypatch.setattr(settings_module.settings, "OPTIONS_RATE_LIMIT_PER_HOUR", 2)
    deps.reset_options_rate_limit_for_tests()
    try:
        transport = ASGITransport(app=app, raise_app_exceptions=False)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            yield client, service
    finally:
        app.dependency_overrides.pop(get_session, None)
        deps.reset_options_rate_limit_for_tests()


async def test_the_report_upper_cases_the_symbol(setup: Any) -> None:
    client, service = setup
    response = await client.get("/v1/options/nvda")
    assert response.status_code == 200
    assert response.json()["symbol"] == "NVDA" and service.symbols == ["NVDA"]


@pytest.mark.parametrize("path", ["/v1/options/..%2Fetc", "/v1/options/WAYTOOLONGSYM", "/v1/options/SPY/chain/2026-13-40"])
async def test_a_malformed_symbol_or_date_is_422(setup: Any, path: str) -> None:
    client, _service = setup
    assert (await client.get(path)).status_code in (404, 422)


async def test_bad_symbols_never_reach_the_service(setup: Any) -> None:
    client, service = setup
    await client.get("/v1/options/WAYTOOLONGSYM")
    await client.get("/v1/options/A B")
    assert service.symbols == []


@pytest.mark.parametrize(
    ("error", "status"),
    [(SymbolNotFound("ZZZZQ"), 404), (RuntimeError("yahoo down"), 503)],
)
async def test_report_errors(setup: Any, error: Exception, status: int) -> None:
    client, service = setup
    service.fail = error
    assert (await client.get("/v1/options/ZZZZQ")).status_code == status


@pytest.mark.parametrize(
    ("error", "status"),
    [(ExpiryNotListed(date(2027, 3, 19)), 404), (NoUsableQuotes(date(2027, 3, 19)), 404), (RuntimeError("x"), 503)],
)
async def test_chain_errors(setup: Any, error: Exception, status: int) -> None:
    client, service = setup
    service.fail = error
    assert (await client.get("/v1/options/SPY/chain/2027-03-19")).status_code == status


async def test_the_chain_route(setup: Any) -> None:
    client, _service = setup
    response = await client.get("/v1/options/spy/chain/2026-12-18")
    assert response.status_code == 200 and response.json()["expiry"] == "2026-12-18"


async def test_cache_misses_are_rate_limited_and_cached_reports_are_not(setup: Any) -> None:
    client, service = setup
    statuses = [(await client.get(f"/v1/options/T{i}")).status_code for i in range(3)]
    assert statuses == [200, 200, 429]
    service.fresh = {"T0"}
    assert (await client.get("/v1/options/T0")).status_code == 200


async def test_an_expiry_that_needs_a_fetch_counts_against_the_limit(setup: Any) -> None:
    """DeepSeek on PR 110: with the report cached, /chain fetched freely."""
    client, service = setup
    service.fresh = {"SPY"}
    statuses = [(await client.get(f"/v1/options/SPY/chain/2027-0{m}-19")).status_code for m in (1, 2, 3)]
    assert statuses == [200, 200, 429]
    service.chains = {date(2027, 1, 19)}
    assert (await client.get("/v1/options/SPY/chain/2027-01-19")).status_code == 200


async def test_the_read_route(setup: Any) -> None:
    client, service = setup
    response = await client.get("/v1/options/nvda/read")
    assert response.status_code == 200
    assert response.json()["headline"] == "A read." and service.reads == ["NVDA"]


@pytest.mark.parametrize(
    ("error", "status"),
    [(NothingToRead("BRK-A"), 404), (ReadUnavailable("NVDA"), 503), (RuntimeError("provider down"), 503)],
)
async def test_read_errors(setup: Any, error: Exception, status: int) -> None:
    client, service = setup
    service.read_fail = error
    assert (await client.get("/v1/options/NVDA/read")).status_code == status


@pytest.mark.parametrize(("error", "status"), [(SymbolNotFound("ZZZZQ"), 404), (RuntimeError("yahoo down"), 503)])
async def test_a_read_whose_report_fails(setup: Any, error: Exception, status: int) -> None:
    client, service = setup
    service.fail = error
    assert (await client.get("/v1/options/ZZZZQ/read")).status_code == status
    assert service.reads == []


async def test_the_session_is_closed_before_the_read_is_written(setup: Any) -> None:
    """No database connection through a slow model call (CLAUDE.md)."""
    client, service = setup
    await client.get("/v1/options/NVDA/read")
    assert service.events == ["close", "read"]


async def test_reads_that_need_the_model_are_rate_limited_and_cached_ones_are_not(setup: Any) -> None:
    client, service = setup
    service.fresh = {"T0", "T1", "T2"}  # reports cached: only the read limit applies
    statuses = [(await client.get(f"/v1/options/T{i}/read")).status_code for i in range(3)]
    assert statuses == [200, 200, 429]
    service.read_cached = {"T0"}
    assert (await client.get("/v1/options/T0/read")).status_code == 200


async def test_a_read_whose_report_needs_building_counts_as_a_lookup(setup: Any) -> None:
    client, service = setup
    service.read_cached = {"T0", "T1", "T2"}
    statuses = [(await client.get(f"/v1/options/T{i}/read")).status_code for i in range(3)]
    assert statuses == [200, 200, 429]  # the options build limit (2)


async def test_a_page_can_read_without_recording_a_view(setup: tuple[AsyncClient, _Service]) -> None:
    client, service = setup
    service.fresh = {"NVDA"}
    service.chains = {date(2026, 12, 18)}
    await client.get("/v1/options/NVDA")
    await client.get("/v1/options/NVDA?track=false")
    await client.get("/v1/options/NVDA/chain/2026-12-18?track=false")
    assert service.tracks == [True, False, False]



# --- Open interest by strike: the walls page (ADR 0008, amended 2026-12-23) ---


async def test_open_interest_maps_its_outcomes(setup: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    """Stored data only: no rate limit, a 404 when nothing's stored and a
    503 when the database fails, like the routes beside it."""
    client, _service = setup
    asked: list[tuple[str, date | None]] = []
    outcome: dict[str, Exception | None] = {"error": None}

    async def open_interest(_session: Any, symbol: str, day: date | None = None) -> Any:
        asked.append((symbol, day))
        if outcome["error"]:
            raise outcome["error"]
        return {
            "symbol": symbol, "trade_date": "2026-11-13", "as_of": NOW.isoformat(), "spot": 100.0, "band": 0.3,
            "expiries": [], "sessions": ["2026-11-13"],
        }

    monkeypatch.setattr(options_router, "open_interest", open_interest)
    # Far past the options rate limit of 2: a stored read is never counted.
    for _ in range(4):
        assert (await client.get("/v1/options/nvda/open-interest")).status_code == 200
    assert (await client.get("/v1/options/SPY/open-interest", params={"date": "2026-11-12"})).status_code == 200
    assert asked[0] == ("NVDA", None) and asked[-1] == ("SPY", date(2026, 11, 12))

    outcome["error"] = NotStored("QQQ")
    missing = await client.get("/v1/options/QQQ/open-interest")
    assert missing.status_code == 404 and "QQQ" in missing.json()["title"]
    outcome["error"] = RuntimeError("connection reset")
    down = await client.get("/v1/options/QQQ/open-interest")
    assert down.status_code == 503 and "connection" not in down.text


async def test_the_macro_route(setup: Any) -> None:
    client, service = setup
    service.fresh = {"SPY"}  # cached, so the test is about the route, not the charge
    response = await client.get("/v1/options/spy/macro")
    assert response.status_code == 200
    assert response.json()["symbol"] == "SPY" and service.symbols == ["SPY"]


@pytest.mark.parametrize(("error", "status"), [(SymbolNotFound("ZZZZ"), 404), (RuntimeError("yahoo down"), 503)])
async def test_macro_errors(setup: Any, error: Exception, status: int) -> None:
    client, service = setup
    service.fresh, service.fail = {"ZZZZ"}, error
    assert (await client.get("/v1/options/ZZZZ/macro")).status_code == status


async def test_a_macro_read_counts_a_lookup_per_six_expiries_it_asks_for(setup: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    """A build is about a dozen Yahoo calls, and so are six expiries (two
    calls each): a cold read is the build and its worst batch, three
    lookups; a batch already read is free (the security review)."""
    client, service = setup
    monkeypatch.setattr(settings_module.settings, "OPTIONS_RATE_LIMIT_PER_HOUR", 4)
    deps.reset_options_rate_limit_for_tests()
    assert (await client.get("/v1/options/T0/macro")).status_code == 200  # 1 + 2 of the 4
    assert (await client.get("/v1/options/T1/macro")).status_code == 429  # 1 left, 3 asked
    service.fresh = {"T0"}
    service.fetches = {"T0": 0}
    assert (await client.get("/v1/options/T0/macro")).status_code == 200  # free


async def test_a_batch_on_a_cached_build_counts_its_expiries_only(setup: Any) -> None:
    client, service = setup
    service.fresh = {"T0", "T1"}
    service.fetches = {"T0": 5, "T1": 7}
    assert (await client.get("/v1/options/T0/macro")).status_code == 200  # 1 of 2
    assert (await client.get("/v1/options/T1/macro")).status_code == 429  # 7 is two lookups


async def test_the_macro_route_passes_track_through(setup: Any) -> None:
    """track=false keeps the positions page's holdings out of options_tracked."""
    client, service = setup
    service.fresh = {"NVDA"}
    await client.get("/v1/options/NVDA/macro?track=false")
    await client.get("/v1/options/NVDA/macro")
    assert service.tracks == [False, True]

