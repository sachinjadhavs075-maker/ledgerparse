from __future__ import annotations

import base64
import os
from pathlib import Path
import time
from typing import Any, List, Optional
import uuid

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

from .csv_export import export_records_to_csv
from .extractor import ExtractionError, extract_invoice_with_gemini
from .models import (
    BatchItemResult,
    BatchResponse,
    ExportCsvRequest,
    ExtractionAndValidationResponse,
    SourceInfo,
    ValidateRequest,
    ValidationReport,
)
from .ocr import DocumentReadError, extract_text_from_document
from .test_runner import SAMPLES_DIR, load_manifest, run_test_suite
from .validator import validate_invoice_payload

# Load root .env if present (never commits secrets; runtime env vars take precedence)
load_dotenv(Path(__file__).resolve().parents[2] / ".env", override=False)
load_dotenv(Path(__file__).resolve().parents[1] / ".env", override=False)

app = FastAPI(
    title="LedgerParse API",
    description="AI-powered invoice & receipt data extraction, Pydantic V2 validation, and Decimal accounting verification.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _api_key_configured() -> bool:
    key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    return key not in {"", "MY_GEMINI_API_KEY", "YOUR_GEMINI_API_KEY", "REPLACE_ME"}


@app.get("/api/health")
def health_check() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "ledgerparse-fastapi",
        "gemini_api_configured": _api_key_configured(),
        "gemini_model": (os.environ.get("GEMINI_MODEL") or "gemini-4-hydrogen").strip(),
        "ocr_engine": "tesseract",
        "pdf_engine": "pymupdf",
    }


@app.post("/api/extract", response_model=ExtractionAndValidationResponse)
async def extract_invoice(
    file: Optional[UploadFile] = File(default=None),
    pasted_text: Optional[str] = Form(default=None),
) -> ExtractionAndValidationResponse:
    started = time.perf_counter()

    if file is None and (pasted_text is None or not pasted_text.strip()):
        raise HTTPException(
            status_code=400,
            detail="Provide either an uploaded file (PDF, JPG, JPEG, PNG, TXT) or non-empty pasted_text.",
        )

    image_data: Optional[tuple[bytes, str]] = None
    if file is not None:
        raw_bytes = await file.read()
        try:
            doc_text, source_info, image_data = extract_text_from_document(
                file.filename or "upload", raw_bytes
            )
        except DocumentReadError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    else:
        doc_text = (pasted_text or "").strip()
        if len(doc_text) > 500_000:
            raise HTTPException(status_code=413, detail="Pasted text exceeds 500 KB limit.")
        source_info = SourceInfo(
            filename="pasted-invoice.txt",
            file_type="text",
            extraction_method="pasted_text",
            ocr_used=False,
            page_count=1,
            file_size_bytes=len(doc_text.encode("utf-8")),
        )

    try:
        invoice = extract_invoice_with_gemini(
            raw_text=doc_text,
            source_info=source_info,
            image_data=image_data,
        )
    except ExtractionError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "detail": exc.message,
                "error_code": exc.code,
                "ocr_text": doc_text,
                "source_info": source_info.model_dump(),
            },
        )  # type: ignore[return-value]

    validation = validate_invoice_payload(invoice)
    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)

    return ExtractionAndValidationResponse(
        invoice=invoice,
        validation=validation,
        ocr_text=doc_text,
        processing_time_ms=elapsed_ms,
    )


@app.post("/api/validate", response_model=ValidationReport)
async def validate_invoice(request: ValidateRequest) -> ValidationReport:
    return validate_invoice_payload(request.invoice, tolerance_str=request.tolerance)


