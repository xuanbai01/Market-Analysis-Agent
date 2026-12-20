"""The trade journal (tastytrade PR D, ADR 0009): the owner's transactions
read as positions. FIFO per account and contract, the structure each order
opened, how it ended, and the realized P&L, fees in. Pure: built here from
constructed sequences."""
from __future__ import annotations

from datetime import date

import pytest

from app.schemas.owner import OwnerTrade
from app.services import trade_journal as tj


def occ(expiry: str, kind: str, strike: float, root: str = "NVDA") -> str:
    d = date.fromisoformat(expiry)
    return f"{root:<6}{d:%y%m%d}{kind}{round(strike * 1000):08d}"


def t(
    tid: int, day: str, action: str | None, symbol: str | None, qty: float | None, net: float | None, *,
    order: int | None = None, sub: str | None = None, kind: str = "Trade", underlying: str = "NVDA",
    fees: float = 0.0, reverses: int | None = None, account: int = 1, instrument: str | None = None,
) -> OwnerTrade:
    if instrument is None:
        instrument = "Equity" if symbol == underlying else "Equity Option"
    return OwnerTrade(
        id=tid, account=account, executed_at=f"{day}T15:00:00+00:00", date=day, type=kind, sub_type=sub or action,
        action=action, symbol=symbol, underlying=underlying, instrument_type=instrument, quantity=qty,
        net_value=net, fees=fees, order_id=order, reverses_id=reverses,
    )


C175, C180 = occ("2026-12-18", "C", 175), occ("2026-12-18", "C", 180)


def by_id(journal: tj.TradeJournal) -> dict[str, tj.JournalPosition]:
    return {p.id: p for p in journal.positions}


def test_a_vertical_opened_and_closed() -> None:
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 1, 480.0, order=10),
        t(2, "2026-10-01", "Buy to Open", C180, 1, -300.0, order=10),
        t(3, "2026-10-21", "Buy to Close", C175, 1, -200.0, order=11),
        t(4, "2026-10-21", "Sell to Close", C180, 1, 100.0, order=11),
    ])
    (p,) = j.positions
    assert p.structure == "call vertical, credit"
    assert (p.status, p.ended_by) == ("closed", "closed")
    assert p.realized == pytest.approx(80.0)
    assert p.days_held == 20
    assert p.transactions == [1, 2, 3, 4]
    assert j.totals.realized == pytest.approx(80.0) and j.totals.closed == 1 and j.totals.profitable == 1


def test_an_iron_condor_that_expires_keeps_its_credit() -> None:
    legs = [("P", 150, "Buy to Open", -50.0), ("P", 160, "Sell to Open", 150.0), ("C", 190, "Sell to Open", 140.0), ("C", 200, "Buy to Open", -40.0)]
    rows = [t(i, "2026-11-01", action, occ("2026-11-20", k, s), 1, cash, order=20) for i, (k, s, action, cash) in enumerate(legs, start=1)]
    rows += [
        t(10 + i, "2026-11-20", "Sell to Close" if action.startswith("Buy") else "Buy to Close", occ("2026-11-20", k, s), 1, 0.0,
          sub="Expiration", kind="Receive Deliver")
        for i, (k, s, action, _cash) in enumerate(legs, start=1)
    ]
    (p,) = tj.build_journal(rows).positions
    assert p.structure == "iron condor, credit"
    assert (p.status, p.ended_by) == ("closed", "expired")
    assert p.realized == pytest.approx(200.0)


