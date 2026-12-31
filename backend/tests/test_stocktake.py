"""Tests for physical-count stocktake adjustments."""

from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.schemas import StocktakeCreate
from app.services import (
    get_sku_stock_map,
    list_inventory_transactions,
    record_stocktake,
)


def test_stocktake_gain_posts_positive_adjustment(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=10)

    result = record_stocktake(
        db, business.id, StocktakeCreate(sku_id=sku.id, counted_packs=13)
    )

    assert result.previous_packs == 10
    assert result.counted_packs == 13
    assert result.delta_packs == 3
    assert result.transaction is not None
    assert result.transaction.transaction_type == "adjustment_in"
    assert result.transaction.quantity_change_packs == 3
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 13

    ledger = list_inventory_transactions(db, business.id)
    stocktake_rows = [t for t in ledger if t.reference_type == "stocktake"]
    assert len(stocktake_rows) == 1
    assert "counted 13" in (stocktake_rows[0].note or "")
    assert "system 10" in (stocktake_rows[0].note or "")


def test_stocktake_loss_posts_negative_adjustment(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=10)

    result = record_stocktake(
        db, business.id, StocktakeCreate(sku_id=sku.id, counted_packs=7)
    )

    assert result.delta_packs == -3
    assert result.transaction is not None
    assert result.transaction.transaction_type == "adjustment_out"
    assert result.transaction.quantity_change_packs == -3
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 7


def test_stocktake_matching_count_creates_no_transaction(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=5)

    result = record_stocktake(
        db, business.id, StocktakeCreate(sku_id=sku.id, counted_packs=5)
    )

    assert result.delta_packs == 0
    assert result.transaction is None
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 5


def test_stocktake_zero_count_brings_stock_to_zero(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=3)

    result = record_stocktake(
        db, business.id, StocktakeCreate(sku_id=sku.id, counted_packs=0)
    )

    assert result.delta_packs == -3
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 0


def test_stocktake_with_note_appends_reason(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=4)

    result = record_stocktake(
        db,
        business.id,
        StocktakeCreate(sku_id=sku.id, counted_packs=6, note="Found extra bag behind shelf"),
    )

    assert result.transaction is not None
    assert "Found extra bag behind shelf" in result.transaction.note
    assert "adjustment +2" in result.transaction.note


def test_stocktake_unknown_sku_returns_404(db, business):
    with pytest.raises(HTTPException) as exc_info:
        record_stocktake(
            db, business.id, StocktakeCreate(sku_id=99999, counted_packs=1)
        )
    assert exc_info.value.status_code == 404
