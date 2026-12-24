"""
What the owner's tastytrade account gets through the API (ADR 0009, PR A).

Run it where the secrets are, on the Fly machine::

    fly ssh console -C "python -m app.services.tastytrade_probe"

It prints a report and stores nothing. The questions the docs leave open:
is the feed real-time (the quote token's level, the quotes' age), how far
back candles go, whether they carry IV, whether option contracts have
candles. It also prints the wire format's field names, which the docs
show two ways.

**It prints no tastytrade value.** tastytrade's terms (§8(4), §8(6)) bar
showing its data to any third party, and whoever reads this output (a
Claude Code session included) may be one. So the report holds metadata
only: ages, counts, date ranges, field names, and yes/no answers computed
here (is tastytrade's mid inside Yahoo's spread, is its IV30 within two
points of ours). For the owner's own account it prints counts and a
month: no account number, balance or amount. An error prints its text
only when this code wrote it (``_OWN_ERRORS``); any other prints its type,
since a library's message can quote the server or a connection string.

Call logging (``log_external_call``'s INFO records) is left off on
purpose: the report is the output. Warnings, which carry no secret, still
reach stderr. Never lower the root logger here: httpx logs each request's
URL at INFO, account number and all.

Never imported by the app.
"""
from __future__ import annotations

import asyncio
import math
import re
import statistics
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit

from app.services import dxlink, options_chain
from app.services import market_calendar as mc
from app.services import options_math as om
from app.services import tastytrade_client as tt

# The positions page reads a quote's ``volatility`` as a fraction (0.48 =
# 48%) and drops one at or above this; the probe checks tastytrade's units.
from app.services.owner_positions import IV_FRACTION_MAX

Say = Callable[[str], None]


def _now() -> datetime:  # swapped in tests
    return datetime.now(UTC)


class ProbeError(Exception):
    """An answer the probe can't read; its message is the probe's own."""


_OWN_ERRORS = (ProbeError, tt.TastytradeUnavailable, tt.TastytradeNotFound, dxlink.DxlinkError)
_ACCOUNT_NUMBER = re.compile(r"[A-Z0-9]+")
_KNOWN_SCOPES = frozenset({"read", "trade", "openid"})
_ACCOUNT_SCOPE = re.compile(r"accounts:[^:\s]+:([a-z-]+)")

METRICS_SYMBOLS = ("QQQ", "SPY", "NVDA")
CHAIN_SYMBOL = "SPY"
EARNINGS_SYMBOL = "NVDA"
TARGET_DAYS = 30
NEAR_MONEY_STRIKES = 5
DAILY_FROM = datetime(1990, 1, 1, tzinfo=UTC)
# Our IV30 and tastytrade's agree when this close, in vol points.
IV30_POINTS = 2.0
# At the money, ours and tastytrade's should agree this closely (vol points).
ATM_POINTS = 1.0
METRIC_FIELDS = (
    "implied-volatility-index",
    "implied-volatility-30-day",
    "implied-volatility-index-rank",
    "tw-implied-volatility-index-rank",
    "implied-volatility-percentile",
    "historical-volatility-30-day",
    "option-expiration-implied-volatilities",
    "liquidity-rating",
    "earnings",
)


def field(item: dict[str, Any], name: str) -> Any:
    """A field by its dashed name, or the camelCase one the spec also shows."""
    if name in item:
        return item[name]
    head, *rest = name.split("-")
    return item.get(head + "".join(part.title() for part in rest))


def number(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def field_names(value: Any) -> list[str] | str:
    """An object's field names; for anything else, only its type."""
    return sorted(str(k) for k in value) if isinstance(value, dict) else f"<{type(value).__name__}>"


def present(item: dict[str, Any], names: tuple[str, ...]) -> list[str]:
    """Which of ``names`` the item fills in (the names, never the values)."""
    return [name for name in names if field(item, name) not in (None, "", [], {})]


def age_seconds(stamp: Any, now: datetime) -> float | None:
    if not isinstance(stamp, str) or not stamp:
        return None
    try:
        then = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError:
        return None
    if then.tzinfo is None:  # a time with no zone can't be aged
        return None
    return (now - then).total_seconds()


def _date(value: Any) -> date | None:
    """A date, or the date of a timestamp; None when neither reads."""
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        pass
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).date()
    except ValueError:
        return None


