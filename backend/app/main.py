import os
from datetime import date
from typing import Literal
from fastapi import FastAPI, Depends, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .database import Base, engine, get_db
from .models import Business, Product, ProductSKU, Customer, Supplier
from .security import (
    AuthError,
    authenticate_token,
    has_permission,
    resolve_business_route,
)
from .audit import audit_business_request
from .auth_api import router as auth_router
from .schemas import (
    BusinessProfileOut, BusinessProfileUpdate,
    ProductCreate, ProductOut, SKUCreate, SKUPriceUpdate, SKUOut,
    CustomerCreate, CustomerOut, CustomerStatementOut, OpeningBalanceUpdate,
    CustomerUpdate, CustomerMergeRequest,
    SupplierCreate, SupplierOut,
    InventoryTransactionCreate, InventoryTransactionOut,
    OpenBagRequest,
    StocktakeCreate, StocktakeResultOut,
    SaleCreate, SaleCancelRequest, SaleReturnRequest, SaleOut, PaymentCreate, PaymentOut,
    DailySummaryOut,
)
from .services import (
    cancel_sale,
    create_sale,
    get_business_or_404,
    get_customer_statement,
    get_daily_summary,
    get_period_summary,
    get_sale,
    get_sku_stock_map,
    get_sku_stock_maps,
    list_customers_with_balances,
    list_inventory_transactions,
    list_payments,
    list_sales,
    merge_customers,
    open_bag,
    record_customer_payment,
    record_inventory_transaction,
    record_stocktake,
    return_sale_items,
    serialize_sku,
    update_business_profile,
    update_customer,
    upsert_customer_opening_balance,
)

app = FastAPI(title="Hariharan Traders API", version="0.5.0")


def _cors_origins() -> list[str]:
    # Comma-separated allowed browser origins. The app is normally used
    # same-origin through the Next.js /api-proxy rewrite, so this only matters
    # for direct cross-origin API clients. Default keeps local dev working.
    raw = os.getenv("CORS_ORIGINS", "http://localhost:3000")
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return origins or ["http://localhost:3000"]


CORS_ORIGINS = _cors_origins()

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Paths that never require a token. /auth/me is authenticated but has no
# business id, so it is handled separately below.
PUBLIC_PATHS = {
    "/health",
    "/auth/status",
    "/auth/setup",
    "/auth/login",
    "/docs",
    "/redoc",
    "/openapi.json",
}


def _auth_error_response(request: Request, status_code: int, detail: str) -> JSONResponse:
    # The auth middleware runs outside CORSMiddleware's response handling for
    # short-circuited requests, so add the allowed origin header explicitly.
    headers: dict[str, str] = {}
    origin = request.headers.get("origin")
    if origin and origin in CORS_ORIGINS:
        headers = {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Credentials": "true",
            "Vary": "Origin",
        }
    return JSONResponse(
        status_code=status_code,
        content={"detail": detail},
        headers=headers,
    )


@app.middleware("http")
async def auth_and_audit_middleware(request: Request, call_next):
    path = request.url.path
    method = request.method

    # CORS preflight and fully public endpoints pass through.
    if method == "OPTIONS" or path in PUBLIC_PATHS or path.startswith(("/docs", "/redoc")):
        return await call_next(request)

    staff = None
    if path.startswith("/businesses/") or path == "/auth/me":
        try:
            staff = authenticate_token(request.headers.get("authorization"))
        except AuthError as exc:
            return _auth_error_response(request, exc.status_code, exc.detail)
        request.state.staff = staff

    decision = None
    if path.startswith("/businesses/"):
        decision = resolve_business_route(method, path)
        # Business tenancy: a token for one shop can never address another
        # shop's business id (404 rather than 403 to avoid leaking existence).
        try:
            path_business_id = int(path.split("/")[2])
        except (IndexError, ValueError):
            path_business_id = None
        if path_business_id is None or path_business_id != staff.business_id:
            return _auth_error_response(request, 404, "Business not found")
        if decision is not None and not has_permission(staff.role, decision.permission):
            return _auth_error_response(request, 403, "Your staff role cannot perform this action.")

    response = await call_next(request)

    # Audit successful business mutations only (not reads, not failed calls).
    if (
        staff is not None
        and decision is not None
        and method in {"POST", "PUT", "PATCH", "DELETE"}
        and path.startswith("/businesses/")
        and response.status_code < 400
    ):
        audit_business_request(
            staff=staff,
            method=method,
            path=path,
            decision=decision,
            status_code=response.status_code,
            ip_address=request.client.host if request.client else None,
        )

    return response


