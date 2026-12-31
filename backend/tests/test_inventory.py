"""Tests for the signed inventory ledger and stock adjustments."""

from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.schemas import InventoryTransactionCreate
from app.services import (
    get_sku_stock_map,
    record_inventory_transaction,
)


def test_purchase_in_increases_stock_and_reports_weight(
    db, business, sku_factory
):
    sku = sku_factory(business, opening_packs=0, pack_size_kg=Decimal("25"))

    out = record_inventory_transaction(
        db,
        business.id,
        InventoryTransactionCreate(
            sku_id=sku.id,
            transaction_type="purchase_in",
            quantity_packs=5,
            unit_cost=Decimal("80.00"),
        ),
    )

    assert out.quantity_change_packs == 5
    assert out.weight_change_kg == Decimal("125.000")
    assert out.transaction_type == "purchase_in"
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 5


def test_adjustment_out_cannot_make_stock_negative(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=2)

    with pytest.raises(HTTPException) as exc_info:
        record_inventory_transaction(
            db,
            business.id,
            InventoryTransactionCreate(
                sku_id=sku.id,
                transaction_type="adjustment_out",
                quantity_packs=5,
            ),
        )
    assert exc_info.value.status_code == 409
    assert "Insufficient stock" in exc_info.value.detail
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 2


def test_valid_adjustment_out_decreases_stock(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=3)

    out = record_inventory_transaction(
        db,
        business.id,
        InventoryTransactionCreate(
            sku_id=sku.id,
            transaction_type="adjustment_out",
            quantity_packs=1,
        ),
    )

    assert out.quantity_change_packs == -1
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 2


def test_stock_is_signed_sum_across_all_movement_types(
    db, business, sku_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)

    # Sell 2, buy 5, adjust out 3 -> 10 - 2 + 5 - 3 = 10
    create_sale_helper(
        business, sku, qty=2, paid_amount=Decimal("200.00")
    )
    record_inventory_transaction(
        db,
        business.id,
        InventoryTransactionCreate(
            sku_id=sku.id,
            transaction_type="purchase_in",
            quantity_packs=5,
        ),
    )
    record_inventory_transaction(
        db,
        business.id,
        InventoryTransactionCreate(
            sku_id=sku.id,
            transaction_type="adjustment_out",
            quantity_packs=3,
        ),
    )

    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 10


def test_inventory_for_unknown_sku_returns_404(db, business):
    with pytest.raises(HTTPException) as exc_info:
        record_inventory_transaction(
            db,
            business.id,
            InventoryTransactionCreate(
                sku_id=99999,
                transaction_type="adjustment_in",
                quantity_packs=1,
            ),
        )
    assert exc_info.value.status_code == 404
