from __future__ import annotations

import io
from typing import Any, List

import pandas as pd

FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def sanitize_csv_cell(value: Any) -> str:
    """
    Neutralize spreadsheet formula injection (CSV/Excel injection).
    Only prefixes string fields that start with dangerous trigger characters,
    while preserving signed negative numbers cleanly when numeric.
    """
    if value is None:
        return ""
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value)
    if not text:
        return ""
    # Allow plain numeric strings like "-12.50" as numbers, neutralize formulas like "-1+1" or "=cmd"
    stripped = text.lstrip()
    if stripped.startswith(FORMULA_PREFIXES):
        if stripped.startswith("-") and stripped[1:].replace(".", "", 1).isdigit():
            return text
        return "'" + text
    return text


def export_records_to_csv(records: List[dict[str, Any]], include_unreviewed: bool = False) -> bytes:
    """
    Build a sanitized CSV export via Pandas containing invoice fields,
    calculated vs printed totals, validation status, and mismatch details.
    """
    rows = []
    for rec in records:
        reviewed = bool(rec.get("reviewed", False))
        status = str(rec.get("validation_status") or rec.get("status") or "UNVALIDATED")
        if not include_unreviewed and not reviewed and status == "UNVALIDATED":
            continue

        rows.append(
            {
                "vendor_name": sanitize_csv_cell(rec.get("vendor_name")),
                "invoice_number": sanitize_csv_cell(rec.get("invoice_number")),
                "invoice_date": sanitize_csv_cell(rec.get("invoice_date")),
                "currency": sanitize_csv_cell(rec.get("currency")),
                "subtotal": sanitize_csv_cell(rec.get("subtotal")),
                "calculated_subtotal": sanitize_csv_cell(rec.get("calculated_subtotal")),
                "tax": sanitize_csv_cell(rec.get("tax")),
                "total": sanitize_csv_cell(rec.get("total")),
                "validation_status": sanitize_csv_cell(status),
                "review_state": sanitize_csv_cell("Reviewed" if reviewed else "Unreviewed"),
                "mismatch_details": sanitize_csv_cell(rec.get("mismatch_details")),
            }
        )

    columns = [
        "vendor_name",
        "invoice_number",
        "invoice_date",
        "currency",
        "subtotal",
        "calculated_subtotal",
        "tax",
        "total",
        "validation_status",
        "review_state",
        "mismatch_details",
    ]
    df = pd.DataFrame(rows, columns=columns)
    buf = io.StringIO()
    df.to_csv(buf, index=False)
    return buf.getvalue().encode("utf-8")
