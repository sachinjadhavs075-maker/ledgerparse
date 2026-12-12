from __future__ import annotations

from decimal import Decimal, InvalidOperation
from enum import Enum
import re
from typing import Any, List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ValidationStatus(str, Enum):
    VALID = "VALID"
    WARNING = "WARNING"
    ERROR = "ERROR"


class IssueSeverity(str, Enum):
    INFO = "INFO"
    WARNING = "WARNING"
    ERROR = "ERROR"


class RuleOutcome(str, Enum):
    PASS = "PASS"
    WARNING = "WARNING"
    FAIL = "FAIL"
    SKIPPED = "SKIPPED"


def _parse_optional_decimal(value: Any) -> Optional[Decimal]:
    if value is None or value == "":
        return None
    if isinstance(value, Decimal):
        if value.is_nan() or value.is_infinite():
            raise ValueError("Monetary value must be finite")
        return value
    if isinstance(value, bool):
        raise ValueError("Boolean is not a valid numeric amount")
    if isinstance(value, (int, float)):
        try:
            d = Decimal(str(value))
            if d.is_nan() or d.is_infinite():
                raise ValueError("Monetary value must be finite")
            return d
        except InvalidOperation as exc:
            raise ValueError(f"Invalid numeric value: {value}") from exc
    if isinstance(value, str):
        cleaned = value.strip().replace(",", "")
        cleaned = re.sub(r"^[\$€£¥₹]\s*", "", cleaned)
        if cleaned == "":
            return None
        try:
            d = Decimal(cleaned)
            if d.is_nan() or d.is_infinite():
                raise ValueError("Monetary value must be finite")
            return d
        except InvalidOperation as exc:
            raise ValueError(f"Invalid numeric value: {value!r}") from exc
    raise ValueError(f"Unsupported numeric type: {type(value).__name__}")


