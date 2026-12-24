"""The options page's figures (ADR 0008), from chains priced with known
vols (the metrics tests' builders)."""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta
from typing import Any

import pytest

from app.schemas.options import PastMove
from app.services import market_calendar as mc
from app.services import options_analysis as oa
from app.services import options_metrics as metrics
from app.services.earnings_calendar import Announcement, Schedule
from app.services.options_chain import ExpiryQuotes, Quote
from app.services.options_earnings import EventMove
from tests.test_options_metrics import (
    DIVIDEND,
    EXP_20,
    EXP_48,
    QUOTED_AT,
    RATE,
    SPOT,
    _chain,
    _flat,
)

TODAY = QUOTED_AT.date()


def _smile(chain: ExpiryQuotes) -> metrics.Smile:
    s = metrics.smile(chain, SPOT, QUOTED_AT, RATE, DIVIDEND)
    assert s is not None
    return s


def test_report_expiries_aim_at_the_targets_and_include_the_snapshots() -> None:
    """The snapshot's expiries (around 30 and 90 days: 28, 35, 63, 91) are
    read too, so today's IV30 is the stored history's IV30."""
    listed = tuple(TODAY + timedelta(days=d) for d in (3, 5, 7, 10, 14, 17, 21, 28, 35, 42, 49, 63, 91, 182, 364, 728))
    picked = oa.report_expiries(listed, QUOTED_AT, None)
    assert [(d - TODAY).days for d in picked] == [3, 7, 14, 28, 35, 42, 63, 91, 182, 364]


def test_report_expiries_also_bracket_the_report() -> None:
    listed = tuple(TODAY + timedelta(days=d) for d in (3, 5, 7, 10, 14, 17, 21, 28, 35, 42, 49, 63, 91, 182, 364))
    reaction = TODAY + timedelta(days=17)
    picked = oa.report_expiries(listed, QUOTED_AT, (reaction, reaction))
    assert [(d - TODAY).days for d in picked] == [3, 7, 10, 14, 17, 21, 28, 35, 42, 63, 91, 182, 364]


def test_an_expiry_summary_has_the_one_sigma_range_and_the_straddle() -> None:
    chain = _chain(EXP_20, _flat(0.25))
    s = _smile(chain)
    summary = oa.expiry_summary(chain, s, None, QUOTED_AT)
    spread = 0.25 * math.sqrt(s.years)
    assert summary.expected_move == pytest.approx(spread, abs=1e-6)
    assert summary.low == pytest.approx(s.forward * math.exp(-spread), rel=1e-6)
    assert summary.high == pytest.approx(s.forward * math.exp(spread), rel=1e-6)
    assert summary.straddle_strike == 100.0
    call = next(q for q in chain.calls if q.strike == 100.0)
    put = next(q for q in chain.puts if q.strike == 100.0)
    assert summary.straddle == pytest.approx(call.mid + put.mid)
    assert summary.days == pytest.approx(20.0)
    assert summary.sessions == 13  # 16-20 Nov, 23-25 and 27 Nov (Thanksgiving off), 30 Nov-3 Dec
    assert summary.includes_earnings is False


def test_an_expiry_after_the_reaction_includes_the_report() -> None:
    chain = _chain(EXP_20, _flat(0.25))
    reaction = EXP_20 - timedelta(days=2)
    assert oa.expiry_summary(chain, _smile(chain), (reaction, reaction), QUOTED_AT).includes_earnings is True


def test_the_default_expiry_is_the_one_nearest_30_days_at_least_a_week_out() -> None:
    near = TODAY + timedelta(days=3)
    smiles = [_smile(_chain(d, _flat(0.25))) for d in (near, EXP_20, EXP_48)]
    assert oa.default_smile(smiles).expiry == EXP_20  # type: ignore[union-attr]
    assert oa.default_smile([]) is None


def test_the_chain_table_near_the_money() -> None:
    chain = _chain(EXP_20, _flat(0.25))
    s = _smile(chain)
    table = oa.expiry_chain(chain, s)
    strikes = [r.strike for r in table.rows]
    assert strikes == sorted(strikes) and len(strikes) <= oa.MAX_ROWS
    reach = metrics.MONEYNESS_SIGMAS * s.atm_vol * math.sqrt(s.years)
    assert all(abs(math.log(k / s.forward)) <= reach + 1e-12 for k in strikes)
    for row in table.rows:
        assert row.call_delta is not None and 0 < row.call_delta < 1
        assert row.put_delta == pytest.approx(row.call_delta - 1)
        assert row.call_iv == pytest.approx(0.25, abs=1e-4)
    assert {p.side for p in table.smile if p.strike < s.forward} == {"put"}
    assert {p.side for p in table.smile if p.strike >= s.forward} == {"call"}
    assert table.open_interest and all(p.call == 100 and p.put == 100 for p in table.open_interest)


