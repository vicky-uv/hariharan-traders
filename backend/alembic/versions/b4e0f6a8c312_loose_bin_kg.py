"""loose-bin kg stock and weight-based sale lines

Revision ID: b4e0f6a8c312
Revises: a3d9e5f7b201
Create Date: 2026-12-31 18:05:00.000000

Extends the pack-only ledger to an open-bag / loose-bin model:
- inventory_transactions.quantity_change_kg carries signed loose-kg movement
  (zero for bag-only rows; an open-bag row has packs=-n and kg=+n*pack_size).
- sale_items gain quantity_kg / returned_kg; kg lines store quantity_packs=0.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b4e0f6a8c312'
down_revision: Union[str, Sequence[str], None] = 'a3d9e5f7b201'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'inventory_transactions',
        sa.Column(
            'quantity_change_kg',
            sa.Numeric(precision=12, scale=3),
            nullable=False,
            server_default=sa.text('0'),
        ),
    )
    op.add_column('sale_items', sa.Column('quantity_kg', sa.Numeric(precision=10, scale=3), nullable=True))
    op.add_column(
        'sale_items',
        sa.Column(
            'returned_kg',
            sa.Numeric(precision=10, scale=3),
            nullable=False,
            server_default=sa.text('0'),
        ),
    )


def downgrade() -> None:
    op.drop_column('sale_items', 'returned_kg')
    op.drop_column('sale_items', 'quantity_kg')
    op.drop_column('inventory_transactions', 'quantity_change_kg')