@app.post("/api/batch", response_model=BatchResponse)
async def batch_process_invoices(files: List[UploadFile] = File(...)) -> BatchResponse:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file must be uploaded for batch processing.")
    if len(files) > 25:
        raise HTTPException(status_code=400, detail="Maximum 25 files per batch request.")

    items: List[BatchItemResult] = []
    processed = 0
    failed = 0

    for f in files:
        t0 = time.perf_counter()
        item_id = uuid.uuid4().hex[:10]
        fname = f.filename or f"invoice-{item_id}"
        raw_bytes = await f.read()

        try:
            doc_text, source_info, image_data = extract_text_from_document(fname, raw_bytes)
        except DocumentReadError as exc:
            failed += 1
            items.append(
                BatchItemResult(
                    id=item_id,
                    filename=fname,
                    extraction_error=exc.message,
                    reviewed=False,
                    processing_time_ms=round((time.perf_counter() - t0) * 1000.0, 2),
                )
            )
            continue

        try:
            invoice = extract_invoice_with_gemini(
                raw_text=doc_text,
                source_info=source_info,
                image_data=image_data,
            )
            validation = validate_invoice_payload(invoice)
            processed += 1
            items.append(
                BatchItemResult(
                    id=item_id,
                    filename=fname,
                    invoice=invoice,
                    validation=validation,
                    reviewed=False,
                    processing_time_ms=round((time.perf_counter() - t0) * 1000.0, 2),
                )
            )
        except ExtractionError as exc:
            failed += 1
            items.append(
                BatchItemResult(
                    id=item_id,
                    filename=fname,
                    extraction_error=f"[{exc.code}] {exc.message}",
                    reviewed=False,
                    processing_time_ms=round((time.perf_counter() - t0) * 1000.0, 2),
                )
            )

    return BatchResponse(
        total_files=len(files),
        processed_count=processed,
        failed_count=failed,
        items=items,
    )


@app.post("/api/export-csv")
async def export_csv(request: ExportCsvRequest) -> Response:
    if not request.records:
        raise HTTPException(status_code=400, detail="No records provided for CSV export.")
    csv_bytes = export_records_to_csv(
        request.records, include_unreviewed=request.include_unreviewed
    )
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="ledgerparse_export.csv"',
            "Cache-Control": "no-store",
        },
    )


@app.get("/api/samples")
def list_samples() -> dict[str, Any]:
    manifest = load_manifest()
    return manifest


@app.get("/api/samples/{test_id}/preview")
def preview_sample(test_id: str) -> dict[str, Any]:
    manifest = load_manifest()
    sample = next((s for s in manifest.get("samples", []) if s["test_id"] == test_id), None)
    if not sample:
        raise HTTPException(status_code=404, detail=f"Sample '{test_id}' not found.")

    rel_path = sample["source_file"]
    file_path = (SAMPLES_DIR / rel_path).resolve()
    if not str(file_path).startswith(str(SAMPLES_DIR.resolve())) or not file_path.exists():
        raise HTTPException(status_code=404, detail="Sample file missing on disk.")

    raw_bytes = file_path.read_bytes()
    doc_text, source_info, _ = extract_text_from_document(file_path.name, raw_bytes)
    ext = file_path.suffix.lower()
    image_data_url: Optional[str] = None
    if ext == ".png":
        b64 = base64.b64encode(raw_bytes).decode("ascii")
        image_data_url = f"data:image/png;base64,{b64}"

    return {
        "sample": sample,
        "filename": file_path.name,
        "file_type": ext.lstrip("."),
        "text_content": doc_text,
        "image_data_url": image_data_url,
        "source_info": source_info.model_dump(),
    }


@app.post("/api/samples/{test_id}/run")
def run_single_sample(test_id: str, use_gemini: bool = False) -> ExtractionAndValidationResponse:
    started = time.perf_counter()
    manifest = load_manifest()
    sample = next((s for s in manifest.get("samples", []) if s["test_id"] == test_id), None)
    if not sample:
        raise HTTPException(status_code=404, detail=f"Sample '{test_id}' not found.")

    file_path = (SAMPLES_DIR / sample["source_file"]).resolve()
    if not str(file_path).startswith(str(SAMPLES_DIR.resolve())) or not file_path.exists():
        raise HTTPException(status_code=404, detail="Sample file missing on disk.")

    raw_bytes = file_path.read_bytes()
    doc_text, source_info, image_data = extract_text_from_document(file_path.name, raw_bytes)

    if use_gemini:
        try:
            invoice = extract_invoice_with_gemini(
                raw_text=doc_text,
                source_info=source_info,
                image_data=image_data,
            )
        except ExtractionError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    else:
        payload = {
            **sample["expected_extraction"],
            "raw_text": doc_text,
            "source_info": source_info.model_dump(),
        }
        invoice = validate_or_build_invoice(payload)

    validation = validate_invoice_payload(invoice)
    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    return ExtractionAndValidationResponse(
        invoice=invoice,
        validation=validation,
        ocr_text=doc_text,
        processing_time_ms=elapsed_ms,
    )


def validate_or_build_invoice(payload: dict[str, Any]):
    from .models import ExtractedInvoice
    return ExtractedInvoice.model_validate(payload)


@app.get("/api/test-suite/run")
def execute_test_suite(use_gemini: bool = False):
    return run_test_suite(use_gemini=use_gemini)
