"""Tests for returns, cancellation, restocking and refund accounting."""

from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

from app.models import Payment, PaymentAllocation
from app.schemas import (
    SaleCancelRequest,
    SaleReturnItemCreate,
    SaleReturnRequest,
)
from app.services import (
    cancel_sale,
    get_customer_statement,
    get_sku_stock_map,
    list_customers_with_balances,
    return_sale_items,
)


def _return_one(sale_out, qty=1):
    return SaleReturnRequest(
        items=[
            SaleReturnItemCreate(
                sale_item_id=sale_out.items[0].id, quantity_packs=qty
            )
        ]
    )


def test_partial_return_restocks_and_refunds_overpayment(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)
    customer = customer_factory(business)
    sale = create_sale_helper(
        business, sku, qty=2, customer=customer, paid_amount=Decimal("200.00")
    )
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 8

    updated = return_sale_items(db, business.id, sale.id, _return_one(sale, 1))

    # Money: 1 pack @100 returned -> net bill 100; 200 was allocated, so 100
    # is refunded by shrinking the allocation and posting a negative payment.
    assert updated.returned_amount == Decimal("100.00")
    assert updated.net_total == Decimal("100.00")
    assert updated.paid_amount == Decimal("100.00")
    assert updated.balance_due == Decimal("0.00")
    assert updated.payment_status == "paid"

    # Stock: 10 - 2 sold + 1 returned = 9
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 9

    payments = db.scalars(select(Payment).order_by(Payment.id)).all()
    assert [p.amount for p in payments] == [
        Decimal("200.00"),
        Decimal("-100.00"),
    ]
    allocations = db.scalars(select(PaymentAllocation)).all()
    assert sum((a.amount for a in allocations), Decimal("0.00")) == Decimal(
        "100.00"
    )

    # Customer balance nets to zero.
    row = list_customers_with_balances(db, business.id)[0]
    assert row.total_billed == Decimal("100.00")
    assert row.total_paid == Decimal("100.00")
    assert row.outstanding_balance == Decimal("0.00")


def test_return_cannot_exceed_sold_quantity(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)
    customer = customer_factory(business)
    sale = create_sale_helper(business, sku, qty=2, customer=customer)

    with pytest.raises(HTTPException) as exc_info:
        return_sale_items(db, business.id, sale.id, _return_one(sale, 3))
    assert exc_info.value.status_code == 400
    assert "remaining" in exc_info.value.detail

    # No return ledger / money movement happened.
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 8
    assert db.scalar(select(func.count()).select_from(Payment)) == 0


def test_return_on_cancelled_bill_is_rejected(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)
    customer = customer_factory(business)
    sale = create_sale_helper(business, sku, qty=1, customer=customer)
    cancel_sale(db, business.id, sale.id, SaleCancelRequest())

    with pytest.raises(HTTPException) as exc_info:
        return_sale_items(db, business.id, sale.id, _return_one(sale, 1))
    assert exc_info.value.status_code == 409


def test_cancel_paid_sale_restocks_and_full_refund(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)
    customer = customer_factory(business)
    sale = create_sale_helper(
        business, sku, qty=2, customer=customer, paid_amount=Decimal("200.00")
    )

    cancelled = cancel_sale(db, business.id, sale.id, SaleCancelRequest())

    assert cancelled.status == "cancelled"
    assert cancelled.payment_status == "cancelled"
    assert cancelled.net_total == Decimal("0.00")
    assert cancelled.balance_due == Decimal("0.00")

    # All sold packs are restocked.
    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 10

    # Allocations removed; original receipt and full negative refund remain.
    assert db.scalar(select(func.count()).select_from(PaymentAllocation)) == 0
    payments = db.scalars(select(Payment).order_by(Payment.id)).all()
    assert [p.amount for p in payments] == [
        Decimal("200.00"),
        Decimal("-200.00"),
    ]

    # Customer view: cancelled bill excluded from billed; payments net zero.
    row = list_customers_with_balances(db, business.id)[0]
    assert row.total_billed == Decimal("0.00")
    assert row.total_paid == Decimal("0.00")
    assert row.outstanding_balance == Decimal("0.00")

    statement = get_customer_statement(db, business.id, customer.id)
    entry_types = [e.entry_type for e in statement.entries]
    assert "cancelled_bill" in entry_types
    assert "refund" in entry_types
    assert statement.entries[-1].running_balance == Decimal("0.00")


def test_cancel_unpaid_credit_sale_restocks_without_refund(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=4)
    customer = customer_factory(business)
    sale = create_sale_helper(business, sku, qty=3, customer=customer)

    cancel_sale(db, business.id, sale.id, SaleCancelRequest())

    assert get_sku_stock_map(db, business.id, [sku.id])[sku.id] == 4
    assert db.scalar(select(func.count()).select_from(Payment)) == 0
    assert db.scalar(select(func.count()).select_from(PaymentAllocation)) == 0

    row = list_customers_with_balances(db, business.id)[0]
    assert row.outstanding_balance == Decimal("0.00")


def test_cancel_twice_is_rejected(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=4)
    customer = customer_factory(business)
    sale = create_sale_helper(business, sku, qty=1, customer=customer)
    cancel_sale(db, business.id, sale.id, SaleCancelRequest())

    with pytest.raises(HTTPException) as exc_info:
        cancel_sale(db, business.id, sale.id, SaleCancelRequest())
    assert exc_info.value.status_code == 409