def shown_scopes(scopes: frozenset[str]) -> list[str]:
    """Scopes to print: the known ones as they are, an account scope as
    ``accounts:***:<authority>``, anything else as ``<other scope>``, so no
    shape of answer can print an account number."""
    shown = []
    for scope in scopes:
        account = _ACCOUNT_SCOPE.fullmatch(scope)
        if scope in _KNOWN_SCOPES:
            shown.append(scope)
        elif account:
            shown.append(f"accounts:***:{account.group(1)}")
        else:
            shown.append("<other scope>")
    return sorted(shown)


def nearest_expiry(expirations: list[dict[str, Any]], today: date, target_days: int = TARGET_DAYS) -> dict[str, Any] | None:
    """The expiry nearest ``target_days`` out; one whose date doesn't read is skipped."""
    dated = [(day, e) for e in expirations if isinstance(e, dict) and (day := _date(field(e, "expiration-date")))]
    best = min(dated, key=lambda pair: abs((pair[0] - today).days - target_days), default=None)
    return None if best is None else best[1]


def near_money(strikes: list[dict[str, Any]], spot: float, n: int = NEAR_MONEY_STRIKES) -> list[dict[str, Any]]:
    priced = [s for s in strikes if number(field(s, "strike-price")) is not None]
    return sorted(priced, key=lambda s: abs(number(field(s, "strike-price")) - spot))[:n]


def describe_candles(history: dxlink.CandleHistory) -> str:
    candles = history.candles
    ending = f"complete={history.complete}" + (", cut short by the server" if history.snipped else "")
    if not candles:
        return f"none ({ending})"
    with_iv = sum(1 for c in candles if c.imp_volatility is not None)
    with_oi = sum(1 for c in candles if c.open_interest is not None)
    return (
        f"{len(candles)} candles, {candles[0].time.date()} to {candles[-1].time.date()}, "
        f"{ending}, with IV {with_iv}/{len(candles)}, with open interest {with_oi}/{len(candles)}"
    )


def spread_check(mid: float | None, bid: float | None, ask: float | None) -> bool | None:
    """Whether ``mid`` lies inside the bid–ask; None when a side is missing
    (yfinance leaves an unquoted strike's bid and ask NaN)."""
    values = (mid, bid, ask)
    if any(v is None or not math.isfinite(v) for v in values) or ask <= 0:
        return None
    return bid <= mid <= ask


def iv30_agrees(ours: float | None, theirs_percent: float | None) -> bool | None:
    """Ours is a fraction (0.314); tastytrade's 30-day IV is a percentage (31.4)."""
    if ours is None or theirs_percent is None:
        return None
    return abs(ours * 100 - theirs_percent) <= IV30_POINTS


def atm_ivs(
    call_mid: float | None, put_mid: float | None, strike: float, years: float, discount: float
) -> tuple[float | None, float | None]:
    """Our Black-76 IVs for one strike's call and put, on the forward their
    own prices imply (put-call parity), as the options page works them out."""
    if call_mid is None or put_mid is None or years <= 0:
        return None, None
    forward = strike + (call_mid - put_mid) / discount
    return (
        om.implied_vol(call_mid, forward, strike, years, discount, call=True),
        om.implied_vol(put_mid, forward, strike, years, discount, call=False),
    )


def within_points(a: float | None, b: float | None, points: float) -> bool | None:
    """Whether two IVs (fractions) are within ``points`` vol points; None when either is missing."""
    return None if a is None or b is None else abs(a - b) * 100 <= points


def _mean(a: float | None, b: float | None) -> float | None:
    return None if a is None or b is None else (a + b) / 2


def _mid(bid: float | None, ask: float | None) -> float | None:
    return (bid + ask) / 2 if bid is not None and ask is not None and bid > 0 and ask > 0 else None


def _answer(value: bool | None) -> str:
    return {True: "yes", False: "no", None: "can't tell"}[value]


@dataclass
class ChainPick:
    spot: float
    expiry: str
    strikes: list[dict[str, Any]]  # near the money, each with call/put and their streamer symbols


async def _section(say: Say, title: str, body: Callable[[], Awaitable[Any]]) -> Any:
    say(f"\n== {title} ==")
    try:
        return await body()
    except _OWN_ERRORS as exc:
        say(f"  failed: {type(exc).__name__}: {exc}")
    except Exception as exc:  # a probe reports every failure and carries on
        say(f"  failed: {type(exc).__name__}")
    return None


async def probe_quote_token(say: Say) -> None:
    token = await dxlink.quote_token()
    parts = urlsplit(token.url)
    delayed = "/delayed" in parts.path
    say(f"  level: {token.level or '(none)'}; feed: {parts.hostname}{parts.path}; delayed URL: {'yes' if delayed else 'no'}")


