"""Schemas for the owner's routes (``/v1/owner``, ADR 0009).

Positions carry tastytrade's live figures: shown to the owner, never stored,
never put in a prompt. No account number appears anywhere: accounts are
numbered 1, 2, ... in the order tastytrade lists them.
"""
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.options import ExpiryChain, ExpirySummary, Positioning


class _Finite(BaseModel):
    """Refuses NaN and infinity. The pinned FastAPI writes one as null, a
    blank in a field the page may read as a number; refused, the response
    fails and the log says why. The services drop a figure that isn't one
    before it gets here (``owner_positions.finite_number``). The options
    schemas a chain nests keep their own settings, shared with Yahoo's."""

    model_config = ConfigDict(allow_inf_nan=False)


class OwnerStatus(_Finite):
    """What's set up for the owner. The unlock form reads it to check a key."""

    tastytrade: bool
    # The trade copy's key is set (OWNER_VAULT_KEY).
    vault: bool = False


class LiveQuote(_Finite):
    """tastytrade's quote for one symbol. Greeks are per share, as tastytrade
    gives them; ``iv`` is a fraction (0.48 = 48%)."""

    bid: float | None = None
    ask: float | None = None
    mark: float | None = None
    iv: float | None = None
    delta: float | None = None
    gamma: float | None = None
    theta: float | None = None
    vega: float | None = None
    updated_at: datetime | None = None


class PositionLeg(_Finite):
    """One open position. ``quantity`` is signed (short is negative)."""

    account: int
    kind: Literal["call", "put", "stock"]
    symbol: str
    expiry: date | None = None
    strike: float | None = None
    quantity: float
    multiplier: int
    average_open: float | None = None
    # A contract whose deliverable isn't 100 plain shares (after a split or a
    # merger): listed, but its payoff isn't modelled.
    adjusted: bool = False
    # When an option's expiry closes, from our calendar: 4 pm New York, 1 pm
    # on NYSE's half days (market_calendar.session_close). None for stock.
    expires_at: datetime | None = None
    quote: LiveQuote | None = None


class PositionGroup(_Finite):
    """Everything open on one underlying, across accounts."""

    underlying: str  # tastytrade's form, e.g. BRK/B
    symbol: str  # ours, for the options page, e.g. BRK-B
    quote: LiveQuote | None = None
    expiries: list[date]
    legs: list[PositionLeg]


class UnanalysedPosition(_Finite):
    """A position the page lists but doesn't analyse (a future, crypto, or a
    row it couldn't read)."""

    account: int
    instrument_type: str
    symbol: str
    quantity: float | None = None


class OwnerPositions(_Finite):
    as_of: datetime
    # When tastytrade's marks were made: ``as_of`` during a session, else the
    # last close (market_calendar.live_quote_time). Time to expiry runs from
    # here, so a weekend doesn't take two days off every option.
    priced_at: datetime | None = None
    # Accounts whose positions were read (legs keep their place in the list).
    accounts: int
    groups: list[PositionGroup]
    unanalysed: list[UnanalysedPosition]
    source: Literal["tastytrade"] = "tastytrade"
    # tastytrade failed and this is the last copy read (``as_of`` says when).
    stale: bool = False
    # More accounts or positions than one read takes (owner_positions.MAX_ACCOUNTS, MAX_POSITIONS).
    truncated: bool = False


class OwnerTrade(_Finite):
    """One of the owner's transactions, from the encrypted copy. Amounts are
    signed: money in positive, money out negative; fees are their total."""

    id: int
    account: int
    executed_at: str | None = None
    date: str | None = None
    type: str | None = None
    sub_type: str | None = None
    action: str | None = None
    symbol: str | None = None
    underlying: str | None = None
    instrument_type: str | None = None
    quantity: float | None = None
    price: float | None = None
    value: float | None = None
    fees: float = 0.0
    net_value: float | None = None
    description: str | None = None
    # tastytrade's order the fill belongs to (the legs of one strategy share
    # it), and the transaction this one cancels, if it's a reversal.
    order_id: int | None = None
    reverses_id: int | None = None


class JournalLeg(_Finite):
    """One contract a position opened: ``quantity`` signed (short negative),
    ``closed`` how much of it has been closed since."""

    symbol: str
    kind: Literal["call", "put", "stock"]
    expiry: date | None = None
    strike: float | None = None
    quantity: float
    closed: float = 0.0


