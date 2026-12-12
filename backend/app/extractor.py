from __future__ import annotations

import json
import os
import re
import time
from typing import Any, List, Optional

from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from pydantic import BaseModel, Field

from .models import ExtractedInvoice, SourceInfo


class ExtractionError(Exception):
    def __init__(self, message: str, status_code: int = 500, code: str = "EXTRACTION_ERROR"):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


class MissingApiKeyError(ExtractionError):
    def __init__(self, message: str = "GEMINI_API_KEY is not configured on the backend server."):
        super().__init__(message, status_code=503, code="MISSING_API_KEY")


class GeminiLineItemSchema(BaseModel):
    description: str
    quantity: float
    unit_price: float
    line_total: float


class GeminiInvoiceSchema(BaseModel):
    vendor_name: Optional[str] = None
    vendor_address: Optional[str] = None
    invoice_number: Optional[str] = None
    invoice_date: Optional[str] = Field(
        default=None, description="Invoice date in YYYY-MM-DD format if clearly stated, or exact printed string."
    )
    due_date: Optional[str] = Field(
        default=None, description="Due date in YYYY-MM-DD format if stated, else null."
    )
    currency: Optional[str] = Field(
        default=None, description="3-letter ISO currency code such as USD, EUR, GBP, or null if absent."
    )
    purchase_order_number: Optional[str] = None
    subtotal: Optional[float] = None
    discount: Optional[float] = None
    tax: Optional[float] = None
    tax_rate: Optional[float] = Field(
        default=None, description="Explicit percentage tax rate if printed on the invoice (e.g., 8.0 for 8%), else null."
    )
    shipping: Optional[float] = None
    total: Optional[float] = None
    amount_paid: Optional[float] = None
    balance_due: Optional[float] = None
    line_items: List[GeminiLineItemSchema] = Field(default_factory=list)
    confidence_score: float = Field(
        default=0.9,
        description="Extraction confidence between 0.0 and 1.0 reflecting text clarity and legibility.",
    )
    missing_fields: List[str] = Field(default_factory=list)
    extraction_warnings: List[str] = Field(default_factory=list)


EXTRACTION_SYSTEM_INSTRUCTION = """You are a precision accounts-payable document parser for LedgerParse.
Extract structured invoice and receipt fields strictly as JSON matching the schema.

CRITICAL RULES:
1. NEVER invent, guess, or fabricate missing information. Return null for any missing scalar field.
2. PRESERVE the exact printed monetary numbers from the document.
3. NEVER correct, recalculate, or fix incorrect printed arithmetic! For example, if line items sum to 645.00 but the invoice prints Subtotal: 615.00, you MUST return subtotal: 615.0.
4. Preserve printed dates faithfully; normalize unambiguous calendar dates (e.g., 'Oct 29, 2026') to YYYY-MM-DD, but if an impossible date is printed (like '2026-02-30' or '2026-13-45'), preserve the exact string '2026-02-30' so the validator catches it.
5. Normalize clear currency symbols ($ -> USD when US/USD context, € -> EUR, £ -> GBP) or 3-letter ISO codes, or null if completely absent.
6. Populate 'tax_rate' ONLY when a percentage rate (e.g. '8%', '19% VAT') is explicitly printed on the invoice; otherwise return null.
7. List any unclear, blurry, or missing key fields in 'missing_fields' and 'extraction_warnings'.
8. Set 'confidence_score' between 0.0 and 1.0 honestly reflecting document legibility and extraction certainty.
"""


def _get_configured_api_key() -> str:
    key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    placeholders = {"", "MY_GEMINI_API_KEY", "YOUR_GEMINI_API_KEY", "REPLACE_ME"}
    if key in placeholders:
        raise MissingApiKeyError(
            "GEMINI_API_KEY is missing or unconfigured on the server. "
            "Configure GEMINI_API_KEY in server environment variables / AI Studio Secrets."
        )
    return key


def _recover_json_object(raw_text: str) -> dict[str, Any]:
    """Recover valid JSON from raw LLM output (strips markdown fences or surrounding text)."""
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
        cleaned = cleaned.strip()

    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    match = re.search(r"\{[\s\S]*\}", cleaned)
    if match:
        try:
            parsed = json.loads(match.group(0))
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError as exc:
            raise ExtractionError(
                f"Model returned malformed JSON that could not be recovered: {exc}",
                status_code=502,
                code="INVALID_JSON_RESPONSE",
            ) from exc

    raise ExtractionError(
        "Model response did not contain a valid JSON object.",
        status_code=502,
        code="INVALID_JSON_RESPONSE",
    )


