"""Response schemas for the options routes (ADR 0008)."""
from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.schemas.research import Claim, ThesisDraftPoint, ThesisPoint


class FailedTicker(BaseModel):
    symbol: str
    reason: str = Field(description="the exception's class name; details are in the server log")


class SnapshotRun(BaseModel):
    """What one daily IV snapshot run did. Its triggers only log it; the
    alarm is ``SnapshotCoverage``, which judges sessions, not runs."""

    status: Literal["ok", "no_new_session", "market_open"]
    session_date: date | None = Field(description="the trading day the run snapshots; None while the market is open")
    targets: list[str]
    written: list[str]
    skipped: list[str] = Field(description="already stored for this trading day")
    no_options: list[str]
    no_usable_quotes: list[str]
    failed: list[FailedTicker]
    deferred: list[str] = Field(description="not reached: Yahoo throttled the run, or it ran out of time")
    missing: list[str] = Field(
        default_factory=list,
        description=(
            "configured tickers (OPTIONS_SNAPSHOT_SYMBOLS) with no row for the session after this run: "
            "a day lost, or a ticker that shouldn't be configured; tracked ones are best-effort"
        ),
    )
    duration_ms: float
    totals_written: list[str] = Field(default_factory=list, description="whole-chain open interest stored (OPTIONS_FULL_CHAIN_SYMBOLS)")
    totals_skipped: list[str] = Field(default_factory=list, description="whole-chain totals already stored for this trading day")
    totals_deferred: list[str] = Field(default_factory=list, description="whole-chain totals not reached: throttled or out of time")


class SessionCoverage(BaseModel):
    session_date: date
    stored: int = Field(
        description=(
            "how many tickers have a row for the session, configured or tracked: a count, not names, "
            "since the workflow's log is public and tracked tickers are the owner's page views"
        )
    )
    missing: list[str] = Field(description="configured tickers (OPTIONS_SNAPSHOT_SYMBOLS) with no row: a day lost")


class SnapshotCoverage(BaseModel):
    """Whether the last sessions' snapshots were stored: the cron's alarm.
    A session counts from the midnight (New York) after it, once every
    trigger of its evening has run."""

    configured: list[str]
    sessions: list[SessionCoverage] = Field(description="newest first")


# ── The options page (GET /v1/options/{symbol}) ───────────────────────

Timing = Literal["before_open", "during", "after_close", "unknown"]


class ExpirySummary(BaseModel):
    """One expiry on the term structure and the expected-move cone."""

    expiry: date
    days: float = Field(description="calendar days from the quote time to the expiry's close (16:00 ET, 13:00 on a half day)")
    sessions: int = Field(description="NYSE sessions after the quote's day, up to and including the expiry")
    forward: float
    forward_from_parity: bool
    atm_iv: float = Field(description="at-the-money implied volatility, a fraction")
    expected_move: float = Field(description="one standard deviation of the log price to expiry (IV·√T), a fraction")
    low: float = Field(description="forward · e^(−IV·√T)")
    high: float = Field(description="forward · e^(+IV·√T)")
    straddle: float | None = Field(default=None, description="ATM straddle mid at the strike nearest the forward, per share")
    straddle_strike: float | None = None
    call_open_interest: int
    put_open_interest: int
    call_volume: int
    put_volume: int
    includes_earnings: bool = False
    max_pain: float | None = Field(default=None, description="the settle among the strikes that pays holders least")
    net_gex: float | None = Field(default=None, description="net gamma exposure, dollars per 1% move (dealer assumption)")
    net_dex: float | None = Field(default=None, description="net delta exposure, dollars per 1% move (the options' own delta)")


class SmilePoint(BaseModel):
    strike: float
    log_moneyness: float = Field(description="ln(strike / forward)")
    iv: float
    side: Literal["put", "call"] = Field(description="the out-of-the-money side the IV comes from")


class ChainRow(BaseModel):
    strike: float
    call_bid: float
    call_ask: float
    call_iv: float | None
    call_delta: float | None = Field(description="forward delta, N(d1)")
    call_open_interest: int
    call_volume: int
    call_usable: bool
    put_bid: float
    put_ask: float
    put_iv: float | None
    put_delta: float | None = Field(description="forward delta, N(d1) − 1")
    put_open_interest: int
    put_volume: int
    put_usable: bool


class OpenInterestPoint(BaseModel):
    strike: float
    call: int
    put: int


class TopContract(BaseModel):
    strike: float
    side: Literal["call", "put"]
    open_interest: int


