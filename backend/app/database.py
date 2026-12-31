import os
from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+psycopg://hariharan:change-this-local-password@localhost:5432/hariharan",
)

engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)

class Base(DeclarativeBase):
    pass

def ensure_dev_schema_updates():
    """Apply additive local-development column updates for existing tables."""
    statements = [
        "ALTER TABLE product_skus ADD COLUMN IF NOT EXISTS wholesale_price NUMERIC(12, 2)",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS bill_number VARCHAR(40)",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS walk_in_name VARCHAR(150)",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS walk_in_phone VARCHAR(25)",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS subtotal_amount NUMERIC(12, 2) NOT NULL DEFAULT 0",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS extra_charges NUMERIC(12, 2) NOT NULL DEFAULT 0",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS extra_charges_label VARCHAR(100)",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS returned_amount NUMERIC(12, 2) NOT NULL DEFAULT 0",
        "UPDATE sales SET subtotal_amount = total_amount WHERE subtotal_amount = 0 AND total_amount > 0",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS notes TEXT",
        "ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS returned_packs BIGINT NOT NULL DEFAULT 0",
        "ALTER TABLE inventory_transactions ADD COLUMN IF NOT EXISTS supplier_id BIGINT REFERENCES suppliers(id)",
        "ALTER TABLE inventory_transactions ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12, 2)",
        "ALTER TABLE payments ADD COLUMN IF NOT EXISTS notes TEXT",
    ]
    with engine.begin() as conn:
        for stmt in statements:
            conn.execute(text(stmt))

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
