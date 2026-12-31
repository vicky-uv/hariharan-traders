import calendar
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from .models import (
    Business,
    Customer,
    InventoryTransaction,
    Payment,
    PaymentAllocation,
    Product,
    ProductSKU,
    Sale,
    SaleItem,
    Supplier,
)
from .schemas import (
    CustomerOut,
    CustomerStatementEntry,
    CustomerStatementOut,
    DailySummaryOut,
    InventoryTransactionCreate,
    InventoryTransactionOut,
    PaymentAllocationOut,
    PaymentCreate,
    PaymentOut,
    SKUOut,
    SaleCancelRequest,
    SaleCreate,
    SaleItemOut,
    SaleOut,
    SaleReturnRequest,
    StocktakeCreate,
    StocktakeResultOut,
)

IST = timezone(timedelta(hours=5, minutes=30))


def get_business_or_404(db: Session, business_id: int) -> Business:
    business = db.get(Business, business_id)
    if not business:
        raise HTTPException(status_code=404, detail="Business not found")
    return business


def _blank_to_none(value):
    if value is None:
        return None
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


def update_business_profile(
    db: Session, business_id: int, payload
) -> Business:
    business = get_business_or_404(db, business_id)
    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(business, field, _blank_to_none(value))
    db.commit()
    db.refresh(business)
    return business


def get_sku_stock_maps(
    db: Session, business_id: int, sku_ids: list[int] | None = None
) -> tuple[dict[int, int], dict[int, Decimal]]:
    """Return (sealed-pack stock, loose-bin kg stock) per SKU from the ledger."""
    if sku_ids is not None and not sku_ids:
        return {}, {}
    stmt = (
        select(
            InventoryTransaction.sku_id,
            func.coalesce(func.sum(InventoryTransaction.quantity_change_packs), 0),
            func.coalesce(func.sum(InventoryTransaction.quantity_change_kg), 0),
        )
        .where(InventoryTransaction.business_id == business_id)
        .group_by(InventoryTransaction.sku_id)
    )
    if sku_ids is not None:
        stmt = stmt.where(InventoryTransaction.sku_id.in_(sku_ids))
    packs_map: dict[int, int] = {}
    kg_map: dict[int, Decimal] = {}
    for sku_id, total_packs, total_kg in db.execute(stmt).all():
        packs_map[sku_id] = int(total_packs)
        kg_map[sku_id] = Decimal(total_kg or 0).quantize(Decimal("0.001"))
    return packs_map, kg_map


def get_sku_stock_map(db: Session, business_id: int, sku_ids: list[int] | None = None) -> dict[int, int]:
    return get_sku_stock_maps(db, business_id, sku_ids)[0]


def get_sku_loose_kg_map(db: Session, business_id: int, sku_ids: list[int] | None = None) -> dict[int, Decimal]:
    return get_sku_stock_maps(db, business_id, sku_ids)[1]


def serialize_sku(
    sku: ProductSKU,
    product_name: str,
    stock_packs: int,
    loose_kg: Decimal = Decimal("0.000"),
) -> SKUOut:
    loose = Decimal(loose_kg or 0).quantize(Decimal("0.001"))
    stock_kg = (Decimal(stock_packs) * sku.pack_size_kg + loose).quantize(Decimal("0.001"))
    return SKUOut(
        id=sku.id,
        product_id=sku.product_id,
        product_name=product_name,
        sku=sku.sku,
        pack_size_kg=sku.pack_size_kg,
        selling_price=sku.selling_price,
        wholesale_price=sku.wholesale_price,
        purchase_cost=sku.purchase_cost,
        stock_packs=stock_packs,
        stock_kg=stock_kg,
        loose_stock_kg=loose,
        reorder_level_packs=int(sku.reorder_level_packs or 0),
        is_active=sku.is_active,
    )


def list_customers_with_balances(
    db: Session,
    business_id: int,
    search: str | None = None,
    limit: int | None = None,
) -> list[CustomerOut]:
    stmt = (
        select(Customer)
        .where(Customer.business_id == business_id, Customer.is_active.is_(True))
        .order_by(Customer.name)
    )
    cleaned_search = search.strip() if search else ""
    if cleaned_search:
        pattern = f"%{cleaned_search}%"
        stmt = stmt.where(
            or_(Customer.name.ilike(pattern), Customer.phone.ilike(pattern))
        )
    if limit is not None:
        stmt = stmt.limit(limit)

    customers = list(db.scalars(stmt).all())
    if not customers:
        return []

    customer_ids = [c.id for c in customers]
    # App bills only — the synthetic opening-balance sale is tracked separately
    # so "total billed" reflects bills created inside the system.
    billed_rows = db.execute(
        select(
            Sale.customer_id,
            func.coalesce(func.sum(Sale.total_amount - Sale.returned_amount), 0),
        )
        .where(
            Sale.business_id == business_id,
            Sale.customer_id.in_(customer_ids),
            Sale.status != "cancelled",
            Sale.is_opening.is_(False),
        )
        .group_by(Sale.customer_id)
    ).all()
    billed_map = {cid: Decimal(total) for cid, total in billed_rows}

    opening_rows = db.execute(
        select(Sale.customer_id, func.coalesce(func.sum(Sale.total_amount), 0))
        .where(
            Sale.business_id == business_id,
            Sale.customer_id.in_(customer_ids),
            Sale.status != "cancelled",
            Sale.is_opening.is_(True),
        )
        .group_by(Sale.customer_id)
    ).all()
    opening_map = {cid: Decimal(total) for cid, total in opening_rows}

    paid_rows = db.execute(
        select(Payment.customer_id, func.coalesce(func.sum(Payment.amount), 0))
        .where(
            Payment.business_id == business_id,
            Payment.customer_id.in_(customer_ids),
        )
        .group_by(Payment.customer_id)
    ).all()
    paid_map = {cid: Decimal(total) for cid, total in paid_rows}

    result: list[CustomerOut] = []
    for c in customers:
        billed = billed_map.get(c.id, Decimal("0.00")).quantize(Decimal("0.01"))
        opening = opening_map.get(c.id, Decimal("0.00")).quantize(Decimal("0.01"))
        paid = paid_map.get(c.id, Decimal("0.00")).quantize(Decimal("0.01"))
        result.append(
            CustomerOut(
                id=c.id,
                name=c.name,
                phone=c.phone,
                customer_type=c.customer_type,
                opening_balance=opening,
                total_billed=billed,
                total_paid=paid,
                outstanding_balance=(opening + billed - paid).quantize(Decimal("0.01")),
            )
        )
    return result


def upsert_customer_opening_balance(
    db: Session,
    business_id: int,
    customer_id: int,
    amount: Decimal,
    opening_date: date | None = None,
) -> CustomerOut:
    """Create/update/delete the synthetic opening-balance sale for a customer.

    The opening balance is stored as an item-less Sale with ``is_opening=True``
    so it automatically participates in receivable totals, FIFO allocation and
    statements. It can be edited freely until a payment is allocated against
    it; afterwards the books must be corrected through payments/refunds.
    """
    customer = db.scalar(
        select(Customer).where(
            Customer.id == customer_id,
            Customer.business_id == business_id,
            Customer.is_active.is_(True),
        )
    )
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found for this business")

    opening_sale = db.scalar(
        select(Sale).where(
            Sale.business_id == business_id,
            Sale.customer_id == customer.id,
            Sale.is_opening.is_(True),
        )
    )

    amount = Decimal(amount).quantize(Decimal("0.01"))
    opening_dt = datetime.combine(
        opening_date or datetime.now(IST).date(), time.min, tzinfo=IST
    )

    if opening_sale is not None:
        allocated = Decimal(
            db.scalar(
                select(func.coalesce(func.sum(PaymentAllocation.amount), 0)).where(
                    PaymentAllocation.sale_id == opening_sale.id
                )
            )
            or 0
        ).quantize(Decimal("0.01"))
        if allocated > Decimal("0.00"):
            raise HTTPException(
                status_code=409,
                detail=(
                    "Opening balance cannot be changed after payments have been "
                    "allocated against it. Reverse the related payment first, or "
                    "record a separate adjustment."
                ),
            )

    if amount <= Decimal("0.00"):
        if opening_sale is not None:
            db.delete(opening_sale)
            db.commit()
    elif opening_sale is None:
        opening_sale = Sale(
            business_id=business_id,
            customer_id=customer.id,
            bill_number=f"OPEN-{customer.id}",
            channel="in_store",
            status="confirmed",
            is_opening=True,
            subtotal_amount=amount,
            discount_amount=Decimal("0.00"),
            extra_charges=Decimal("0.00"),
            total_amount=amount,
            returned_amount=Decimal("0.00"),
            notes="Opening balance brought forward (pre-system credit)",
            created_at=opening_dt,
        )
        db.add(opening_sale)
        db.commit()
    else:
        opening_sale.total_amount = amount
        opening_sale.subtotal_amount = amount
        opening_sale.created_at = opening_dt
        db.commit()

    refreshed = list_customers_with_balances(db, business_id)
    return next(row for row in refreshed if row.id == customer.id)