def test_a_put_assigned_its_stock_and_a_call_on_it() -> None:
    p150, c160 = occ("2026-11-20", "P", 150), occ("2026-12-18", "C", 160)
    j = tj.build_journal([
        t(1, "2026-11-01", "Sell to Open", p150, 1, 300.0, order=30),
        t(2, "2026-11-20", "Buy to Close", p150, 1, 0.0, sub="Assignment", kind="Receive Deliver"),
        t(3, "2026-11-20", "Buy to Open", "NVDA", 100, -15000.0, sub="Assignment", kind="Receive Deliver"),
        t(4, "2026-11-23", "Sell to Open", c160, 1, 200.0, order=31),
        t(5, "2026-12-18", "Buy to Close", c160, 1, 0.0, sub="Assignment", kind="Receive Deliver"),
        t(6, "2026-12-18", "Sell to Close", "NVDA", 100, 16000.0, sub="Assignment", kind="Receive Deliver"),
    ])
    put, call = by_id(j)["order-30"], by_id(j)["order-31"]
    (stock,) = (p for p in j.positions if p.structure == "stock")
    assert (put.ended_by, put.realized) == ("assigned", pytest.approx(300.0))
    assert (call.structure, call.ended_by, call.realized) == ("short call", "assigned", pytest.approx(200.0))
    assert stock.origin == "assignment" and stock.origin_position == "order-30"
    assert (stock.ended_by, stock.realized) == ("assigned", pytest.approx(1000.0))
    assert j.totals.realized == pytest.approx(1500.0)


def test_closes_take_the_oldest_lots_first() -> None:
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 2, 400.0, order=1),
        t(2, "2026-10-02", "Sell to Open", C175, 1, 150.0, order=2),
        t(3, "2026-10-03", "Buy to Close", C175, 2, -100.0, order=3),
    ])
    first, second = by_id(j)["order-1"], by_id(j)["order-2"]
    assert (first.status, first.realized) == ("closed", pytest.approx(300.0))
    assert (second.status, second.realized) == ("open", None)
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 2, 400.0, order=1),
        t(3, "2026-10-03", "Buy to Close", C175, 1, -50.0, order=3),
    ])
    (only,) = j.positions
    assert (only.status, only.realized) == ("partly_closed", pytest.approx(150.0))  # half the credit, less the close
    assert only.legs[0].quantity == -2 and only.legs[0].closed == 1


def test_a_close_with_nothing_open_is_listed_not_guessed() -> None:
    j = tj.build_journal([t(1, "2026-10-03", "Buy to Close", C175, 1, -100.0, order=3)])
    assert j.positions == []
    (row,) = j.unmatched
    assert row.id == 1 and "nothing open" in row.reason


def test_a_reversed_trade_and_its_reversal_leave_the_matching() -> None:
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 1, 480.0, order=10),
        t(2, "2026-10-01", "Buy to Close", C175, 1, -480.0, reverses=1),
    ])
    assert j.positions == [] and j.unmatched == []


def test_after_a_split_the_p_and_l_is_not_computed() -> None:
    j = tj.build_journal([
        t(1, "2026-06-01", "Buy to Open", "NVDA", 10, -1000.0, order=1),
        t(2, "2026-06-10", None, "NVDA", 90, None, sub="Forward Split", kind="Receive Deliver"),
        t(3, "2026-07-01", "Sell to Close", "NVDA", 10, 200.0, order=2),
    ])
    (p,) = j.positions
    assert p.realized is None and p.note is not None and "split" in p.note.lower()
    assert [r.reason for r in j.unmatched] == ["not modelled: Forward Split"]


def test_a_close_that_spans_two_positions_splits_its_fees() -> None:
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 1, 200.0, order=1, fees=1.0),
        t(2, "2026-10-02", "Sell to Open", C175, 1, 200.0, order=2, fees=1.0),
        t(3, "2026-10-03", "Buy to Close", C175, 2, -100.0, order=3, fees=2.0),
    ])
    assert [p.fees for p in j.positions] == [pytest.approx(2.0), pytest.approx(2.0)]
    assert j.totals.fees == pytest.approx(4.0)


def test_months_and_underlyings_take_the_close() -> None:
    spy = occ("2026-12-18", "P", 600, root="SPY")
    j = tj.build_journal([
        t(1, "2026-10-20", "Sell to Open", C175, 1, 300.0, order=1),
        t(2, "2026-11-05", "Buy to Close", C175, 1, -100.0, order=2),
        t(3, "2026-11-06", "Buy to Open", spy, 1, -500.0, order=3, underlying="SPY"),
        t(4, "2026-12-01", "Sell to Close", spy, 1, 350.0, order=4, underlying="SPY"),
    ])
    assert [(m.month, m.realized) for m in j.months] == [("2026-11", pytest.approx(200.0)), ("2026-12", pytest.approx(-150.0))]
    assert {u.underlying: u.realized for u in j.underlyings} == {"NVDA": pytest.approx(200.0), "SPY": pytest.approx(-150.0)}
    assert (j.totals.closed, j.totals.profitable) == (2, 1)


