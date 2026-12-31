"""business profile fields for invoices and statements

Revision ID: f2c8d4e6a109
Revises: e7c1a94d2b60
Create Date: 2026-12-31 17:10:00.000000

Adds optional contact/invoice details to businesses so the shop name,
address, phone, GSTIN, UPI ID and invoice footer are configurable instead of
hardcoded, and so the same build can be white-labelled for another vendor.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f2c8d4e6a109'
down_revision: Union[str, Sequence[str], None] = 'e7c1a94d2b60'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('businesses', sa.Column('address', sa.String(length=300), nullable=True))
    op.add_column('businesses', sa.Column('phone', sa.String(length=25), nullable=True))
    op.add_column('businesses', sa.Column('gstin', sa.String(length=20), nullable=True))
    op.add_column('businesses', sa.Column('upi_id', sa.String(length=100), nullable=True))
    op.add_column('businesses', sa.Column('invoice_footer', sa.String(length=300), nullable=True))


def downgrade() -> None:
    op.drop_column('businesses', 'invoice_footer')
    op.drop_column('businesses', 'upi_id')
    op.drop_column('businesses', 'gstin')
    op.drop_column('businesses', 'phone')
    op.drop_column('businesses', 'address')
