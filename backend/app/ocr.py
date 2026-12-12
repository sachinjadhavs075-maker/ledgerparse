from __future__ import annotations

import io
import os
from pathlib import Path
from typing import Tuple

import pymupdf
from PIL import Image, ImageOps
import pytesseract

from .models import SourceInfo

ALLOWED_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png", ".txt"}
MAX_UPLOAD_BYTES = int(os.environ.get("MAX_UPLOAD_BYTES", str(10 * 1024 * 1024)))


class DocumentReadError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def validate_uploaded_file(filename: str, content: bytes) -> Tuple[str, str]:
    """Validate extension, file size, and magic-byte header."""
    if not filename:
        raise DocumentReadError("Filename is required.", status_code=400)

    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise DocumentReadError(
            f"Unsupported file format '{ext or 'unknown'}'. Allowed formats: PDF, JPG, JPEG, PNG, TXT.",
            status_code=400,
        )

    if len(content) == 0:
        raise DocumentReadError(f"Uploaded file '{filename}' is empty (0 bytes).", status_code=400)

    if len(content) > MAX_UPLOAD_BYTES:
        mb_limit = MAX_UPLOAD_BYTES / (1024 * 1024)
        raise DocumentReadError(
            f"File '{filename}' exceeds the {mb_limit:.1f} MB upload limit.",
            status_code=413,
        )

    if ext == ".pdf" and not content.lstrip()[:5].startswith(b"%PDF-"):
        raise DocumentReadError(
            f"File '{filename}' has a .pdf extension but does not have a valid PDF header.",
            status_code=400,
        )
    if ext == ".png" and not content.startswith(b"\x89PNG\r\n\x1a\n"):
        raise DocumentReadError(
            f"File '{filename}' has a .png extension but is not a valid PNG image.",
            status_code=400,
        )
    if ext in {".jpg", ".jpeg"} and not content.startswith(b"\xff\xd8\xff"):
        raise DocumentReadError(
            f"File '{filename}' has a {ext} extension but is not a valid JPEG image.",
            status_code=400,
        )

    return ext, Path(filename).name


def _preprocess_image_for_ocr(img: Image.Image) -> Image.Image:
    gray = ImageOps.grayscale(img)
    # Upscale small images so Tesseract reads invoice numerals cleanly
    w, h = gray.size
    if w < 1200:
        scale = max(2, int(1400 / max(w, 1)))
        gray = gray.resize((w * scale, h * scale), Image.Resampling.LANCZOS)
    return ImageOps.autocontrast(gray)


def run_ocr_on_image_bytes(image_bytes: bytes, filename: str = "image") -> str:
    try:
        with Image.open(io.BytesIO(image_bytes)) as img:
            img.load()
            processed = _preprocess_image_for_ocr(img)
            text = pytesseract.image_to_string(processed, config="--psm 6")
    except Exception as exc:
        raise DocumentReadError(
            f"Failed to read or OCR image '{filename}': {exc}",
            status_code=422,
        ) from exc

    cleaned = text.strip()
    if not cleaned:
        raise DocumentReadError(
            f"OCR could not extract any readable text from '{filename}'. Please provide a clearer scan.",
            status_code=422,
        )
    return cleaned


def extract_text_from_document(
    filename: str,
    content: bytes,
) -> Tuple[str, SourceInfo, OptionalBytesOrNone]:
    """
    Extract text from PDF (PyMuPDF + OCR fallback for scanned PDFs),
    images (Pillow + Tesseract OCR), or plain text files.
    Returns (extracted_text, SourceInfo, optional_image_bytes_for_multimodal).
    """
    ext, safe_name = validate_uploaded_file(filename, content)

    if ext == ".txt":
        try:
            text = content.decode("utf-8").strip()
        except UnicodeDecodeError:
            text = content.decode("latin-1", errors="replace").strip()
        if not text:
            raise DocumentReadError(f"Text file '{safe_name}' contains no readable text.", status_code=422)
        return (
            text,
            SourceInfo(
                filename=safe_name,
                file_type="txt",
                extraction_method="text_file",
                ocr_used=False,
                page_count=1,
                file_size_bytes=len(content),
            ),
            None,
        )

    if ext in {".png", ".jpg", ".jpeg"}:
        ocr_text = run_ocr_on_image_bytes(content, safe_name)
        mime = "image/png" if ext == ".png" else "image/jpeg"
        return (
            ocr_text,
            SourceInfo(
                filename=safe_name,
                file_type=ext.lstrip("."),
                extraction_method="ocr",
                ocr_used=True,
                page_count=1,
                file_size_bytes=len(content),
            ),
            (content, mime),
        )

    # PDF extraction via PyMuPDF, with OCR fallback when no text layer exists
    try:
        doc = pymupdf.open(stream=content, filetype="pdf")
    except Exception as exc:
        raise DocumentReadError(f"Corrupted or unreadable PDF '{safe_name}': {exc}", status_code=422) from exc

    try:
        page_count = len(doc)
        if page_count == 0:
            raise DocumentReadError(f"PDF '{safe_name}' has 0 pages.", status_code=422)

        text_chunks = []
        for page in doc:
            page_text = page.get_text("text").strip()
            if page_text:
                text_chunks.append(page_text)

        combined_text = "\n\n".join(text_chunks).strip()
        if len(combined_text) >= 20:
            return (
                combined_text,
                SourceInfo(
                    filename=safe_name,
                    file_type="pdf",
                    extraction_method="pdf_text",
                    ocr_used=False,
                    page_count=page_count,
                    file_size_bytes=len(content),
                ),
                None,
            )

        # Scanned PDF fallback: render pages at 200 DPI and run Tesseract OCR
        ocr_chunks = []
        first_page_png: bytes | None = None
        for idx, page in enumerate(doc):
            pix = page.get_pixmap(dpi=200)
            png_bytes = pix.tobytes("png")
            if idx == 0:
                first_page_png = png_bytes
            try:
                page_ocr = run_ocr_on_image_bytes(png_bytes, f"{safe_name}#page{idx+1}")
                ocr_chunks.append(page_ocr)
            except DocumentReadError:
                continue

        ocr_combined = "\n\n".join(ocr_chunks).strip()
        if not ocr_combined:
            raise DocumentReadError(
                f"PDF '{safe_name}' contains no extractable text layer and OCR detected no readable text.",
                status_code=422,
            )

        return (
            ocr_combined,
            SourceInfo(
                filename=safe_name,
                file_type="pdf",
                extraction_method="ocr",
                ocr_used=True,
                page_count=page_count,
                file_size_bytes=len(content),
            ),
            (first_page_png, "image/png") if first_page_png else None,
        )
    finally:
        doc.close()


OptionalBytesOrNone = tuple[bytes, str] | None
