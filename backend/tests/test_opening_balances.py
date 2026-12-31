"""Tests for customer opening balances (pre-system udhaar).

An opening balance is stored as an item-less synthetic Sale with
``is_opening=True``. These tests cover balance totals, statement rendering,
FIFO priority, payment caps, exclusion from bills/reports, edit locking and
the return/cancel guards.
"""

from datetime import date
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.models import Sale
from app.schemas import (
    PaymentCreate,
    SaleCancelRequest,
    SaleReturnItemCreate,
    SaleReturnRequest,
)
from app.services import (
    IST,
    cancel_sale,
    get_customer_statement,
    get_daily_summary,
    list_customers_with_balances,
    list_sales,
    record_customer_payment,
    return_sale_items,
    upsert_customer_opening_balance,
)


def _opening_sale(db, customer):
    return db.scalar(
        select(Sale).where(
            Sale.customer_id == customer.id, Sale.is_opening.is_(True)
        )
    )


def test_opening_balance_adds_to_outstanding_but_not_billed(
    db, business, customer_factory
):
    customer = customer_factory(business)
    upsert_customer_opening_balance(db, business.id, customer.id, Decimal("500.00"))

    row = list_customers_with_balances(db, business.id)[0]
    assert row.opening_balance == Decimal("500.00")
    assert row.total_billed == Decimal("0.00")
    assert row.total_paid == Decimal("0.00")
    assert row.outstanding_balance == Decimal("500.00")


def test_opening_balance_statement_entry_and_totals(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)
    customer = customer_factory(business)
    upsert_customer_opening_balance(db, business.id, customer.id, Decimal("1200.00"))
    create_sale_helper(business, sku, qty=1, customer=customer)  # ₹100 credit bill

    statement = get_customer_statement(db, business.id, customer.id)

    assert statement.entries[0].entry_type == "opening_balance"
    assert statement.entries[0].debit == Decimal("1200.00")
    assert statement.entries[0].credit == Decimal("0.00")
    assert statement.entries[0].running_balance == Decimal("1200.00")

    assert statement.customer.opening_balance == Decimal("1200.00")
    assert statement.customer.total_billed == Decimal("100.00")
    assert statement.customer.outstanding_balance == Decimal("1300.00")
    assert statement.entries[-1].running_balance == Decimal("1300.00")


def test_payment_allocates_to_opening_before_newer_bills(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)
    customer = customer_factory(business)
    upsert_customer_opening_balance(db, business.id, customer.id, Decimal("300.00"))
    bill = create_sale_helper(business, sku, qty=1, customer=customer)  # ₹100

    payment = record_customer_payment(
        db,
        business.id,
        PaymentCreate(
            customer_id=customer.id, amount=Decimal("350.00"), method="cash"
        ),
    )

    opening_sale = _opening_sale(db, customer)
    allocations = {a.sale_id: a.amount for a in payment.allocations}
    assert allocations[opening_sale.id] == Decimal("300.00")
    assert allocations[bill.id] == Decimal("50.00")

    row = list_customers_with_balances(db, business.id)[0]
    assert row.outstanding_balance == Decimal("50.00")


def test_payment_cannot_exceed_opening_plus_bills(db, business, customer_factory):
    customer = customer_factory(business)
    upsert_customer_opening_balance(db, business.id, customer.id, Decimal("100.00"))

    with pytest.raises(HTTPException) as exc_info:
        record_customer_payment(
            db,
            business.id,
            PaymentCreate(customer_id=customer.id, amount=Decimal("150.00")),
        )
    assert exc_info.value.status_code == 400
    assert "exceeds pending balance" in exc_info.value.detail


def test_opening_balance_excluded_from_sales_list_and_daily_summary(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)
    customer = customer_factory(business)
    upsert_customer_opening_balance(db, business.id, customer.id, Decimal("500.00"))
    bill = create_sale_helper(business, sku, qty=1, customer=customer)

    sales = list_sales(db, business.id)
    assert len(sales) == 1
    assert sales[0].id == bill.id

    summary = get_daily_summary(db, business.id)
    assert summary.bills_count == 1
    assert summary.total_sales_amount == Decimal("100.00")
    assert summary.total_packs_sold == 1


def test_upsert_updates_then_clears_before_any_payment(
    db, business, customer_factory
):
    customer = customer_factory(business)

    upsert_customer_opening_balance(db, business.id, customer.id, Decimal("100.00"))
    upsert_customer_opening_balance(db, business.id, customer.id, Decimal("250.00"))
    opening = _opening_sale(db, customer)
    assert opening is not None
    assert opening.total_amount == Decimal("250.00")

    upsert_customer_opening_balance(db, business.id, customer.id, Decimal("0.00"))
    assert _opening_sale(db, customer) is None

    row = list_customers_with_balances(db, business.id)[0]
    assert row.opening_balance == Decimal("0.00")
    assert row.outstanding_balance == Decimal("0.00")


def test_opening_date_is_stored(db, business, customer_factory):
    customer = customer_factory(business)
    chosen = date(2026, 1, 15)
    upsert_customer_opening_balance(
        db, business.id, customer.id, Decimal("10.00"), opening_date=chosen
    )
    opening = _opening_sale(db, customer)
    assert opening.created_at.astimezone(IST).date() == chosen


def test_opening_balance_is_locked_after_payment(db, business, customer_factory):
    customer = customer_factory(business)
    upsert_customer_opening_balance(db, business.id, customer.id, Decimal("100.00"))
    record_customer_payment(
        db,
        business.id,
        PaymentCreate(customer_id=customer.id, amount=Decimal("100.00")),
    )

    with pytest.raises(HTTPException) as exc_info:
        upsert_customer_opening_balance(
            db, business.id, customer.id, Decimal("200.00")
        )
    assert exc_info.value.status_code == 409
    assert "cannot be changed after payments" in exc_info.value.detail


def test_cancel_and_return_are_blocked_for_opening_sale(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)
    customer = customer_factory(business)
    upsert_customer_opening_balance(db, business.id, customer.id, Decimal("100.00"))
    bill = create_sale_helper(business, sku, qty=1, customer=customer)
    opening_sale = _opening_sale(db, customer)

    with pytest.raises(HTTPException) as cancel_exc:
        cancel_sale(db, business.id, opening_sale.id, SaleCancelRequest())
    assert cancel_exc.value.status_code == 400

    return_payload = SaleReturnRequest(
        items=[
            SaleReturnItemCreate(sale_item_id=bill.items[0].id, quantity_packs=1)
        ]
    )
    with pytest.raises(HTTPException) as return_exc:
        return_sale_items(db, business.id, opening_sale.id, return_payload)
    assert return_exc.value.status_code == 400