def test_the_chain_carries_its_positioning_for_the_strikes_shown() -> None:
    chain = _chain(EXP_20, _flat(0.25))
    table = oa.expiry_chain(chain, _smile(chain), SPOT)
    p = table.positioning
    assert p is not None
    assert [e.strike for e in p.exposure] == [pt.strike for pt in table.open_interest]
    assert p.max_pain is not None and p.top
    assert all(float(e.gex).is_integer() for e in p.exposure)  # whole dollars


def test_a_summary_carries_max_pain_and_net_gamma_and_delta() -> None:
    chain = _chain(EXP_20, _flat(0.25))
    s = _smile(chain)
    summary = oa.expiry_summary(chain, s, None, QUOTED_AT)
    full = oa.expiry_chain(chain, s, SPOT).positioning
    assert full is not None
    assert summary.max_pain == full.max_pain
    assert summary.net_gex == pytest.approx(full.net_gex, rel=1e-9)
    # The key stats' every-expiry table (the front-door plan's step 4).
    assert summary.net_dex == pytest.approx(full.net_dex, rel=1e-9)


def test_positioning_stays_small_on_the_wire() -> None:
    """A wide chain (400 strikes, 281 on the open interest chart, about 21
    KB already): positioning adds one compact row per strike shown."""
    strikes = [40 + 0.5 * i for i in range(400)]
    chain = _chain(EXP_48, _flat(0.6), strikes)
    p = oa.expiry_chain(chain, _smile(chain), SPOT).positioning
    assert p is not None and len(p.exposure) > 250
    assert len(p.model_dump_json()) < 14_000


def test_put_call_ratios_over_the_expiries_read() -> None:
    q = lambda oi, vol: Quote(100.0, 1.0, 1.1, vol, oi, True)  # noqa: E731
    chains = [ExpiryQuotes(EXP_20, (q(100, 10),), (q(200, 30),)), ExpiryQuotes(EXP_48, (q(100, 10),), (q(200, 30),))]
    assert oa.put_call_ratios(chains) == (pytest.approx(2.0), pytest.approx(3.0))
    assert oa.put_call_ratios([ExpiryQuotes(EXP_20, (q(0, 0),), (q(5, 5),))]) == (None, None)


def _history(n: int) -> list[tuple[date, float]]:
    return [(date(2026, 1, 1) + timedelta(days=i), 0.10 + 0.001 * i) for i in range(n)]


@pytest.mark.parametrize(("n", "has_percentile", "has_rank"), [(62, False, False), (63, True, False), (125, True, False), (126, True, True)])
def test_percentile_from_63_sessions_and_rank_from_126(n: int, has_percentile: bool, has_rank: bool) -> None:
    history = oa.iv_history(_history(n), 0.15)
    assert history.sessions == n and history.since == date(2026, 1, 1)
    assert (history.percentile is not None) is has_percentile
    assert (history.rank is not None) is has_rank


def test_percentile_and_rank_place_todays_iv30_among_the_stored_ones() -> None:
    points = _history(200)  # 0.100 .. 0.299
    history = oa.iv_history(points, 0.20)
    assert history.percentile == pytest.approx(100 * 101 / 200)  # 0.100..0.200 at or below
    assert history.rank == pytest.approx(100 * (0.20 - 0.10) / (0.299 - 0.10))
    assert oa.iv_history(points, None).percentile is None


def test_claims_carry_units_and_skip_what_is_missing() -> None:
    at = datetime(2026, 11, 15, tzinfo=mc.ET)
    found = oa.claims(
        iv30=0.25, iv90=None, rv20=0.20, rv60=None, skew25=0.05, default=None, put_call_oi=1.5,
        earnings=None, history=oa.iv_history([], 0.25), at=at,
    )
    by_name = {c.description: c for c in found}
    assert by_name["Implied volatility, 30 days (IV30)"].unit == "fraction"
    gap = by_name["IV30 above realized volatility (20 sessions): options price more movement than the stock has shown"]
    assert gap.value == pytest.approx(0.05) and gap.unit == "percentage_points"
    assert by_name["25-delta skew, expiry nearest 30 days: puts carry higher IV than calls"].unit == "percentage_points"
    assert by_name["Put/call open interest, expiries read: more puts open than calls"].unit == "ratio"
    assert not any("90 days" in d or "IV90" in d for d in by_name)
    assert all(c.source.tool == "computed.options" for c in found)


def _earnings(implied: float | None, past_moves: list[float], refused: str | None = None) -> Any:
    nxt = Announcement(datetime(2026, 11, 17, 16, tzinfo=mc.ET), "after_close", False)
    event = EventMove(None, implied, None, "two_after", refused, (date(2026, 11, 18), date(2026, 11, 27)))
    past = [PastMove(announced=date(2026, 8, 26), timing="after_close", move=m) for m in past_moves]
    return oa.earnings_block(Schedule(nxt, ()), event, past, 160.0, estimated=False)


