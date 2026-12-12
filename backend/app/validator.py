from __future__ import annotations

from datetime import date
from decimal import Decimal, ROUND_HALF_UP
import os
import re
from typing import Any, List, Optional

from pydantic import ValidationError

from .models import (
    ExtractedInvoice,
    IssueSeverity,
    LineItemCheck,
    RuleCheckResult,
    RuleOutcome,
    ValidationIssue,
    ValidationReport,
    ValidationStatus,
)

CURRENCY_PRECISION: dict[str, int] = {
    "JPY": 0,
    "KRW": 0,
    "BHD": 3,
    "KWD": 3,
    "OMR": 3,
}

LOW_CONFIDENCE_THRESHOLD = 0.75
DATE_ISO_REGEX = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def get_currency_precision(currency: Optional[str]) -> int:
    if currency and currency.upper() in CURRENCY_PRECISION:
        return CURRENCY_PRECISION[currency.upper()]
    return 2


def quantize_amount(value: Decimal, precision: int = 2) -> Decimal:
    fmt = "1" if precision == 0 else "0." + "0" * precision
    return value.quantize(Decimal(fmt), rounding=ROUND_HALF_UP)


def format_decimal(value: Optional[Decimal], precision: int = 2) -> Optional[str]:
    if value is None:
        return None
    return f"{quantize_amount(value, precision):f}"


def parse_strict_date(date_str: str) -> tuple[bool, Optional[date], str]:
    """Validate calendar date strictly. Rejects impossible dates like 2026-02-30 or 2026-13-01."""
    s = date_str.strip()
    if not DATE_ISO_REGEX.fullmatch(s):
        return (
            False,
            None,
            f"Date '{s}' does not match strict YYYY-MM-DD format.",
        )
    parts = s.split("-")
    year, month, day = int(parts[0]), int(parts[1]), int(parts[2])
    if year < 1900 or year > 2100:
        return False, None, f"Year {year} in '{s}' is outside plausible invoice range (1900-2100)."
    try:
        parsed = date(year, month, day)
    except ValueError as exc:
        return False, None, f"Impossible calendar date '{s}': {exc}."
    return True, parsed, ""


