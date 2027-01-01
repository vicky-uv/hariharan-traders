from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from pydantic import BaseModel, Field, ConfigDict, field_validator, model_validator

class BusinessProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    address: str | None = None
    phone: str | None = None
    gstin: str | None = None
    upi_id: str | None = None
    invoice_footer: str | None = None

class BusinessProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=150)
    address: str | None = Field(default=None, max_length=300)
    phone: str | None = Field(default=None, max_length=25)
    gstin: str | None = Field(default=None, max_length=20)
    upi_id: str | None = Field(default=None, max_length=100)
    invoice_footer: str | None = Field(default=None, max_length=300)

class ProductCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    variety: str | None = Field(default=None, max_length=100)
    brand: str | None = Field(default=None, max_length=100)

    @field_validator("name")
    @classmethod
    def name_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Product name cannot be blank")
        return value

class ProductOut(ProductCreate):
    model_config = ConfigDict(from_attributes=True)
    id: int
    is_active: bool

class SKUCreate(BaseModel):
    product_id: int
    sku: str = Field(min_length=1, max_length=60)
    pack_size_kg: Decimal = Field(gt=0, max_digits=10, decimal_places=3)
    selling_price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    wholesale_price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    purchase_cost: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    reorder_level_packs: int = Field(default=5, ge=0, le=1_000_000)

    @field_validator("sku")
    @classmethod
    def sku_not_blank(cls, value: str) -> str:
        value = value.strip().upper()
        if not value:
            raise ValueError("SKU code cannot be blank")
        return value

class SKUPriceUpdate(BaseModel):
    selling_price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    wholesale_price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    purchase_cost: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    reorder_level_packs: int | None = Field(default=None, ge=0, le=1_000_000)

class SKUOut(BaseModel):
    id: int
    product_id: int
    product_name: str
    sku: str
    pack_size_kg: Decimal
    selling_price: Decimal | None
    wholesale_price: Decimal | None
    purchase_cost: Decimal | None
    stock_packs: int = 0
    stock_kg: Decimal = Decimal("0.000")
    loose_stock_kg: Decimal = Decimal("0.000")
    reorder_level_packs: int = 5
    is_active: bool

class CustomerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    phone: str | None = Field(default=None, max_length=25)
    customer_type: Literal["retail", "wholesale"] = "retail"
    # Optional pre-existing credit (udhaar) at go-live. Stored as a synthetic
    # opening-balance sale so the existing FIFO/statement logic handles it.
    opening_balance: Decimal | None = Field(
        default=None, ge=0, max_digits=12, decimal_places=2
    )
    opening_date: date | None = None

    @field_validator("name")
    @classmethod
    def customer_name_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Customer name cannot be blank")
        return value

class OpeningBalanceUpdate(BaseModel):
    amount: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    opening_date: date | None = None

class CustomerUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=150)
    phone: str | None = Field(default=None, max_length=25)
    customer_type: Literal["retail", "wholesale"] | None = None

    @field_validator("name")
    @classmethod
    def customer_name_not_blank(cls, value: str | None) -> str | None:
        if value is not None:
            value = value.strip()
            if not value:
                raise ValueError("Customer name cannot be blank")
        return value

class CustomerMergeRequest(BaseModel):
    source_customer_id: int
    target_customer_id: int

class CustomerOut(CustomerCreate):
    model_config = ConfigDict(from_attributes=True)
    id: int
    opening_balance: Decimal = Decimal("0.00")
    total_billed: Decimal = Decimal("0.00")
    total_paid: Decimal = Decimal("0.00")
    outstanding_balance: Decimal = Decimal("0.00")

class SupplierCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    phone: str | None = Field(default=None, max_length=25)

    @field_validator("name")
    @classmethod
    def supplier_name_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Supplier name cannot be blank")
        return value

class SupplierOut(SupplierCreate):
    model_config = ConfigDict(from_attributes=True)
    id: int
    is_active: bool

class InventoryTransactionCreate(BaseModel):
    sku_id: int
    transaction_type: Literal["purchase_in", "opening_stock", "adjustment_in", "adjustment_out"]
    quantity_packs: int = Field(gt=0)
    supplier_id: int | None = None
    unit_cost: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    note: str | None = Field(default=None, max_length=500)

class OpenBagRequest(BaseModel):
    packs: int = Field(default=1, ge=1, le=100000)
    note: str | None = Field(default=None, max_length=500)

