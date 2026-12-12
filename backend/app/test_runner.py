from __future__ import annotations

from decimal import Decimal
import json
from pathlib import Path
import time
from typing import Any, List, Optional

from .extractor import ExtractionError, extract_invoice_with_gemini
from .models import (
    ExtractedInvoice,
    FieldComparisonRow,
    TestCaseResult,
    TestSuiteReport,
    ValidationStatus,
)
from .ocr import DocumentReadError, extract_text_from_document
from .validator import validate_invoice_payload

SAMPLES_DIR = Path(__file__).resolve().parents[2] / "samples"
MANIFEST_PATH = SAMPLES_DIR / "manifest.json"

COMPARED_FIELDS = [
    "vendor_name",
    "invoice_number",
    "invoice_date",
    "due_date",
    "currency",
    "purchase_order_number",
    "subtotal",
    "discount",
    "tax",
    "shipping",
    "total",
]


def load_manifest() -> dict[str, Any]:
    if not MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Sample manifest not found at {MANIFEST_PATH}")
    return json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))


def _normalize_compare_value(val: Any) -> Optional[str]:
    if val is None or val == "":
        return None
    if isinstance(val, Decimal):
        return f"{val:.2f}"
    s = str(val).strip()
    try:
        d = Decimal(s)
        return f"{d:.2f}"
    except Exception:
        return s


def _compare_fields(expected: dict[str, Any], actual: ExtractedInvoice) -> tuple[List[FieldComparisonRow], float]:
    actual_dict = actual.model_dump()
    rows: List[FieldComparisonRow] = []
    matches = 0
    for field in COMPARED_FIELDS:
        exp_val = _normalize_compare_value(expected.get(field))
        act_val = _normalize_compare_value(actual_dict.get(field))
        if exp_val is None and act_val is None:
            matched = True
        elif exp_val is not None and act_val is not None:
            matched = exp_val.casefold() == act_val.casefold()
        else:
            matched = False
        if matched:
            matches += 1
        rows.append(
            FieldComparisonRow(
                field=field,
                expected=exp_val,
                actual=act_val,
                matched=matched,
            )
        )
    # Also compare line item count
    exp_items = expected.get("line_items") or []
    act_items = actual.line_items or []
    items_matched = len(exp_items) == len(act_items)
    if items_matched:
        matches += 1
    rows.append(
        FieldComparisonRow(
            field="line_items_count",
            expected=str(len(exp_items)),
            actual=str(len(act_items)),
            matched=items_matched,
        )
    )
    pct = round((matches / len(rows)) * 100.0, 1)
    return rows, pct


def run_test_suite(use_gemini: bool = False) -> TestSuiteReport:
    suite_start = time.perf_counter()
    manifest = load_manifest()
    samples = manifest.get("samples", [])
    results: List[TestCaseResult] = []

    for sample in samples:
        case_start = time.perf_counter()
        test_id = sample["test_id"]
        name = sample["name"]
        category = sample["category"]
        rel_path = sample["source_file"]
        expected_status = ValidationStatus(sample["expected_status"])
        expected_ext = sample["expected_extraction"]

        file_path = (SAMPLES_DIR / rel_path).resolve()
        if not str(file_path).startswith(str(SAMPLES_DIR.resolve())):
            raise ValueError(f"Unsafe sample path: {rel_path}")

        error_messages: List[str] = []
        raw_bytes = file_path.read_bytes()

        try:
            doc_text, source_info, image_data = extract_text_from_document(file_path.name, raw_bytes)
        except DocumentReadError as exc:
            elapsed = round((time.perf_counter() - case_start) * 1000.0, 2)
            results.append(
                TestCaseResult(
                    test_id=test_id,
                    name=name,
                    category=category,
                    source_file=rel_path,
                    expected_status=expected_status,
                    actual_status=ValidationStatus.ERROR,
                    passed=False,
                    extraction_accuracy_pct=0.0,
                    field_comparisons=[],
                    rule_checks=[],
                    issues=[],
                    error_messages=[f"Document extraction failed: {exc.message}"],
                    execution_time_ms=elapsed,
                )
            )
            continue

        if use_gemini:
            try:
                invoice = extract_invoice_with_gemini(
                    raw_text=doc_text,
                    source_info=source_info,
                    image_data=image_data,
                )
            except ExtractionError as exc:
                elapsed = round((time.perf_counter() - case_start) * 1000.0, 2)
                results.append(
                    TestCaseResult(
                        test_id=test_id,
                        name=name,
                        category=category,
                        source_file=rel_path,
                        expected_status=expected_status,
                        actual_status=ValidationStatus.ERROR,
                        passed=False,
                        extraction_accuracy_pct=0.0,
                        field_comparisons=[],
                        rule_checks=[],
                        issues=[],
                        error_messages=[f"Gemini extraction error ({exc.code}): {exc.message}"],
                        execution_time_ms=elapsed,
                    )
                )
                continue
        else:
            # Deterministic pipeline test: verify OCR/PDF text actually captured key identifiers,
            # construct Pydantic V2 model from expected extraction fixture, and run validator.py.
            inv_num = expected_ext.get("invoice_number")
            if inv_num and inv_num not in doc_text:
                error_messages.append(
                    f"OCR/PDF reader did not capture invoice number '{inv_num}' from {file_path.name}."
                )
            payload = {
                **expected_ext,
                "raw_text": doc_text,
                "source_info": source_info.model_dump(),
            }
            invoice = ExtractedInvoice.model_validate(payload)

        field_comparisons, accuracy_pct = _compare_fields(expected_ext, invoice)
        validation = validate_invoice_payload(invoice)

        for issue in validation.issues:
            error_messages.append(f"[{issue.severity.value}] {issue.message}")

        passed = validation.status == expected_status and not (
            not use_gemini and any("did not capture" in m for m in error_messages)
        )
        elapsed = round((time.perf_counter() - case_start) * 1000.0, 2)

        results.append(
            TestCaseResult(
                test_id=test_id,
                name=name,
                category=category,
                source_file=rel_path,
                expected_status=expected_status,
                actual_status=validation.status,
                passed=passed,
                extraction_accuracy_pct=accuracy_pct,
                field_comparisons=field_comparisons,
                rule_checks=validation.rule_checks,
                issues=validation.issues,
                error_messages=error_messages,
                execution_time_ms=elapsed,
            )
        )

    total_ms = round((time.perf_counter() - suite_start) * 1000.0, 2)
    passed_count = sum(1 for r in results if r.passed)
    return TestSuiteReport(
        total_tests=len(results),
        expected_valid=sum(1 for r in results if r.expected_status == ValidationStatus.VALID),
        expected_warnings=sum(1 for r in results if r.expected_status == ValidationStatus.WARNING),
        expected_errors=sum(1 for r in results if r.expected_status == ValidationStatus.ERROR),
        passed_count=passed_count,
        failed_count=len(results) - passed_count,
        execution_time_ms=total_ms,
        results=results,
    )