def update_customer(
    db: Session, business_id: int, customer_id: int, payload
) -> CustomerOut:
    customer = db.scalar(
        select(Customer).where(
            Customer.id == customer_id,
            Customer.business_id == business_id,
            Customer.is_active.is_(True),
        )
    )
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found for this business")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(customer, field, _blank_to_none(value))
    db.commit()

    refreshed = list_customers_with_balances(db, business_id)
    return next(row for row in refreshed if row.id == customer_id)


def merge_customers(
    db: Session, business_id: int, source_id: int, target_id: int
) -> CustomerOut:
    """Merge a duplicate customer into another.

    Every sale and payment of the source is reassigned to the target; the
    source is then deactivated (not hard-deleted) so the operation is
    reversible at the database level. Balances are derived, so no totals need
    recomputing.
    """
    if source_id == target_id:
        raise HTTPException(
            status_code=400, detail="Choose two different customers to merge"
        )

    source = db.scalar(
        select(Customer)
        .where(Customer.id == source_id, Customer.business_id == business_id)
        .with_for_update()
    )
    target = db.scalar(
        select(Customer)
        .where(Customer.id == target_id, Customer.business_id == business_id)
        .with_for_update()
    )
    if not source or not target:
        raise HTTPException(status_code=404, detail="One or both customers were not found")

    for sale in db.scalars(
        select(Sale).where(Sale.business_id == business_id, Sale.customer_id == source_id)
    ).all():
        sale.customer_id = target_id

    for payment in db.scalars(
        select(Payment).where(
            Payment.business_id == business_id, Payment.customer_id == source_id
        )
    ).all():
        payment.customer_id = target_id

    source.is_active = False
    db.commit()

    refreshed = list_customers_with_balances(db, business_id)
    return next(row for row in refreshed if row.id == target_id)


def record_inventory_transaction(
    db: Session, business_id: int, payload: InventoryTransactionCreate
) -> InventoryTransactionOut:
    sku_row = db.execute(
        select(ProductSKU, Product.name)
        .join(Product, Product.id == ProductSKU.product_id)
        .where(
            ProductSKU.id == payload.sku_id,
            ProductSKU.business_id == business_id,
            ProductSKU.is_active.is_(True),
        )
        .with_for_update()
    ).first()
    if not sku_row:
        raise HTTPException(status_code=404, detail="SKU not found for this business")
    sku, product_name = sku_row

    supplier_name: str | None = None
    if payload.supplier_id is not None:
        supplier = db.scalar(
            select(Supplier).where(
                Supplier.id == payload.supplier_id,
                Supplier.business_id == business_id,
                Supplier.is_active.is_(True),
            )
        )
        if not supplier:
            raise HTTPException(status_code=404, detail="Supplier not found for this business")
        supplier_name = supplier.name

    change_packs = (
        -payload.quantity_packs
        if payload.transaction_type == "adjustment_out"
        else payload.quantity_packs
    )

    if change_packs < 0:
        current_stock = get_sku_stock_map(db, business_id, [sku.id]).get(sku.id, 0)
        if current_stock + change_packs < 0:
            raise HTTPException(
                status_code=409,
                detail=f"Insufficient stock for {sku.sku}: available {current_stock} packs, requested reduction {payload.quantity_packs} packs",
            )

    ref_type = "purchase" if payload.transaction_type == "purchase_in" else "adjustment"
    tx = InventoryTransaction(
        business_id=business_id,
        sku_id=sku.id,
        supplier_id=payload.supplier_id,
        transaction_type=payload.transaction_type,
        quantity_change_packs=change_packs,
        unit_cost=payload.unit_cost,
        reference_type=ref_type,
        note=payload.note.strip() if payload.note else None,
    )
    db.add(tx)
    db.commit()
    db.refresh(tx)

    weight_change = (
        Decimal(tx.quantity_change_packs) * sku.pack_size_kg
        + Decimal(tx.quantity_change_kg or 0)
    ).quantize(Decimal("0.001"))
    return InventoryTransactionOut(
        id=tx.id,
        sku_id=tx.sku_id,
        sku=sku.sku,
        product_name=product_name,
        pack_size_kg=sku.pack_size_kg,
        supplier_id=tx.supplier_id,
        supplier_name=supplier_name,
        transaction_type=tx.transaction_type,
        quantity_change_packs=tx.quantity_change_packs,
        quantity_change_kg=Decimal(tx.quantity_change_kg or 0).quantize(Decimal("0.001")),
        weight_change_kg=weight_change,
        unit_cost=tx.unit_cost,
        reference_type=tx.reference_type,
        reference_id=tx.reference_id,
        note=tx.note,
        created_at=tx.created_at,
    )


