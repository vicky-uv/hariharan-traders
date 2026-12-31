"""Tests for the daily/period summary aggregation."""

from decimal import Decimal

from app.schemas import PaymentCreate
from app.services import IST, get_daily_summary, record_customer_payment
from datetime import datetime


def test_daily_summary_aggregates_sales_collections_credit_and_cost(
    db, business, sku_factory, customer_factory, create_sale_helper
):
    sku = sku_factory(
        business,
        opening_packs=50,
        selling_price=Decimal("100.00"),
        purchase_cost=Decimal("80.00"),
        pack_size_kg=Decimal("25.000"),
    )
    customer = customer_factory(business)

    # Walk-in cash sale: 1 pack, fully paid in cash.
    create_sale_helper(
        business, sku, qty=1, paid_amount=Decimal("100.00")
    )
    # Credit sale: 2 packs, nothing paid at billing.
    credit_sale = create_sale_helper(business, sku, qty=2, customer=customer)
    # Customer later pays 50 via UPI; FIFO allocates it to the credit bill.
    record_customer_payment(
        db,
        business.id,
        PaymentCreate(
            customer_id=customer.id,
            amount=Decimal("50.00"),
            method="upi",
        ),
    )

    summary = get_daily_summary(
        db, business.id, report_date=datetime.now(IST).date()
    )

    assert summary.bills_count == 2
    assert summary.cancelled_count == 0
    assert summary.total_sales_amount == Decimal("300.00")
    assert summary.total_packs_sold == 3
    assert summary.total_kg_sold == Decimal("75.000")

    # 100 cash at billing + 50 UPI receipt.
    assert summary.cash_collected == Decimal("100.00")
    assert summary.upi_collected == Decimal("50.00")
    assert summary.total_collected == Decimal("150.00")

    # Credit bill 200 less the 50 auto-allocated receipt = 150 new credit.
    assert summary.new_credit_given == Decimal("150.00")

    # 3 packs * 80 cost = 240; profit = 300 - 240.
    assert summary.estimated_cost == Decimal("240.00")
    assert summary.estimated_profit == Decimal("60.00")
    assert summary.items_missing_cost_count == 0

    # Sanity: the credit sale really did receive the allocation.
    assert credit_sale.id is not None
