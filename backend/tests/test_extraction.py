from __future__ import annotations

import io
from pathlib import Path

from PIL import Image, ImageDraw
import pymupdf
import pytest

from app.extractor import MissingApiKeyError, _recover_json_object, extract_invoice_with_gemini
from app.ocr import DocumentReadError, extract_text_from_document

SAMPLES_DIR = Path(__file__).resolve().parents[2] / "samples"


def test_pdf_text_extraction_with_pymupdf():
    pdf_path = SAMPLES_DIR / "valid" / "test_01_normal_valid.pdf"
    text, info, img_data = extract_text_from_document(pdf_path.name, pdf_path.read_bytes())
    assert info.file_type == "pdf"
    assert info.ocr_used is False
    assert info.extraction_method == "pdf_text"
    assert "INV-2026-1001" in text
    assert "648.00" in text
    assert img_data is None


def test_scanned_png_ocr_with_tesseract():
    png_path = SAMPLES_DIR / "valid" / "test_12_scanned_ocr.png"
    text, info, img_data = extract_text_from_document(png_path.name, png_path.read_bytes())
    assert info.file_type == "png"
    assert info.ocr_used is True
    assert info.extraction_method == "ocr"
    assert "CPD-5519" in text
    assert "477.00" in text
    assert img_data is not None


def test_scanned_pdf_triggers_ocr_fallback():
    # Build a 1-page PDF containing only a rasterized image (no text layer)
    png_path = SAMPLES_DIR / "valid" / "test_12_scanned_ocr.png"
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)
    page.insert_image(pymupdf.Rect(36, 36, 576, 500), filename=str(png_path))
    pdf_bytes = doc.tobytes()
    doc.close()

    text, info, img_data = extract_text_from_document("scanned_invoice.pdf", pdf_bytes)
    assert info.file_type == "pdf"
    assert info.ocr_used is True
    assert info.extraction_method == "ocr"
    assert "CPD-5519" in text
    assert img_data is not None


def test_rejects_invalid_and_spoofed_files():
    with pytest.raises(DocumentReadError) as exc_ext:
        extract_text_from_document("malware.exe", b"MZ\x90\x00")
    assert exc_ext.value.status_code == 400

    with pytest.raises(DocumentReadError) as exc_spoof:
        extract_text_from_document("fake.pdf", b"not actually a pdf")
    assert exc_spoof.value.status_code == 400

    with pytest.raises(DocumentReadError) as exc_empty:
        extract_text_from_document("empty.txt", b"")
    assert exc_empty.value.status_code == 400


def test_missing_api_key_fails_explicitly(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(MissingApiKeyError) as exc:
        extract_invoice_with_gemini("INVOICE #100 Total: $50.00")
    assert exc.value.status_code == 503


def test_json_recovery_strips_markdown_fences():
    fenced = '```json\n{"vendor_name": "Acme", "total": 100.0}\n```'
    recovered = _recover_json_object(fenced)
    assert recovered["vendor_name"] == "Acme"
    assert recovered["total"] == 100.0