class StrikeExposure(BaseModel):
    """One strike's net gamma and delta exposure (calls and puts together),
    in whole dollars per 1% move."""

    strike: float
    gex: float = Field(description="call gamma minus put gamma exposure (dealer assumption)")
    dex: float


class Positioning(BaseModel):
    """Where one expiry's open interest sits (options_positioning), in
    dollars per 1% move of the stock. Gamma exposure assumes dealers hold
    the other side of customers' calls and puts in the common way
    (``assumption``); delta exposure is the options' own delta."""

    call_open_interest: int
    put_open_interest: int
    put_call: float | None
    top: list[TopContract] = Field(description="the contracts with the most open interest, most first")
    max_pain: float | None = Field(description="the settle among the strikes that pays holders least")
    exposure: list[StrikeExposure] = Field(description="by strike, the strikes the open interest chart shows")
    call_gex: float
    put_gex: float
    net_gex: float
    call_dex: float
    put_dex: float
    net_dex: float
    call_wall: float | None = Field(description="the strike above the price with the most calls open")
    put_wall: float | None = Field(description="the strike below the price with the most puts open")
    gamma_flip: float | None = Field(description="the price nearest the spot where net gamma exposure changes sign")
    assumption: str


class ExpiryChain(BaseModel):
    """One expiry's smile, near-the-money chain and open interest by strike."""

    expiry: date
    days: float
    forward: float
    atm_iv: float | None
    smile: list[SmilePoint]
    rows: list[ChainRow]
    open_interest: list[OpenInterestPoint]
    positioning: Positioning | None = None


class PastMove(BaseModel):
    announced: date
    timing: Timing
    move: float = Field(description="log return across the reaction, signed")
    spans_extra_day: bool = Field(
        default=False, description="timing unknown: measured from the session before to the session after"
    )


class EarningsBlock(BaseModel):
    next_date: date | None
    next_timing: Timing | None
    estimated: bool = Field(description="Yahoo marks the date as an estimate")
    reaction_date: date | None = Field(description="the first session that trades on the report")
    implied_move: float | None = Field(
        description="the expected absolute move the options price for the report, √(2/π)·σ, a fraction"
    )
    implied_move_usd: float | None
    event_sigma: float | None = Field(description="one standard deviation of the report's log move")
    base_vol: float | None = Field(description="annualized volatility on the other sessions, with the report taken out")
    method: Literal["before_and_after", "two_after"] | None
    refused: str | None = Field(description="why there's no implied move, when there isn't")
    expiries: list[date] = Field(description="the expiries the implied move comes from")
    past: list[PastMove]
    past_mean_abs: float | None


class IvHistoryPoint(BaseModel):
    date: date
    iv30: float


class OpenInterestTotal(BaseModel):
    """One session's open interest summed over every listed expiry
    (``option_oi_totals``); ``expiries`` of ``listed`` were read."""

    date: date
    call: int
    put: int
    call_volume: int = Field(description="contracts traded that session, every listed expiry")
    put_volume: int
    expiries: int
    listed: int


class StockStats(BaseModel):
    """The underlying's day and year, from the quote Yahoo sends with the
    option chain: no call of its own. The day is the quote's session."""

    open: float | None = None
    day_low: float | None = None
    day_high: float | None = None
    volume: int | None = Field(default=None, description="shares traded in the quote's session")
    average_volume: int | None = Field(default=None, description="Yahoo's three-month average daily volume")
    year_low: float | None = Field(default=None, description="Yahoo's 52-week low, intraday")
    year_high: float | None = None
    dividend_yield: float | None = Field(default=None, description="trailing annual, a fraction")


class ExpiryOpenInterest(BaseModel):
    """One expiry's open interest by strike near the price, from the
    nightly whole-chain read (``option_oi_strikes``)."""

    expiry: date
    days: int = Field(description="calendar days from the session to the expiry, as a DTE counts them")
    call_open_interest: int = Field(description="over every strike listed, not only the ones below")
    put_open_interest: int
    max_pain: float | None = Field(description="from every strike listed")
    strikes: list[float] = Field(description="the strikes within the band with anything open, ascending")
    calls: list[int] = Field(description="call open interest at each strike, in step with strikes")
    puts: list[int] = Field(description="put open interest at each strike, in step with strikes")

    @model_validator(mode="after")
    def _in_step(self) -> ExpiryOpenInterest:
        # The page pairs each strike with the counts at the same place: out
        # of step, every wall would land on the wrong price.
        if not len(self.strikes) == len(self.calls) == len(self.puts):
            raise ValueError("strikes, calls and puts must line up")
        return self


