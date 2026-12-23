"""
The nightly run's whole-chain read (ADR 0008, amended 2026-12-23).

For each ``OPTIONS_FULL_CHAIN_SYMBOLS`` ticker, ``options_snapshots`` reads
every listed expiry (one Yahoo call each) after the day's snapshots and
stores two rows from that one read: the open interest and volume summed
over the chain (``option_oi_totals``), and each expiry's open interest by
strike near the price (``option_oi_strikes``, the walls page). Kept apart
from the run so each module holds one job.
"""
from __future__ import annotations

import time
from datetime import date, datetime
from typing import Any, NamedTuple

from app.core.observability import log_external_call
from app.services import options_chain, options_positioning

TOTALS_HISTORY = "5d"  # fetch_chain reads daily closes too; the totals need none
# Strikes stored around the price for the walls page, which shows a
# narrower window: SPY's 29 expiries are about 50 KB of JSON a session.
STRIKE_BAND = 0.3


class ChainRows(NamedTuple):
    """One full-chain read's rows: the totals, and each expiry's open
    interest by strike (None with no price to band the strikes by)."""

    totals: dict[str, Any]
    strikes: dict[str, Any] | None


def _by_strike(chain: options_chain.ExpiryQuotes, spot: float) -> dict[str, Any]:
    """One expiry for the walls page: its whole-chain call and put open
    interest and max pain, and the strikes within ``STRIKE_BAND`` of
    ``spot`` with anything open, each side's open interest in step."""
    calls, puts = options_positioning.open_interest_by_strike(chain)
    strikes = sorted(
        k for k in calls.keys() | puts.keys()
        if abs(k / spot - 1) <= STRIKE_BAND and (calls.get(k, 0) or puts.get(k, 0))
    )
    return {
        "call_open_interest": sum(calls.values()),
        "put_open_interest": sum(puts.values()),
        "max_pain": options_positioning.max_pain(chain),
        "strikes": strikes,
        "calls": [calls.get(k, 0) for k in strikes],
        "puts": [puts.get(k, 0) for k in strikes],
    }


def chain_totals_one(symbol: str, session_date: date, quoted_at: datetime) -> tuple[str, ChainRows | None]:
    """(status, rows) of ``symbol``'s whole chain: the open interest and
    volume summed over every listed expiry, adjusted contracts included,
    and each expiry's open interest by strike near the price. An expiry
    counts as read only with both sides quoted: "partial" (with the rows)
    when one listed wasn't, "unread" (no rows) when none was. The strikes
    leave out an expiry that closed with the session, and there's no
    strikes row without a price or with nothing after the session. Blocking."""
    cpu_started = time.thread_time()
    with log_external_call("yfinance.options", {"symbol": symbol, "purpose": "chain_totals"}) as call:
        fetched = options_chain.fetch_chain(
            symbol, lambda listed, _quote: list(listed), history_period=TOTALS_HISTORY
        )
        call.record_output({
            "expiries": len(fetched.chains) if fetched else 0,
            "listed": len(fetched.expiries) if fetched else 0,
            "cpu_ms": round((time.thread_time() - cpu_started) * 1000, 1),
        })
    if fetched is None or not fetched.expiries:
        return "no_options", None
    chains = [c for c in fetched.chains.values() if c.calls and c.puts]
    if not chains:
        return "unread", None
    totals = {
        "symbol": symbol,
        "trade_date": session_date,
        "as_of": quoted_at,
        "call_open_interest": sum(q.open_interest for c in chains for q in c.calls),
        "put_open_interest": sum(q.open_interest for c in chains for q in c.puts),
        "call_volume": sum(q.volume for c in chains for q in c.calls),
        "put_volume": sum(q.volume for c in chains for q in c.puts),
        "expiries": len(chains),
        "listed": len(fetched.expiries),
    }
    spot = fetched.spot
    open_after = sorted((c for c in chains if c.expiry > session_date), key=lambda c: c.expiry)
    # No price to band the strikes by, or nothing left open after the
    # session: no strikes row, rather than one served as a session with no
    # expiries (#186's review).
    strikes = None if spot <= 0 or not open_after else {
        "symbol": symbol,
        "trade_date": session_date,
        "as_of": quoted_at,
        "spot": spot,
        "band": STRIKE_BAND,
        "expiries": {c.expiry.isoformat(): _by_strike(c, spot) for c in open_after},
    }
    return ("partial" if len(chains) < len(fetched.expiries) else "ok"), ChainRows(totals, strikes)
