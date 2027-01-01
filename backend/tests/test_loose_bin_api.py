"""End-to-end HTTP smoke for the loose-bin flow through the real API stack."""

from decimal import Decimal

from fastapi.testclient import TestClient

from app.main import app
from app.models import StaffUser
from app.security import hash_secret


def _owner_client(db, business) -> TestClient:
    owner = StaffUser(
        business_id=business.id,
        full_name="Shop Owner",
        username="owner",
        role="owner",
        password_hash=hash_secret("owner-pass-123"),
    )
    db.add(owner)
    db.commit()

    client = TestClient(app)
    response = client.post(
        "/auth/login", json={"username": "owner", "password": "owner-pass-123"}
    )
    assert response.status_code == 200, response.text
    client.headers["Authorization"] = f"Bearer {response.json()['token']}"
    return client


def test_http_loose_bin_full_flow(db, business, sku_factory, customer_factory):
    client = _owner_client(db, business)
    sku = sku_factory(
        business,
        opening_packs=4,
        pack_size_kg=Decimal("25.000"),
        selling_price=Decimal("100.00"),
    )
    customer = customer_factory(business)
    bid = business.id

    # 1) Open two bags into the loose bin.
    r = client.post(f"/businesses/{bid}/skus/{sku.id}/open-bag", json={"packs": 2})
    assert r.status_code == 200, r.text
    assert r.json()["quantity_change_kg"] == "50.000"
    assert r.json()["quantity_change_packs"] == -2

    # 2) SKU list exposes dual-unit stock.
    r = client.get(f"/businesses/{bid}/skus")
    assert r.status_code == 200, r.text
    me = next(s for s in r.json() if s["id"] == sku.id)
    assert me["stock_packs"] == 2
    assert me["loose_stock_kg"] == "50.000"
    assert me["stock_kg"] == "100.000"  # 2 bags * 25 + 50 loose

    # 3) Sell 10 loose kg with no explicit price -> 100/25 = 4.00/kg.
    r = client.post(
        f"/businesses/{bid}/sales",
        json={"customer_id": customer.id, "items": [{"sku_id": sku.id, "quantity_kg": "10"}]},
    )
    assert r.status_code == 200, r.text
    sale = r.json()
    assert sale["total_amount"] == "40.00"
    item = sale["items"][0]
    assert item["quantity_kg"] == "10.000"
    assert item["quantity_packs"] == 0
    assert item["unit_price"] == "4.00"
    sale_id, item_id = sale["id"], item["id"]

    # 4) Return 4 kg.
    r = client.post(
        f"/businesses/{bid}/sales/{sale_id}/return",
        json={"items": [{"sale_item_id": item_id, "quantity_kg": "4"}]},
    )
    assert r.status_code == 200, r.text
    returned = r.json()["items"][0]
    assert returned["returned_kg"] == "4.000"
    assert returned["net_kg"] == "6.000"

    # Loose now: 50 - 10 + 4 = 44. Stocktake count 45 -> +1 adjustment.
    r = client.post(
        f"/businesses/{bid}/inventory/stocktake",
        json={"sku_id": sku.id, "counted_loose_kg": "45"},
    )
    assert r.status_code == 200, r.text
    st = r.json()
    assert st["previous_loose_kg"] == "44.000"
    assert st["delta_loose_kg"] == "1.000"
    assert st["kg_transaction"] is not None

    # 5) Exactly-one-unit validation over HTTP.
    r = client.post(
        f"/businesses/{bid}/sales",
        json={
            "customer_id": customer.id,
            "items": [{"sku_id": sku.id, "quantity_kg": "1", "quantity_packs": 1}],
        },
    )
    assert r.status_code == 422

    # 6) Over-weight loose sale -> 409, no mutation.
    r = client.post(
        f"/businesses/{bid}/sales",
        json={"customer_id": customer.id, "items": [{"sku_id": sku.id, "quantity_kg": "999"}]},
    )
    assert r.status_code == 409

    # 7) Bag return on a kg line is rejected (unit mismatch).
    r = client.post(
        f"/businesses/{bid}/sales/{sale_id}/return",
        json={"items": [{"sale_item_id": item_id, "quantity_packs": 1}]},
    )
    assert r.status_code == 400