class LineItem(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    description: str = Field(..., min_length=1, description="Line item description")
    quantity: Decimal = Field(..., ge=Decimal("0"), description="Item quantity")
    unit_price: Decimal = Field(..., ge=Decimal("0"), description="Unit price in invoice currency")
    line_total: Decimal = Field(..., description="Printed line total on the invoice")

    @field_validator("quantity", "unit_price", "line_total", mode="before")
    @classmethod
    def coerce_decimal(cls, v: Any) -> Decimal:
        parsed = _parse_optional_decimal(v)
        if parsed is None:
            raise ValueError("Line item numeric fields cannot be null")
        return parsed


class SourceInfo(BaseModel):
    model_config = ConfigDict(extra="ignore")

    filename: Optional[str] = None
    file_type: Optional[str] = None
    extraction_method: str = "text"  # "pdf_text" | "ocr" | "pasted_text" | "fixture"
    ocr_used: bool = False
    page_count: Optional[int] = None
    file_size_bytes: Optional[int] = None


class ExtractedInvoice(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    vendor_name: Optional[str] = None
    vendor_address: Optional[str] = None
    invoice_number: Optional[str] = None
    invoice_date: Optional[str] = None
    due_date: Optional[str] = None
    currency: Optional[str] = None
    purchase_order_number: Optional[str] = None
    subtotal: Optional[Decimal] = None
    discount: Optional[Decimal] = None
    tax: Optional[Decimal] = None
    tax_rate: Optional[Decimal] = Field(
        default=None,
        description="Explicit tax rate percentage if printed on the invoice (e.g., 8.0 for 8%)",
    )
    shipping: Optional[Decimal] = None
    total: Optional[Decimal] = None
    amount_paid: Optional[Decimal] = None
    balance_due: Optional[Decimal] = None
    line_items: List[LineItem] = Field(default_factory=list)
    confidence_score: float = Field(default=0.0, ge=0.0, le=1.0)
    missing_fields: List[str] = Field(default_factory=list)
    extraction_warnings: List[str] = Field(default_factory=list)
    raw_text: str = ""
    source_info: Optional[SourceInfo] = None

    @field_validator(
        "subtotal",
        "discount",
        "tax",
        "tax_rate",
        "shipping",
        "total",
        "amount_paid",
        "balance_due",
        mode="before",
    )
    @classmethod
    def coerce_optional_decimal(cls, v: Any) -> Optional[Decimal]:
        return _parse_optional_decimal(v)

    @field_validator("currency", mode="before")
    @classmethod
    def normalize_currency(cls, v: Any) -> Optional[str]:
        if v is None:
            return None
        s = str(v).strip().upper()
        if s == "":
            return None
        symbol_map = {"$": "USD", "US$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR"}
        if s in symbol_map:
            return symbol_map[s]
        if not re.fullmatch(r"[A-Z]{3}", s):
            raise ValueError(f"Currency must be a 3-letter ISO code (e.g. USD, EUR, GBP); got {v!r}")
        return s

    @field_validator("discount", "shipping", "amount_paid", mode="after")
    @classmethod
    def validate_non_negative_optional(cls, v: Optional[Decimal]) -> Optional[Decimal]:
        if v is not None and v < Decimal("0"):
            raise ValueError("Monetary charge/discount fields must be non-negative")
        return v

    @field_validator("tax_rate", mode="after")
    @classmethod
    def validate_tax_rate_range(cls, v: Optional[Decimal]) -> Optional[Decimal]:
        if v is not None and (v < Decimal("0") or v > Decimal("100")):
            raise ValueError("Tax rate percentage must be between 0 and 100")
        return v


class ValidationIssue(BaseModel):
    code: str
    rule: str
    severity: IssueSeverity
    message: str
    field: Optional[str] = None
    calculated_value: Optional[str] = None
    printed_value: Optional[str] = None
    difference: Optional[str] = None


class LineItemCheck(BaseModel):
    index: int
    description: str
    quantity: str
    unit_price: str
    calculated_line_total: str
    printed_line_total: str
    difference: str
    passed: bool


class RuleCheckResult(BaseModel):
    rule: str
    calculated_value: Optional[str] = None
    printed_value: Optional[str] = None
    difference: Optional[str] = None
    result: RuleOutcome
    detail: str


class ValidationReport(BaseModel):
    status: ValidationStatus
    schema_valid: bool = True
    schema_errors: List[str] = Field(default_factory=list)
    tolerance: str = "0.01"
    currency_precision: int = 2
    calculated_subtotal: Optional[str] = None
    printed_subtotal: Optional[str] = None
    subtotal_difference: Optional[str] = None
    calculated_tax: Optional[str] = None
    printed_tax: Optional[str] = None
    expected_total: Optional[str] = None
    printed_total: Optional[str] = None
    total_difference: Optional[str] = None
    line_item_checks: List[LineItemCheck] = Field(default_factory=list)
    rule_checks: List[RuleCheckResult] = Field(default_factory=list)
    issues: List[ValidationIssue] = Field(default_factory=list)
    error_count: int = 0
    warning_count: int = 0


class ExtractionAndValidationResponse(BaseModel):
    invoice: ExtractedInvoice
    validation: ValidationReport
    ocr_text: str
    processing_time_ms: float


class ValidateRequest(BaseModel):
    invoice: dict[str, Any]
    tolerance: Optional[str] = "0.01"


class BatchItemResult(BaseModel):
    id: str
    filename: str
    invoice: Optional[ExtractedInvoice] = None
    validation: Optional[ValidationReport] = None
    extraction_error: Optional[str] = None
    reviewed: bool = False
    processing_time_ms: float = 0.0


class BatchResponse(BaseModel):
    total_files: int
    processed_count: int
    failed_count: int
    items: List[BatchItemResult]


class ExportCsvRequest(BaseModel):
    records: List[dict[str, Any]]
    include_unreviewed: bool = False


class FieldComparisonRow(BaseModel):
    field: str
    expected: Optional[str] = None
    actual: Optional[str] = None
    matched: bool


class TestCaseResult(BaseModel):
    test_id: str
    name: str
    category: str  # "valid" | "warnings" | "errors"
    source_file: str
    expected_status: ValidationStatus
    actual_status: ValidationStatus
    passed: bool
    extraction_accuracy_pct: float
    field_comparisons: List[FieldComparisonRow]
    rule_checks: List[RuleCheckResult]
    issues: List[ValidationIssue]
    error_messages: List[str]
    execution_time_ms: float


class TestSuiteReport(BaseModel):
    total_tests: int
    expected_valid: int
    expected_warnings: int
    expected_errors: int
    passed_count: int
    failed_count: int
    execution_time_ms: float
    results: List[TestCaseResult]