def record_stocktake(
    db: Session, business_id: int, payload: StocktakeCreate
) -> StocktakeResultOut:
    """Record a physical-count stocktake.

    The shop enters the absolute number of packs found on the shelf; the
    signed difference against the ledger balance is posted as an
    adjustment_in/adjustment_out row, so the ledger stays the single source of
    truth and every correction is auditable.
    """
    sku_row = db.execute(
        select(ProductSKU, Product.name)
        .join(Product, Product.id == ProductSKU.product_id)
        .where(
            ProductSKU.id == payload.sku_id,
            ProductSKU.business_id == business_id,
            ProductSKU.is_active.is_(True),
        )
        .with_for_update()
    ).first()
    if not sku_row:
        raise HTTPException(status_code=404, detail="SKU not found for this business")
    sku, product_name = sku_row

    packs_map, loose_map = get_sku_stock_maps(db, business_id, [sku.id])
    previous_packs = packs_map.get(sku.id, 0)
    previous_loose = loose_map.get(sku.id, Decimal("0"))
    user_note = payload.note.strip() if payload.note and payload.note.strip() else None

    counted_packs = payload.counted_packs if payload.counted_packs is not None else previous_packs
    counted_loose = (
        payload.counted_loose_kg if payload.counted_loose_kg is not None else previous_loose
    )
    delta_packs = int(counted_packs) - previous_packs
    delta_loose = (Decimal(counted_loose) - previous_loose).quantize(Decimal("0.001"))

    def _build_tx_out(tx: InventoryTransaction) -> InventoryTransactionOut:
        weight_change = (
            Decimal(tx.quantity_change_packs) * sku.pack_size_kg
            + Decimal(tx.quantity_change_kg or 0)
        ).quantize(Decimal("0.001"))
        return InventoryTransactionOut(
            id=tx.id,
            sku_id=tx.sku_id,
            sku=sku.sku,
            product_name=product_name,
            pack_size_kg=sku.pack_size_kg,
            supplier_id=None,
            supplier_name=None,
            transaction_type=tx.transaction_type,
            quantity_change_packs=tx.quantity_change_packs,
            quantity_change_kg=Decimal(tx.quantity_change_kg or 0).quantize(Decimal("0.001")),
            weight_change_kg=weight_change,
            unit_cost=None,
            reference_type=tx.reference_type,
            reference_id=tx.reference_id,
            note=tx.note,
            created_at=tx.created_at,
        )

    pack_tx_out: InventoryTransactionOut | None = None
    kg_tx_out: InventoryTransactionOut | None = None

    if delta_packs != 0:
        tx_type = "adjustment_in" if delta_packs > 0 else "adjustment_out"
        auto_note = (
            f"Stocktake: counted {counted_packs} packs vs system {previous_packs}; "
            f"adjustment {delta_packs:+d}."
        )
        note = f"{auto_note} {user_note}" if user_note else auto_note
        tx = InventoryTransaction(
            business_id=business_id,
            sku_id=sku.id,
            transaction_type=tx_type,
            quantity_change_packs=delta_packs,
            quantity_change_kg=Decimal("0"),
            reference_type="stocktake",
            note=note,
        )
        db.add(tx)
        db.flush()
        pack_tx_out = _build_tx_out(tx)

    if delta_loose != Decimal("0.000"):
        tx_type = "adjustment_in" if delta_loose > 0 else "adjustment_out"
        auto_note = (
            f"Stocktake loose bin: counted {counted_loose} kg vs system {previous_loose} kg; "
            f"adjustment {delta_loose:+} kg."
        )
        note = f"{auto_note} {user_note}" if user_note else auto_note
        kg_tx = InventoryTransaction(
            business_id=business_id,
            sku_id=sku.id,
            transaction_type=tx_type,
            quantity_change_packs=0,
            quantity_change_kg=delta_loose,
            reference_type="stocktake",
            note=note,
        )
        db.add(kg_tx)
        db.flush()
        kg_tx_out = _build_tx_out(kg_tx)

    if delta_packs != 0 or delta_loose != Decimal("0.000"):
        db.commit()

    return StocktakeResultOut(
        previous_packs=previous_packs,
        counted_packs=int(counted_packs),
        delta_packs=delta_packs,
        previous_loose_kg=previous_loose,
        counted_loose_kg=Decimal(counted_loose).quantize(Decimal("0.001")),
        delta_loose_kg=delta_loose,
        transaction=pack_tx_out,
        kg_transaction=kg_tx_out,
    )


def open_bag(
    db: Session, business_id: int, sku_id: int, packs: int, note: str | None = None
) -> InventoryTransactionOut:
    """Open sealed bag(s) into the loose-kg bin.

    Posts one conversion ledger row with packs = -n and loose kg =
    +n * pack_size_kg, so total physical kg is conserved.
    """
    sku_row = db.execute(
        select(ProductSKU, Product.name)
        .join(Product, Product.id == ProductSKU.product_id)
        .where(
            ProductSKU.id == sku_id,
            ProductSKU.business_id == business_id,
            ProductSKU.is_active.is_(True),
        )
        .with_for_update()
    ).first()
    if not sku_row:
        raise HTTPException(status_code=404, detail="SKU not found for this business")
    sku, product_name = sku_row

    packs = int(packs)
    if packs <= 0:
        raise HTTPException(status_code=400, detail="Number of bags to open must be at least 1")

    available_packs = get_sku_stock_map(db, business_id, [sku.id]).get(sku.id, 0)
    if available_packs < packs:
        raise HTTPException(
            status_code=409,
            detail=f"Cannot open {packs} bag(s): only {available_packs} sealed packs in stock",
        )

    loose_kg = (Decimal(packs) * sku.pack_size_kg).quantize(Decimal("0.001"))
    clean_note = note.strip() if note and note.strip() else None
    tx = InventoryTransaction(
        business_id=business_id,
        sku_id=sku.id,
        transaction_type="bag_open",
        quantity_change_packs=-packs,
        quantity_change_kg=loose_kg,
        reference_type="bag_open",
        note=clean_note or f"Opened {packs} bag(s) into loose bin (+{loose_kg} kg)",
    )
    db.add(tx)
    db.commit()
    db.refresh(tx)

    return InventoryTransactionOut(
        id=tx.id,
        sku_id=tx.sku_id,
        sku=sku.sku,
        product_name=product_name,
        pack_size_kg=sku.pack_size_kg,
        supplier_id=None,
        supplier_name=None,
        transaction_type=tx.transaction_type,
        quantity_change_packs=tx.quantity_change_packs,
        quantity_change_kg=Decimal(tx.quantity_change_kg).quantize(Decimal("0.001")),
        weight_change_kg=(
            Decimal(tx.quantity_change_packs) * sku.pack_size_kg
            + Decimal(tx.quantity_change_kg)
        ).quantize(Decimal("0.001")),
        unit_cost=None,
        reference_type=tx.reference_type,
        reference_id=tx.reference_id,
        note=tx.note,
        created_at=tx.created_at,
    )


def list_inventory_transactions(
    db: Session,
    business_id: int,
    sku_id: int | None = None,
    limit: int = 100,
    offset: int = 0,
) -> list[InventoryTransactionOut]:
    stmt = (
        select(InventoryTransaction, ProductSKU, Product.name, Supplier.name)
        .join(ProductSKU, ProductSKU.id == InventoryTransaction.sku_id)
        .join(Product, Product.id == ProductSKU.product_id)
        .outerjoin(Supplier, Supplier.id == InventoryTransaction.supplier_id)
        .where(InventoryTransaction.business_id == business_id)
        .order_by(InventoryTransaction.created_at.desc(), InventoryTransaction.id.desc())
        .limit(limit)
        .offset(offset)
    )
    if sku_id is not None:
        stmt = stmt.where(InventoryTransaction.sku_id == sku_id)

    rows = db.execute(stmt).all()
    return [
        InventoryTransactionOut(
            id=tx.id,
            sku_id=tx.sku_id,
            sku=sku.sku,
            product_name=product_name,
            pack_size_kg=sku.pack_size_kg,
            supplier_id=tx.supplier_id,
            supplier_name=supplier_name,
            transaction_type=tx.transaction_type,
            quantity_change_packs=tx.quantity_change_packs,
            quantity_change_kg=Decimal(tx.quantity_change_kg or 0).quantize(Decimal("0.001")),
            weight_change_kg=(
                Decimal(tx.quantity_change_packs) * sku.pack_size_kg
                + Decimal(tx.quantity_change_kg or 0)
            ).quantize(Decimal("0.001")),
            unit_cost=tx.unit_cost,
            reference_type=tx.reference_type,
            reference_id=tx.reference_id,
            note=tx.note,
            created_at=tx.created_at,
        )
        for tx, sku, product_name, supplier_name in rows
    ]