async def probe_grant(say: Say) -> None:
    scopes = await tt.grant_scopes()
    say(f"  the stored grant may: {shown_scopes(scopes) or '(not said)'}")
    if "trade" in scopes:
        say("  WARNING: the grant can trade. Delete it on my.tastytrade.com and create one with the read scope only.")


async def _spot(symbol: str) -> float:
    payload = await tt.get("/market-data/by-type", {"equity": symbol}, op="quotes")
    item = ((payload.get("data") or {}).get("items") or [{}])[0]
    for name in ("mark", "mid", "last"):
        value = number(field(item, name))
        if value:
            return value
    raise ProbeError(f"no price for {symbol}")


async def probe_chain(say: Say, today: date) -> ChainPick:
    spot = await _spot(CHAIN_SYMBOL)
    payload = await tt.get(f"/option-chains/{tt.symbol_path(CHAIN_SYMBOL)}/nested", op="option_chain")
    chains = (payload.get("data") or {}).get("items") or []
    if not chains or not isinstance(chains[0], dict):
        raise ProbeError("no chain")
    chain = chains[0]
    expirations = field(chain, "expirations") or []
    pick = nearest_expiry(expirations, today)
    if pick is None:
        raise ProbeError(f"none of the {len(expirations)} expirations has a date that reads")
    strikes = field(pick, "strikes") or []
    if not isinstance(strikes, list) or not all(isinstance(s, dict) for s in strikes):
        raise ProbeError("the strikes are not objects")
    say(f"  {len(chains)} chain(s), {len(expirations)} expirations; the one nearest {TARGET_DAYS} days has {len(strikes)} strikes")
    say(f"  chain fields: {field_names(chain)}")
    say(f"  expiration fields: {field_names(pick)}")
    say(f"  strike fields: {field_names(strikes[0]) if strikes else []}")
    expiry = _date(field(pick, "expiration-date"))
    return ChainPick(spot=spot, expiry=expiry.isoformat() if expiry else "", strikes=near_money(strikes, spot))


def _yahoo_quotes(symbol: str, expiry: str) -> dict[tuple[str, float], tuple[float, float]]:
    import yfinance  # noqa: PLC0415

    chain = yfinance.Ticker(symbol).option_chain(expiry)
    quotes = {}
    for side, frame in (("call", chain.calls), ("put", chain.puts)):
        for strike, bid, ask in frame[["strike", "bid", "ask"]].to_numpy().tolist():
            quotes[(side, float(strike))] = (float(bid), float(ask))
    return quotes


async def probe_quotes(say: Say, pick: ChainPick, now: datetime) -> None:
    legs = [(s, side) for s in pick.strikes for side in ("call", "put") if field(s, side)]
    payload = await tt.get(
        "/market-data/by-type",
        {"equity": CHAIN_SYMBOL, "equity-option": ",".join(field(s, side) for s, side in legs)},
        op="quotes",
    )
    items = (payload.get("data") or {}).get("items") or []
    by_symbol = {field(i, "symbol"): i for i in items}
    if items:
        say(f"  quote fields: {field_names(items[0])}")
    underlying = by_symbol.get(CHAIN_SYMBOL) or {}
    underlying_age = age_seconds(field(underlying, "updated-at"), now)
    try:
        yahoo = await asyncio.to_thread(_yahoo_quotes, CHAIN_SYMBOL, pick.expiry)
    except Exception as exc:
        say(f"  Yahoo's chain unreadable: {type(exc).__name__}")
        yahoo = {}
    ages, inside = [], []
    for strike, side in legs:
        item = by_symbol.get(field(strike, side)) or {}
        age = age_seconds(field(item, "updated-at"), now)
        if age is not None:
            ages.append(age)
        yahoo_bid, yahoo_ask = yahoo.get((side, number(field(strike, "strike-price"))), (None, None))
        inside.append(spread_check(number(field(item, "mid")), yahoo_bid, yahoo_ask))
    say(f"  {len(items)} of {len(legs) + 1} quotes came back; market open now: {'yes' if mc.market_open(now) else 'no'}")
    say(f"  {CHAIN_SYMBOL} quote age: {None if underlying_age is None else round(underlying_age, 1)} s")
    if ages:
        say(f"  option quote ages: min {min(ages):.1f} s, median {statistics.median(ages):.1f} s, max {max(ages):.1f} s")
    known = [x for x in inside if x is not None]
    say(f"  tastytrade's mid inside Yahoo's (15-minute-old) bid–ask: {sum(known)} of {len(known)}")
    ivs = [v for v in (number(field(by_symbol.get(field(s, side)) or {}, "volatility")) for s, side in legs) if v is not None]
    fractions = all(0 < v < IV_FRACTION_MAX for v in ivs) if ivs else None
    say(f"  option IVs read as fractions (over 0, under {IV_FRACTION_MAX:g}): {_answer(fractions)}, {len(ivs)} of {len(legs)} sent")
    await _at_the_money(say, pick, now, by_symbol, yahoo)