app.include_router(auth_router)

# Fresh-database convenience for local development only. This never alters an
# existing schema; upgrades for databases with data are managed by Alembic
# (the API container runs `alembic upgrade head` before starting uvicorn).
@app.on_event("startup")
def create_tables():
    Base.metadata.create_all(bind=engine)

@app.get("/health")
def health():
    return {"status": "ok", "service": "hariharan-traders-api"}

@app.get("/businesses/{business_id}", response_model=BusinessProfileOut)
def get_business_profile(business_id: int, db: Session = Depends(get_db)):
    return get_business_or_404(db, business_id)

@app.put("/businesses/{business_id}", response_model=BusinessProfileOut)
def update_business_profile_endpoint(
    business_id: int, payload: BusinessProfileUpdate, db: Session = Depends(get_db)
):
    get_business_or_404(db, business_id)
    return update_business_profile(db, business_id, payload)

@app.post("/businesses/{business_id}/products", response_model=ProductOut)
def create_product(business_id: int, payload: ProductCreate, db: Session = Depends(get_db)):
    get_business_or_404(db, business_id)
    product = Product(business_id=business_id, **payload.model_dump())
    db.add(product)
    db.commit()
    db.refresh(product)
    return product

@app.get("/businesses/{business_id}/products", response_model=list[ProductOut])
def list_products(business_id: int, db: Session = Depends(get_db)):
    get_business_or_404(db, business_id)
    return list(db.scalars(
        select(Product)
        .where(Product.business_id == business_id, Product.is_active.is_(True))
        .order_by(Product.name)
    ).all())

@app.post("/businesses/{business_id}/skus", response_model=SKUOut)
def create_sku(business_id: int, payload: SKUCreate, db: Session = Depends(get_db)):
    get_business_or_404(db, business_id)
    product = db.scalar(select(Product).where(
        Product.id == payload.product_id,
        Product.business_id == business_id,
        Product.is_active.is_(True),
    ))
    if not product:
        raise HTTPException(status_code=404, detail="Product not found for this business")

    sku = ProductSKU(business_id=business_id, **payload.model_dump())
    db.add(sku)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That SKU code already exists for this business")
    db.refresh(sku)
    return serialize_sku(sku, product.name, stock_packs=0)

@app.get("/businesses/{business_id}/skus", response_model=list[SKUOut])
def list_skus(business_id: int, db: Session = Depends(get_db)):
    get_business_or_404(db, business_id)
    rows = db.execute(
        select(ProductSKU, Product.name)
        .join(Product, Product.id == ProductSKU.product_id)
        .where(
            ProductSKU.business_id == business_id,
            ProductSKU.is_active.is_(True),
        )
        .order_by(Product.name, ProductSKU.pack_size_kg)
    ).all()
    stock_map, loose_map = get_sku_stock_maps(db, business_id, [sku.id for sku, _ in rows])
    return [
        serialize_sku(sku, product_name, stock_map.get(sku.id, 0), loose_map.get(sku.id, 0))
        for sku, product_name in rows
    ]

