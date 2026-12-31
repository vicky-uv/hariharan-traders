"""Tests for editing customers and merging duplicate accounts."""

from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.schemas import CustomerUpdate, PaymentCreate
from app.services import (
    get_customer_statement,
    list_customers_with_balances,
    merge_customers,
    record_customer_payment,
    update_customer,
)


def test_update_customer_fields_without_touching_others(db, business, customer_factory):
    customer = customer_factory(business, name="Old Name", phone="111", customer_type="retail")

    updated = update_customer(
        db, business.id, customer.id, CustomerUpdate(name="New Name", customer_type="wholesale")
    )

    assert updated.name == "New Name"
    assert updated.customer_type == "wholesale"
    assert updated.phone == "111"  # not in the payload -> unchanged


def test_update_customer_blank_name_rejected(db, business, customer_factory):
    customer = customer_factory(business)
    with pytest.raises(Exception):
        CustomerUpdate(name="   ")


def test_update_unknown_customer_404(db, business):
    with pytest.raises(HTTPException) as exc_info:
        update_customer(db, business.id, 999999, CustomerUpdate(name="X"))
    assert exc_info.value.status_code == 404


def test_merge_reassigns_bills_and_payments_to_target(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=20)
    duplicate = customer_factory(business, name="Duplicate Shop", phone="9000000000")
    main = customer_factory(business, name="Main Shop", phone="9000000001")

    # Duplicate: one ₹100 credit bill and a ₹40 payment against it.
    create_sale_helper(business, sku, qty=1, customer=duplicate)
    record_customer_payment(
        db,
        business.id,
        PaymentCreate(customer_id=duplicate.id, amount=Decimal("40.00")),
    )
    # Main: one ₹200 bill.
    create_sale_helper(business, sku, qty=2, customer=main)

    merged = merge_customers(db, business.id, duplicate.id, main.id)
    assert merged.id == main.id

    active = list_customers_with_balances(db, business.id)
    active_ids = {c.id for c in active}
    assert duplicate.id not in active_ids  # source deactivated
    assert main.id in active_ids

    main_row = next(c for c in active if c.id == main.id)
    assert main_row.total_billed == Decimal("300.00")
    assert main_row.total_paid == Decimal("40.00")
    assert main_row.outstanding_balance == Decimal("260.00")

    statement = get_customer_statement(db, business.id, main.id)
    bill_entries = [e for e in statement.entries if e.entry_type == "bill"]
    payment_entries = [e for e in statement.entries if e.entry_type == "payment"]
    assert len(bill_entries) == 2
    assert len(payment_entries) == 1


def test_merge_same_customer_rejected(db, business, customer_factory):
    customer = customer_factory(business)
    with pytest.raises(HTTPException) as exc_info:
        merge_customers(db, business.id, customer.id, customer.id)
    assert exc_info.value.status_code == 400


def test_merge_unknown_customer_404(db, business, customer_factory):
    customer = customer_factory(business)
    with pytest.raises(HTTPException) as exc_info:
        merge_customers(db, business.id, 999999, customer.id)
    assert exc_info.value.status_code == 404