async def _at_the_money(
    say: Say, pick: ChainPick, now: datetime, by_symbol: dict[Any, Any], yahoo: dict[tuple[str, float], tuple[float, float]]
) -> None:
    """IV like for like (2026-12-24): one strike's call and put, ours from
    tastytrade's quotes against tastytrade's own IVs and against ours from
    Yahoo's. tastytrade's IV30 and IV index are its own, undocumented
    measures that run above the at-the-money IV, so they aren't this check."""
    quoted = [s for s in pick.strikes if field(s, "call") in by_symbol and field(s, "put") in by_symbol]
    if not quoted:
        say("  at the money: no strike with both quotes")
        return
    strike = min(quoted, key=lambda s: abs((number(field(s, "strike-price")) or 0.0) - pick.spot))
    k = number(field(strike, "strike-price"))
    expiry = _date(pick.expiry)
    if k is None or expiry is None:
        say("  at the money: the strike or the expiry doesn't read")
        return
    years = mc.years_to_expiry(mc.live_quote_time(now), expiry)
    rate, _assumed = await asyncio.to_thread(options_chain.risk_free_rate)
    discount = math.exp(-rate * years)
    call, put = by_symbol[field(strike, "call")], by_symbol[field(strike, "put")]
    ours = atm_ivs(
        _mid(number(field(call, "bid")), number(field(call, "ask"))),
        _mid(number(field(put, "bid")), number(field(put, "ask"))),
        k, years, discount,
    )
    theirs = (number(field(call, "volatility")), number(field(put, "volatility")))
    yahoo_ivs = atm_ivs(
        _mid(*yahoo.get(("call", k), (None, None))), _mid(*yahoo.get(("put", k), (None, None))), k, years, discount
    )
    lead = "  at the money, the strike nearest the price:"
    say(f"{lead} tastytrade's own call and put IVs within {ATM_POINTS:g} point of each other: "
        f"{_answer(within_points(*theirs, ATM_POINTS))}")
    say(f"{lead} tastytrade's own IV (its call and put averaged) within {ATM_POINTS:g} point of ours from its quotes: "
        f"{_answer(within_points(_mean(*theirs), _mean(*ours), ATM_POINTS))}")
    say(f"{lead} ours from its quotes within {ATM_POINTS:g} point of ours from Yahoo's: "
        f"{_answer(within_points(_mean(*ours), _mean(*yahoo_ivs), ATM_POINTS))} (Yahoo's are 15 minutes old in a session)")


async def _our_iv30(symbol: str) -> float | None:
    from app.db.session import SessionLocal  # noqa: PLC0415
    from app.services import options_metrics as om  # noqa: PLC0415
    from app.services import options_snapshot_store as store  # noqa: PLC0415

    async with SessionLocal() as session:
        history = await store.iv30_history(session, symbol, om.METHOD_VERSION)
    return history[-1][1] if history else None


async def probe_metrics(say: Say) -> None:
    payload = await tt.get("/market-metrics", {"symbols": ",".join(METRICS_SYMBOLS)}, op="market_metrics")
    items = (payload.get("data") or {}).get("items") or []
    for item in items:
        symbol = field(item, "symbol")
        earnings = field(item, "earnings") or {}
        try:
            ours = await _our_iv30(symbol)
        except Exception as exc:
            say(f"  {symbol}: our snapshot unreadable ({type(exc).__name__})")
            ours = None
        agrees = iv30_agrees(ours, number(field(item, "implied-volatility-30-day")))
        say(f"  {symbol}: fields filled: {present(item, METRIC_FIELDS)}")
        say(f"    earnings fields filled: {present(earnings, ('expected-report-date', 'time-of-day', 'estimated'))}")
        say(f"    IV30 (tastytrade's own measure, not at the money) within {IV30_POINTS:g} points of our at-the-money IV30: "
            f"{_answer(agrees)}")


