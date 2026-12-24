"""Positioning for one expiry: open interest, max pain, gamma and delta
exposure, the walls and the gamma flip, on chains small enough to check
by hand."""
from __future__ import annotations

import math
from datetime import date

import pytest

from app.services import options_math as om
from app.services import options_positioning as op
from app.services.options_chain import ExpiryQuotes, Quote
from app.services.options_metrics import Smile

EXPIRY = date(2026, 12, 18)


def q(strike: float, oi: int) -> Quote:
    return Quote(strike=strike, bid=1.0, ask=1.1, volume=0, open_interest=oi, regular=True)


def chain(calls: dict[float, int], puts: dict[float, int]) -> ExpiryQuotes:
    return ExpiryQuotes(
        expiry=EXPIRY,
        calls=tuple(q(k, oi) for k, oi in sorted(calls.items())),
        puts=tuple(q(k, oi) for k, oi in sorted(puts.items())),
    )


def smile(forward: float = 100.0, vol: float = 0.2, years: float = 0.25, strikes=(90.0, 100.0, 110.0)) -> Smile:
    return Smile(
        expiry=EXPIRY, years=years, forward=forward, forward_from_parity=True, discount=1.0,
        atm_vol=vol, points=tuple((k, vol) for k in strikes), quotes=(),
    )


def test_gamma_is_the_slope_of_delta() -> None:
    f, k, t, v, h = 100.0, 105.0, 0.25, 0.3, 1e-3
    slope = (om.delta76(f + h, k, t, v) - om.delta76(f - h, k, t, v)) / (2 * h)
    assert om.gamma76(f, k, t, v) == pytest.approx(slope, rel=1e-6)
    # At the money: N(d1) with d1 = σ√T/2.
    assert om.delta76(100.0, 100.0, 0.25, 0.2) == pytest.approx(om.norm_cdf(0.05))


def test_max_pain_is_the_settle_that_pays_holders_least() -> None:
    # Settle 90: puts at 100 pay 10 × 10 = 100. Settle 100: nothing. Settle 110: calls at 100 pay 100.
    c = chain(calls={100.0: 10, 110.0: 50}, puts={90.0: 40, 100.0: 10})
    assert op.max_pain(c) == 100.0
    assert op.max_pain(chain({}, {})) is None
    assert op.max_pain(chain({100.0: 0}, {100.0: 0})) is None


def test_max_pain_in_one_pass_matches_every_settle_tried() -> None:
    """The running sums against the plain definition, on an uneven chain."""
    calls = {80.0: 5, 95.0: 120, 100.0: 40, 102.5: 300, 120.0: 75, 150.0: 9}
    puts = {60.0: 30, 85.0: 200, 95.0: 60, 100.0: 15, 110.0: 5}
    strikes = sorted(calls.keys() | puts.keys())

    def payout(settle: float) -> float:
        return sum(oi * max(settle - k, 0) for k, oi in calls.items()) + sum(oi * max(k - settle, 0) for k, oi in puts.items())

    assert op.max_pain(chain(calls, puts)) == min(strikes, key=payout)


def test_the_headline_figures_agree_with_the_full_positioning() -> None:
    c = chain(calls={100.0: 300, 105.0: 900, 110.0: 200}, puts={90.0: 200, 95.0: 800, 100.0: 100})
    full = op.positioning(c, smile(), spot=100.0)
    pain, net, delta = op.headline(c, smile())
    assert pain == full.max_pain
    assert net == pytest.approx(full.net_gex, rel=1e-9)
    assert delta == pytest.approx(full.net_dex, rel=1e-9)


def test_the_headline_of_an_expiry_with_no_open_interest_is_empty() -> None:
    assert op.headline(chain({100.0: 0}, {100.0: 0}), smile()) == (None, None, None)


def test_gamma_exposure_at_the_money_matches_its_closed_form() -> None:
    # F = S = 100, σ√T = 0.1, d1 = 0.05: Γ·F² per contract-share = φ(0.05) / 0.1 × 100.
    p = op.positioning(chain({100.0: 1000}, {}), smile(), spot=100.0)
    expected = om.norm_pdf(0.05) / 0.1 * 100 * 1000
    assert p.net_gex == pytest.approx(expected, rel=1e-9)
    assert p.call_gex == pytest.approx(expected, rel=1e-9)
    assert p.put_gex == 0
    # Delta exposure: N(d1)·F per share, ×1000 contracts... per 1% move: N(d1)·F·OI.
    assert p.net_dex == pytest.approx(om.norm_cdf(0.05) * 100 * 1000, rel=1e-9)


