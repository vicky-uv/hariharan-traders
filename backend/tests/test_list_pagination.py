"""Tests for limit/offset pagination on the list endpoints' service layer."""

from decimal import Decimal

from app.services import (
    list_inventory_transactions,
    list_payments,
    list_sales,
)


def test_list_sales_paginates_newest_first(
    db, business, sku_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=20)
    created = [
        create_sale_helper(business, sku, qty=1, paid_amount=Decimal("100.00"))
        for _ in range(3)
    ]

    first_page = list_sales(db, business.id, limit=2, offset=0)
    assert [s.id for s in first_page] == [created[2].id, created[1].id]

    second_page = list_sales(db, business.id, limit=2, offset=2)
    assert [s.id for s in second_page] == [created[0].id]

    # Offset past the end returns an empty page rather than wrapping.
    assert list_sales(db, business.id, limit=10, offset=10) == []


def test_list_payments_paginates(
    db, business, sku_factory, create_sale_helper
):
    sku = sku_factory(business, opening_packs=20)
    for _ in range(3):
        create_sale_helper(business, sku, qty=1, paid_amount=Decimal("100.00"))

    page = list_payments(db, business.id, limit=2, offset=0)
    assert len(page) == 2
    rest = list_payments(db, business.id, limit=2, offset=2)
    assert len(rest) == 1
    assert page[0].id != rest[0].id

    assert list_payments(db, business.id, limit=10, offset=10) == []


def test_list_inventory_transactions_paginates(
    db, business, sku_factory, create_sale_helper
):
    # Opening stock (1 ledger row) + 3 sales (3 sale_out rows) = 4 rows.
    sku = sku_factory(business, opening_packs=10)
    for _ in range(3):
        create_sale_helper(business, sku, qty=1, paid_amount=Decimal("100.00"))

    first = list_inventory_transactions(db, business.id, limit=2, offset=0)
    second = list_inventory_transactions(db, business.id, limit=2, offset=2)
    assert len(first) == 2
    assert len(second) == 2
    first_ids = {t.id for t in first}
    second_ids = {t.id for t in second}
    assert first_ids.isdisjoint(second_ids)

    assert (
        list_inventory_transactions(db, business.id, limit=10, offset=10) == []
    )