async def probe_candles(say: Say, pick: ChainPick | None, now: datetime) -> None:
    daily = await dxlink.fetch_candles("SPY", "d", DAILY_FROM)
    say(f"  SPY daily from {DAILY_FROM.date()}: {describe_candles(daily)}")
    hourly = await dxlink.fetch_candles("SPY", "h", now - timedelta(days=730))
    say(f"  SPY hourly, two years asked: {describe_candles(hourly)}")
    streamer = None if pick is None else call_streamer(pick)
    if streamer is None:
        say("  no near-money call with a streamer symbol: option candles not asked")
        return
    option = await dxlink.fetch_candles(streamer, "d", now - timedelta(days=365))
    say(f"  a near-money SPY call, daily, a year asked: {describe_candles(option)}")


def call_streamer(pick: ChainPick) -> str | None:
    """The streamer symbol of the nearest-the-money call that has one."""
    for strike in pick.strikes:
        symbol = field(strike, "call-streamer-symbol")
        if isinstance(symbol, str) and symbol:
            return symbol
    return None


async def probe_option_events(say: Say, pick: ChainPick) -> None:
    streamer = call_streamer(pick)
    if streamer is None:
        raise ProbeError("no near-money call with a streamer symbol")
    for event_type in ("Summary", "Greeks"):
        events = await dxlink.fetch_once(event_type, [streamer])
        event = events.get(streamer)
        filled = sorted(k for k, v in (event or {}).items() if v is not None and k not in ("eventType", "eventSymbol"))
        say(f"  {event_type} for a near-money call: {'none' if event is None else f'fields filled: {filled}'}")


async def probe_earnings(say: Say) -> None:
    payload = await tt.get(
        f"/market-metrics/historic-corporate-events/earnings-reports/{tt.symbol_path(EARNINGS_SYMBOL)}",
        {"start-date": "2015-01-01"},
        op="earnings_reports",
    )
    items = (payload.get("data") or {}).get("items") or []
    years = sorted(str(field(i, "occurred-date"))[:4] for i in items if field(i, "occurred-date"))
    say(f"  {EARNINGS_SYMBOL}: {len(items)} reports since 2015" + (f", {years[0]} to {years[-1]}" if years else ""))


def _month(item: dict[str, Any]) -> str | None:
    for name in ("executed-at", "transaction-date"):
        value = field(item, name)
        if isinstance(value, str) and len(value) >= 7:
            return value[:7]
    return None


async def probe_account(say: Say) -> None:
    """Counts and a month only: no account number, balance or amount."""
    payload = await tt.get("/customers/me/accounts", op="accounts")
    accounts = (payload.get("data") or {}).get("items") or []
    say(f"  {len(accounts)} account(s)")
    for index, entry in enumerate(accounts, start=1):
        account_number = field(field(entry, "account") or {}, "account-number")
        if not isinstance(account_number, str) or not _ACCOUNT_NUMBER.fullmatch(account_number):
            say(f"  account {index}: no account number in the expected form")
            continue
        first = await tt.get(
            f"/accounts/{account_number}/transactions", {"per-page": 1, "sort": "Asc"}, op="transactions"
        )
        total = field(first.get("pagination") or {}, "total-items")
        items = (first.get("data") or {}).get("items") or []
        since = _month(items[0]) if items else None
        positions = await tt.get(f"/accounts/{account_number}/positions", op="positions")
        held = len((positions.get("data") or {}).get("items") or [])
        say(f"  account {index}: {total} transactions, the first in {since}; {held} open positions")


async def main(say: Say = print) -> None:
    now = _now()
    say(f"tastytrade probe, {now.astimezone(mc.ET):%Y-%m-%d %H:%M} ET; configured: {tt.is_configured()}")
    await _section(say, "The grant", lambda: probe_grant(say))
    await _section(say, "Quote token", lambda: probe_quote_token(say))
    pick = await _section(say, f"{CHAIN_SYMBOL} chain", lambda: probe_chain(say, now.astimezone(mc.ET).date()))
    if pick is not None:
        await _section(say, "REST quotes", lambda: probe_quotes(say, pick, now))
    await _section(say, "Market metrics", lambda: probe_metrics(say))
    await _section(say, "Candles (DXLink)", lambda: probe_candles(say, pick, now))
    if pick is not None:
        await _section(say, "Open interest and Greeks (DXLink)", lambda: probe_option_events(say, pick))
    await _section(say, "Past earnings", lambda: probe_earnings(say))
    await _section(say, "Your account (counts only)", lambda: probe_account(say))


if __name__ == "__main__":
    asyncio.run(main())
