"""The owner's routes (ADR 0009). Each needs the shared secret and the
owner key (``require_owner``); ``tests/test_owner_auth.py`` pins the set.
They're left out of the public OpenAPI schema, and every response under
``/v1/owner``, errors included, says ``Cache-Control: no-store``
(``app.main``)."""
import re
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.dependencies import get_session, require_owner
from app.schemas.owner import (
    HeldToExpiry,
    IvHistory,
    LiveChain,
    OwnerPositions,
    OwnerStatus,
    OwnerTrades,
    RollQuotes,
    Screener,
    WholeChain,
)
from app.services import owner_vault, tastytrade_client
from app.services.held_to_expiry import held_to_expiry
from app.services.owner_iv_history import IvHistoryUnavailable, NoHistory, iv_history
from app.services.owner_live_chain import LiveChainUnavailable, NotListed, live_chain
from app.services.owner_positions import PositionsUnavailable, get_positions
from app.services.owner_roll import MAX_STRIKES, RollUnavailable, roll_quotes
from app.services.owner_roll import NotListed as RollNotListed
from app.services.owner_screener import (
    BadWatchlist,
    ScreenerBusy,
    ScreenerUnavailable,
    screen,
    watchlist,
)
from app.services.owner_trades import SyncFailed, csv_text, list_trades, sync
from app.services.owner_whole_chain import NoOptions, WholeChainUnavailable, whole_chain
from app.services.trade_journal import journal_of

OWNER_PREFIX = "/owner"
# Tighter than the options routes': one class separator at most, so the
# ticker always maps to a path tastytrade's client allows (BRK-B is BRK/B).
Symbol = Annotated[str, Path(pattern=r"^[A-Za-z][A-Za-z0-9]{0,9}(?:[.\-][A-Za-z0-9]{1,4})?$", description="a ticker, e.g. NVDA or BRK-B")]
router = APIRouter(prefix=OWNER_PREFIX, dependencies=[Depends(require_owner)], include_in_schema=False)


@router.get("/status", response_model=OwnerStatus)
async def owner_status() -> OwnerStatus:
    """Whether the owner's sources are set up; a 200 also says the key is right."""
    return OwnerStatus(tastytrade=tastytrade_client.is_configured(), vault=owner_vault.is_configured())


@router.get("/positions", response_model=OwnerPositions)
async def owner_positions() -> OwnerPositions:
    """The owner's open positions with tastytrade's live quotes, at most 15 s
    old; the last copy, marked stale, when tastytrade fails; 503 with the
    reason when there's none. Never stored."""
    try:
        return await get_positions()
    except PositionsUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/trades", response_model=OwnerTrades)
async def owner_trades(session: AsyncSession = Depends(get_session)) -> OwnerTrades:
    """The owner's trades from the encrypted copy, synced from tastytrade
    first (at most once a minute), and read as a journal (``trade_journal``,
    never stored). When tastytrade can't be reached, the copy as it stands,
    saying why; 503 without the vault key."""
    synced, reason = True, None
    try:
        await sync(session)
    except owner_vault.VaultUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SyncFailed as exc:
        synced, reason = False, str(exc)
    try:
        trades = await list_trades(session)
    except owner_vault.VaultUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return OwnerTrades(trades=trades, synced=synced, reason=reason, journal=await journal_of(trades))


@router.get("/trades.csv")
async def owner_trades_csv(session: AsyncSession = Depends(get_session)) -> Response:
    """The stored copy as CSV, to keep: text a spreadsheet would run as a
    formula is prefixed with ' (``owner_trades.csv_cell``)."""
    try:
        trades = await list_trades(session)
    except owner_vault.VaultUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return Response(
        content=csv_text(trades),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="trades.csv"'},
    )


@router.get("/trades/held-to-expiry", response_model=HeldToExpiry)
async def owner_held_to_expiry(session: AsyncSession = Depends(get_session)) -> HeldToExpiry:
    """What each option position closed early would have made held to its
    expiry (``held_to_expiry``): the stored copy as it stands (the trades
    route syncs it) and Yahoo's closes, never stored; 503 without the vault
    key."""
    try:
        trades = await list_trades(session)
    except owner_vault.VaultUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return await held_to_expiry(await journal_of(trades))