def validate_invoice_payload(
    raw_payload: dict[str, Any] | ExtractedInvoice,
    tolerance_str: Optional[str] = None,
) -> ValidationReport:
    """
    Validate an invoice in two independent stages:
    1. Pydantic V2 structural & type validation.
    2. Independent Decimal-based accounting & rule-based mathematical validation.
    """
    default_tol = os.environ.get("VALIDATION_TOLERANCE", "0.01")
    try:
        tolerance = Decimal(tolerance_str or default_tol)
        if tolerance < Decimal("0"):
            tolerance = Decimal("0.01")
    except Exception:
        tolerance = Decimal("0.01")

    schema_errors: List[str] = []
    if isinstance(raw_payload, ExtractedInvoice):
        invoice = raw_payload
    else:
        try:
            invoice = ExtractedInvoice.model_validate(raw_payload)
        except ValidationError as exc:
            for err in exc.errors():
                loc = ".".join(str(p) for p in err.get("loc", []))
                msg = err.get("msg", "Invalid field")
                schema_errors.append(f"{loc}: {msg}" if loc else msg)
            return ValidationReport(
                status=ValidationStatus.ERROR,
                schema_valid=False,
                schema_errors=schema_errors,
                tolerance=f"{tolerance:f}",
                currency_precision=2,
                rule_checks=[
                    RuleCheckResult(
                        rule="Pydantic V2 Schema Validation",
                        result=RuleOutcome.FAIL,
                        detail="; ".join(schema_errors),
                    )
                ],
                issues=[
                    ValidationIssue(
                        code="SCHEMA_VALIDATION_ERROR",
                        rule="Pydantic V2 Schema Validation",
                        severity=IssueSeverity.ERROR,
                        message=err_msg,
                    )
                    for err_msg in schema_errors
                ],
                error_count=len(schema_errors),
                warning_count=0,
            )

    precision = get_currency_precision(invoice.currency)
    issues: List[ValidationIssue] = []
    rule_checks: List[RuleCheckResult] = []
    line_item_checks: List[LineItemCheck] = []

    rule_checks.append(
        RuleCheckResult(
            rule="Pydantic V2 Schema Validation",
            calculated_value="Valid",
            printed_value="Valid",
            result=RuleOutcome.PASS,
            detail="Invoice payload conforms to Pydantic V2 structural types and constraints.",
        )
    )

    # ------------------------------------------------------------------
    # A. LINE-ITEM CHECK: calculated_line_total = quantity * unit_price
    # ------------------------------------------------------------------
    sum_calculated_lines = Decimal("0")
    sum_printed_lines = Decimal("0")
    line_mismatches = 0

    if not invoice.line_items:
        issues.append(
            ValidationIssue(
                code="NO_LINE_ITEMS",
                rule="Line-Item Check",
                severity=IssueSeverity.WARNING,
                field="line_items",
                message="No line items were extracted; line-item arithmetic cannot be verified.",
            )
        )
        rule_checks.append(
            RuleCheckResult(
                rule="Line-Item Multiplication Check",
                result=RuleOutcome.WARNING,
                detail="No line items extracted to verify quantity × unit_price.",
            )
        )
    else:
        for idx, item in enumerate(invoice.line_items, start=1):
            calc_line = quantize_amount(item.quantity * item.unit_price, precision)
            printed_line = quantize_amount(item.line_total, precision)
            diff = (calc_line - printed_line).copy_abs()
            passed = diff <= tolerance
            sum_calculated_lines += calc_line
            sum_printed_lines += printed_line

            line_item_checks.append(
                LineItemCheck(
                    index=idx,
                    description=item.description,
                    quantity=f"{item.quantity:f}",
                    unit_price=format_decimal(item.unit_price, precision) or "0.00",
                    calculated_line_total=format_decimal(calc_line, precision) or "0.00",
                    printed_line_total=format_decimal(printed_line, precision) or "0.00",
                    difference=format_decimal(diff, precision) or "0.00",
                    passed=passed,
                )
            )
            if not passed:
                line_mismatches += 1
                issues.append(
                    ValidationIssue(
                        code="LINE_ITEM_MISMATCH",
                        rule="Line-Item Check",
                        severity=IssueSeverity.ERROR,
                        field=f"line_items[{idx - 1}].line_total",
                        calculated_value=format_decimal(calc_line, precision),
                        printed_value=format_decimal(printed_line, precision),
                        difference=format_decimal(diff, precision),
                        message=(
                            f"Line item #{idx} ('{item.description}'): "
                            f"{item.quantity:f} × {format_decimal(item.unit_price, precision)} = "
                            f"{format_decimal(calc_line, precision)}, but printed line total is "
                            f"{format_decimal(printed_line, precision)} (diff {format_decimal(diff, precision)})."
                        ),
                    )
                )

        rule_checks.append(
            RuleCheckResult(
                rule="Line-Item Multiplication Check",
                calculated_value=format_decimal(sum_calculated_lines, precision),
                printed_value=format_decimal(sum_printed_lines, precision),
                difference=format_decimal((sum_calculated_lines - sum_printed_lines).copy_abs(), precision),
                result=RuleOutcome.FAIL if line_mismatches > 0 else RuleOutcome.PASS,
                detail=(
                    f"{line_mismatches} line item(s) failed quantity × unit_price verification."
                    if line_mismatches > 0
                    else f"All {len(invoice.line_items)} line item(s) match quantity × unit_price within ±{tolerance:f}."
                ),
            )
        )

    # ------------------------------------------------------------------
    # B. SUBTOTAL CHECK: sum(line_totals) vs printed subtotal
    # ------------------------------------------------------------------
    calculated_subtotal: Optional[Decimal] = None
    subtotal_diff: Optional[Decimal] = None

    if invoice.line_items:
        calculated_subtotal = quantize_amount(sum_printed_lines, precision)

    if invoice.subtotal is not None and calculated_subtotal is not None:
        printed_sub = quantize_amount(invoice.subtotal, precision)
        subtotal_diff = (calculated_subtotal - printed_sub).copy_abs()
        if subtotal_diff > tolerance:
            issues.append(
                ValidationIssue(
                    code="SUBTOTAL_MISMATCH",
                    rule="Subtotal Check",
                    severity=IssueSeverity.ERROR,
                    field="subtotal",
                    calculated_value=format_decimal(calculated_subtotal, precision),
                    printed_value=format_decimal(printed_sub, precision),
                    difference=format_decimal(subtotal_diff, precision),
                    message=(
                        f"Subtotal mismatch: line items sum to {format_decimal(calculated_subtotal, precision)}, "
                        f"but printed subtotal is {format_decimal(printed_sub, precision)} "
                        f"(difference: {format_decimal(subtotal_diff, precision)})."
                    ),
                )
            )
            rule_checks.append(
                RuleCheckResult(
                    rule="Subtotal Summation Check",
                    calculated_value=format_decimal(calculated_subtotal, precision),
                    printed_value=format_decimal(printed_sub, precision),
                    difference=format_decimal(subtotal_diff, precision),
                    result=RuleOutcome.FAIL,
                    detail=(
                        f"Sum of line totals ({format_decimal(calculated_subtotal, precision)}) does not equal "
                        f"printed subtotal ({format_decimal(printed_sub, precision)})."
                    ),
                )
            )
        else:
            rule_checks.append(
                RuleCheckResult(
                    rule="Subtotal Summation Check",
                    calculated_value=format_decimal(calculated_subtotal, precision),
                    printed_value=format_decimal(printed_sub, precision),
                    difference=format_decimal(subtotal_diff, precision),
                    result=RuleOutcome.PASS,
                    detail="Line-item sum matches printed subtotal.",
                )
            )
    elif invoice.subtotal is None and calculated_subtotal is not None:
        issues.append(
            ValidationIssue(
                code="MISSING_SUBTOTAL",
                rule="Subtotal Check",
                severity=IssueSeverity.WARNING,
                field="subtotal",
                calculated_value=format_decimal(calculated_subtotal, precision),
                message="Printed subtotal is missing; derived subtotal from line items.",
            )
        )
        rule_checks.append(
            RuleCheckResult(
                rule="Subtotal Summation Check",
                calculated_value=format_decimal(calculated_subtotal, precision),
                printed_value=None,
                result=RuleOutcome.WARNING,
                detail="Printed subtotal is missing on the document.",
            )
        )
    else:
        rule_checks.append(
            RuleCheckResult(
                rule="Subtotal Summation Check",
                printed_value=format_decimal(invoice.subtotal, precision),
                result=RuleOutcome.SKIPPED,
                detail="Insufficient line items or subtotal to verify summation.",
            )
        )

    # ------------------------------------------------------------------
    # C. TAX CHECK: only verify rate math when tax_rate is explicitly stated
    # ------------------------------------------------------------------
    calculated_tax: Optional[Decimal] = None
    effective_subtotal_for_tax = (
        quantize_amount(invoice.subtotal, precision)
        if invoice.subtotal is not None
        else calculated_subtotal
    )
    discount_val = quantize_amount(invoice.discount, precision) if invoice.discount is not None else Decimal("0")

    if invoice.tax is None:
        issues.append(
            ValidationIssue(
                code="MISSING_TAX_INFO",
                rule="Tax Check",
                severity=IssueSeverity.WARNING,
                field="tax",
                message="Tax information is missing; tax applicability and calculation cannot be independently verified.",
            )
        )
        rule_checks.append(
            RuleCheckResult(
                rule="Tax Verification Check",
                result=RuleOutcome.WARNING,
                detail="Tax field is null/omitted; independent tax verification skipped.",
            )
        )
    elif invoice.tax_rate is not None and effective_subtotal_for_tax is not None:
        taxable_base = effective_subtotal_for_tax - discount_val
        if taxable_base < Decimal("0"):
            taxable_base = Decimal("0")
        calculated_tax = quantize_amount(taxable_base * (invoice.tax_rate / Decimal("100")), precision)
        printed_tax = quantize_amount(invoice.tax, precision)
        tax_diff = (calculated_tax - printed_tax).copy_abs()
        if tax_diff > tolerance:
            issues.append(
                ValidationIssue(
                    code="TAX_MISMATCH",
                    rule="Tax Check",
                    severity=IssueSeverity.ERROR,
                    field="tax",
                    calculated_value=format_decimal(calculated_tax, precision),
                    printed_value=format_decimal(printed_tax, precision),
                    difference=format_decimal(tax_diff, precision),
                    message=(
                        f"Tax mismatch at {invoice.tax_rate:f}% on taxable base {format_decimal(taxable_base, precision)}: "
                        f"expected {format_decimal(calculated_tax, precision)}, printed {format_decimal(printed_tax, precision)}."
                    ),
                )
            )
            rule_checks.append(
                RuleCheckResult(
                    rule="Tax Verification Check",
                    calculated_value=format_decimal(calculated_tax, precision),
                    printed_value=format_decimal(printed_tax, precision),
                    difference=format_decimal(tax_diff, precision),
                    result=RuleOutcome.FAIL,
                    detail=f"Printed tax differs from {invoice.tax_rate:f}% of taxable base.",
                )
            )
        else:
            rule_checks.append(
                RuleCheckResult(
                    rule="Tax Verification Check",
                    calculated_value=format_decimal(calculated_tax, precision),
                    printed_value=format_decimal(printed_tax, precision),
                    difference=format_decimal(tax_diff, precision),
                    result=RuleOutcome.PASS,
                    detail=f"Printed tax matches {invoice.tax_rate:f}% on taxable base {format_decimal(taxable_base, precision)}.",
                )
            )
    else:
        printed_tax = quantize_amount(invoice.tax, precision)
        rule_checks.append(
            RuleCheckResult(
                rule="Tax Verification Check",
                calculated_value=None,
                printed_value=format_decimal(printed_tax, precision),
                result=RuleOutcome.PASS,
                detail="Tax amount present; no explicit percentage tax rate printed to re-derive independently.",
            )
        )

    # ------------------------------------------------------------------
    # D. TOTAL CHECK: expected_total = base_subtotal + tax + shipping - discount
    # ------------------------------------------------------------------
    # Note: Use printed subtotal when present to test total arithmetic independently,
    # AND also catch cases where calculated_subtotal != printed_subtotal!
    base_subtotal = (
        quantize_amount(invoice.subtotal, precision)
        if invoice.subtotal is not None
        else calculated_subtotal
    )
    tax_val = quantize_amount(invoice.tax, precision) if invoice.tax is not None else Decimal("0")
    shipping_val = quantize_amount(invoice.shipping, precision) if invoice.shipping is not None else Decimal("0")

    expected_total: Optional[Decimal] = None
    total_diff: Optional[Decimal] = None

    if base_subtotal is not None:
        expected_total = quantize_amount(base_subtotal + tax_val + shipping_val - discount_val, precision)
        if invoice.total is not None:
            printed_total = quantize_amount(invoice.total, precision)
            total_diff = (expected_total - printed_total).copy_abs()
            if total_diff > tolerance:
                issues.append(
                    ValidationIssue(
                        code="TOTAL_MISMATCH",
                        rule="Total Check",
                        severity=IssueSeverity.ERROR,
                        field="total",
                        calculated_value=format_decimal(expected_total, precision),
                        printed_value=format_decimal(printed_total, precision),
                        difference=format_decimal(total_diff, precision),
                        message=(
                            f"Total mismatch: subtotal ({format_decimal(base_subtotal, precision)}) + "
                            f"tax ({format_decimal(tax_val, precision)}) + "
                            f"shipping ({format_decimal(shipping_val, precision)}) - "
                            f"discount ({format_decimal(discount_val, precision)}) = "
                            f"{format_decimal(expected_total, precision)}, but printed total is "
                            f"{format_decimal(printed_total, precision)} (diff {format_decimal(total_diff, precision)})."
                        ),
                    )
                )
                rule_checks.append(
                    RuleCheckResult(
                        rule="Grand Total Formula Check",
                        calculated_value=format_decimal(expected_total, precision),
                        printed_value=format_decimal(printed_total, precision),
                        difference=format_decimal(total_diff, precision),
                        result=RuleOutcome.FAIL,
                        detail="Expected total (subtotal + tax + shipping - discount) does not match printed total.",
                    )
                )
            else:
                rule_checks.append(
                    RuleCheckResult(
                        rule="Grand Total Formula Check",
                        calculated_value=format_decimal(expected_total, precision),
                        printed_value=format_decimal(printed_total, precision),
                        difference=format_decimal(total_diff, precision),
                        result=RuleOutcome.PASS,
                        detail="Subtotal + tax + shipping - discount equals printed total.",
                    )
                )
        else:
            issues.append(
                ValidationIssue(
                    code="MISSING_TOTAL",
                    rule="Total Check",
                    severity=IssueSeverity.ERROR,
                    field="total",
                    calculated_value=format_decimal(expected_total, precision),
                    message="Invoice total is missing; cannot verify grand total.",
                )
            )
            rule_checks.append(
                RuleCheckResult(
                    rule="Grand Total Formula Check",
                    calculated_value=format_decimal(expected_total, precision),
                    printed_value=None,
                    result=RuleOutcome.FAIL,
                    detail="Printed invoice total is missing.",
                )
            )
    else:
        rule_checks.append(
            RuleCheckResult(
                rule="Grand Total Formula Check",
                printed_value=format_decimal(invoice.total, precision),
                result=RuleOutcome.WARNING,
                detail="Cannot compute expected total without subtotal or line items.",
            )
        )

    # Check amount_paid & balance_due consistency if both present
    if invoice.amount_paid is not None and invoice.balance_due is not None and invoice.total is not None:
        printed_total = quantize_amount(invoice.total, precision)
        expected_balance = quantize_amount(printed_total - invoice.amount_paid, precision)
        printed_balance = quantize_amount(invoice.balance_due, precision)
        bal_diff = (expected_balance - printed_balance).copy_abs()
        if bal_diff > tolerance:
            issues.append(
                ValidationIssue(
                    code="BALANCE_DUE_MISMATCH",
                    rule="Balance Check",
                    severity=IssueSeverity.ERROR,
                    field="balance_due",
                    calculated_value=format_decimal(expected_balance, precision),
                    printed_value=format_decimal(printed_balance, precision),
                    difference=format_decimal(bal_diff, precision),
                    message=(
                        f"Balance due mismatch: total ({format_decimal(printed_total, precision)}) - "
                        f"amount paid ({format_decimal(invoice.amount_paid, precision)}) = "
                        f"{format_decimal(expected_balance, precision)}, printed {format_decimal(printed_balance, precision)}."
                    ),
                )
            )

    # ------------------------------------------------------------------
    # E. DATE CHECK: strict format + impossible date rejection
    # ------------------------------------------------------------------
    parsed_invoice_date: Optional[date] = None
    parsed_due_date: Optional[date] = None

    if invoice.invoice_date:
        ok, parsed_invoice_date, err_msg = parse_strict_date(invoice.invoice_date)
        if not ok:
            issues.append(
                ValidationIssue(
                    code="INVALID_INVOICE_DATE",
                    rule="Date Check",
                    severity=IssueSeverity.ERROR,
                    field="invoice_date",
                    printed_value=invoice.invoice_date,
                    message=err_msg,
                )
            )
            rule_checks.append(
                RuleCheckResult(
                    rule="Date Format & Calendar Check",
                    printed_value=invoice.invoice_date,
                    result=RuleOutcome.FAIL,
                    detail=err_msg,
                )
            )
        else:
            date_detail = f"Invoice date '{invoice.invoice_date}' is a valid calendar date."
            if invoice.due_date:
                due_ok, parsed_due_date, due_err = parse_strict_date(invoice.due_date)
                if not due_ok:
                    issues.append(
                        ValidationIssue(
                            code="INVALID_DUE_DATE",
                            rule="Date Check",
                            severity=IssueSeverity.ERROR,
                            field="due_date",
                            printed_value=invoice.due_date,
                            message=due_err,
                        )
                    )
                    rule_checks.append(
                        RuleCheckResult(
                            rule="Date Format & Calendar Check",
                            printed_value=invoice.due_date,
                            result=RuleOutcome.FAIL,
                            detail=due_err,
                        )
                    )
                elif parsed_due_date and parsed_invoice_date and parsed_due_date < parsed_invoice_date:
                    issues.append(
                        ValidationIssue(
                            code="DUE_BEFORE_INVOICE_DATE",
                            rule="Date Check",
                            severity=IssueSeverity.WARNING,
                            field="due_date",
                            printed_value=invoice.due_date,
                            message=(
                                f"Due date ({invoice.due_date}) is earlier than invoice date ({invoice.invoice_date})."
                            ),
                        )
                    )
                    rule_checks.append(
                        RuleCheckResult(
                            rule="Date Format & Calendar Check",
                            printed_value=f"{invoice.invoice_date} / {invoice.due_date}",
                            result=RuleOutcome.WARNING,
                            detail="Due date precedes invoice date.",
                        )
                    )
                else:
                    rule_checks.append(
                        RuleCheckResult(
                            rule="Date Format & Calendar Check",
                            printed_value=invoice.invoice_date,
                            result=RuleOutcome.PASS,
                            detail=f"{date_detail} Due date '{invoice.due_date}' is valid.",
                        )
                    )
            else:
                rule_checks.append(
                    RuleCheckResult(
                        rule="Date Format & Calendar Check",
                        printed_value=invoice.invoice_date,
                        result=RuleOutcome.PASS,
                        detail=date_detail,
                    )
                )
    else:
        rule_checks.append(
            RuleCheckResult(
                rule="Date Format & Calendar Check",
                printed_value=None,
                result=RuleOutcome.WARNING,
                detail="Invoice date is missing.",
            )
        )

    # ------------------------------------------------------------------
    # F. MISSING-FIELD CHECK & CONFIDENCE CHECK
    # ------------------------------------------------------------------
    missing_core: List[str] = []
    if not invoice.vendor_name:
        missing_core.append("vendor_name")
        issues.append(
            ValidationIssue(
                code="MISSING_VENDOR_NAME",
                rule="Missing-Field Check",
                severity=IssueSeverity.WARNING,
                field="vendor_name",
                message="Vendor name is missing; vendor identity requires manual review.",
            )
        )
    if not invoice.invoice_number:
        missing_core.append("invoice_number")
        issues.append(
            ValidationIssue(
                code="MISSING_INVOICE_NUMBER",
                rule="Missing-Field Check",
                severity=IssueSeverity.WARNING,
                field="invoice_number",
                message="Invoice number is missing.",
            )
        )
    if not invoice.invoice_date:
        missing_core.append("invoice_date")
        issues.append(
            ValidationIssue(
                code="MISSING_INVOICE_DATE",
                rule="Missing-Field Check",
                severity=IssueSeverity.WARNING,
                field="invoice_date",
                message="Invoice date is missing.",
            )
        )
    if not invoice.currency:
        missing_core.append("currency")
        issues.append(
            ValidationIssue(
                code="MISSING_CURRENCY",
                rule="Missing-Field Check",
                severity=IssueSeverity.WARNING,
                field="currency",
                message="Currency code is missing.",
            )
        )

    # Recommended optional fields
    missing_optional: List[str] = []
    for opt_field, label in [
        ("vendor_address", "Vendor address"),
        ("due_date", "Due date"),
        ("purchase_order_number", "Purchase order number"),
    ]:
        if getattr(invoice, opt_field) in (None, ""):
            missing_optional.append(opt_field)

    if missing_optional:
        issues.append(
            ValidationIssue(
                code="MISSING_OPTIONAL_FIELDS",
                rule="Missing-Field Check",
                severity=IssueSeverity.WARNING,
                field=", ".join(missing_optional),
                message=f"Optional accounting metadata missing: {', '.join(missing_optional)}.",
            )
        )

    rule_checks.append(
        RuleCheckResult(
            rule="Required & Optional Field Completeness",
            calculated_value="Complete" if not (missing_core or missing_optional) else "Incomplete",
            printed_value=", ".join(missing_core + missing_optional) or "All present",
            result=(
                RuleOutcome.WARNING
                if (missing_core or missing_optional or invoice.total is None)
                else RuleOutcome.PASS
            ),
            detail=(
                "All required and recommended invoice fields are present."
                if not (missing_core or missing_optional)
                else f"Missing fields: {', '.join(missing_core + missing_optional)}"
            ),
        )
    )

    # Confidence & extraction warnings check
    if invoice.confidence_score < LOW_CONFIDENCE_THRESHOLD:
        issues.append(
            ValidationIssue(
                code="LOW_EXTRACTION_CONFIDENCE",
                rule="Confidence Check",
                severity=IssueSeverity.WARNING,
                field="confidence_score",
                printed_value=f"{invoice.confidence_score:.2f}",
                message=(
                    f"Extraction confidence ({invoice.confidence_score:.2f}) is below threshold "
                    f"({LOW_CONFIDENCE_THRESHOLD:.2f}); manual review recommended."
                ),
            )
        )
        rule_checks.append(
            RuleCheckResult(
                rule="Extraction Confidence Check",
                calculated_value=f">= {LOW_CONFIDENCE_THRESHOLD:.2f}",
                printed_value=f"{invoice.confidence_score:.2f}",
                result=RuleOutcome.WARNING,
                detail="Low extraction confidence requires human review.",
            )
        )
    else:
        rule_checks.append(
            RuleCheckResult(
                rule="Extraction Confidence Check",
                calculated_value=f">= {LOW_CONFIDENCE_THRESHOLD:.2f}",
                printed_value=f"{invoice.confidence_score:.2f}",
                result=RuleOutcome.PASS,
                detail=f"Confidence score {invoice.confidence_score:.2f} meets review threshold.",
            )
        )

    for warn in invoice.extraction_warnings:
        issues.append(
            ValidationIssue(
                code="EXTRACTION_WARNING",
                rule="Extraction Check",
                severity=IssueSeverity.WARNING,
                message=warn,
            )
        )

    # ------------------------------------------------------------------
    # H. OVERALL STATUS: VALID | WARNING | ERROR
    # ------------------------------------------------------------------
    error_count = sum(1 for i in issues if i.severity == IssueSeverity.ERROR)
    warning_count = sum(1 for i in issues if i.severity == IssueSeverity.WARNING)

    if error_count > 0:
        status = ValidationStatus.ERROR
    elif warning_count > 0:
        status = ValidationStatus.WARNING
    else:
        status = ValidationStatus.VALID

    return ValidationReport(
        status=status,
        schema_valid=True,
        schema_errors=[],
        tolerance=f"{tolerance:f}",
        currency_precision=precision,
        calculated_subtotal=format_decimal(calculated_subtotal, precision),
        printed_subtotal=format_decimal(invoice.subtotal, precision),
        subtotal_difference=format_decimal(subtotal_diff, precision),
        calculated_tax=format_decimal(calculated_tax, precision),
        printed_tax=format_decimal(invoice.tax, precision),
        expected_total=format_decimal(expected_total, precision),
        printed_total=format_decimal(invoice.total, precision),
        total_difference=format_decimal(total_diff, precision),
        line_item_checks=line_item_checks,
        rule_checks=rule_checks,
        issues=issues,
        error_count=error_count,
        warning_count=warning_count,
    )
