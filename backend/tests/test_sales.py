"""Tests for sale creation: pricing, stock deduction, payments, validation."""

from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

from app.models import (
    InventoryTransaction,
    Payment,
    PaymentAllocation,
    Sale,
    SaleItem,
)
from app.schemas import SaleCreate, SaleItemCreate
from app.services import (
    create_sale,
    get_sku_stock_map,
    list_customers_with_balances,
)


def test_walkin_paid_sale_records_totals_stock_ledger_and_payment(
    db, business, sku_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)

    out = create_sale_helper(business, sku, qty=2, paid_amount=Decimal("200.00"))

    # Bill identity and money
    assert out.bill_number == "HT-00001"
    assert out.total_amount == Decimal("200.00")
    assert out.subtotal_amount == Decimal("200.00")
    assert out.net_total == Decimal("200.00")
    assert out.paid_amount == Decimal("200.00")
    assert out.balance_due == Decimal("0.00")
    assert out.payment_status == "paid"
    assert len(out.items) == 1
    assert out.items[0].quantity_packs == 2
    assert out.items[0].line_total == Decimal("200.00")

    # Stock is the signed ledger sum: 10 opening - 2 sold = 8
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 8
    ledger = db.scalars(
        select(InventoryTransaction).where(InventoryTransaction.sku_id == sku.id)
    ).all()
    assert sum(t.quantity_change_packs for t in ledger) == 8
    sale_out = [t for t in ledger if t.transaction_type == "sale_out"]
    assert len(sale_out) == 1
    assert sale_out[0].quantity_change_packs == -2
    assert sale_out[0].reference_type == "sale"

    # Walk-in payment + allocation
    payment = db.scalar(select(Payment))
    assert payment.amount == Decimal("200.00")
    assert payment.customer_id is None
    allocation = db.scalar(select(PaymentAllocation))
    assert allocation.amount == Decimal("200.00")
    assert allocation.sale_id == out.id


def test_credit_sale_to_customer_shows_outstanding_balance(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=5)
    customer = customer_factory(business)

    out = create_sale_helper(
        business, sku, qty=2, customer=customer
    )  # nothing paid

    assert out.payment_status == "credit"
    assert out.paid_amount == Decimal("0.00")
    assert out.balance_due == Decimal("200.00")

    balances = list_customers_with_balances(db, business.id)
    assert len(balances) == 1
    row = balances[0]
    assert row.total_billed == Decimal("200.00")
    assert row.total_paid == Decimal("0.00")
    assert row.outstanding_balance == Decimal("200.00")


def test_oversell_is_rejected_and_leaves_no_partial_writes(
    db, business, sku_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=1)

    with pytest.raises(HTTPException) as exc_info:
        create_sale_helper(
            business, sku, qty=5, paid_amount=Decimal("500.00")
        )

    assert exc_info.value.status_code == 409
    assert "Insufficient stock" in exc_info.value.detail

    # Nothing was persisted: no sale, items, sale ledger rows or payments.
    assert db.scalar(select(func.count()).select_from(Sale)) == 0
    assert db.scalar(select(func.count()).select_from(SaleItem)) == 0
    assert (
        db.scalar(
            select(func.count())
            .select_from(InventoryTransaction)
            .where(InventoryTransaction.transaction_type == "sale_out")
        )
        == 0
    )
    assert db.scalar(select(func.count()).select_from(Payment)) == 0
    # Opening stock untouched.
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 1


def test_duplicate_sku_lines_are_aggregated_for_stock_check(
    db, business, sku_factory
):
    sku = sku_factory(business, opening_packs=3)

    # Two lines for the same SKU, 2 + 2 = 4 > 3 available.
    payload = SaleCreate(
        items=[
            SaleItemCreate(sku_id=sku.id, quantity_packs=2),
            SaleItemCreate(sku_id=sku.id, quantity_packs=2),
        ],
        paid_amount=Decimal("400.00"),
    )
    with pytest.raises(HTTPException) as exc_info:
        create_sale(db, business.id, payload)
    assert exc_info.value.status_code == 409

    # Same total within stock (2 + 1 = 3) succeeds and drains stock to zero.
    ok_payload = SaleCreate(
        items=[
            SaleItemCreate(sku_id=sku.id, quantity_packs=2),
            SaleItemCreate(sku_id=sku.id, quantity_packs=1),
        ],
        paid_amount=Decimal("300.00"),
    )
    out = create_sale(db, business.id, ok_payload)
    assert out.payment_status == "paid"
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 0


def test_paid_amount_cannot_exceed_bill_total(
    db, business, sku_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=5)
    with pytest.raises(HTTPException) as exc_info:
        create_sale_helper(
            business, sku, qty=1, paid_amount=Decimal("150.00")
        )
    assert exc_info.value.status_code == 400


def test_discount_cannot_exceed_subtotal(
    db, business, sku_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=5)
    with pytest.raises(HTTPException) as exc_info:
        create_sale_helper(
            business,
            sku,
            qty=1,
            discount_amount=Decimal("150.00"),
        )
    assert exc_info.value.status_code == 400
    assert "Discount" in exc_info.value.detail


def test_wholesale_customer_uses_wholesale_price(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(
        business,
        opening_packs=5,
        selling_price=Decimal("100.00"),
        wholesale_price=Decimal("80.00"),
    )
    wholesaler = customer_factory(business, customer_type="wholesale")

    out = create_sale_helper(
        business, sku, qty=1, customer=wholesaler, paid_amount=Decimal("80.00")
    )
    assert out.total_amount == Decimal("80.00")
    assert out.items[0].unit_price == Decimal("80.00")


def test_sale_without_any_price_is_rejected(
    db, business, sku_factory, create_sale_helper
):
    sku = sku_factory(
        business,
        opening_packs=5,
        selling_price=None,
        wholesale_price=None,
    )
    with pytest.raises(HTTPException) as exc_info:
        create_sale_helper(business, sku, qty=1)
    assert exc_info.value.status_code == 400
    assert "selling price" in exc_info.value.detail


def test_sale_rejects_sku_belonging_to_another_business(
    db, business, sku_factory, create_sale_helper
):
    from app.models import Business as BusinessModel

    other = BusinessModel(name="Other Shop")
    db.add(other)
    db.commit()
    db.refresh(other)

    sku = sku_factory(business, opening_packs=5)

    with pytest.raises(HTTPException) as exc_info:
        create_sale_helper(other, sku, qty=1, paid_amount=Decimal("100.00"))
    assert exc_info.value.status_code == 404


def test_sale_rejects_customer_belonging_to_another_business(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    from app.models import Business as BusinessModel

    other = BusinessModel(name="Other Shop")
    db.add(other)
    db.commit()
    db.refresh(other)

    sku = sku_factory(other, opening_packs=5)
    foreign_customer = customer_factory(business)

    with pytest.raises(HTTPException) as exc_info:
        create_sale_helper(
            other, sku, qty=1, customer=foreign_customer
        )
    assert exc_info.value.status_code == 404