def _serialize_sales(db: Session, business_id: int, sales: list[Sale]) -> list[SaleOut]:
    if not sales:
        return []

    customer_ids = {s.customer_id for s in sales if s.customer_id is not None}
    customer_map: dict[int, Customer] = {}
    if customer_ids:
        for c in db.scalars(select(Customer).where(Customer.id.in_(customer_ids))).all():
            customer_map[c.id] = c

    sku_ids = {item.sku_id for s in sales for item in s.items}
    sku_info: dict[int, tuple[ProductSKU, str]] = {}
    if sku_ids:
        rows = db.execute(
            select(ProductSKU, Product.name)
            .join(Product, Product.id == ProductSKU.product_id)
            .where(ProductSKU.id.in_(sku_ids))
        ).all()
        sku_info = {sku.id: (sku, pname) for sku, pname in rows}

    result: list[SaleOut] = []
    for sale in sales:
        subtotal = Decimal(sale.subtotal_amount or sale.total_amount).quantize(Decimal("0.01"))
        discount = Decimal(sale.discount_amount or 0).quantize(Decimal("0.01"))
        extra = Decimal(sale.extra_charges or 0).quantize(Decimal("0.01"))
        total = Decimal(sale.total_amount).quantize(Decimal("0.01"))
        returned = Decimal(sale.returned_amount or 0).quantize(Decimal("0.01"))

        if sale.status == "cancelled":
            net_total = Decimal("0.00")
            paid = Decimal("0.00")
            balance = Decimal("0.00")
            payment_status = "cancelled"
        else:
            net_total = max(Decimal("0.00"), (total - returned).quantize(Decimal("0.01")))
            paid = sum((a.amount for a in sale.allocations), Decimal("0.00")).quantize(Decimal("0.01"))
            balance = max(Decimal("0.00"), (net_total - paid).quantize(Decimal("0.01")))
            if balance == Decimal("0.00"):
                payment_status = "paid"
            elif paid > Decimal("0.00"):
                payment_status = "partial"
            else:
                payment_status = "credit"

        customer = customer_map.get(sale.customer_id) if sale.customer_id else None
        items_out: list[SaleItemOut] = []
        for item in sale.items:
            sku, pname = sku_info[item.sku_id]
            returned_packs = int(item.returned_packs or 0)
            net_packs = max(0, int(item.quantity_packs) - returned_packs)
            quantity_kg = Decimal(item.quantity_kg) if item.quantity_kg is not None else None
            returned_kg = Decimal(item.returned_kg or 0)
            net_kg = (
                max(Decimal("0"), quantity_kg - returned_kg).quantize(Decimal("0.001"))
                if quantity_kg is not None
                else None
            )
            if quantity_kg is not None:
                total_kg = net_kg or Decimal("0.000")
            else:
                total_kg = (Decimal(net_packs) * sku.pack_size_kg).quantize(Decimal("0.001"))
            items_out.append(
                SaleItemOut(
                    id=item.id,
                    sku_id=item.sku_id,
                    sku=sku.sku,
                    product_name=pname,
                    pack_size_kg=sku.pack_size_kg,
                    quantity_packs=item.quantity_packs,
                    returned_packs=returned_packs,
                    net_packs=net_packs,
                    quantity_kg=quantity_kg,
                    returned_kg=returned_kg.quantize(Decimal("0.001")),
                    net_kg=net_kg,
                    total_kg=total_kg,
                    unit_price=Decimal(item.unit_price).quantize(Decimal("0.01")),
                    line_total=Decimal(item.line_total).quantize(Decimal("0.01")),
                )
            )

        result.append(
            SaleOut(
                id=sale.id,
                bill_number=sale.bill_number or f"HT-{sale.id:05d}",
                customer_id=sale.customer_id,
                customer_name=customer.name if customer else None,
                customer_type=customer.customer_type if customer else None,
                walk_in_name=sale.walk_in_name,
                walk_in_phone=sale.walk_in_phone,
                channel=sale.channel,
                status=sale.status,
                payment_status=payment_status,
                subtotal_amount=subtotal,
                discount_amount=discount,
                extra_charges=extra,
                extra_charges_label=sale.extra_charges_label,
                total_amount=total,
                returned_amount=returned,
                net_total=net_total,
                paid_amount=paid,
                balance_due=balance,
                notes=sale.notes,
                created_at=sale.created_at,
                items=items_out,
            )
        )
    return result


def create_sale(db: Session, business_id: int, payload: SaleCreate) -> SaleOut:
    customer: Customer | None = None
    if payload.customer_id is not None:
        customer = db.scalar(
            select(Customer).where(
                Customer.id == payload.customer_id,
                Customer.business_id == business_id,
                Customer.is_active.is_(True),
            )
        )
        if not customer:
            raise HTTPException(status_code=404, detail="Customer not found for this business")

    requested_sku_ids = sorted({item.sku_id for item in payload.items})
    locked_rows = db.execute(
        select(ProductSKU, Product.name)
        .join(Product, Product.id == ProductSKU.product_id)
        .where(
            ProductSKU.business_id == business_id,
            ProductSKU.id.in_(requested_sku_ids),
            ProductSKU.is_active.is_(True),
        )
        .order_by(ProductSKU.id)
        .with_for_update()
    ).all()
    sku_map = {sku.id: (sku, pname) for sku, pname in locked_rows}

    missing_ids = [sid for sid in requested_sku_ids if sid not in sku_map]
    if missing_ids:
        raise HTTPException(status_code=404, detail=f"SKU(s) not found: {missing_ids}")

    # Aggregate bag and loose-kg quantities per SKU so duplicate lines cannot
    # bypass stock validation.
    packs_by_sku: dict[int, int] = {}
    kg_by_sku: dict[int, Decimal] = {}
    for item in payload.items:
        if item.quantity_kg is not None:
            kg_by_sku[item.sku_id] = kg_by_sku.get(item.sku_id, Decimal("0")) + item.quantity_kg
        else:
            packs_by_sku[item.sku_id] = packs_by_sku.get(item.sku_id, 0) + int(item.quantity_packs)

    stock_map, loose_map = get_sku_stock_maps(db, business_id, requested_sku_ids)
    for sid, needed_qty in packs_by_sku.items():
        available = stock_map.get(sid, 0)
        if available < needed_qty:
            sku_code = sku_map[sid][0].sku
            raise HTTPException(
                status_code=409,
                detail=f"Insufficient stock for {sku_code}: available {available} packs, requested {needed_qty} packs",
            )
    for sid, needed_kg in kg_by_sku.items():
        available_kg = loose_map.get(sid, Decimal("0"))
        if available_kg < needed_kg:
            sku_code = sku_map[sid][0].sku
            raise HTTPException(
                status_code=409,
                detail=f"Insufficient loose stock for {sku_code}: available {available_kg} kg, requested {needed_kg} kg. Open a bag first if needed.",
            )

    is_wholesale = customer is not None and customer.customer_type == "wholesale"
    resolved_items: list[dict] = []
    subtotal_amount = Decimal("0.00")

    for item in payload.items:
        sku, _ = sku_map[item.sku_id]
        is_kg_line = item.quantity_kg is not None

        if is_kg_line:
            quantity = Decimal(item.quantity_kg)
            if item.unit_price is not None:
                unit_price = Decimal(item.unit_price)
            else:
                # Default loose rate = applicable bag price / bag kg.
                pack_price = (
                    sku.wholesale_price
                    if is_wholesale and sku.wholesale_price is not None
                    else sku.selling_price
                )
                if pack_price is None:
                    raise HTTPException(
                        status_code=400,
                        detail=f"No per-kg price available for {sku.sku}; provide a unit price on the bill",
                    )
                unit_price = Decimal(pack_price) / sku.pack_size_kg
            unit_price = unit_price.quantize(Decimal("0.01"))
            line_total = (quantity * unit_price).quantize(Decimal("0.01"))
            resolved_items.append(
                {
                    "sku_id": item.sku_id,
                    "packs": 0,
                    "kg": quantity,
                    "unit_price": unit_price,
                    "line_total": line_total,
                }
            )
            subtotal_amount += line_total
            continue

        quantity_packs = int(item.quantity_packs)
        if item.unit_price is not None:
            unit_price = item.unit_price
        elif is_wholesale and sku.wholesale_price is not None:
            unit_price = sku.wholesale_price
        elif sku.selling_price is not None:
            unit_price = sku.selling_price
        else:
            raise HTTPException(
                status_code=400,
                detail=f"No selling price configured for {sku.sku}; provide a unit price on the bill",
            )
        unit_price = Decimal(unit_price).quantize(Decimal("0.01"))
        line_total = (Decimal(quantity_packs) * unit_price).quantize(Decimal("0.01"))
        subtotal_amount += line_total
        resolved_items.append(
            {
                "sku_id": item.sku_id,
                "packs": quantity_packs,
                "kg": None,
                "unit_price": unit_price,
                "line_total": line_total,
            }
        )

    discount_amount = Decimal(payload.discount_amount).quantize(Decimal("0.01"))
    extra_charges = Decimal(payload.extra_charges).quantize(Decimal("0.01"))
    if discount_amount > subtotal_amount:
        raise HTTPException(status_code=400, detail="Discount cannot exceed item subtotal")

    total_amount = (subtotal_amount - discount_amount + extra_charges).quantize(Decimal("0.01"))
    paid_amount = Decimal(payload.paid_amount).quantize(Decimal("0.01"))
    if paid_amount > total_amount:
        raise HTTPException(status_code=400, detail="Paid amount cannot exceed total bill amount")
    if paid_amount < total_amount and customer is None:
        raise HTTPException(
            status_code=400,
            detail="Select a customer for credit or partial-payment bills",
        )

    sale = Sale(
        business_id=business_id,
        customer_id=customer.id if customer else None,
        walk_in_name=(
            payload.walk_in_name.strip()
            if customer is None and payload.walk_in_name and payload.walk_in_name.strip()
            else None
        ),
        walk_in_phone=(
            payload.walk_in_phone.strip()
            if customer is None and payload.walk_in_phone and payload.walk_in_phone.strip()
            else None
        ),
        channel=payload.channel,
        status="confirmed",
        subtotal_amount=subtotal_amount,
        discount_amount=discount_amount,
        extra_charges=extra_charges,
        extra_charges_label=(
            payload.extra_charges_label.strip() if payload.extra_charges_label else None
        ),
        total_amount=total_amount,
        notes=payload.notes.strip() if payload.notes else None,
    )
    db.add(sale)
    db.flush()
    sale.bill_number = f"HT-{sale.id:05d}"

    for line in resolved_items:
        sku_id = line["sku_id"]
        db.add(
            SaleItem(
                sale_id=sale.id,
                sku_id=sku_id,
                quantity_packs=line["packs"],
                quantity_kg=line["kg"],
                unit_price=line["unit_price"],
                line_total=line["line_total"],
            )
        )
        if line["kg"] is not None:
            db.add(
                InventoryTransaction(
                    business_id=business_id,
                    sku_id=sku_id,
                    transaction_type="sale_out",
                    quantity_change_packs=0,
                    quantity_change_kg=-line["kg"],
                    reference_type="sale",
                    reference_id=sale.id,
                    note=f"Bill {sale.bill_number} (loose {line['kg']} kg)",
                )
            )
        else:
            db.add(
                InventoryTransaction(
                    business_id=business_id,
                    sku_id=sku_id,
                    transaction_type="sale_out",
                    quantity_change_packs=-line["packs"],
                    quantity_change_kg=Decimal("0"),
                    reference_type="sale",
                    reference_id=sale.id,
                    note=f"Bill {sale.bill_number}",
                )
            )

    if paid_amount > Decimal("0.00"):
        payment = Payment(
            business_id=business_id,
            customer_id=customer.id if customer else None,
            amount=paid_amount,
            method=payload.payment_method,
            reference=payload.payment_reference.strip() if payload.payment_reference else None,
            notes=f"Payment at billing for {sale.bill_number}",
        )
        db.add(payment)
        db.flush()
        db.add(
            PaymentAllocation(
                business_id=business_id,
                payment_id=payment.id,
                sale_id=sale.id,
                amount=paid_amount,
            )
        )

    db.commit()
    loaded_sale = db.scalar(
        select(Sale)
        .options(selectinload(Sale.items), selectinload(Sale.allocations))
        .where(Sale.id == sale.id)
    )
    return _serialize_sales(db, business_id, [loaded_sale])[0]