def test_puts_count_against_gamma_and_carry_negative_delta() -> None:
    p = op.positioning(chain({}, {100.0: 1000}), smile(), spot=100.0)
    assert p.net_gex < 0 and p.put_gex == p.net_gex
    assert p.net_dex == pytest.approx((om.norm_cdf(0.05) - 1) * 100 * 1000, rel=1e-9)


def test_walls_and_totals() -> None:
    c = chain(calls={100.0: 300, 105.0: 900, 110.0: 200}, puts={90.0: 200, 95.0: 800, 100.0: 100})
    p = op.positioning(c, smile(), spot=100.0)
    assert (p.call_open_interest, p.put_open_interest) == (1400, 1100)
    assert p.put_call == pytest.approx(1100 / 1400)
    assert p.call_wall == 105.0
    assert p.put_wall == 95.0
    assert [(t.strike, t.side, t.open_interest) for t in p.top[:3]] == [(105.0, "call", 900), (95.0, "put", 800), (100.0, "call", 300)]


def test_the_walls_are_a_ceiling_above_the_price_and_a_floor_below_it() -> None:
    # The most calls sit below the price and the most puts above it, where
    # their gamma is largest too: neither counts. The ceiling is the strike
    # above the price with the most calls, the floor the one below it with
    # the most puts, however far out (the walls page's definition).
    c = chain(calls={95.0: 5000, 105.0: 300, 150.0: 900}, puts={105.0: 5000, 95.0: 300, 60.0: 900})
    p = op.positioning(c, smile(), spot=100.0)
    assert (p.call_wall, p.put_wall) == (150.0, 60.0)


def test_a_tie_between_walls_goes_to_the_strike_nearer_the_price() -> None:
    c = chain(calls={115.0: 500, 105.0: 500}, puts={85.0: 500, 95.0: 500})
    p = op.positioning(c, smile(), spot=100.0)
    assert (p.call_wall, p.put_wall) == (105.0, 95.0)


@pytest.mark.parametrize("spot", [100.0, 0.0, -1.0])
def test_a_strike_at_the_price_is_neither_wall(spot: float) -> None:
    # Nothing above for calls, nothing below for puts, and no price at all.
    p = op.positioning(chain(calls={100.0: 900, 90.0: 50}, puts={100.0: 900, 110.0: 50}), smile(), spot=spot)
    assert (p.call_wall, p.put_wall) == (None, None)


def test_the_gamma_flip_sits_between_put_and_call_open_interest() -> None:
    # Puts at 95 and calls at 105, equal size: net gamma is negative below
    # 100 and positive above, crossing near 100.
    p = op.positioning(chain({105.0: 1000}, {95.0: 1000}), smile(strikes=(80.0, 100.0, 120.0)), spot=100.0)
    assert p.gamma_flip is not None
    assert 98.0 < p.gamma_flip < 102.0


def test_no_flip_when_gamma_never_changes_sign() -> None:
    p = op.positioning(chain({100.0: 500, 110.0: 500}, {}), smile(), spot=100.0)
    assert p.gamma_flip is None


def test_no_flip_when_calls_and_puts_match_at_every_strike() -> None:
    p = op.positioning(chain({95.0: 700, 105.0: 300}, {95.0: 700, 105.0: 300}), smile(), spot=100.0)
    assert p.net_gex == pytest.approx(0.0, abs=1e-6)
    assert p.gamma_flip is None


def test_strikes_beyond_the_smile_take_its_nearest_iv() -> None:
    c = chain(calls={150.0: 1000}, puts={60.0: 1000})
    p = op.positioning(c, smile(), spot=100.0)  # the smile spans 90 to 110 only
    assert math.isfinite(p.net_gex)
    assert {e.strike for e in p.exposure} == {60.0, 150.0}


def test_an_expiry_with_no_open_interest() -> None:
    p = op.positioning(chain({100.0: 0}, {100.0: 0}), smile(), spot=100.0)
    assert (p.call_open_interest, p.put_open_interest, p.put_call) == (0, 0, None)
    assert (p.max_pain, p.call_wall, p.put_wall, p.gamma_flip) == (None, None, None, None)
    assert p.net_gex == 0 and p.top == [] and p.exposure == []


