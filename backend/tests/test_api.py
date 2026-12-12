from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_endpoint():
    resp = client.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["ocr_engine"] == "tesseract"
    assert data["pdf_engine"] == "pymupdf"


def test_samples_list_and_preview():
    resp = client.get("/api/samples")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 15
    assert data["distribution"] == {"VALID": 6, "WARNING": 4, "ERROR": 5}

    prev = client.get("/api/samples/TEST-04/preview")
    assert prev.status_code == 200
    assert "APEX OFFICE SUPPLY CO." in prev.json()["text_content"]


def test_validate_endpoint_apex_mismatch():
    resp = client.post(
        "/api/validate",
        json={
            "invoice": {
                "vendor_name": "APEX OFFICE SUPPLY CO.",
                "invoice_number": "AOS-44021",
                "invoice_date": "2026-10-29",
                "currency": "USD",
                "subtotal": "615.00",
                "tax": "49.20",
                "total": "664.20",
                "confidence_score": 0.99,
                "line_items": [
                    {"description": "Ergonomic Mesh Chair", "quantity": 2, "unit_price": 210.0, "line_total": 420.0},
                    {"description": "Monitor Arm Dual Mount", "quantity": 3, "unit_price": 75.0, "line_total": 225.0},
                ],
            }
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ERROR"
    assert body["calculated_subtotal"] == "645.00"
    assert body["printed_subtotal"] == "615.00"
    assert body["subtotal_difference"] == "30.00"


def test_test_suite_endpoint():
    resp = client.get("/api/test-suite/run?use_gemini=false")
    assert resp.status_code == 200
    body = resp.json()
    assert body["total_tests"] == 15
    assert body["passed_count"] == 15
    assert body["failed_count"] == 0


def test_export_csv_endpoint():
    resp = client.post(
        "/api/export-csv",
        json={
            "include_unreviewed": False,
            "records": [
                {
                    "vendor_name": "Northstar Cloud",
                    "invoice_number": "INV-2026-1001",
                    "invoice_date": "2026-10-15",
                    "currency": "USD",
                    "subtotal": "600.00",
                    "calculated_subtotal": "600.00",
                    "tax": "48.00",
                    "total": "648.00",
                    "validation_status": "VALID",
                    "reviewed": True,
                    "mismatch_details": "",
                }
            ],
        },
    )
    assert resp.status_code == 200
    assert "text/csv" in resp.headers["content-type"]
    assert "Northstar Cloud,INV-2026-1001" in resp.text


def test_extract_endpoint_missing_key_returns_503(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    resp = client.post(
        "/api/extract",
        data={"pasted_text": "ACME CORP\nInvoice: AC-1\nTotal: $10.00"},
    )
    assert resp.status_code == 503
    assert resp.json()["error_code"] == "MISSING_API_KEY"
