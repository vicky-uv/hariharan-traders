"""Tests for the open-bag / loose-kg bin model and weight-based billing."""

from decimal import Decimal

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.schemas import (
    SaleCancelRequest,
    SaleCreate,
    SaleItemCreate,
    SaleReturnItemCreate,
    SaleReturnRequest,
    StocktakeCreate,
)
from app.services import (
    cancel_sale,
    create_sale,
    get_sku_stock_maps,
    open_bag,
    record_stocktake,
    return_sale_items,
)


def _create_kg_sale(db, business, sku, customer, kg, price):
    return create_sale(
        db,
        business.id,
        SaleCreate(
            customer_id=customer.id,
            items=[
                SaleItemCreate(
                    sku_id=sku.id,
                    quantity_kg=Decimal(kg),
                    unit_price=Decimal(price),
                )
            ],
        ),
    )


def test_open_bag_converts_sealed_packs_to_loose_kg(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=5, pack_size_kg=Decimal("25.000"))

    tx = open_bag(db, business.id, sku.id, 2)

    packs, loose = get_sku_stock_maps(db, business.id, [sku.id])
    assert packs[sku.id] == 3
    assert loose[sku.id] == Decimal("50.000")
    # Total physical kg is conserved: 5*25 == 3*25 + 50.
    assert packs[sku.id] * 25 + loose[sku.id] == Decimal("125.000")
    # Conversion row nets to zero kg impact and carries both deltas.
    assert tx.quantity_change_packs == -2
    assert tx.quantity_change_kg == Decimal("50.000")
    assert tx.weight_change_kg == Decimal("0.000")
    assert tx.transaction_type == "bag_open"


def test_open_more_bags_than_stock_rejected(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=1)
    with pytest.raises(HTTPException) as exc:
        open_bag(db, business.id, sku.id, 3)
    assert exc.value.status_code == 409


def test_loose_kg_sale_deducts_only_loose_bin(db, business, sku_factory, customer_factory):
    sku = sku_factory(business, opening_packs=4, pack_size_kg=Decimal("25.000"))
    customer = customer_factory(business)
    open_bag(db, business.id, sku.id, 2)  # packs 2, loose 50

    sale = _create_kg_sale(db, business, sku, customer, "10", "100.00")

    assert sale.items[0].quantity_kg == Decimal("10.000")
    assert sale.items[0].quantity_packs == 0
    assert sale.total_amount == Decimal("1000.00")

    packs, loose = get_sku_stock_maps(db, business.id, [sku.id])
    assert packs[sku.id] == 2  # sealed bags untouched
    assert loose[sku.id] == Decimal("40.000")


def test_loose_sale_without_price_derives_per_kg_from_bag_price(
    db, business, sku_factory, customer_factory
):
    # selling_price 100 per 25 kg bag -> 4.00/kg
    sku = sku_factory(
        business,
        opening_packs=2,
        pack_size_kg=Decimal("25.000"),
        selling_price=Decimal("100.00"),
    )
    customer = customer_factory(business)
    open_bag(db, business.id, sku.id, 1)

    sale = create_sale(
        db,
        business.id,
        SaleCreate(
            customer_id=customer.id,
            items=[SaleItemCreate(sku_id=sku.id, quantity_kg=Decimal("5"))],
        ),
    )
    assert sale.items[0].unit_price == Decimal("4.00")
    assert sale.total_amount == Decimal("20.00")


def test_loose_sale_insufficient_kg_rejected(db, business, sku_factory, customer_factory):
    sku = sku_factory(business, opening_packs=1, pack_size_kg=Decimal("25.000"))
    customer = customer_factory(business)
    open_bag(db, business.id, sku.id, 1)  # 25 kg loose

    with pytest.raises(HTTPException) as exc:
        _create_kg_sale(db, business, sku, customer, "40", "10.00")
    assert exc.value.status_code == 409
    assert "loose stock" in exc.value.detail


def test_loose_kg_return_restocks_bin(db, business, sku_factory, customer_factory):
    sku = sku_factory(business, opening_packs=2, pack_size_kg=Decimal("25.000"))
    customer = customer_factory(business)
    open_bag(db, business.id, sku.id, 1)  # loose 25
    sale = _create_kg_sale(db, business, sku, customer, "10", "100.00")
    item_id = sale.items[0].id

    returned = return_sale_items(
        db,
        business.id,
        sale.id,
        SaleReturnRequest(
            items=[SaleReturnItemCreate(sale_item_id=item_id, quantity_kg=Decimal("4"))]
        ),
    )

    assert returned.items[0].returned_kg == Decimal("4.000")
    assert returned.items[0].net_kg == Decimal("6.000")
    _, loose = get_sku_stock_maps(db, business.id, [sku.id])
    assert loose[sku.id] == Decimal("19.000")  # 25 - 10 + 4


def test_cancel_loose_sale_restocks_kg(db, business, sku_factory, customer_factory):
    sku = sku_factory(business, opening_packs=2, pack_size_kg=Decimal("25.000"))
    customer = customer_factory(business)
    open_bag(db, business.id, sku.id, 1)  # loose 25
    sale = _create_kg_sale(db, business, sku, customer, "8", "50.00")

    cancel_sale(db, business.id, sale.id, SaleCancelRequest())

    packs, loose = get_sku_stock_maps(db, business.id, [sku.id])
    assert loose[sku.id] == Decimal("25.000")
    assert packs[sku.id] == 1


def test_stocktake_adjusts_loose_bin(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=2, pack_size_kg=Decimal("25.000"))
    open_bag(db, business.id, sku.id, 1)  # loose 25

    result = record_stocktake(
        db,
        business.id,
        StocktakeCreate(sku_id=sku.id, counted_packs=1, counted_loose_kg=Decimal("20")),
    )

    assert result.delta_packs == 0
    assert result.delta_loose_kg == Decimal("-5.000")
    _, loose = get_sku_stock_maps(db, business.id, [sku.id])
    assert loose[sku.id] == Decimal("20.000")


def test_sale_item_requires_exactly_one_unit():
    with pytest.raises(ValidationError):
        SaleItemCreate(sku_id=1)
    with pytest.raises(ValidationError):
        SaleItemCreate(sku_id=1, quantity_packs=2, quantity_kg=Decimal("5"))
    # Either alone is valid.
    SaleItemCreate(sku_id=1, quantity_packs=2)
    SaleItemCreate(sku_id=1, quantity_kg=Decimal("2.5"))