class OpenInterestByStrike(BaseModel):
    """One session's open interest by strike for each expiry read: what
    the walls page adds up over a window of expiries."""

    symbol: str
    trade_date: date = Field(description="the session the open interest stands at")
    as_of: datetime
    spot: float = Field(description="the price the strikes were kept around: the session's close")
    band: float = Field(description="strikes within this share of the price are kept, e.g. 0.3")
    expiries: list[ExpiryOpenInterest] = Field(description="nearest first")
    sessions: list[date] = Field(description="the sessions stored for the symbol, newest first")


class IvHistory(BaseModel):
    """The daily snapshots (ADR 0008). Percentile from 63 sessions, rank
    from 126; both rank today's live IV30 against the stored ones."""

    points: list[IvHistoryPoint]
    sessions: int
    since: date | None
    percentile: float | None = Field(description="share of stored IV30s at or below today's, 0–100")
    rank: float | None = Field(description="(today − low) / (high − low) over the stored IV30s, 0–100")


class OptionsReport(BaseModel):
    symbol: str
    name: str | None = None
    status: Literal["ok", "no_options", "no_usable_quotes"]
    spot: float | None
    stock: StockStats | None = Field(default=None, description="the underlying's day and year; none when Yahoo's quote had neither")
    previous_close: float | None = Field(
        default=None,
        description="the close of the session before the quote's: the day's change is spot against it",
    )
    quoted_at: datetime = Field(description="when the quotes were made: 15 minutes ago in a session, else the last close")
    # No default: the report is built fresh (never read back from storage),
    # so a build path that forgot it should fail, not say "delayed".
    at_close: bool = Field(description="the quotes are the last close's, not a delayed print from a session")
    rate: float
    rate_assumed: bool
    iv30: float | None
    iv30_extrapolated: bool
    iv90: float | None
    skew25: float | None
    rv20: float | None
    rv60: float | None
    put_call_open_interest: float | None = Field(description="put ÷ call open interest over the expiries read")
    put_call_volume: float | None
    expiries: list[ExpirySummary]
    listed_expiries: list[date]
    chain: ExpiryChain | None = Field(description="the expiry nearest 30 days; others at /chain/{expiry}")
    earnings: EarningsBlock | None
    history: IvHistory
    open_interest_history: list[OpenInterestTotal] = Field(
        default_factory=list,
        description="whole-chain open interest by session, oldest first; only for OPTIONS_FULL_CHAIN_SYMBOLS",
    )
    claims: list[Claim]
    generated_at: datetime


class OptionsRead(BaseModel):
    """The cited read of one options report (ADR 0008, PR5). Each point's
    ``claim_refs`` index into ``claims`` (section "Options"): the report's
    claims as they stood when the read was written, so the chips match
    the prose even after the page's report moves on."""

    symbol: str
    quoted_at: datetime
    at_close: bool
    headline: str
    points: list[ThesisPoint]
    claims: list[Claim]
    generated_at: datetime


class OptionsReadDraft(BaseModel):
    """LLM output for the read; loose on purpose, trimmed in code."""

    headline: str = Field(description="One sentence: the main thing the option prices say.")
    points: list[ThesisDraftPoint] = Field(default_factory=list)


class MacroEventMove(BaseModel):
    """One scheduled day of CPI, the jobs report or an FOMC decision, and the
    move the options price over it (ADR 0008, amended 2026-12-23)."""

    day: date = Field(description="the event's session; each reacts the same day")
    kinds: list[Literal["cpi", "jobs", "fomc"]]
    label: str
    implied_move: float | None = Field(description="the expected absolute move over the event, √(2/π)·σ, a fraction")
    event_sigma: float | None = Field(description="one standard deviation of the event's log move")
    base_vol: float | None = Field(description="annualized volatility on the other sessions, events taken out")
    method: Literal["before_and_after", "two_after"] | None
    refused: str | None = Field(description="why there's no implied move, when there isn't")
    expiries: list[date] = Field(description="the expiries the move comes from")


class MacroMoves(BaseModel):
    """The macro calendar's events in the next 60 days and what the options
    price over each, from the expiries around them (``options_macro``)."""

    symbol: str
    quoted_at: datetime
    spot: float | None
    events: list[MacroEventMove]
    calendar_through: date = Field(description="the last day the calendar is complete through; none after it are known")
    unavailable: str | None = Field(default=None, description="why no event has a move, when Yahoo's expiries couldn't be read")