def list_sales(
    db: Session,
    business_id: int,
    customer_id: int | None = None,
    unpaid_only: bool = False,
    limit: int = 100,
    offset: int = 0,
) -> list[SaleOut]:
    stmt = (
        select(Sale)
        .options(selectinload(Sale.items), selectinload(Sale.allocations))
        .where(Sale.business_id == business_id, Sale.is_opening.is_(False))
        .order_by(Sale.created_at.desc(), Sale.id.desc())
        .limit(limit)
        .offset(offset)
    )
    if customer_id is not None:
        stmt = stmt.where(Sale.customer_id == customer_id)

    sales = list(db.scalars(stmt).all())
    serialized = _serialize_sales(db, business_id, sales)
    if unpaid_only:
        serialized = [s for s in serialized if s.balance_due > Decimal("0.00")]
    return serialized


def get_sale(db: Session, business_id: int, sale_id: int) -> SaleOut:
    sale = db.scalar(
        select(Sale)
        .options(selectinload(Sale.items), selectinload(Sale.allocations))
        .where(Sale.id == sale_id, Sale.business_id == business_id)
    )
    if not sale:
        raise HTTPException(status_code=404, detail="Bill not found")
    return _serialize_sales(db, business_id, [sale])[0]


def return_sale_items(
    db: Session, business_id: int, sale_id: int, payload: SaleReturnRequest
) -> SaleOut:
    sale = db.scalar(
        select(Sale)
        .options(selectinload(Sale.items), selectinload(Sale.allocations))
        .where(Sale.id == sale_id, Sale.business_id == business_id)
        .with_for_update()
    )
    if not sale:
        raise HTTPException(status_code=404, detail="Bill not found")
    if sale.is_opening:
        raise HTTPException(
            status_code=400,
            detail="Opening-balance records cannot be returned; update the customer's opening balance instead.",
        )
    if sale.status == "cancelled":
        raise HTTPException(status_code=409, detail="Cancelled bills cannot accept partial returns")

    item_map = {item.id: item for item in sale.items}
    return_packs: dict[int, int] = {}
    return_kg: dict[int, Decimal] = {}
    for req in payload.items:
        item = item_map.get(req.sale_item_id)
        if item is None:
            raise HTTPException(status_code=404, detail=f"Sale item {req.sale_item_id} not found on this bill")
        if item.quantity_kg is not None:
            if req.quantity_kg is None:
                raise HTTPException(
                    status_code=400,
                    detail=f"Item #{item.id} is a loose-kg line; return quantity in kg",
                )
            return_kg[item.id] = return_kg.get(item.id, Decimal("0")) + req.quantity_kg
        else:
            if req.quantity_packs is None:
                raise HTTPException(
                    status_code=400,
                    detail=f"Item #{item.id} is a bag line; return quantity in packs",
                )
            return_packs[item.id] = return_packs.get(item.id, 0) + req.quantity_packs

    for item_id, req_qty in return_packs.items():
        item = item_map[item_id]
        returnable = int(item.quantity_packs) - int(item.returned_packs or 0)
        if req_qty > returnable:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot return {req_qty} packs for item #{item.id}; only {returnable} packs remaining",
            )

    for item_id, req_kg in return_kg.items():
        item = item_map[item_id]
        returnable_kg = Decimal(item.quantity_kg) - Decimal(item.returned_kg or 0)
        if req_kg > returnable_kg:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot return {req_kg} kg for item #{item.id}; only {returnable_kg} kg remaining",
            )

    sku_ids = sorted({item_map[iid].sku_id for iid in list(return_packs) + list(return_kg)})
    db.scalars(
        select(ProductSKU)
        .where(ProductSKU.business_id == business_id, ProductSKU.id.in_(sku_ids))
        .order_by(ProductSKU.id)
        .with_for_update()
    ).all()

    bill_number = sale.bill_number or f"HT-{sale.id:05d}"
    reason = payload.reason.strip() if payload.reason else None
    tx_note = f"Partial return on {bill_number}" + (f" ({reason})" if reason else "")

    raw_return_value = Decimal("0.00")
    for item_id, req_qty in return_packs.items():
        item = item_map[item_id]
        item.returned_packs = int(item.returned_packs or 0) + req_qty
        raw_return_value += (Decimal(req_qty) * Decimal(item.unit_price)).quantize(Decimal("0.01"))
        db.add(
            InventoryTransaction(
                business_id=business_id,
                sku_id=item.sku_id,
                transaction_type="sale_return_in",
                quantity_change_packs=req_qty,
                quantity_change_kg=Decimal("0"),
                reference_type="sale_return",
                reference_id=sale.id,
                note=tx_note,
            )
        )

    for item_id, req_kg in return_kg.items():
        item = item_map[item_id]
        item.returned_kg = Decimal(item.returned_kg or 0) + req_kg
        raw_return_value += (req_kg * Decimal(item.unit_price)).quantize(Decimal("0.01"))
        db.add(
            InventoryTransaction(
                business_id=business_id,
                sku_id=item.sku_id,
                transaction_type="sale_return_in",
                quantity_change_packs=0,
                quantity_change_kg=req_kg,
                reference_type="sale_return",
                reference_id=sale.id,
                note=tx_note,
            )
        )

    current_returned = Decimal(sale.returned_amount or 0).quantize(Decimal("0.01"))
    remaining_net_total = max(Decimal("0.00"), (Decimal(sale.total_amount) - current_returned).quantize(Decimal("0.01")))
    return_credit = min(raw_return_value, remaining_net_total).quantize(Decimal("0.01"))
    sale.returned_amount = (current_returned + return_credit).quantize(Decimal("0.01"))
    new_net_total = max(Decimal("0.00"), (Decimal(sale.total_amount) - sale.returned_amount).quantize(Decimal("0.01")))

    allocated_paid = sum((Decimal(a.amount) for a in sale.allocations), Decimal("0.00")).quantize(Decimal("0.01"))
    overpaid = max(Decimal("0.00"), (allocated_paid - new_net_total).quantize(Decimal("0.01")))
    if overpaid > Decimal("0.00"):
        first_payment = db.get(Payment, sale.allocations[0].payment_id)
        refund_method = payload.refund_method or (first_payment.method if first_payment else "cash")

        to_reduce = overpaid
        for alloc in sorted(sale.allocations, key=lambda a: a.id, reverse=True):
            if to_reduce <= Decimal("0.00"):
                break
            alloc_amt = Decimal(alloc.amount).quantize(Decimal("0.01"))
            if alloc_amt <= to_reduce:
                to_reduce -= alloc_amt
                db.delete(alloc)
            else:
                alloc.amount = (alloc_amt - to_reduce).quantize(Decimal("0.01"))
                to_reduce = Decimal("0.00")

        db.add(
            Payment(
                business_id=business_id,
                customer_id=sale.customer_id,
                amount=-overpaid,
                method=refund_method,
                reference=bill_number,
                notes=f"Refund for partial return on {bill_number}" + (f" ({reason})" if reason else ""),
            )
        )

    if reason:
        sale.notes = f"{sale.notes} | Return: {reason}" if sale.notes else f"Return: {reason}"

    db.commit()
    loaded = db.scalar(
        select(Sale)
        .options(selectinload(Sale.items), selectinload(Sale.allocations))
        .where(Sale.id == sale.id)
    )
    return _serialize_sales(db, business_id, [loaded])[0]


