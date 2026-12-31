"""add sales.is_opening for customer opening balances

Revision ID: e7c1a94d2b60
Revises: 8c2afa9f4115
Create Date: 2026-12-31 16:20:00.000000

Opening customer credit (udhaar carried from before the system) is stored as
an item-less synthetic Sale with is_opening=true, so it participates in
receivable totals, FIFO allocation and statements while staying hidden from
the bills list and sales reports.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e7c1a94d2b60'
down_revision: Union[str, Sequence[str], None] = '8c2afa9f4115'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'sales',
        sa.Column(
            'is_opening',
            sa.Boolean(),
            nullable=False,
            server_default=sa.text('false'),
        ),
    )


def downgrade() -> None:
    op.drop_column('sales', 'is_opening')