def test_a_roll_links_the_two_positions() -> None:
    jan = occ("2027-01-15", "C", 180)
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 1, 300.0, order=1),
        t(2, "2026-12-10", "Buy to Close", C175, 1, -250.0, order=2),
        t(3, "2026-12-10", "Sell to Open", jan, 1, 400.0, order=2),
    ])
    old, new = by_id(j)["order-1"], by_id(j)["order-2"]
    assert old.rolled_to == "order-2" and new.rolled_from == "order-1"
    assert (old.realized, new.status) == (pytest.approx(50.0), "open")


def test_an_option_symbol_that_does_not_parse_is_listed() -> None:
    j = tj.build_journal([t(1, "2026-10-01", "Sell to Open", "NVDA 261218C175", 1, 300.0, order=1)])
    assert j.positions == [] and "not a contract" in j.unmatched[0].reason


def test_money_movements_are_not_positions() -> None:
    j = tj.build_journal([t(1, "2026-10-01", None, None, None, 5000.0, kind="Money Movement", sub="Deposit")])
    assert j.positions == [] and j.unmatched == []


@pytest.mark.parametrize(
    ("legs", "cash", "name"),
    [
        ([("C", "2026-12-18", 175, 1)], -300.0, "long call"),
        ([("P", "2026-12-18", 150, -1)], 200.0, "short put"),
        ([("P", "2026-12-18", 150, 1), ("P", "2026-12-18", 160, -1)], 300.0, "put vertical, credit"),
        ([("C", "2026-12-18", 175, -1), ("C", "2027-01-15", 175, 1)], -100.0, "call calendar"),
        ([("C", "2026-12-18", 175, -1), ("C", "2027-01-15", 180, 1)], -100.0, "call diagonal"),
        ([("C", "2026-12-18", 175, -1), ("P", "2026-12-18", 175, -1)], 900.0, "short straddle"),
        ([("C", "2026-12-18", 190, 1), ("P", "2026-12-18", 150, 1)], -400.0, "long strangle"),
        ([("P", "2026-12-18", 160, 1), ("P", "2026-12-18", 175, -1), ("C", "2026-12-18", 175, -1), ("C", "2026-12-18", 190, 1)], 900.0, "iron butterfly, credit"),
        ([("C", "2026-12-18", 170, 1), ("C", "2026-12-18", 175, -2), ("C", "2026-12-18", 180, 1)], -50.0, "call butterfly"),
        ([("C", "2026-12-18", 170, 1), ("C", "2026-12-18", 175, 1), ("P", "2026-12-18", 150, -1)], -50.0, "custom, 3 legs"),
    ],
)
def test_the_structure_is_named_from_the_legs(legs: list[tuple[str, str, float, int]], cash: float, name: str) -> None:
    rows = [
        t(i, "2026-10-01", "Buy to Open" if q > 0 else "Sell to Open", occ(e, k, s), abs(q), cash if i == 1 else 0.0, order=1)
        for i, (k, e, s, q) in enumerate(legs, start=1)
    ]
    (p,) = tj.build_journal(rows).positions
    assert p.structure == name


def test_stock_and_a_call_sold_in_one_order_is_a_covered_call() -> None:
    (p,) = tj.build_journal([
        t(1, "2026-10-01", "Buy to Open", "NVDA", 100, -15000.0, order=1),
        t(2, "2026-10-01", "Sell to Open", C175, 1, 300.0, order=1),
    ]).positions
    assert p.structure == "covered call"


def test_a_closed_position_without_a_p_and_l_isnt_counted_as_a_loss() -> None:
    """After a split the P&L isn't computed: the position is counted apart,
    not as closed at 0 (#131's AI review)."""
    j = tj.build_journal([
        t(1, "2026-06-01", "Buy to Open", "NVDA", 10, -1000.0, order=1),
        t(2, "2026-06-10", None, "NVDA", 90, None, sub="Forward Split", kind="Receive Deliver"),
        t(3, "2026-07-01", "Sell to Close", "NVDA", 10, 200.0, order=2),
        t(4, "2026-07-02", "Sell to Open", C175, 1, 300.0, order=3),
        t(5, "2026-07-03", "Buy to Close", C175, 1, -100.0, order=4),
    ])
    assert (j.totals.closed, j.totals.profitable, j.totals.unpriced) == (1, 1, 1)
    assert j.totals.realized == pytest.approx(200.0)