def extract_invoice_with_gemini(
    raw_text: str,
    source_info: Optional[SourceInfo] = None,
    image_data: Optional[tuple[bytes, str]] = None,
    timeout_seconds: float = 35.0,
) -> ExtractedInvoice:
    """
    Call the official Google GenAI Python SDK to extract structured JSON from
    an invoice/receipt (text and optional image bytes), then validate with Pydantic V2.
    """
    api_key = _get_configured_api_key()
    model_name = (os.environ.get("GEMINI_MODEL") or "gemini-4-hydrogen").strip()

    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(
            timeout=int(timeout_seconds * 1000),
            headers={"User-Agent": "aistudio-build"},
        ),
    )

    parts: List[Any] = []
    if image_data is not None:
        img_bytes, mime_type = image_data
        parts.append(types.Part.from_bytes(data=img_bytes, mime_type=mime_type))

    prompt_text = (
        "Extract all invoice/receipt fields from the following document. "
        "Remember: preserve printed figures verbatim even if the math is wrong.\n\n"
        f"--- DOCUMENT TEXT ---\n{raw_text}\n--- END DOCUMENT TEXT ---"
    )
    parts.append(prompt_text)

    config = types.GenerateContentConfig(
        system_instruction=EXTRACTION_SYSTEM_INSTRUCTION,
        response_mime_type="application/json",
        response_schema=GeminiInvoiceSchema,
    )

    last_exc: Optional[Exception] = None
    max_attempts = 3
    response = None

    for attempt in range(max_attempts):
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=parts,
                config=config,
            )
            break
        except genai_errors.APIError as exc:
            last_exc = exc
            code = getattr(exc, "code", None)
            msg = str(exc)
            if code == 429 or "RESOURCE_EXHAUSTED" in msg:
                if attempt < max_attempts - 1:
                    time.sleep(1.5 * (2**attempt))
                    continue
                raise ExtractionError(
                    "Gemini API rate limit / quota exceeded (429 RESOURCE_EXHAUSTED). Please retry shortly.",
                    status_code=429,
                    code="RATE_LIMITED",
                ) from exc
            if code in (401, 403) or "PERMISSION_DENIED" in msg or "API_KEY_INVALID" in msg:
                raise ExtractionError(
                    "Gemini API authentication failed. Verify GEMINI_API_KEY in server configuration.",
                    status_code=502,
                    code="API_KEY_REJECTED",
                ) from exc
            if code == 404 or "NOT_FOUND" in msg:
                raise ExtractionError(
                    f"Configured Gemini model '{model_name}' was not found (404).",
                    status_code=502,
                    code="MODEL_NOT_FOUND",
                ) from exc
            if code in (500, 503) and attempt < max_attempts - 1:
                time.sleep(1.0 * (2**attempt))
                continue
            raise ExtractionError(
                f"Gemini API error ({code or 'unknown'}): {msg}",
                status_code=502,
                code="UPSTREAM_GEMINI_ERROR",
            ) from exc
        except TimeoutError as exc:
            raise ExtractionError(
                f"Gemini extraction timed out after {timeout_seconds:.0f}s.",
                status_code=504,
                code="EXTRACTION_TIMEOUT",
            ) from exc
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            if "timed out" in msg.lower() or "timeout" in msg.lower():
                raise ExtractionError(
                    f"Gemini extraction timed out: {msg}",
                    status_code=504,
                    code="EXTRACTION_TIMEOUT",
                ) from exc
            raise ExtractionError(
                f"Unexpected error calling Gemini API: {msg}",
                status_code=502,
                code="UPSTREAM_GEMINI_ERROR",
            ) from exc

    if response is None:
        raise ExtractionError(
            f"Gemini extraction failed after retries: {last_exc}",
            status_code=502,
            code="UPSTREAM_GEMINI_ERROR",
        )

    raw_json_text = getattr(response, "text", None) or ""
    if not raw_json_text.strip():
        raise ExtractionError(
            "Gemini returned an empty response.",
            status_code=502,
            code="EMPTY_GEMINI_RESPONSE",
        )

    parsed_dict = _recover_json_object(raw_json_text)
    parsed_dict["raw_text"] = raw_text
    if source_info is not None:
        parsed_dict["source_info"] = source_info.model_dump()

    try:
        invoice = ExtractedInvoice.model_validate(parsed_dict)
    except Exception as exc:
        raise ExtractionError(
            f"Extracted JSON failed Pydantic V2 validation: {exc}",
            status_code=422,
            code="SCHEMA_VALIDATION_FAILED",
        ) from exc

    return invoice
