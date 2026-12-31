"""Tests for per-SKU reorder levels and the low-stock report threshold."""

from app.schemas import SKUCreate
from app.services import get_daily_summary, serialize_sku


def test_sku_create_defaults_reorder_level_to_five():
    payload = SKUCreate(product_id=1, sku="X-1", pack_size_kg=25)
    assert payload.reorder_level_packs == 5


def test_reorder_level_is_serialized(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=1)
    sku.reorder_level_packs = 12
    db.commit()

    out = serialize_sku(sku, "Some Rice", 1)
    assert out.reorder_level_packs == 12


def test_low_stock_uses_each_skus_threshold(db, business, sku_factory):
    low_sku = sku_factory(business, opening_packs=3)   # default level 5 -> low
    healthy_sku = sku_factory(business, opening_packs=50)

    summary = get_daily_summary(db, business.id)
    low_ids = {s.id for s in summary.low_stock_skus}
    assert low_sku.id in low_ids
    assert healthy_sku.id not in low_ids

    # Raising the healthy SKU's threshold above its stock flags it too.
    healthy_sku.reorder_level_packs = 100
    db.commit()

    summary_after = get_daily_summary(db, business.id)
    low_ids_after = {s.id for s in summary_after.low_stock_skus}
    assert healthy_sku.id in low_ids_after