def test_the_fees_beside_the_realized_p_and_l_are_the_closed_parts_own() -> None:
    """Fees of a position still open aren't in the figure realized
    (#131's AI review)."""
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 2, 400.0, order=1, fees=2.0),
        t(2, "2026-10-02", "Buy to Close", C175, 1, -50.0, order=2, fees=1.0),
        t(3, "2026-10-03", "Buy to Open", occ("2026-12-18", "P", 150), 1, -300.0, order=3, fees=1.0),
    ])
    assert j.totals.fees == pytest.approx(1.0 + 1.0)  # half the open's fees, all the close's
    assert j.totals.realized == pytest.approx(150.0)


def test_stock_delivered_a_day_later_still_links_to_its_option() -> None:
    p150 = occ("2026-11-20", "P", 150)
    j = tj.build_journal([
        t(1, "2026-11-01", "Sell to Open", p150, 1, 300.0, order=30),
        t(2, "2026-11-20", "Buy to Close", p150, 1, 0.0, sub="Assignment", kind="Receive Deliver"),
        t(3, "2026-11-23", "Buy to Open", "NVDA", 100, -15000.0, sub="Assignment", kind="Receive Deliver"),
    ])
    (stock,) = (p for p in j.positions if p.structure == "stock")
    assert stock.origin_position == "order-30"


def test_a_close_reaches_the_lot_it_closes_wherever_it_is_queued() -> None:
    """Long and short lots of one contract (not something tastytrade nets
    away in every account type): a buy to close finds the short one."""
    j = tj.build_journal([
        t(1, "2026-10-01", "Buy to Open", C175, 1, -300.0, order=1),
        t(2, "2026-10-02", "Sell to Open", C175, 1, 290.0, order=2),
        t(3, "2026-10-03", "Buy to Close", C175, 1, -250.0, order=3),
    ])
    assert j.unmatched == []
    short = next(p for p in j.positions if p.id == "order-2")
    assert (short.status, short.realized) == ("closed", pytest.approx(40.0))


def test_a_close_bigger_than_what_is_open_lists_only_the_rest() -> None:
    """Three closed, two with nothing to close: the two are listed, and say
    so (#131's second AI review)."""
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 3, 900.0, order=1),
        t(2, "2026-10-02", "Buy to Close", C175, 5, -500.0, order=2),
    ])
    (p,) = j.positions
    assert (p.status, p.realized) == ("closed", pytest.approx(600.0))
    (row,) = j.unmatched
    assert row.reason.startswith("2 of 5 had nothing open to close")


def test_an_expiry_without_a_buy_or_sell_still_closes_the_option() -> None:
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 1, 300.0, order=1),
        t(2, "2026-12-18", None, C175, 1, 0.0, sub="Expiration", kind="Receive Deliver"),
    ])
    (p,) = j.positions
    assert (p.status, p.ended_by, p.realized) == ("closed", "expired", pytest.approx(300.0))
    assert j.unmatched == []


def test_the_totals_say_what_partly_closed_positions_add() -> None:
    """The realized figure includes partial closes: the count of partly
    closed positions goes with it (#131's second AI review)."""
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 2, 400.0, order=1),
        t(2, "2026-10-02", "Buy to Close", C175, 1, -50.0, order=2),
    ])
    assert (j.totals.closed, j.totals.partly, j.totals.realized) == (0, 1, pytest.approx(150.0))
    (p,) = j.positions
    assert p.closed_at is None  # not closed yet: only the last close of a part


