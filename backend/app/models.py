from datetime import datetime
from decimal import Decimal
from sqlalchemy import (
    BigInteger, Boolean, DateTime, ForeignKey, JSON, Numeric, String, Text,
    CheckConstraint, UniqueConstraint, func, text
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .database import Base

class Business(Base):
    __tablename__ = "businesses"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    # Optional invoice / contact profile shown on bills, statements and the
    # app header. Nullable so existing businesses keep working until set.
    address: Mapped[str | None] = mapped_column(String(300))
    phone: Mapped[str | None] = mapped_column(String(25))
    gstin: Mapped[str | None] = mapped_column(String(20))
    upi_id: Mapped[str | None] = mapped_column(String(100))
    invoice_footer: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    variety: Mapped[str | None] = mapped_column(String(100))
    brand: Mapped[str | None] = mapped_column(String(100))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    skus: Mapped[list["ProductSKU"]] = relationship(back_populates="product")

class ProductSKU(Base):
    __tablename__ = "product_skus"
    __table_args__ = (
        UniqueConstraint("business_id", "sku", name="uq_business_sku"),
        CheckConstraint("pack_size_kg > 0", name="ck_pack_size_positive"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False, index=True)
    sku: Mapped[str] = mapped_column(String(60), nullable=False)
    pack_size_kg: Mapped[Decimal] = mapped_column(Numeric(10, 3), nullable=False)
    selling_price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    wholesale_price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    purchase_cost: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    # Low-stock threshold in sellable packs; the dashboard flags the SKU when
    # on-hand stock is at or below this (replaces the old hardcoded 5).
    reorder_level_packs: Mapped[int] = mapped_column(
        BigInteger, default=5, server_default=text("5"), nullable=False
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    product: Mapped[Product] = relationship(back_populates="skus")

class Customer(Base):
    __tablename__ = "customers"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(25))
    customer_type: Mapped[str] = mapped_column(String(30), default="retail")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

class Supplier(Base):
    __tablename__ = "suppliers"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(25))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

class Sale(Base):
    __tablename__ = "sales"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customers.id"), index=True)
    walk_in_name: Mapped[str | None] = mapped_column(String(150))
    walk_in_phone: Mapped[str | None] = mapped_column(String(25))
    bill_number: Mapped[str | None] = mapped_column(String(40), index=True)
    channel: Mapped[str] = mapped_column(String(20), default="in_store")  # in_store / website
    status: Mapped[str] = mapped_column(String(20), default="confirmed")
    # True for the synthetic, item-less "opening balance brought forward"
    # receivable created when a customer is entered with pre-existing udhaar.
    # It participates in balances/FIFO/statements but is hidden from bills,
    # sales reports and returns/cancellation flows.
    is_opening: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    external_order_id: Mapped[str | None] = mapped_column(String(100), index=True)
    subtotal_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"), server_default=text("0"), nullable=False)
    discount_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"), server_default=text("0"), nullable=False)
    extra_charges: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"), server_default=text("0"), nullable=False)
    extra_charges_label: Mapped[str | None] = mapped_column(String(100))
    total_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    returned_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"), server_default=text("0"), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    items: Mapped[list["SaleItem"]] = relationship(back_populates="sale", cascade="all, delete-orphan")
    allocations: Mapped[list["PaymentAllocation"]] = relationship(back_populates="sale", cascade="all, delete-orphan")

class SaleItem(Base):
    __tablename__ = "sale_items"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id"), nullable=False, index=True)
    sku_id: Mapped[int] = mapped_column(ForeignKey("product_skus.id"), nullable=False)
    # Bag lines use quantity_packs (>0) with quantity_kg NULL. Loose-bin lines
    # use quantity_kg (>0, sold by weight) with quantity_packs = 0.
    quantity_packs: Mapped[int] = mapped_column(BigInteger, nullable=False)
    quantity_kg: Mapped[Decimal | None] = mapped_column(Numeric(10, 3))
    returned_packs: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"), nullable=False)
    returned_kg: Mapped[Decimal] = mapped_column(Numeric(10, 3), default=Decimal("0"), server_default=text("0"), nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    line_total: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    sale: Mapped[Sale] = relationship(back_populates="items")

class InventoryTransaction(Base):
    __tablename__ = "inventory_transactions"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    sku_id: Mapped[int] = mapped_column(ForeignKey("product_skus.id"), nullable=False, index=True)
    supplier_id: Mapped[int | None] = mapped_column(ForeignKey("suppliers.id"), index=True)
    transaction_type: Mapped[str] = mapped_column(String(30), nullable=False)
    quantity_change_packs: Mapped[int] = mapped_column(BigInteger, nullable=False)
    # Signed loose-bin kg movement. Zero for bag-only movements; an open-bag
    # conversion row carries BOTH packs=-n and kg=+n*pack_size (net kg zero).
    quantity_change_kg: Mapped[Decimal] = mapped_column(
        Numeric(12, 3), default=Decimal("0"), server_default=text("0"), nullable=False
    )
    unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    reference_type: Mapped[str | None] = mapped_column(String(30))
    reference_id: Mapped[int | None] = mapped_column(BigInteger)
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

class Payment(Base):
    __tablename__ = "payments"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customers.id"), index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    method: Mapped[str] = mapped_column(String(20), nullable=False)
    reference: Mapped[str | None] = mapped_column(String(100))
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    allocations: Mapped[list["PaymentAllocation"]] = relationship(back_populates="payment", cascade="all, delete-orphan")

class PaymentAllocation(Base):
    __tablename__ = "payment_allocations"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_allocation_amount_positive"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    payment_id: Mapped[int] = mapped_column(ForeignKey("payments.id"), nullable=False, index=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id"), nullable=False, index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    payment: Mapped[Payment] = relationship(back_populates="allocations")
    sale: Mapped[Sale] = relationship(back_populates="allocations")


class StaffUser(Base):
    """A login for the shop. Roles: owner / manager / cashier.

    A user may have a strong password (owner/manager) and/or a numeric PIN
    (cashier quick login); the same login endpoint verifies either hash.
    """

    __tablename__ = "staff_users"
    __table_args__ = (
        # Usernames are globally unique so login is unambiguous; this product
        # is deployed as one private instance per shop (one business per DB).
        UniqueConstraint("username", name="uq_staff_username"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), nullable=False, index=True)
    full_name: Mapped[str] = mapped_column(String(150), nullable=False)
    # Stored normalised to lower-case. UniqueConstraint below also indexes it.
    username: Mapped[str] = mapped_column(String(60), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="cashier", server_default=text("'cashier'"))
    password_hash: Mapped[str | None] = mapped_column(String(255))
    pin_hash: Mapped[str | None] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"), nullable=False)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class AuditLog(Base):
    """Append-only record of who did what, for accountability and disputes."""

    __tablename__ = "audit_logs"
    __table_args__ = (
        # Fast per-business, newest-first audit viewer.
        # (business_id is nullable so pre-authentication events can be stored.)
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    business_id: Mapped[int | None] = mapped_column(ForeignKey("businesses.id"), index=True)
    staff_id: Mapped[int | None] = mapped_column(
        ForeignKey("staff_users.id", ondelete="SET NULL"), index=True
    )
    actor_name: Mapped[str | None] = mapped_column(String(150))
    action: Mapped[str] = mapped_column(String(60), nullable=False, index=True)
    entity_type: Mapped[str | None] = mapped_column(String(40))
    entity_id: Mapped[str | None] = mapped_column(String(60))
    summary: Mapped[str | None] = mapped_column(Text)
    details: Mapped[dict | None] = mapped_column(JSON)
    ip_address: Mapped[str | None] = mapped_column(String(45))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