@app.patch("/businesses/{business_id}/skus/{sku_id}", response_model=SKUOut)
def update_sku_prices(
    business_id: int, sku_id: int, payload: SKUPriceUpdate, db: Session = Depends(get_db)
):
    get_business_or_404(db, business_id)
    row = db.execute(
        select(ProductSKU, Product.name)
        .join(Product, Product.id == ProductSKU.product_id)
        .where(
            ProductSKU.id == sku_id,
            ProductSKU.business_id == business_id,
            ProductSKU.is_active.is_(True),
        )
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="SKU not found for this business")
    sku, product_name = row

    updates = payload.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(sku, field, value)
    db.commit()
    db.refresh(sku)
    stock_packs, loose_map = get_sku_stock_maps(db, business_id, [sku.id])
    return serialize_sku(sku, product_name, stock_packs.get(sku.id, 0), loose_map.get(sku.id, 0))

@app.post("/businesses/{business_id}/customers", response_model=CustomerOut)
def create_customer(
    business_id: int,
    payload: CustomerCreate,
    request: Request,
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    # Opening balances are a finance action (manager/owner); a cashier may
    # still create the customer but cannot set old udhaar in the same call.
    if (
        payload.opening_balance is not None
        and payload.opening_balance > 0
        and not has_permission(request.state.staff.role, "customers.update")
    ):
        raise HTTPException(
            status_code=403,
            detail="Only a manager or owner can set an opening credit balance.",
        )
    # opening_balance / opening_date are not Customer columns; the opening
    # balance is posted as a synthetic opening-balance sale via the service.
    customer_data = payload.model_dump(exclude={"opening_balance", "opening_date"})
    customer = Customer(business_id=business_id, **customer_data)
    db.add(customer)
    db.commit()
    db.refresh(customer)
    if payload.opening_balance is not None and payload.opening_balance > 0:
        return upsert_customer_opening_balance(
            db,
            business_id,
            customer.id,
            payload.opening_balance,
            payload.opening_date,
        )
    return CustomerOut(
        id=customer.id,
        name=customer.name,
        phone=customer.phone,
        customer_type=customer.customer_type,
    )

@app.put(
    "/businesses/{business_id}/customers/{customer_id}/opening-balance",
    response_model=CustomerOut,
)
def update_customer_opening_balance(
    business_id: int,
    customer_id: int,
    payload: OpeningBalanceUpdate,
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return upsert_customer_opening_balance(
        db, business_id, customer_id, payload.amount, payload.opening_date
    )

@app.get("/businesses/{business_id}/customers", response_model=list[CustomerOut])
def list_customers(
    business_id: int,
    search: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=200),
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return list_customers_with_balances(db, business_id, search=search, limit=limit)

@app.patch("/businesses/{business_id}/customers/{customer_id}", response_model=CustomerOut)
def update_customer_endpoint(
    business_id: int,
    customer_id: int,
    payload: CustomerUpdate,
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return update_customer(db, business_id, customer_id, payload)

@app.post("/businesses/{business_id}/customers/merge", response_model=CustomerOut)
def merge_customers_endpoint(
    business_id: int,
    payload: CustomerMergeRequest,
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return merge_customers(
        db, business_id, payload.source_customer_id, payload.target_customer_id
    )

@app.get("/businesses/{business_id}/customers/{customer_id}/statement", response_model=CustomerStatementOut)
def get_customer_statement_endpoint(
    business_id: int, customer_id: int, db: Session = Depends(get_db)
):
    get_business_or_404(db, business_id)
    return get_customer_statement(db, business_id, customer_id)

@app.post("/businesses/{business_id}/suppliers", response_model=SupplierOut)
def create_supplier(business_id: int, payload: SupplierCreate, db: Session = Depends(get_db)):
    get_business_or_404(db, business_id)
    supplier = Supplier(business_id=business_id, **payload.model_dump())
    db.add(supplier)
    db.commit()
    db.refresh(supplier)
    return supplier

@app.get("/businesses/{business_id}/suppliers", response_model=list[SupplierOut])
def list_suppliers(business_id: int, db: Session = Depends(get_db)):
    get_business_or_404(db, business_id)
    return list(db.scalars(
        select(Supplier)
        .where(Supplier.business_id == business_id, Supplier.is_active.is_(True))
        .order_by(Supplier.name)
    ).all())

@app.post("/businesses/{business_id}/inventory/transactions", response_model=InventoryTransactionOut)
def create_inventory_tx(
    business_id: int, payload: InventoryTransactionCreate, db: Session = Depends(get_db)
):
    get_business_or_404(db, business_id)
    return record_inventory_transaction(db, business_id, payload)

@app.post("/businesses/{business_id}/inventory/stocktake", response_model=StocktakeResultOut)
def create_stocktake(
    business_id: int, payload: StocktakeCreate, db: Session = Depends(get_db)
):
    get_business_or_404(db, business_id)
    return record_stocktake(db, business_id, payload)

@app.post(
    "/businesses/{business_id}/skus/{sku_id}/open-bag",
    response_model=InventoryTransactionOut,
)
def open_bag_endpoint(
    business_id: int,
    sku_id: int,
    payload: OpenBagRequest,
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return open_bag(db, business_id, sku_id, payload.packs, payload.note)

@app.get("/businesses/{business_id}/inventory/transactions", response_model=list[InventoryTransactionOut])
def get_inventory_txs(
    business_id: int,
    sku_id: int | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return list_inventory_transactions(
        db, business_id, sku_id=sku_id, limit=limit, offset=offset
    )

@app.post("/businesses/{business_id}/sales", response_model=SaleOut)
def create_sale_endpoint(business_id: int, payload: SaleCreate, db: Session = Depends(get_db)):
    get_business_or_404(db, business_id)
    return create_sale(db, business_id, payload)

@app.get("/businesses/{business_id}/sales", response_model=list[SaleOut])
def list_sales_endpoint(
    business_id: int,
    customer_id: int | None = Query(default=None),
    unpaid_only: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return list_sales(
        db,
        business_id,
        customer_id=customer_id,
        unpaid_only=unpaid_only,
        limit=limit,
        offset=offset,
    )

@app.get("/businesses/{business_id}/sales/{sale_id}", response_model=SaleOut)
def get_sale_endpoint(business_id: int, sale_id: int, db: Session = Depends(get_db)):
    get_business_or_404(db, business_id)
    return get_sale(db, business_id, sale_id)

@app.post("/businesses/{business_id}/sales/{sale_id}/return", response_model=SaleOut)
def return_sale_items_endpoint(
    business_id: int,
    sale_id: int,
    payload: SaleReturnRequest,
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return return_sale_items(db, business_id, sale_id, payload)

@app.post("/businesses/{business_id}/sales/{sale_id}/cancel", response_model=SaleOut)
def cancel_sale_endpoint(
    business_id: int,
    sale_id: int,
    payload: SaleCancelRequest | None = None,
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return cancel_sale(db, business_id, sale_id, payload or SaleCancelRequest())

@app.get("/businesses/{business_id}/reports/daily-summary", response_model=DailySummaryOut)
def daily_summary_endpoint(
    business_id: int,
    report_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return get_daily_summary(db, business_id, report_date=report_date)

@app.get("/businesses/{business_id}/reports/summary", response_model=DailySummaryOut)
def period_summary_endpoint(
    business_id: int,
    period: Literal["daily", "weekly", "monthly", "custom"] = Query(default="daily"),
    report_date: date | None = Query(default=None),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return get_period_summary(
        db,
        business_id,
        period=period,
        report_date=report_date,
        custom_start_date=start_date,
        custom_end_date=end_date,
    )

@app.post("/businesses/{business_id}/payments", response_model=PaymentOut)
def create_payment_endpoint(business_id: int, payload: PaymentCreate, db: Session = Depends(get_db)):
    get_business_or_404(db, business_id)
    return record_customer_payment(db, business_id, payload)

@app.get("/businesses/{business_id}/payments", response_model=list[PaymentOut])
def list_payments_endpoint(
    business_id: int,
    customer_id: int | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    get_business_or_404(db, business_id)
    return list_payments(
        db, business_id, customer_id=customer_id, limit=limit, offset=offset
    )