def test_the_totals_only_hold_what_the_positions_show() -> None:
    """Half sold before a split, half after: the position has no computed
    P&L, so the months and totals hold none of it (#131's third AI review)."""
    j = tj.build_journal([
        t(1, "2026-06-01", "Buy to Open", "NVDA", 10, -1000.0, order=1),
        t(2, "2026-06-05", "Sell to Close", "NVDA", 5, 600.0, order=2),
        t(3, "2026-06-10", None, "NVDA", 45, None, sub="Forward Split", kind="Receive Deliver"),
        t(4, "2026-07-01", "Sell to Close", "NVDA", 5, 120.0, order=3),
    ])
    (p,) = j.positions
    assert p.realized is None
    assert j.months == [] and j.totals.realized == 0.0
    assert (j.totals.closed, j.totals.unpriced) == (0, 1)
    # Its underlying is listed, so a page filtered to it can say what closed.
    (nvda,) = j.underlyings
    assert (nvda.underlying, nvda.realized, nvda.months) == ("NVDA", 0.0, [])
    assert (nvda.totals.closed, nvda.totals.unpriced) == (0, 1)


def test_each_underlying_gets_its_own_totals_and_months() -> None:
    """The page filtered to one underlying shows that underlying's figures,
    built the way the whole journal's are: the realized P&L by the month
    each part closed, and only the closed parts' fees."""
    spy = occ("2026-12-18", "P", 600, root="SPY")
    put150 = occ("2026-12-18", "P", 150)
    j = tj.build_journal([
        # NVDA: a call closed in two parts across two months, and a put closed at a loss.
        t(1, "2026-10-01", "Sell to Open", C175, 2, 400.0, order=1, fees=2.0),
        t(2, "2026-10-20", "Buy to Close", C175, 1, -50.0, order=2, fees=1.0),
        t(3, "2026-11-04", "Buy to Close", C175, 1, -30.0, order=3, fees=1.0),
        t(4, "2026-11-02", "Buy to Open", put150, 1, -300.0, order=4, fees=1.0),
        t(5, "2026-11-09", "Sell to Close", put150, 1, 100.0, order=5, fees=1.0),
        # SPY: one partly closed position, half its entry fees still open.
        t(6, "2026-11-06", "Buy to Open", spy, 2, -1000.0, order=6, underlying="SPY", fees=2.0),
        t(7, "2026-12-01", "Sell to Close", spy, 1, 700.0, order=7, underlying="SPY", fees=1.0),
        # QQQ: open only, so not listed.
        t(8, "2026-12-02", "Buy to Open", occ("2026-12-18", "C", 500, root="QQQ"), 1, -200.0, order=8, underlying="QQQ"),
    ])
    by = {u.underlying: u for u in j.underlyings}
    assert sorted(by) == ["NVDA", "SPY"]
    nvda, spy_total = by["NVDA"], by["SPY"]
    # Net values already hold the fees, as tastytrade's do. The call: 200 − 50 in
    # October, 200 − 30 in November; the put: −300 + 100, in November.
    assert [(m.month, m.realized) for m in nvda.months] == [("2026-10", pytest.approx(150.0)), ("2026-11", pytest.approx(-30.0))]
    assert (nvda.totals.closed, nvda.totals.profitable, nvda.totals.partly) == (2, 1, 0)
    assert nvda.totals.realized == nvda.realized == pytest.approx(120.0)
    assert nvda.totals.fees == pytest.approx(6.0)
    assert nvda.totals.average_days == pytest.approx((34 + 7) / 2)
    # SPY: half the position closed, with half its entry fees and all the close's.
    assert (spy_total.totals.closed, spy_total.totals.partly) == (0, 1)
    assert spy_total.totals.realized == pytest.approx(-500.0 + 700.0)
    assert spy_total.totals.fees == pytest.approx(1.0 + 1.0)
    assert spy_total.totals.average_days is None
    assert [m.month for m in spy_total.months] == ["2026-12"]
    # The underlyings add up to the whole journal.
    assert sum(u.totals.realized for u in j.underlyings) == pytest.approx(j.totals.realized)
    assert sum(u.totals.fees for u in j.underlyings) == pytest.approx(j.totals.fees)
    assert sum(u.totals.closed for u in j.underlyings) == j.totals.closed
    assert sum(u.totals.partly for u in j.underlyings) == j.totals.partly