def _comparisons(**overrides: Any) -> dict[str, Any]:
    args: dict[str, Any] = {
        "iv30": 0.25, "iv90": 0.22, "rv20": 0.20, "rv60": None, "skew25": 0.05, "default": None,
        "put_call_oi": 0.8, "earnings": None, "history": oa.iv_history([], 0.25),
        "at": datetime(2026, 11, 15, tzinfo=mc.ET),
    }
    return {c.description: c for c in oa.claims(**{**args, **overrides})}


def test_comparisons_state_their_direction_in_words() -> None:
    """ADR 0007: code works out which way a comparison goes, so the read
    copies the words instead of reading a sign."""
    by_name = _comparisons(earnings=_earnings(0.06, [0.05, -0.03]))
    term = by_name["IV90 below IV30: the term structure slopes down, longer expiries price less volatility"]
    assert term.value == pytest.approx(-0.03) and term.unit == "percentage_points"
    assert "Put/call open interest, expiries read: more calls open than puts" in by_name
    move = by_name["Implied earnings move above the average absolute move after the last 2 reports"]
    assert move.value == pytest.approx(0.02) and move.unit == "percentage_points"


def test_the_other_directions_and_a_level_term_structure() -> None:
    by_name = _comparisons(iv30=0.18, iv90=0.18, skew25=-0.01, put_call_oi=1.0, earnings=_earnings(0.03, [0.05]))
    assert "IV30 below realized volatility (20 sessions): options price less movement than the stock has shown" in by_name
    assert "IV90 level with IV30: the term structure is flat" in by_name
    assert "25-delta skew, expiry nearest 30 days: calls carry higher IV than puts" in by_name
    assert "Put/call open interest, expiries read: as many puts open as calls" in by_name
    assert "Implied earnings move below the average absolute move after the last report" in by_name


def test_no_put_open_interest_is_more_calls_not_a_tie() -> None:
    assert "Put/call open interest, expiries read: more calls open than puts" in _comparisons(put_call_oi=0.0)


def test_no_earnings_comparison_without_a_priced_move() -> None:
    by_name = _comparisons(earnings=_earnings(None, [0.05]))
    assert not any("average move" in d for d in by_name)


def test_a_refused_earnings_move_is_a_fact_with_its_reason() -> None:
    """KO's live read set the month's one-sigma move against past report
    moves when no earnings move was priced; the reason it isn't priced is
    now a fact the read can quote."""
    refused = _earnings(None, [0.05], refused="the first expiry after the report is 98 days out")
    claim = _comparisons(earnings=refused)["Implied earnings move, report on 2026-11-17: not priced"]
    assert claim.value == "the first expiry after the report is 98 days out" and claim.unit == "string"


def test_the_earnings_block() -> None:
    nxt = Announcement(datetime(2026, 11, 17, 16, tzinfo=mc.ET), "after_close", False)
    past_reports = (Announcement(datetime(2026, 8, 26, 16, tzinfo=mc.ET), "after_close", True),)
    event = EventMove(0.08, 0.0638, 0.4, "two_after", None, (date(2026, 11, 18), date(2026, 11, 27)))
    past = [PastMove(announced=date(2026, 8, 26), timing="after_close", move=-0.06),
            PastMove(announced=date(2026, 5, 20), timing="after_close", move=0.02)]
    block = oa.earnings_block(Schedule(nxt, past_reports), event, past, 160.0, estimated=False)
    assert block is not None
    assert (block.next_date, block.next_timing, block.reaction_date) == (date(2026, 11, 17), "after_close", date(2026, 11, 18))
    assert block.implied_move_usd == pytest.approx(160.0 * 0.0638)
    assert block.past_mean_abs == pytest.approx(0.04)
    assert block.method == "two_after"


def test_a_fund_has_no_earnings_block() -> None:
    event = EventMove(None, None, None, None, "no earnings date", ())
    assert oa.earnings_block(None, event, [], 100.0, estimated=False) is None


def test_a_report_that_has_traded_is_no_longer_upcoming() -> None:
    """Edge-case review: with the schedule cached a day, a report already
    traded kept every later expiry flagged as including it."""
    reaction = (date(2026, 11, 18), date(2026, 11, 18))
    assert oa.upcoming(reaction, datetime(2026, 11, 17, 16, tzinfo=mc.ET)) == reaction
    assert oa.upcoming(reaction, datetime(2026, 11, 18, 10, tzinfo=mc.ET)) is None  # trading on it now
    assert oa.upcoming(reaction, datetime(2026, 11, 20, 16, tzinfo=mc.ET)) is None
    assert oa.upcoming(None, datetime(2026, 11, 17, 16, tzinfo=mc.ET)) is None


def test_one_report_is_singular() -> None:
    by_name = _comparisons(earnings=_earnings(0.03, [0.05]))
    assert "Average absolute move after the last report" in by_name
