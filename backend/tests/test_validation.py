from __future__ import annotations

from decimal import Decimal
import json
from pathlib import Path

from pydantic import ValidationError
import pytest

from app.csv_export import export_records_to_csv, sanitize_csv_cell
from app.models import ExtractedInvoice, ValidationStatus
from app.test_runner import load_manifest, run_test_suite
from app.validator import validate_invoice_payload


def test_sample_manifest_distribution():
    manifest = load_manifest()
    samples = manifest["samples"]
    assert len(samples) == 15
    assert sum(1 for s in samples if s["expected_status"] == "VALID") == 6
    assert sum(1 for s in samples if s["expected_status"] == "WARNING") == 4
    assert sum(1 for s in samples if s["expected_status"] == "ERROR") == 5


def test_all_15_samples_deterministic_validation():
    report = run_test_suite(use_gemini=False)
    assert report.total_tests == 15
    assert report.expected_valid == 6
    assert report.expected_warnings == 4
    assert report.expected_errors == 5
    failed = [f"{r.test_id} (expected {r.expected_status}, got {r.actual_status}): {r.error_messages}" for r in report.results if not r.passed]
    assert report.passed_count == 15, f"Failed test cases: {failed}"


def test_apex_office_supply_subtotal_mismatch():
    manifest = load_manifest()
    apex = next(s for s in manifest["samples"] if s["test_id"] == "TEST-04")
    payload = apex["expected_extraction"]
    report = validate_invoice_payload(payload)

    assert report.schema_valid is True
    assert report.status == ValidationStatus.ERROR
    assert report.printed_subtotal == "615.00"
    assert report.calculated_subtotal == "645.00"
    assert report.subtotal_difference == "30.00"
    assert report.printed_tax == "49.20"
    assert report.printed_total == "664.20"
    assert any(issue.code == "SUBTOTAL_MISMATCH" for issue in report.issues)


def test_decimal_precision_no_binary_float_drift():
    payload = {
        "vendor_name": "Precision Test Corp",
        "vendor_address": "100 Main St, NYC",
        "invoice_number": "PTC-001",
        "invoice_date": "2026-10-01",
        "due_date": "2026-10-31",
        "currency": "USD",
        "purchase_order_number": "PO-1",
        "subtotal": "0.30",
        "tax": "0.00",
        "tax_rate": "0.0",
        "total": "0.30",
        "confidence_score": 0.99,
        "line_items": [
            {"description": "Unit A", "quantity": "1", "unit_price": "0.10", "line_total": "0.10"},
            {"description": "Unit B", "quantity": "1", "unit_price": "0.20", "line_total": "0.20"},
        ],
    }
    report = validate_invoice_payload(payload)
    assert report.status == ValidationStatus.VALID
    assert report.calculated_subtotal == "0.30"


def test_pydantic_rejects_negative_quantity_and_bad_currency():
    with pytest.raises(ValidationError):
        ExtractedInvoice.model_validate({
            "currency": "INVALID_CUR",
            "line_items": [
                {"description": "Bad Item", "quantity": "-2", "unit_price": "10.00", "line_total": "-20.00"}
            ],
        })


def test_invalid_calendar_date_flagged_error():
    report = validate_invoice_payload({
        "vendor_name": "Date Test Co",
        "vendor_address": "12 Oak St",
        "invoice_number": "DT-100",
        "invoice_date": "2026-02-30",
        "due_date": "2026-03-30",
        "currency": "USD",
        "purchase_order_number": "PO-9",
        "subtotal": "100.00",
        "tax": "0.00",
        "tax_rate": "0.0",
        "total": "100.00",
        "confidence_score": 0.95,
        "line_items": [{"description": "Item", "quantity": "1", "unit_price": "100.00", "line_total": "100.00"}],
    })
    assert report.status == ValidationStatus.ERROR
    assert any(i.code == "INVALID_INVOICE_DATE" for i in report.issues)


def test_csv_formula_injection_protection():
    assert sanitize_csv_cell("=cmd|' /C calc'!A0") == "'=cmd|' /C calc'!A0"
    assert sanitize_csv_cell("+SUM(A1:A2)") == "'+SUM(A1:A2)"
    assert sanitize_csv_cell("@IMPORTXML()") == "'@IMPORTXML()"
    assert sanitize_csv_cell("-12.50") == "-12.50"

    csv_bytes = export_records_to_csv([
        {
            "vendor_name": "=HYPERLINK(\"http://evil\", \"Click\")",
            "invoice_number": "INV-1",
            "invoice_date": "2026-10-01",
            "currency": "USD",
            "subtotal": "100.00",
            "calculated_subtotal": "100.00",
            "tax": "8.00",
            "total": "108.00",
            "validation_status": "VALID",
            "reviewed": True,
            "mismatch_details": "",
        }
    ])
    csv_text = csv_bytes.decode("utf-8")
    assert "'=HYPERLINK" in csv_text