def test_a_cash_settlement_booked_apart_isnt_guessed() -> None:
    """A cash-settled exercise with no cash on its own fill: the settlement
    was booked elsewhere, so the P&L isn't computed (#131's third AI review)."""
    spx = occ("2026-12-18", "P", 6000, root="SPXW")
    j = tj.build_journal([
        t(1, "2026-12-01", "Sell to Open", spx, 1, 900.0, order=1, underlying="SPX"),
        t(2, "2026-12-18", "Buy to Close", spx, 1, 0.0, sub="Cash Settled Assignment", kind="Receive Deliver", underlying="SPX"),
    ])
    (p,) = j.positions
    assert (p.status, p.ended_by, p.realized) == ("closed", "assigned", None)
    assert p.note is not None and "cash" in p.note.lower()
    j = tj.build_journal([
        t(1, "2026-12-01", "Sell to Open", spx, 1, 900.0, order=1, underlying="SPX"),
        t(2, "2026-12-18", "Buy to Close", spx, 1, -2500.0, sub="Cash Settled Assignment", kind="Receive Deliver", underlying="SPX"),
    ])
    assert j.positions[0].realized == pytest.approx(-1600.0)  # the settlement on its own fill counts


def test_a_roll_that_closes_two_positions_links_both() -> None:
    jan = occ("2027-01-15", "C", 180)
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 1, 300.0, order=1),
        t(2, "2026-10-02", "Sell to Open", C175, 1, 310.0, order=2),
        t(3, "2026-12-10", "Buy to Close", C175, 2, -500.0, order=3),
        t(4, "2026-12-10", "Sell to Open", jan, 2, 800.0, order=3),
    ])
    positions = by_id(j)
    assert positions["order-1"].rolled_to == "order-3" and positions["order-2"].rolled_to == "order-3"
    assert positions["order-3"].rolled_from == "order-1"


def test_shares_delivered_without_a_buy_or_sell_open_by_their_cash() -> None:
    """A delivery sent with no action: paying for the shares is buying them.
    It mustn't be dropped or poison the ticker's later P&L (#131's fourth AI review)."""
    p150 = occ("2026-11-20", "P", 150)
    j = tj.build_journal([
        t(1, "2026-11-01", "Sell to Open", p150, 1, 300.0, order=30),
        t(2, "2026-11-20", None, p150, 1, 0.0, sub="Assignment", kind="Receive Deliver"),
        t(3, "2026-11-20", None, "NVDA", 100, -15000.0, sub="Assignment", kind="Receive Deliver"),
        t(4, "2026-12-01", "Sell to Close", "NVDA", 100, 15500.0, order=31),
    ])
    (stock,) = (p for p in j.positions if p.structure == "stock")
    assert (stock.origin, stock.status, stock.realized) == ("assignment", "closed", pytest.approx(500.0))
    assert j.unmatched == []


def test_one_order_number_in_two_accounts_makes_two_positions() -> None:
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 1, 300.0, order=7, account=1),
        t(2, "2026-10-01", "Sell to Open", C175, 1, 280.0, order=7, account=2),
    ])
    assert sorted((p.account, p.open_cash) for p in j.positions) == [(1, 300.0), (2, 280.0)]


def test_a_future_isnt_read_as_stock() -> None:
    j = tj.build_journal([t(1, "2026-10-01", "Buy to Open", "/ESZ6", 1, -50.0, order=1, underlying="/ES", instrument="Future")])
    assert j.positions == []
    assert j.unmatched[0].reason == "not modelled: Future"


def test_a_partly_closed_position_without_a_p_and_l_is_counted() -> None:
    """Closed in part on a fill without its net value: counted as unpriced,
    so the sentence doesn't say nothing closed (#131's fifth AI review)."""
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 2, 400.0, order=1),
        t(2, "2026-10-02", "Buy to Close", C175, 1, None, order=2),
    ])
    (p,) = j.positions
    assert (p.status, p.realized) == ("partly_closed", None)
    assert (j.totals.closed, j.totals.partly, j.totals.unpriced) == (0, 0, 1)