@router.get("/options/{symbol}/live/{expiry}", response_model=LiveChain)
async def owner_live_chain(symbol: Symbol, expiry: date) -> LiveChain:
    """One expiry's chain at tastytrade's live quotes, at most 10 s old; 422
    when tastytrade lists no such expiry, 503 with the reason otherwise.
    Never stored, never sent to the options read."""
    symbol = symbol.upper()
    try:
        return await live_chain(symbol, expiry)
    except NotListed as exc:
        # 422, not 404: the page reads a 404 from an owner route as "no
        # owner key on the server" and would forget the key.
        raise HTTPException(status_code=422, detail=f"tastytrade lists no {symbol} options expiring {expiry}.") from exc
    except LiveChainUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


# A strike as tastytrade lists one: a positive price with at most three decimals.
_STRIKE = re.compile(r"^[0-9]{1,6}(?:\.[0-9]{1,3})?$")  # ASCII digits: \d takes any script's
MAX_STRIKE = 1_000_000.0


def _strikes(text: str) -> list[float]:
    """The strikes asked for, or a 422 naming what's wrong."""
    if not text:
        return []
    parts = text.split(",")
    if len(parts) > MAX_STRIKES:
        raise HTTPException(status_code=422, detail=f"Ask for at most {MAX_STRIKES} strikes.")
    strikes = []
    for part in parts:
        value = float(part) if _STRIKE.fullmatch(part) else 0.0
        if not 0 < value <= MAX_STRIKE:
            raise HTTPException(status_code=422, detail="Strikes are positive prices, comma-separated.")
        strikes.append(value)
    return strikes


@router.get("/options/{symbol}/roll/{expiry}", response_model=RollQuotes)
async def owner_roll_quotes(
    symbol: Symbol,
    expiry: date,
    strikes: Annotated[str, Query(max_length=120, description="the strikes to quote, comma-separated, at most 8")] = "",
) -> RollQuotes:
    """What a roll to ``expiry`` needs: tastytrade's listed expiries, the
    expiry's listed strikes and live quotes for the strikes asked, at most
    10 s old. 422 for a list that isn't strikes or an expiry tastytrade
    doesn't list (not 404, which the page reads as "no owner key"); 503 with
    the reason otherwise. Never stored."""
    asked = _strikes(strikes)
    symbol = symbol.upper()
    try:
        return await roll_quotes(symbol, expiry, asked)
    except RollNotListed as exc:
        raise HTTPException(status_code=422, detail=f"tastytrade lists no {symbol} options expiring {expiry}.") from exc
    except RollUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/options/{symbol}/history", response_model=IvHistory)
async def owner_iv_history(symbol: Symbol) -> IvHistory:
    """``symbol``'s IV history from tastytrade's daily candles, today's IV
    rank and percentile, at most 15 minutes old; 422 when tastytrade has
    nothing for it (not 404, which the page reads as "no owner key")."""
    try:
        return await iv_history(symbol)
    except NoHistory as exc:
        raise HTTPException(status_code=422, detail=f"tastytrade has no IV history for {symbol.upper()}.") from exc
    except IvHistoryUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/options/{symbol}/chain", response_model=WholeChain)
async def owner_whole_chain(symbol: Symbol) -> WholeChain:
    """Every expiry out to four months at tastytrade's live quotes, each
    read through our own smile code, and the positioning added up across
    them, at most a minute old; 422 when tastytrade lists no options (not
    404, which the page reads as "no owner key")."""
    try:
        return await whole_chain(symbol)
    except NoOptions as exc:
        raise HTTPException(status_code=422, detail=f"tastytrade lists no options on {symbol.upper()} to read.") from exc
    except WholeChainUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/screener", response_model=Screener)
async def owner_screener(
    symbols: Annotated[str, Query(max_length=700, description="the watchlist's tickers, comma-separated, at most 40")],
) -> Screener:
    """The watchlist's IV, IV rank and percentile, HV, 30-day move and next
    report, from one tastytrade market-metrics call, at most a minute old.
    422 for a list that isn't tickers (not 404, which the page reads as
    "no owner key"); 429 past the minute's reads; 503 with the reason when
    tastytrade fails."""
    try:
        return await screen(watchlist(symbols))
    except BadWatchlist as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except ScreenerBusy as exc:
        raise HTTPException(status_code=429, detail=str(exc), headers={"Retry-After": "60"}) from exc
    except ScreenerUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