class JournalPosition(_Finite):
    """What one order opened (or one assignment delivered), and how it ended.
    Cash is signed like the trades: money in positive."""

    id: str
    account: int
    underlying: str
    structure: str
    legs: list[JournalLeg]
    opened_at: str | None = None
    closed_at: str | None = None
    # The trading days (transaction dates), shown and counted: a fill at 8 pm
    # New York is the next day in UTC.
    opened_on: date | None = None
    closed_on: date | None = None
    days_held: int | None = None
    status: Literal["open", "closed", "partly_closed"]
    ended_by: Literal["closed", "expired", "assigned", "exercised", "mixed"] | None = None
    # Stock delivered by an assignment or exercise, and the option's position.
    origin: Literal["assignment", "exercise"] | None = None
    origin_position: str | None = None
    open_cash: float | None = None
    close_cash: float | None = None
    fees: float = 0.0
    # On the closed part, fees in; None while nothing is closed, or when it
    # can't be told (after a split, or a fill without its net value).
    realized: float | None = None
    rolled_from: str | None = None
    rolled_to: str | None = None
    note: str | None = None
    transactions: list[int] = Field(default_factory=list)


class MonthTotal(_Finite):
    month: str  # YYYY-MM, of the close
    realized: float




class UnmatchedRow(_Finite):
    id: int
    date: str | None = None
    symbol: str | None = None
    reason: str


class JournalTotals(_Finite):
    realized: float = 0.0
    # Closed positions with a computed P&L, and those without one (after a
    # split, say): counted apart, not as closed at 0.
    closed: int = 0
    profitable: int = 0
    # Positions closed in part, whose closed parts ``realized`` includes.
    partly: int = 0
    unpriced: int = 0
    average_days: float | None = None
    # The fees inside ``realized``: the closed parts' own, not an open
    # position's entry fees.
    fees: float = 0.0


class UnderlyingTotal(_Finite):
    """One underlying's part of the journal, built as the whole journal's
    is, so the page can show what closed on it alone. Listed for every
    underlying with something closed, in full or in part."""

    underlying: str
    realized: float
    months: list[MonthTotal] = Field(default_factory=list)
    totals: JournalTotals = Field(default_factory=JournalTotals)


class TradeJournal(_Finite):
    positions: list[JournalPosition] = Field(default_factory=list)
    months: list[MonthTotal] = Field(default_factory=list)
    underlyings: list[UnderlyingTotal] = Field(default_factory=list)
    totals: JournalTotals = Field(default_factory=JournalTotals)
    unmatched: list[UnmatchedRow] = Field(default_factory=list)


class OwnerTrades(_Finite):
    trades: list[OwnerTrade]
    # False when this visit couldn't reach tastytrade: the copy as it stood.
    synced: bool
    reason: str | None = None
    # The trades read as positions (``trade_journal``): computed on each
    # visit, never stored.
    journal: TradeJournal = Field(default_factory=TradeJournal)


class HeldPosition(_Finite):
    """A position closed early, beside what it would have made held to its
    expiry (``held_to_expiry``). Cash is signed like the trades."""

    id: str
    underlying: str
    expiry: date
    closed_on: date | None = None
    # The underlying's close on the expiry day, in the terms the position
    # opened on (back before any split since).
    settle: float
    realized: float
    # The opening cash, its fees in, plus each leg's value at that close.
    held: float


class HeldOut(_Finite):
    """A position closed early that isn't compared: its expiry is still
    ahead, or it can't be valued, and why."""

    id: str
    underlying: str
    expiry: date | None = None
    reason: str


class HeldToExpiry(_Finite):
    positions: list[HeldPosition] = Field(default_factory=list)
    not_yet: list[HeldOut] = Field(default_factory=list)
    left_out: list[HeldOut] = Field(default_factory=list)


class LiveChain(_Finite):
    """One expiry's chain at tastytrade's live quotes (owner_live_chain): the
    same shape as the delayed chain, our own IVs from their mids. Shown to the
    owner only; never stored."""

    symbol: str
    expiry: date
    spot: float
    # The time the IVs are figured from (the last close outside a session).
    quoted_at: datetime
    # The newest of tastytrade's quote times.
    updated_at: datetime | None = None
    chain: ExpiryChain
    source: Literal["tastytrade"] = "tastytrade"