def test_exposure_rows_are_limited_to_the_strikes_shown() -> None:
    c = chain(calls={100.0: 10, 105.0: 10, 150.0: 10}, puts={})
    p = op.positioning(c, smile(), spot=100.0, shown={100.0, 105.0})
    assert [e.strike for e in p.exposure] == [100.0, 105.0]
    # Totals and nets still count every strike.
    assert p.call_open_interest == 30


def test_the_assumption_is_stated_for_gamma_and_delta_is_the_options_own() -> None:
    p = op.positioning(chain({100.0: 10}, {}), smile(), spot=100.0)
    assert "dealer" in p.assumption.lower()
    assert "delta exposure is the open options' own delta" in p.assumption.lower()


# ── across expiries (the owner's whole chain, live) ──────────────────────


def _other(calls: dict[float, int], puts: dict[float, int]) -> tuple[ExpiryQuotes, Smile]:
    later = date(2027, 1, 15)
    c = ExpiryQuotes(expiry=later, calls=tuple(q(k, oi) for k, oi in sorted(calls.items())),
                     puts=tuple(q(k, oi) for k, oi in sorted(puts.items())))
    s = Smile(expiry=later, years=0.33, forward=100.5, forward_from_parity=True, discount=1.0, atm_vol=0.25,
              points=((90.0, 0.25), (100.0, 0.25), (110.0, 0.25)), quotes=())
    return c, s


def test_across_expiries_adds_each_expiry_s_figures() -> None:
    first = (chain({100.0: 300, 105.0: 900}, {95.0: 800}), smile())
    second = _other({105.0: 100, 110.0: 400}, {95.0: 200, 90.0: 50})
    whole = op.across([first, second], spot=100.0)
    parts = [op.positioning(c, s, spot=100.0) for c, s in (first, second)]
    assert whole.call_open_interest == 300 + 900 + 100 + 400
    assert whole.put_open_interest == 800 + 200 + 50
    assert whole.net_gex == pytest.approx(sum(p.net_gex for p in parts), rel=1e-9)
    assert whole.call_gex == pytest.approx(sum(p.call_gex for p in parts), rel=1e-9)
    assert whole.net_dex == pytest.approx(sum(p.net_dex for p in parts), rel=1e-9)
    by_strike = {r.strike: r.gex for r in whole.exposure}
    assert by_strike[105.0] == pytest.approx(
        sum({r.strike: r.gex for r in p.exposure}.get(105.0, 0) for p in parts), abs=1)
    assert [(t.strike, t.side, t.open_interest) for t in whole.top[:2]] == [(95.0, "put", 1000), (105.0, "call", 1000)]  # a tie goes by strike
    assert whole.call_wall == 105.0 and whole.put_wall == 95.0
    assert whole.max_pain is None  # a settle price is one expiry's idea, not the chain's


def test_across_expiries_the_walls_add_up_open_interest_by_strike() -> None:
    # 105 has the most calls in either expiry alone, 110 once they're added;
    # likewise 95 and 90 for the puts.
    first = (chain({105.0: 600, 110.0: 500}, {95.0: 600, 90.0: 500}), smile())
    second = _other({110.0: 200}, {90.0: 200})
    whole = op.across([first, second], spot=100.0)
    assert (whole.call_wall, whole.put_wall) == (110.0, 90.0)


def test_across_expiries_finds_the_flip_of_the_chain_s_net_gamma() -> None:
    whole = op.across([(chain({105.0: 1000}, {95.0: 1000}), smile(strikes=(80.0, 100.0, 120.0)))], spot=100.0)
    alone = op.positioning(chain({105.0: 1000}, {95.0: 1000}), smile(strikes=(80.0, 100.0, 120.0)), spot=100.0)
    assert whole.gamma_flip == pytest.approx(alone.gamma_flip)


def test_across_expiries_limits_the_rows_to_the_strikes_shown() -> None:
    whole = op.across([(chain({100.0: 1, 105.0: 1, 120.0: 1}, {80.0: 1}), smile())], spot=100.0, shown=[100.0, 105.0])
    assert [r.strike for r in whole.exposure] == [100.0, 105.0]


def test_across_no_expiries_is_empty() -> None:
    whole = op.across([], spot=100.0)
    assert (whole.call_open_interest, whole.put_open_interest, whole.net_gex) == (0, 0, 0)
    assert whole.call_wall is None and whole.gamma_flip is None and whole.put_call is None