def cancel_sale(
    db: Session, business_id: int, sale_id: int, payload: SaleCancelRequest
) -> SaleOut:
    sale = db.scalar(
        select(Sale)
        .options(selectinload(Sale.items), selectinload(Sale.allocations))
        .where(Sale.id == sale_id, Sale.business_id == business_id)
        .with_for_update()
    )
    if not sale:
        raise HTTPException(status_code=404, detail="Bill not found")
    if sale.is_opening:
        raise HTTPException(
            status_code=400,
            detail="Opening-balance records cannot be cancelled; update or clear the customer's opening balance instead.",
        )
    if sale.status == "cancelled":
        raise HTTPException(status_code=409, detail="Bill is already cancelled")

    sku_ids = sorted({item.sku_id for item in sale.items})
    if sku_ids:
        db.scalars(
            select(ProductSKU)
            .where(ProductSKU.business_id == business_id, ProductSKU.id.in_(sku_ids))
            .order_by(ProductSKU.id)
            .with_for_update()
        ).all()

    bill_number = sale.bill_number or f"HT-{sale.id:05d}"
    reason = payload.reason.strip() if payload.reason else None
    tx_note = f"Cancelled {bill_number}" + (f" ({reason})" if reason else "")

    for item in sale.items:
        remaining_packs = max(0, int(item.quantity_packs) - int(item.returned_packs or 0))
        if remaining_packs > 0:
            db.add(
                InventoryTransaction(
                    business_id=business_id,
                    sku_id=item.sku_id,
                    transaction_type="sale_cancel_in",
                    quantity_change_packs=remaining_packs,
                    quantity_change_kg=Decimal("0"),
                    reference_type="sale_cancel",
                    reference_id=sale.id,
                    note=tx_note,
                )
            )
        if item.quantity_kg is not None:
            remaining_kg = max(
                Decimal("0"),
                Decimal(item.quantity_kg) - Decimal(item.returned_kg or 0),
            )
            if remaining_kg > 0:
                db.add(
                    InventoryTransaction(
                        business_id=business_id,
                        sku_id=item.sku_id,
                        transaction_type="sale_cancel_in",
                        quantity_change_packs=0,
                        quantity_change_kg=remaining_kg,
                        reference_type="sale_cancel",
                        reference_id=sale.id,
                        note=tx_note,
                    )
                )

    allocated_paid = sum((Decimal(a.amount) for a in sale.allocations), Decimal("0.00")).quantize(
        Decimal("0.01")
    )
    if allocated_paid > Decimal("0.00"):
        first_payment_id = sale.allocations[0].payment_id
        first_payment = db.get(Payment, first_payment_id)
        refund_method = payload.refund_method or (first_payment.method if first_payment else "cash")

        for alloc in list(sale.allocations):
            db.delete(alloc)

        db.add(
            Payment(
                business_id=business_id,
                customer_id=sale.customer_id,
                amount=-allocated_paid,
                method=refund_method,
                reference=bill_number,
                notes=f"Refund for cancelled {bill_number}" + (f" ({reason})" if reason else ""),
            )
        )

    sale.status = "cancelled"
    if reason:
        sale.notes = f"{sale.notes} | Cancelled: {reason}" if sale.notes else f"Cancelled: {reason}"

    db.commit()
    loaded = db.scalar(
        select(Sale)
        .options(selectinload(Sale.items), selectinload(Sale.allocations))
        .where(Sale.id == sale.id)
    )
    return _serialize_sales(db, business_id, [loaded])[0]


def get_daily_summary(
    db: Session, business_id: int, report_date: date | None = None
) -> DailySummaryOut:
    return get_period_summary(db, business_id, period="daily", report_date=report_date)


