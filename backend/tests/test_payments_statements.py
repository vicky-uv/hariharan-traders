"""Tests for FIFO payment allocation, overpayment rules and statements."""

from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.schemas import PaymentCreate
from app.services import (
    get_customer_statement,
    get_sale,
    list_customers_with_balances,
    record_customer_payment,
)


def test_payment_is_allocated_fifo_to_oldest_sales(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=100)
    customer = customer_factory(business)

    first = create_sale_helper(business, sku, qty=1, customer=customer)   # 100
    second = create_sale_helper(business, sku, qty=2, customer=customer)  # 200

    payment = record_customer_payment(
        db,
        business.id,
        PaymentCreate(
            customer_id=customer.id,
            amount=Decimal("150.00"),
            method="cash",
        ),
    )

    # 100 clears the oldest bill, remaining 50 goes to the second.
    assert [(a.sale_id, a.amount) for a in payment.allocations] == [
        (first.id, Decimal("100.00")),
        (second.id, Decimal("50.00")),
    ]

    first_out = get_sale(db, business.id, first.id)
    second_out = get_sale(db, business.id, second.id)
    assert first_out.payment_status == "paid"
    assert first_out.balance_due == Decimal("0.00")
    assert second_out.payment_status == "partial"
    assert second_out.paid_amount == Decimal("50.00")
    assert second_out.balance_due == Decimal("150.00")

    row = list_customers_with_balances(db, business.id)[0]
    assert row.total_billed == Decimal("300.00")
    assert row.total_paid == Decimal("150.00")
    assert row.outstanding_balance == Decimal("150.00")


def test_payment_cannot_exceed_total_outstanding(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)
    customer = customer_factory(business)
    create_sale_helper(business, sku, qty=1, customer=customer)  # 100 due

    with pytest.raises(HTTPException) as exc_info:
        record_customer_payment(
            db,
            business.id,
            PaymentCreate(customer_id=customer.id, amount=Decimal("150.00")),
        )
    assert exc_info.value.status_code == 400
    assert "exceeds pending balance" in exc_info.value.detail


def test_payment_with_no_credit_balance_is_rejected(
    db, business, customer_factory
):
    customer = customer_factory(business)
    with pytest.raises(HTTPException) as exc_info:
        record_customer_payment(
            db,
            business.id,
            PaymentCreate(customer_id=customer.id, amount=Decimal("10.00")),
        )
    assert exc_info.value.status_code == 400
    assert "No pending credit" in exc_info.value.detail


def test_payment_for_unknown_customer_returns_404(db, business):
    with pytest.raises(HTTPException) as exc_info:
        record_customer_payment(
            db,
            business.id,
            PaymentCreate(customer_id=99999, amount=Decimal("10.00")),
        )
    assert exc_info.value.status_code == 404


def test_statement_running_balance_bill_then_payment(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=10)
    customer = customer_factory(business)
    sale = create_sale_helper(business, sku, qty=2, customer=customer)  # 200

    record_customer_payment(
        db,
        business.id,
        PaymentCreate(customer_id=customer.id, amount=Decimal("50.00")),
    )

    statement = get_customer_statement(db, business.id, customer.id)
    assert statement.customer.outstanding_balance == Decimal("150.00")
    assert statement.customer.total_billed == Decimal("200.00")
    assert statement.customer.total_paid == Decimal("50.00")

    assert len(statement.entries) == 2
    bill_entry, payment_entry = statement.entries
    assert bill_entry.entry_type == "bill"
    assert bill_entry.reference == sale.bill_number
    assert bill_entry.debit == Decimal("200.00")
    assert bill_entry.credit == Decimal("0.00")
    assert bill_entry.running_balance == Decimal("200.00")

    assert payment_entry.entry_type == "payment"
    assert payment_entry.debit == Decimal("0.00")
    assert payment_entry.credit == Decimal("50.00")
    assert payment_entry.running_balance == Decimal("150.00")