def test_shares_delivered_in_two_accounts_the_same_day_stay_apart() -> None:
    p150 = occ("2026-11-20", "P", 150)
    rows = []
    for account in (1, 2):
        base = account * 10
        rows += [
            t(base + 1, "2026-11-01", "Sell to Open", p150, 1, 300.0, order=base, account=account),
            t(base + 2, "2026-11-20", "Buy to Close", p150, 1, 0.0, sub="Assignment", kind="Receive Deliver", account=account),
            t(base + 3, "2026-11-20", "Buy to Open", "NVDA", 100, -15000.0, sub="Assignment", kind="Receive Deliver", account=account),
        ]
    stocks = [p for p in tj.build_journal(rows).positions if p.structure == "stock"]
    assert sorted(p.account for p in stocks) == [1, 2]
    assert all(p.legs[0].quantity == 100 for p in stocks)


def test_shares_delivered_without_an_action_beside_shares_held_are_added() -> None:
    """Already long 100: a put's delivery sent with no action adds 100 more
    (by its cash), never closes the 100 held (#131's sixth AI review)."""
    p150 = occ("2026-11-20", "P", 150)
    j = tj.build_journal([
        t(1, "2026-06-01", "Buy to Open", "NVDA", 100, -14000.0, order=1),
        t(2, "2026-11-01", "Sell to Open", p150, 1, 300.0, order=30),
        t(3, "2026-11-20", None, p150, 1, 0.0, sub="Assignment", kind="Receive Deliver"),
        t(4, "2026-11-20", None, "NVDA", 100, -15000.0, sub="Assignment", kind="Receive Deliver"),
    ])
    held = by_id(j)["order-1"]
    assert (held.status, held.realized) == ("open", None)
    (delivered,) = (p for p in j.positions if p.origin == "assignment")
    assert delivered.legs[0].quantity == 100 and delivered.status == "open"


def test_an_expiry_with_nothing_open_says_so() -> None:
    j = tj.build_journal([
        t(1, "2026-10-01", "Sell to Open", C175, 1, 300.0, order=1),
        t(2, "2026-12-18", None, C175, 1, 0.0, sub="Expiration", kind="Receive Deliver"),
        t(3, "2026-12-18", None, C175, 1, 0.0, sub="Expiration", kind="Receive Deliver"),
    ])
    (row,) = j.unmatched
    assert row.id == 3 and row.reason.startswith("nothing open to close")


def test_an_unreadable_symbol_without_an_instrument_type_isnt_stock() -> None:
    j = tj.build_journal([t(1, "2026-10-01", "Buy to Open", "NVDA 261218C175", 1, -300.0, order=1, instrument="")])
    assert j.positions == [] and "not a contract" in j.unmatched[0].reason


def test_a_close_is_booked_to_its_trading_day_not_the_utc_clock() -> None:
    """A fill at 8 pm New York on Oct 31 is Nov 1 in UTC: its month and the
    days held follow the trading day (#131's seventh AI review)."""
    rows = [
        t(1, "2026-10-01", "Sell to Open", C175, 1, 300.0, order=1),
        t(2, "2026-10-31", "Buy to Close", C175, 1, -100.0, order=2),
    ]
    rows[1] = rows[1].model_copy(update={"executed_at": "2026-11-01T00:30:00+00:00"})
    rows[0] = rows[0].model_copy(update={"executed_at": "2026-10-01T23:30:00+00:00", "date": "2026-10-01"})
    j = tj.build_journal(rows)
    assert [m.month for m in j.months] == ["2026-10"]
    assert j.positions[0].days_held == 30
    # The dates shown are the trading days too (#131's eighth AI review).
    assert (j.positions[0].opened_on, j.positions[0].closed_on) == (date(2026, 10, 1), date(2026, 10, 31))


def test_a_butterfly_with_uneven_wings_is_named_broken_wing() -> None:
    legs = [("C", 170, 1), ("C", 175, -2), ("C", 185, 1)]
    rows = [
        t(i, "2026-10-01", "Buy to Open" if q > 0 else "Sell to Open", occ("2026-12-18", k, s), abs(q), -50.0 if i == 1 else 0.0, order=1)
        for i, (k, s, q) in enumerate(legs, start=1)
    ]
    assert tj.build_journal(rows).positions[0].structure == "broken-wing call butterfly"