def get_period_summary(
    db: Session,
    business_id: int,
    period: str = "daily",
    report_date: date | None = None,
    custom_start_date: date | None = None,
    custom_end_date: date | None = None,
) -> DailySummaryOut:
    target_date = report_date or datetime.now(IST).date()
    if period == "custom":
        if custom_start_date is None or custom_end_date is None:
            raise HTTPException(
                status_code=400,
                detail="Both start_date and end_date are required for custom range",
            )
        if custom_start_date > custom_end_date:
            raise HTTPException(
                status_code=400,
                detail="start_date cannot be after end_date",
            )
        start_date = custom_start_date
        end_date = custom_end_date
        target_date = custom_end_date
    elif period == "weekly":
        start_date = target_date - timedelta(days=target_date.weekday())
        end_date = start_date + timedelta(days=6)
    elif period == "monthly":
        last_day = calendar.monthrange(target_date.year, target_date.month)[1]
        start_date = date(target_date.year, target_date.month, 1)
        end_date = date(target_date.year, target_date.month, last_day)
    else:
        period = "daily"
        start_date = target_date
        end_date = target_date

    start_dt = datetime.combine(start_date, time.min, tzinfo=IST)
    end_dt = datetime.combine(end_date + timedelta(days=1), time.min, tzinfo=IST)

    sales = list(
        db.scalars(
            select(Sale)
            .options(selectinload(Sale.items), selectinload(Sale.allocations))
            .where(
                Sale.business_id == business_id,
                Sale.is_opening.is_(False),
                Sale.created_at >= start_dt,
                Sale.created_at < end_dt,
            )
        ).all()
    )

    payments = list(
        db.scalars(
            select(Payment).where(
                Payment.business_id == business_id,
                Payment.created_at >= start_dt,
                Payment.created_at < end_dt,
            )
        ).all()
    )

    sku_rows = db.execute(
        select(ProductSKU, Product.name)
        .join(Product, Product.id == ProductSKU.product_id)
        .where(ProductSKU.business_id == business_id, ProductSKU.is_active.is_(True))
        .order_by(Product.name, ProductSKU.pack_size_kg)
    ).all()
    sku_lookup = {sku.id: sku for sku, _ in sku_rows}
    stock_map, loose_stock_map = get_sku_stock_maps(db, business_id, [sku.id for sku, _ in sku_rows])

    bills_count = 0
    cancelled_count = 0
    total_sales_amount = Decimal("0.00")
    total_packs_sold = 0
    total_kg_sold = Decimal("0.000")
    new_credit_given = Decimal("0.00")
    estimated_cost = Decimal("0.00")
    items_missing_cost_count = 0

    for sale in sales:
        if sale.status == "cancelled":
            cancelled_count += 1
            continue
        bills_count += 1
        sale_net_total = max(
            Decimal("0.00"),
            (Decimal(sale.total_amount) - Decimal(sale.returned_amount or 0)).quantize(Decimal("0.01")),
        )
        total_sales_amount += sale_net_total
        sale_paid = sum((Decimal(a.amount) for a in sale.allocations), Decimal("0.00")).quantize(
            Decimal("0.01")
        )
        new_credit_given += max(Decimal("0.00"), sale_net_total - sale_paid)

        for item in sale.items:
            sku = sku_lookup.get(item.sku_id) or db.get(ProductSKU, item.sku_id)

            # Loose-kg line: packs are always 0; weight and cost scale by kg.
            if item.quantity_kg is not None:
                net_kg = max(
                    Decimal("0.000"),
                    Decimal(item.quantity_kg) - Decimal(item.returned_kg or 0),
                )
                if net_kg == 0:
                    continue
                total_kg_sold += net_kg
                if sku and sku.purchase_cost is not None and sku.pack_size_kg:
                    cost_per_kg = Decimal(sku.purchase_cost) / sku.pack_size_kg
                    estimated_cost += (net_kg * cost_per_kg).quantize(Decimal("0.01"))
                elif sku:
                    items_missing_cost_count += 1
                continue

            net_packs = max(0, int(item.quantity_packs) - int(item.returned_packs or 0))
            if net_packs == 0:
                continue
            total_packs_sold += net_packs
            if sku:
                total_kg_sold += (Decimal(net_packs) * sku.pack_size_kg).quantize(
                    Decimal("0.001")
                )
                if sku.purchase_cost is not None:
                    estimated_cost += (Decimal(net_packs) * sku.purchase_cost).quantize(
                        Decimal("0.01")
                    )
                else:
                    items_missing_cost_count += 1

    method_totals: dict[str, Decimal] = {
        "cash": Decimal("0.00"),
        "upi": Decimal("0.00"),
        "card": Decimal("0.00"),
        "bank_transfer": Decimal("0.00"),
    }
    for payment in payments:
        amt = Decimal(payment.amount).quantize(Decimal("0.01"))
        if payment.method in method_totals:
            method_totals[payment.method] += amt

    total_collected = sum(method_totals.values(), Decimal("0.00")).quantize(Decimal("0.01"))
    estimated_profit = (total_sales_amount - estimated_cost).quantize(Decimal("0.01"))

    # Reorder is judged on total sellable weight (sealed bags + loose bin), so
    # opening a bag does not by itself make rice "low stock". The per-SKU pack
    # threshold is converted to kg using that SKU's bag size.
    low_stock_skus = []
    for sku, pname in sku_rows:
        packs = stock_map.get(sku.id, 0)
        loose = loose_stock_map.get(sku.id, Decimal("0"))
        total_kg = Decimal(packs) * sku.pack_size_kg + Decimal(loose)
        reorder_kg = Decimal(int(sku.reorder_level_packs or 0)) * sku.pack_size_kg
        if total_kg <= reorder_kg:
            low_stock_skus.append(
                serialize_sku(sku, pname, packs, loose)
            )

    return DailySummaryOut(
        period=period,
        report_date=target_date,
        start_date=start_date,
        end_date=end_date,
        bills_count=bills_count,
        cancelled_count=cancelled_count,
        total_sales_amount=total_sales_amount.quantize(Decimal("0.01")),
        total_packs_sold=total_packs_sold,
        total_kg_sold=total_kg_sold.quantize(Decimal("0.001")),
        cash_collected=method_totals["cash"].quantize(Decimal("0.01")),
        upi_collected=method_totals["upi"].quantize(Decimal("0.01")),
        card_collected=method_totals["card"].quantize(Decimal("0.01")),
        bank_transfer_collected=method_totals["bank_transfer"].quantize(Decimal("0.01")),
        total_collected=total_collected,
        new_credit_given=new_credit_given.quantize(Decimal("0.01")),
        estimated_cost=estimated_cost.quantize(Decimal("0.01")),
        estimated_profit=estimated_profit,
        items_missing_cost_count=items_missing_cost_count,
        low_stock_skus=low_stock_skus,
    )


def record_customer_payment(db: Session, business_id: int, payload: PaymentCreate) -> PaymentOut:
    customer = db.scalar(
        select(Customer).where(
            Customer.id == payload.customer_id,
            Customer.business_id == business_id,
            Customer.is_active.is_(True),
        )
    )
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found for this business")

    stmt = (
        select(Sale)
        .options(selectinload(Sale.allocations))
        .where(
            Sale.business_id == business_id,
            Sale.customer_id == customer.id,
            Sale.status != "cancelled",
        )
        # Opening balance is the oldest pre-system debt and is always cleared
        # first, regardless of the date chosen when it was entered.
        .order_by(Sale.is_opening.desc(), Sale.created_at.asc(), Sale.id.asc())
        .with_for_update()
    )
    if payload.sale_id is not None:
        stmt = stmt.where(Sale.id == payload.sale_id)

    candidate_sales = list(db.scalars(stmt).all())
    if payload.sale_id is not None and not candidate_sales:
        raise HTTPException(status_code=404, detail="Bill not found for this customer")

    unpaid_targets: list[tuple[Sale, Decimal]] = []
    total_due = Decimal("0.00")
    for sale in candidate_sales:
        already_paid = sum((a.amount for a in sale.allocations), Decimal("0.00"))
        net_total = max(Decimal("0.00"), Decimal(sale.total_amount) - Decimal(sale.returned_amount or 0))
        due = (net_total - already_paid).quantize(Decimal("0.01"))
        if due > Decimal("0.00"):
            unpaid_targets.append((sale, due))
            total_due += due

    amount = Decimal(payload.amount).quantize(Decimal("0.01"))
    if total_due <= Decimal("0.00"):
        raise HTTPException(status_code=400, detail="No pending credit balance to pay")
    if amount > total_due:
        raise HTTPException(
            status_code=400,
            detail=f"Payment ₹{amount} exceeds pending balance ₹{total_due}",
        )

    payment = Payment(
        business_id=business_id,
        customer_id=customer.id,
        amount=amount,
        method=payload.method,
        reference=payload.reference.strip() if payload.reference else None,
        notes=payload.notes.strip() if payload.notes else None,
    )
    db.add(payment)
    db.flush()

    remaining = amount
    allocations_out: list[PaymentAllocationOut] = []
    for sale, due in unpaid_targets:
        if remaining <= Decimal("0.00"):
            break
        alloc_amount = min(remaining, due).quantize(Decimal("0.01"))
        db.add(
            PaymentAllocation(
                business_id=business_id,
                payment_id=payment.id,
                sale_id=sale.id,
                amount=alloc_amount,
            )
        )
        allocations_out.append(
            PaymentAllocationOut(
                sale_id=sale.id,
                bill_number=sale.bill_number or f"HT-{sale.id:05d}",
                amount=alloc_amount,
            )
        )
        remaining -= alloc_amount

    db.commit()
    db.refresh(payment)
    return PaymentOut(
        id=payment.id,
        customer_id=payment.customer_id,
        customer_name=customer.name,
        amount=Decimal(payment.amount).quantize(Decimal("0.01")),
        method=payment.method,
        reference=payment.reference,
        notes=payment.notes,
        created_at=payment.created_at,
        allocations=allocations_out,
    )


