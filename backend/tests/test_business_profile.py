"""Tests for the configurable business profile (invoice/contact details)."""

import pytest
from fastapi import HTTPException

from app.schemas import BusinessProfileUpdate
from app.services import get_business_or_404, update_business_profile


def test_update_profile_persists_and_normalizes_blank_strings(db, business):
    updated = update_business_profile(
        db,
        business.id,
        BusinessProfileUpdate(
            name="  Sri Lakshmi Rice Traders  ",
            phone=" 9876543210 ",
            address="   ",
            gstin="33ABCDE1234F1Z5",
            upi_id="shop@okhdfc",
            invoice_footer="Thank you! Visit again",
        ),
    )

    assert updated.name == "Sri Lakshmi Rice Traders"
    assert updated.phone == "9876543210"
    assert updated.address is None  # whitespace-only -> NULL
    assert updated.gstin == "33ABCDE1234F1Z5"
    assert updated.upi_id == "shop@okhdfc"
    assert updated.invoice_footer == "Thank you! Visit again"

    persisted = get_business_or_404(db, business.id)
    assert persisted.name == "Sri Lakshmi Rice Traders"
    assert persisted.address is None


def test_partial_update_keeps_other_fields(db, business):
    update_business_profile(db, business.id, BusinessProfileUpdate(phone="11111"))
    update_business_profile(db, business.id, BusinessProfileUpdate(gstin="GST-2"))

    persisted = get_business_or_404(db, business.id)
    assert persisted.phone == "11111"
    assert persisted.gstin == "GST-2"


def test_profile_update_unknown_business_404(db):
    with pytest.raises(HTTPException) as exc_info:
        update_business_profile(db, 999999, BusinessProfileUpdate(phone="1"))
    assert exc_info.value.status_code == 404
