# LedgerParse – Invoice and Receipt Data Extraction System

**LedgerParse** is an accounts-payable invoice and receipt extraction, validation, and auditing system built with **React + TypeScript + Tailwind CSS**, **Python FastAPI**, **Pydantic V2**, the **Google GenAI Python SDK**, **PyMuPDF**, **Pillow + Tesseract OCR**, **Pandas**, and **pytest**.

## Key Capabilities

1. **Multi-Format Document Ingestion (`backend/app/ocr.py`)**
   - Supports **PDF** (digital text layer extraction via PyMuPDF and automatic 200-DPI image rendering + Tesseract OCR fallback for scanned PDFs), **JPG / JPEG / PNG** (Pillow grayscale/autocontrast preprocessing + Tesseract OCR), and **TXT / pasted text**.
   - Validates file extensions, magic bytes, empty payloads, and 10 MB size limits.

2. **AI-Powered Structured Extraction (`backend/app/extractor.py`)**
   - Uses the official `google-genai` Python SDK (`GEMINI_API_KEY` read strictly server-side).
   - Preserves original printed monetary figures verbatim (never silently fixing arithmetic discrepancies), returns `null` for missing values, and captures extraction confidence and warnings.

3. **Two-Stage Validation: Pydantic V2 + Independent Decimal Math (`backend/app/models.py`, `backend/app/validator.py`)**
   - **Stage 1 (Pydantic V2)**: Enforces field types, ISO currency codes, non-negative quantities/charges, and JSON structure.
   - **Stage 2 (Decimal Arithmetic)**: Computes all monetary checks using Python `Decimal` (default tolerance `0.01`, zero binary float drift):
     - **Line-Item Check**: `quantity × unit_price` vs printed `line_total`
     - **Subtotal Check**: `sum(line_totals)` vs printed `subtotal`
     - **Tax Check**: Taxable base × `tax_rate` when an explicit percentage rate is printed; flags missing tax info as `WARNING`
     - **Total Check**: `subtotal + tax + shipping - discount` vs printed `total`
     - **Calendar Date Check**: Strict `YYYY-MM-DD` validation rejecting impossible calendar dates such as `2026-02-30`
     - **Missing-Field & Confidence Checks**: Flags missing metadata or confidence `< 0.75` as `WARNING`
   - Separates extraction matching from accounting status (`VALID`, `WARNING`, `ERROR`).

4. **15 Reproducible Sample Invoices & Automated Test Suite (`samples/`, `backend/tests/`)**
   - Includes **6 VALID**, **4 WARNING**, and **5 ERROR** fixtures across PDF, PNG, and TXT layouts, including **TEST-04 (Apex Office Supply Co. – $30.00 subtotal mismatch)** and **TEST-12 (scanned PNG invoice via Tesseract OCR)**.

5. **Interactive Dashboard & Sanitized CSV Export (`src/`, `backend/app/csv_export.py`)**
   - **Workbench**: Drag-and-drop upload, text paste, 15 sample loader, side-by-side preview/OCR text view, editable fields, live `Revalidate`, `Save Changes`, and `CSV Export`.
   - **Test Suite**: Automated runner displaying field-level extraction comparison and independent rule validation results.
   - **Batch Ledger**: Multi-file upload (`POST /api/batch`), status filtering, review workflow, and formula-injection-safe Pandas CSV export.
   - **Backend Docs**: Live `/api/health` diagnostics, pipeline architecture diagram, and API documentation.

## Project Structure

```text
ledgerparse/
├── src/                        # React + TypeScript Frontend (Vite)
│   ├── components/             # Navbar, ValidationBadge
│   ├── pages/                  # WorkbenchPage, TestSuitePage, BatchLedgerPage, BackendDocsPage
│   ├── services/               # Typed FastAPI API client
│   ├── types/                  # TypeScript models matching Pydantic schemas
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
├── backend/                    # Python FastAPI Backend
│   ├── app/
│   │   ├── main.py             # FastAPI endpoints (/api/extract, /api/validate, /api/batch, /api/export-csv, /api/health)
│   │   ├── extractor.py        # Google GenAI Python SDK structured extraction
│   │   ├── validator.py        # Independent Decimal math & rule validator
│   │   ├── models.py           # Pydantic V2 schemas
│   │   ├── ocr.py              # PyMuPDF + Pillow + Tesseract OCR ingestion
│   │   ├── csv_export.py       # Pandas CSV export with formula injection neutralization
│   │   └── test_runner.py      # 15-fixture test suite executor
│   ├── tests/
│   │   ├── test_api.py
│   │   ├── test_extraction.py
│   │   └── test_validation.py
│   ├── requirements.txt
│   └── .env.example
├── samples/                    # 15 Reproducible Sample Invoices + manifest.json
│   ├── valid/                  # 6 VALID samples
│   ├── warnings/               # 4 WARNING samples
│   ├── errors/                 # 5 ERROR samples (incl. TEST-04 Apex Office Supply)
│   └── generate_samples.py
├── outputs/                    # Export output directory
├── server.ts                   # Express + Vite gateway (port 3000) bridging /api/* to FastAPI (port 8000)
├── package.json
├── .env.example
├── .gitignore
└── README.md
```

## Setup & Running

### Running Inside Google AI Studio Build
LedgerParse runs natively on port `3000` via `server.ts` (`npm run dev`), handling all `/api/*` requests server-side using `@google/genai`, `multer`, `zod`, `decimal.js`, and formula-safe CSV export—no separate local server or localhost proxy is needed. Configure `GEMINI_API_KEY` in **Settings > Secrets**.

### Optional External Python FastAPI Backend
The `backend/` directory also includes a complete Python FastAPI + Pydantic V2 + PyMuPDF + Tesseract OCR + Pandas + `pytest` implementation. Because AI Studio's Node container reserves port `8000` for its internal control plane and does not bundle Python Tesseract binaries, deploy `backend/` externally (e.g., Cloud Run or Docker) if you want Python-specific execution, and set `FASTAPI_BACKEND_URL="https://your-fastapi-service.run.app"` in environment secrets.

```bash
# Optional standalone Python FastAPI setup (external host or local machine)
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
PYTHONPATH=backend backend/.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8080

# Run Python automated pytest suite
PYTHONPATH=backend backend/.venv/bin/pytest backend/tests -v
```

## Security Safeguards
- `GEMINI_API_KEY` is read exclusively on the Python backend (`os.environ`); it is never bundled into browser JavaScript.
- Uploaded files are checked for allowed extensions, 10 MB size limit, non-empty content, and magic-byte signatures.
- CSV exports neutralize spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) via single-quote prefixing before serialization.