class StocktakeCreate(BaseModel):
    sku_id: int
    counted_packs: int | None = Field(default=None, ge=0)
    counted_loose_kg: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=3)
    note: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _at_least_one_count(self):
        if self.counted_packs is None and self.counted_loose_kg is None:
            raise ValueError("Provide counted_packs and/or counted_loose_kg")
        return self

class InventoryTransactionOut(BaseModel):
    id: int
    sku_id: int
    sku: str
    product_name: str
    pack_size_kg: Decimal
    supplier_id: int | None
    supplier_name: str | None
    transaction_type: str
    quantity_change_packs: int
    quantity_change_kg: Decimal = Decimal("0.000")
    weight_change_kg: Decimal
    unit_cost: Decimal | None
    reference_type: str | None
    reference_id: int | None
    note: str | None
    created_at: datetime

class StocktakeResultOut(BaseModel):
    previous_packs: int
    counted_packs: int
    delta_packs: int
    previous_loose_kg: Decimal = Decimal("0.000")
    counted_loose_kg: Decimal = Decimal("0.000")
    delta_loose_kg: Decimal = Decimal("0.000")
    transaction: InventoryTransactionOut | None = None
    kg_transaction: InventoryTransactionOut | None = None

class SaleItemCreate(BaseModel):
    sku_id: int
    quantity_packs: int | None = Field(default=None, gt=0)
    quantity_kg: Decimal | None = Field(default=None, gt=0, max_digits=10, decimal_places=3)
    unit_price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)

    @model_validator(mode="after")
    def _exactly_one_quantity_unit(self):
        if (self.quantity_packs is None) == (self.quantity_kg is None):
            raise ValueError("Provide exactly one of quantity_packs (bags) or quantity_kg (loose weight)")
        return self

class SaleCreate(BaseModel):
    customer_id: int | None = None
    walk_in_name: str | None = Field(default=None, max_length=150)
    walk_in_phone: str | None = Field(default=None, max_length=25)
    channel: Literal["in_store", "website"] = "in_store"
    items: list[SaleItemCreate] = Field(min_length=1)
    discount_amount: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=12, decimal_places=2)
    extra_charges: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=12, decimal_places=2)
    extra_charges_label: str | None = Field(default=None, max_length=100)
    paid_amount: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=12, decimal_places=2)
    payment_method: Literal["cash", "upi", "card", "bank_transfer"] = "cash"
    payment_reference: str | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=500)

class SaleItemOut(BaseModel):
    id: int
    sku_id: int
    sku: str
    product_name: str
    pack_size_kg: Decimal
    quantity_packs: int
    returned_packs: int
    net_packs: int
    quantity_kg: Decimal | None = None
    returned_kg: Decimal = Decimal("0.000")
    net_kg: Decimal | None = None
    total_kg: Decimal
    unit_price: Decimal
    line_total: Decimal

class SaleOut(BaseModel):
    id: int
    bill_number: str
    customer_id: int | None
    customer_name: str | None
    customer_type: str | None
    walk_in_name: str | None = None
    walk_in_phone: str | None = None
    channel: str
    status: str
    payment_status: Literal["paid", "partial", "credit", "cancelled"]
    subtotal_amount: Decimal
    discount_amount: Decimal
    extra_charges: Decimal
    extra_charges_label: str | None
    total_amount: Decimal
    returned_amount: Decimal
    net_total: Decimal
    paid_amount: Decimal
    balance_due: Decimal
    notes: str | None
    created_at: datetime
    items: list[SaleItemOut]

class SaleReturnItemCreate(BaseModel):
    sale_item_id: int
    quantity_packs: int | None = Field(default=None, gt=0)
    quantity_kg: Decimal | None = Field(default=None, gt=0, max_digits=10, decimal_places=3)

    @model_validator(mode="after")
    def _exactly_one_return_unit(self):
        if (self.quantity_packs is None) == (self.quantity_kg is None):
            raise ValueError("Provide exactly one of quantity_packs or quantity_kg to return")
        return self

class SaleReturnRequest(BaseModel):
    items: list[SaleReturnItemCreate] = Field(min_length=1)
    reason: str | None = Field(default=None, max_length=300)
    refund_method: Literal["cash", "upi", "card", "bank_transfer"] | None = None

class SaleCancelRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=300)
    refund_method: Literal["cash", "upi", "card", "bank_transfer"] | None = None