class RollStrike(_Finite):
    """One strike's call and put at tastytrade's live quotes; none for a side
    tastytrade sent no quote for."""

    strike: float
    call: LiveQuote | None = None
    put: LiveQuote | None = None


class RollQuotes(_Finite):
    """What a roll needs beyond the positions read (owner_roll): the expiries
    tastytrade lists, one expiry's listed strikes and live quotes for the
    strikes asked. Shown to the owner only; never stored."""

    symbol: str
    expiry: date
    # When the quotes were asked for (the last close outside a session).
    quoted_at: datetime
    # tastytrade's price for the underlying; none when it sent none.
    spot: float | None = None
    # Standard expiries still open, soonest first.
    expiries: list[date] = Field(default_factory=list)
    # ``expiry``'s listed strikes, ascending.
    strikes: list[float] = Field(default_factory=list)
    quotes: list[RollStrike] = Field(default_factory=list)
    # Strikes asked for that ``expiry`` doesn't list.
    unlisted: list[float] = Field(default_factory=list)
    source: Literal["tastytrade"] = "tastytrade"


class IvMetrics(_Finite):
    """tastytrade's figures for today, as fractions (0.41 = 41%)."""

    iv_index: float | None = None
    iv30: float | None = None
    iv_rank: float | None = None  # tastytrade's, 0 to 1
    iv_percentile: float | None = None  # 0 to 1
    hv30: float | None = None
    hv60: float | None = None
    hv90: float | None = None
    updated_at: datetime | None = None


class IvPoint(_Finite):
    """One session: its close, its IV and the 20-session realized volatility."""

    date: date
    close: float | None = None
    iv: float | None = None
    rv20: float | None = None


class IvYear(_Finite):
    """Where today's IV sits among the last year's sessions (our arithmetic on
    tastytrade's series), and how many sessions that year holds."""

    sessions: int = 0
    iv_low: float | None = None
    iv_high: float | None = None
    iv_median: float | None = None
    iv_rank: float | None = None  # today between the year's low (0) and high (1)
    iv_percentile: float | None = None  # the share of the year's sessions below today


class IvHistory(_Finite):
    """The owner's IV history for one symbol, live from tastytrade (ADR 0009,
    PR C): never stored, never in a prompt, never in the demo."""

    symbol: str
    as_of: datetime
    metrics: IvMetrics
    points: list[IvPoint]
    year: IvYear
    iv_since: date | None = None  # the first session with an IV
    complete: bool = True  # tastytrade sent the whole history asked for
    source: Literal["tastytrade"] = "tastytrade"


class ScreenerRow(_Finite):
    """One watchlist ticker from tastytrade's market metrics."""

    symbol: str
    metrics: IvMetrics
    expected_move_30d: float | None = Field(default=None, description="IV30 · √(30/365): the one-sigma move over 30 calendar days, a fraction")
    next_report: date | None = None  # tastytrade's expected report date, today or later
    report_time: Literal["BMO", "AMC"] | None = None  # before the open, after the close
    report_estimated: bool | None = None  # tastytrade's flag; none when it sent no boolean
    days_to_report: int | None = None  # calendar days from today, New York


class Screener(_Finite):
    """The watchlist screener (the front-door plan's step 5): tastytrade's
    market metrics for the owner's watchlist, live, in the order asked. The
    owner's alone: never stored, never in a prompt or the demo."""

    as_of: datetime
    rows: list[ScreenerRow]
    missing: list[str] = Field(default_factory=list)  # asked for, nothing came back
    source: Literal["tastytrade"] = "tastytrade"


class WholeChain(_Finite):
    """Every expiry out to ``max_days``, live from tastytrade (options PR 5):
    each read through our own smile code as Yahoo's chain is, and the
    positioning added up across them for strikes within ``strike_range`` of
    the price. The owner's alone: never stored, never in a prompt or the demo."""

    symbol: str
    spot: float
    quoted_at: datetime
    as_of: datetime
    updated_at: datetime | None = None  # the newest quote's time
    expiries: list[ExpirySummary]
    positioning: Positioning  # across the expiries; no max pain, which is one expiry's
    max_days: int
    strike_range: float
    options_read: int  # contracts asked for
    options_quoted: int  # contracts that sent a quote and open interest
    left_out: list[date] = Field(default_factory=list)  # listed, but no usable quotes
    capped: bool = False  # more contracts than one read takes: the farthest expiries left out
    source: Literal["tastytrade"] = "tastytrade"
