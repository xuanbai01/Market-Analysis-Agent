"""option_oi_strikes: open interest by strike, one row a session

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-23

The walls page (the front-door plan, step 2) adds open interest by strike
over a window of expiries. Open interest changes once a day, and the
nightly run already reads every listed expiry of the
``OPTIONS_FULL_CHAIN_SYMBOLS`` for ``option_oi_totals``, so the same read
stores each expiry's open interest strike by strike here, for strikes
within a band of the price: about 50 KB of JSON for SPY a session.
Insert-only, the first row for a (symbol, trading day) wins, like the
other option tables (ADR 0008, amended 2026-12-23).
"""
from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "option_oi_strikes",
        sa.Column("symbol", sa.String(length=16), primary_key=True),
        sa.Column("trade_date", sa.Date(), primary_key=True),
        sa.Column("as_of", sa.DateTime(timezone=True), nullable=False),
        sa.Column("spot", sa.Float(), nullable=False),
        sa.Column("band", sa.Float(), nullable=False),
        sa.Column("expiries", postgresql.JSONB(), nullable=False),
        # What the page relies on (#186's security review): the nightly run
        # never writes otherwise, but a restored backup could.
        sa.CheckConstraint("spot > 0", name="option_oi_strikes_spot_positive"),
        sa.CheckConstraint("band > 0 AND band <= 1", name="option_oi_strikes_band_share"),
        sa.CheckConstraint("jsonb_typeof(expiries) = 'object'", name="option_oi_strikes_expiries_object"),
    )


def downgrade() -> None:
    op.drop_table("option_oi_strikes")
