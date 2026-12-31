"""Pytest setup for the Hariharan Traders backend.

The suite tests the service layer (the transaction / inventory-ledger /
payment core) against a **real Postgres** database, because row locks
(``SELECT ... FOR UPDATE``) and database constraints are part of the behaviour
under test.

Every test runs against the dedicated ``hariharan_test`` database. The
``DATABASE_URL`` is rewritten to that database *before* any ``app.*`` module
is imported, and a hard assertion refuses to run if the resolved database is
not the test database — so the dev/prod data can never be truncated by a test
run.
"""

import os
from decimal import Decimal

# --- Rewrite DATABASE_URL to the isolated test DB before importing app code ---
_raw_url = os.environ.get("DATABASE_URL", "")
if _raw_url:
    _last_segment = _raw_url.rsplit("/", 1)[-1]
    if not _last_segment.startswith("hariharan_test"):
        _base = _raw_url.rsplit("/", 1)[0]
        os.environ["DATABASE_URL"] = f"{_base}/hariharan_test"

import pytest  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app import models  # noqa: E402,F401  (import registers all tables on Base.metadata)
from app.database import Base, SessionLocal, engine  # noqa: E402
from app.models import (  # noqa: E402
    Business,
    Customer,
    InventoryTransaction,
    Product,
    ProductSKU,
)


@pytest.fixture(scope="session", autouse=True)
def _prepare_test_schema():
    """Prepare the test schema.

    By default the schema is (re)created directly from the models. When
    ``TEST_USE_ALEMBIC=1`` is set, the schema is expected to have been created
    by ``alembic upgrade head`` already, so the suite runs against the exact
    migration-built schema and does not drop/recreate it.
    """
    assert engine.url.database == "hariharan_test", (
        "Refusing to run tests against a non-test database: "
        f"{engine.url.database!r}. Set DATABASE_URL to a .../hariharan_test database."
    )
    if os.environ.get("TEST_USE_ALEMBIC") == "1":
        yield
        engine.dispose()
        return

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield
    Base.metadata.drop_all(engine)
    engine.dispose()


@pytest.fixture()
def db():
    """A session per test; all tables are truncated afterwards.

    The service code commits its own transactions, so rollback-based
    isolation would not work. TRUNCATE ... RESTART IDENTITY CASCADE gives
    every test a clean, predictable slate.
    """
    session = SessionLocal()
    try:
        yield session
    finally:
        session.rollback()
        table_names = ", ".join(table.name for table in Base.metadata.sorted_tables)
        session.execute(
            text(f"TRUNCATE TABLE {table_names} RESTART IDENTITY CASCADE")
        )
        session.commit()
        session.close()


# --------------------------------------------------------------------------- #
# Factories
# --------------------------------------------------------------------------- #


@pytest.fixture()
def business(db):
    b = Business(name="Hariharan Test Traders")
    db.add(b)
    db.commit()
    db.refresh(b)
    return b


@pytest.fixture()
def sku_factory(db):
    counter = {"n": 0}

    def _make(
        business,
        *,
        sku=None,
        product_name="Premium Ponni Rice",
        pack_size_kg=Decimal("25.000"),
        selling_price=Decimal("100.00"),
        wholesale_price=Decimal("90.00"),
        purchase_cost=Decimal("80.00"),
        opening_packs=0,
    ):
        counter["n"] += 1
        sku_code = sku or f"RICE-{counter['n']:03d}"

        product = Product(business_id=business.id, name=product_name)
        db.add(product)
        db.flush()

        sku_row = ProductSKU(
            business_id=business.id,
            product_id=product.id,
            sku=sku_code,
            pack_size_kg=pack_size_kg,
            selling_price=selling_price,
            wholesale_price=wholesale_price,
            purchase_cost=purchase_cost,
        )
        db.add(sku_row)
        db.flush()

        if opening_packs:
            db.add(
                InventoryTransaction(
                    business_id=business.id,
                    sku_id=sku_row.id,
                    transaction_type="opening_stock",
                    quantity_change_packs=opening_packs,
                    note="test opening stock",
                )
            )
        db.commit()
        db.refresh(sku_row)
        return sku_row

    return _make


@pytest.fixture()
def customer_factory(db):
    def _make(
        business,
        *,
        name="Ramesh",
        phone="9000000000",
        customer_type="retail",
    ):
        customer = Customer(
            business_id=business.id,
            name=name,
            phone=phone,
            customer_type=customer_type,
        )
        db.add(customer)
        db.commit()
        db.refresh(customer)
        return customer

    return _make


@pytest.fixture()
def create_sale_helper(db):
    from app.schemas import SaleCreate, SaleItemCreate
    from app.services import create_sale

    def _create(
        business,
        sku,
        *,
        qty=1,
        unit_price=None,
        customer=None,
        paid_amount=Decimal("0.00"),
        discount_amount=Decimal("0.00"),
        extra_charges=Decimal("0.00"),
        payment_method="cash",
    ):
        payload = SaleCreate(
            customer_id=customer.id if customer is not None else None,
            items=[
                SaleItemCreate(
                    sku_id=sku.id,
                    quantity_packs=qty,
                    unit_price=unit_price,
                )
            ],
            discount_amount=discount_amount,
            extra_charges=extra_charges,
            paid_amount=paid_amount,
            payment_method=payment_method,
        )
        return create_sale(db, business.id, payload)

    return _create
