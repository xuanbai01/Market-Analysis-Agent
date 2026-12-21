"""The owner's schemas refuse NaN and infinity.

The pinned FastAPI writes a non-finite float as ``null``, not an error, so a
figure a service failed to guard would reach the page as a blank in a field
it may read as a number. Each owner schema refuses one instead: the response
fails, and the log has why (#163's security review).
"""
import inspect
import math
from datetime import date

import pytest
from pydantic import BaseModel, ValidationError

from app.schemas import owner

OWNER_MODELS = [
    model
    for _, model in inspect.getmembers(owner, inspect.isclass)
    if issubclass(model, BaseModel) and model.__module__ == owner.__name__
]


def test_there_are_owner_models_to_check() -> None:
    assert len(OWNER_MODELS) > 20


@pytest.mark.parametrize("model", OWNER_MODELS, ids=lambda m: m.__name__)
def test_every_owner_model_refuses_non_finite_floats(model: type[BaseModel]) -> None:
    assert model.model_config.get("allow_inf_nan") is False


@pytest.mark.parametrize("bad", [math.nan, math.inf, -math.inf])
def test_a_quote_with_a_non_finite_figure_is_refused(bad: float) -> None:
    with pytest.raises(ValidationError):
        owner.LiveQuote(symbol="NVDA", mark=bad)


@pytest.mark.parametrize("bad", [math.nan, math.inf])
def test_a_trade_with_non_finite_fees_is_refused(bad: float) -> None:
    with pytest.raises(ValidationError):
        owner.OwnerTrade(id=1, account=1, executed_at="2026-12-18T15:00:00+00:00", fees=bad)


def test_a_trade_with_finite_fees_is_fine() -> None:
    trade = owner.OwnerTrade(id=1, account=1, executed_at="2026-12-18T15:00:00+00:00", fees=1.14)
    assert trade.fees == 1.14


def test_an_iv_point_with_a_none_is_still_fine() -> None:
    point = owner.IvPoint(date=date(2026, 12, 18), close=None, iv=0.41, rv20=None)
    assert point.iv == 0.41