def list_payments(
    db: Session,
    business_id: int,
    customer_id: int | None = None,
    limit: int = 100,
    offset: int = 0,
) -> list[PaymentOut]:
    stmt = (
        select(Payment)
        .options(selectinload(Payment.allocations))
        .where(Payment.business_id == business_id)
        .order_by(Payment.created_at.desc(), Payment.id.desc())
        .limit(limit)
        .offset(offset)
    )
    if customer_id is not None:
        stmt = stmt.where(Payment.customer_id == customer_id)

    payments = list(db.scalars(stmt).all())
    if not payments:
        return []

    customer_ids = {p.customer_id for p in payments if p.customer_id is not None}
    customer_names = {
        c.id: c.name
        for c in db.scalars(select(Customer).where(Customer.id.in_(customer_ids))).all()
    } if customer_ids else {}

    sale_ids = {a.sale_id for p in payments for a in p.allocations}
    sale_bills = {
        s.id: s.bill_number or f"HT-{s.id:05d}"
        for s in db.scalars(select(Sale).where(Sale.id.in_(sale_ids))).all()
    } if sale_ids else {}

    return [
        PaymentOut(
            id=p.id,
            customer_id=p.customer_id,
            customer_name=customer_names.get(p.customer_id) if p.customer_id else None,
            amount=Decimal(p.amount).quantize(Decimal("0.01")),
            method=p.method,
            reference=p.reference,
            notes=p.notes,
            created_at=p.created_at,
            allocations=[
                PaymentAllocationOut(
                    sale_id=a.sale_id,
                    bill_number=sale_bills.get(a.sale_id, f"HT-{a.sale_id:05d}"),
                    amount=Decimal(a.amount).quantize(Decimal("0.01")),
                )
                for a in p.allocations
            ],
        )
        for p in payments
    ]


def get_customer_statement(
    db: Session, business_id: int, customer_id: int
) -> CustomerStatementOut:
    customer = db.scalar(
        select(Customer).where(
            Customer.id == customer_id,
            Customer.business_id == business_id,
            Customer.is_active.is_(True),
        )
    )
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found for this business")

    sales = list(
        db.scalars(
            select(Sale)
            .options(selectinload(Sale.items))
            .where(Sale.business_id == business_id, Sale.customer_id == customer.id)
            .order_by(Sale.created_at.asc(), Sale.id.asc())
        ).all()
    )
    payments = list(
        db.scalars(
            select(Payment)
            .options(selectinload(Payment.allocations))
            .where(Payment.business_id == business_id, Payment.customer_id == customer.id)
            .order_by(Payment.created_at.asc(), Payment.id.asc())
        ).all()
    )

    sale_bills = {s.id: s.bill_number or f"HT-{s.id:05d}" for s in sales}

    raw_events: list[tuple[datetime, int, int, dict]] = []
    total_billed = Decimal("0.00")
    opening_total = Decimal("0.00")
    for sale in sales:
        bill_no = sale.bill_number or f"HT-{sale.id:05d}"
        if sale.is_opening:
            opening_amount = max(
                Decimal("0.00"),
                (Decimal(sale.total_amount) - Decimal(sale.returned_amount or 0)).quantize(Decimal("0.01")),
            )
            opening_total += opening_amount
            raw_events.append((
                sale.created_at, -1, sale.id,
                {
                    "entry_type": "opening_balance",
                    "reference": bill_no,
                    "description": "Opening balance brought forward (pre-system credit)",
                    "debit": opening_amount,
                    "credit": Decimal("0.00"),
                },
            ))
            continue

        net_bags = 0
        net_loose_kg = Decimal("0.000")
        for i in sale.items:
            if i.quantity_kg is not None:
                net_loose_kg += max(
                    Decimal("0.000"),
                    Decimal(i.quantity_kg) - Decimal(i.returned_kg or 0),
                )
            else:
                net_bags += max(0, int(i.quantity_packs) - int(i.returned_packs or 0))
        if sale.status == "cancelled":
            raw_events.append((
                sale.created_at, 0, sale.id,
                {
                    "entry_type": "cancelled_bill",
                    "reference": bill_no,
                    "description": f"Cancelled bill ({bill_no})",
                    "debit": Decimal("0.00"),
                    "credit": Decimal("0.00"),
                },
            ))
        else:
            net_total = max(
                Decimal("0.00"),
                (Decimal(sale.total_amount) - Decimal(sale.returned_amount or 0)).quantize(Decimal("0.01")),
            )
            total_billed += net_total
            qty_parts: list[str] = []
            if net_bags:
                qty_parts.append(f"{net_bags} bag{'s' if net_bags != 1 else ''}")
            if net_loose_kg > 0:
                kg_label = f"{net_loose_kg:.3f}".rstrip("0").rstrip(".")
                qty_parts.append(f"{kg_label} kg loose")
            desc = "Bill · " + (", ".join(qty_parts) if qty_parts else "items")
            if Decimal(sale.returned_amount or 0) > Decimal("0.00"):
                desc += f" (after ₹{Decimal(sale.returned_amount).quantize(Decimal('0.01'))} return)"
            raw_events.append((
                sale.created_at, 0, sale.id,
                {
                    "entry_type": "bill",
                    "reference": bill_no,
                    "description": desc,
                    "debit": net_total,
                    "credit": Decimal("0.00"),
                },
            ))

    total_paid = Decimal("0.00")
    for p in payments:
        amt = Decimal(p.amount).quantize(Decimal("0.01"))
        total_paid += amt
        method_label = p.method.replace("_", " ").upper()
        if amt < Decimal("0.00"):
            raw_events.append((
                p.created_at, 1, p.id,
                {
                    "entry_type": "refund",
                    "reference": p.reference or f"PAY-{p.id}",
                    "description": p.notes or f"Refund ({method_label})",
                    "debit": abs(amt),
                    "credit": Decimal("0.00"),
                },
            ))
        else:
            alloc_bills = ", ".join(
                sale_bills.get(a.sale_id, f"HT-{a.sale_id:05d}") for a in p.allocations
            )
            desc = f"Payment ({method_label})"
            if alloc_bills:
                desc += f" · {alloc_bills}"
            elif p.notes:
                desc += f" · {p.notes}"
            raw_events.append((
                p.created_at, 1, p.id,
                {
                    "entry_type": "payment",
                    "reference": p.reference or f"PAY-{p.id}",
                    "description": desc,
                    "debit": Decimal("0.00"),
                    "credit": amt,
                },
            ))

    raw_events.sort(key=lambda item: (item[0], item[1], item[2]))
    running = Decimal("0.00")
    entries: list[CustomerStatementEntry] = []
    for dt, _, _, data in raw_events:
        running = (running + data["debit"] - data["credit"]).quantize(Decimal("0.01"))
        entries.append(
            CustomerStatementEntry(
                entry_type=data["entry_type"],
                date=dt,
                reference=data["reference"],
                description=data["description"],
                debit=data["debit"],
                credit=data["credit"],
                running_balance=running,
            )
        )

    customer_out = CustomerOut(
        id=customer.id,
        name=customer.name,
        phone=customer.phone,
        customer_type=customer.customer_type,
        opening_balance=opening_total.quantize(Decimal("0.01")),
        total_billed=total_billed.quantize(Decimal("0.01")),
        total_paid=total_paid.quantize(Decimal("0.01")),
        outstanding_balance=(opening_total + total_billed - total_paid).quantize(Decimal("0.01")),
    )
    return CustomerStatementOut(customer=customer_out, entries=entries)