class DailySummaryOut(BaseModel):
    period: Literal["daily", "weekly", "monthly", "custom"] = "daily"
    report_date: date
    start_date: date
    end_date: date
    bills_count: int
    cancelled_count: int
    total_sales_amount: Decimal
    total_packs_sold: int
    total_kg_sold: Decimal
    cash_collected: Decimal
    upi_collected: Decimal
    card_collected: Decimal
    bank_transfer_collected: Decimal
    total_collected: Decimal
    new_credit_given: Decimal
    estimated_cost: Decimal
    estimated_profit: Decimal
    items_missing_cost_count: int
    low_stock_skus: list[SKUOut]

class PaymentCreate(BaseModel):
    customer_id: int
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    method: Literal["cash", "upi", "card", "bank_transfer"] = "cash"
    sale_id: int | None = None
    reference: str | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=500)

class PaymentAllocationOut(BaseModel):
    sale_id: int
    bill_number: str
    amount: Decimal

class PaymentOut(BaseModel):
    id: int
    customer_id: int | None
    customer_name: str | None
    amount: Decimal
    method: str
    reference: str | None
    notes: str | None
    created_at: datetime
    allocations: list[PaymentAllocationOut]

class CustomerStatementEntry(BaseModel):
    entry_type: Literal["bill", "payment", "refund", "cancelled_bill", "opening_balance"]
    date: datetime
    reference: str
    description: str
    debit: Decimal
    credit: Decimal
    running_balance: Decimal

class CustomerStatementOut(BaseModel):
    customer: CustomerOut
    entries: list[CustomerStatementEntry]


# --------------------------------------------------------------------------- #
# Auth, staff and audit
# --------------------------------------------------------------------------- #
class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=60)
    password: str = Field(min_length=1, max_length=200)


class SetupRequest(BaseModel):
    # Optional because an existing shop (the friend's real DB) already has a
    # business row; only brand-new databases need a name.
    business_name: str | None = Field(default=None, max_length=150)
    full_name: str = Field(min_length=1, max_length=150)
    username: str = Field(min_length=3, max_length=60)
    password: str = Field(min_length=6, max_length=200)

    @field_validator("username")
    @classmethod
    def _username_format(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not all(ch.isalnum() or ch in "._-" for ch in cleaned):
            raise ValueError("Username may contain letters, numbers, dot, underscore or hyphen")
        return cleaned


class StaffCreate(BaseModel):
    full_name: str = Field(min_length=1, max_length=150)
    username: str = Field(min_length=3, max_length=60)
    role: Literal["owner", "manager", "cashier"] = "cashier"
    password: str | None = Field(default=None, min_length=6, max_length=200)
    pin: str | None = Field(default=None, min_length=4, max_length=12)

    @field_validator("username")
    @classmethod
    def _username_format(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not all(ch.isalnum() or ch in "._-" for ch in cleaned):
            raise ValueError("Username may contain letters, numbers, dot, underscore or hyphen")
        return cleaned

    @field_validator("pin")
    @classmethod
    def _pin_digits(cls, value: str | None) -> str | None:
        if value is not None and not value.isdigit():
            raise ValueError("PIN must be digits only")
        return value

    @model_validator(mode="after")
    def _need_credential(self):
        if not self.password and not self.pin:
            raise ValueError("Provide a password or a PIN for the staff account")
        return self


class StaffUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=150)
    role: Literal["owner", "manager", "cashier"] | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=6, max_length=200)
    pin: str | None = Field(default=None, min_length=4, max_length=12)

    @field_validator("pin")
    @classmethod
    def _pin_digits(cls, value: str | None) -> str | None:
        if value is not None and not value.isdigit():
            raise ValueError("PIN must be digits only")
        return value


class StaffOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    business_id: int
    full_name: str
    username: str
    role: str
    is_active: bool
    last_login_at: datetime | None = None
    created_at: datetime


class AuthSessionOut(BaseModel):
    token: str
    token_type: str = "bearer"
    staff: StaffOut
    business_id: int
    business: BusinessProfileOut


class AuthStatusOut(BaseModel):
    setup_required: bool
    business_name: str | None = None


class AuthMeOut(BaseModel):
    staff: StaffOut
    business_id: int
    business: BusinessProfileOut


class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    business_id: int | None
    staff_id: int | None
    actor_name: str | None
    action: str
    entity_type: str | None
    entity_id: str | None
    summary: str | None
    details: dict | None
    ip_address: str | None
    created_at: datetime
