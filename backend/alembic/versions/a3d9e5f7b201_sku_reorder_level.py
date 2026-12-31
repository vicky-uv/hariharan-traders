"""per-sku reorder level

Revision ID: a3d9e5f7b201
Revises: f2c8d4e6a109
Create Date: 2026-12-31 17:25:00.000000

Adds a configurable low-stock threshold (packs) per SKU, replacing the
hardcoded threshold of 5 in the daily summary.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a3d9e5f7b201'
down_revision: Union[str, Sequence[str], None] = 'f2c8d4e6a109'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'product_skus',
        sa.Column(
            'reorder_level_packs',
            sa.BigInteger(),
            nullable=False,
            server_default=sa.text('5'),
        ),
    )


def downgrade() -> None:
    op.drop_column('product_skus', 'reorder_level_packs')
