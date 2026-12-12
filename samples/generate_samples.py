"""Generate all 15 reproducible LedgerParse sample invoices (6 VALID, 4 WARNING, 5 ERROR)
and write samples/manifest.json with ground-truth extraction & expected validation outcomes.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFilter, ImageFont
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent
VALID_DIR = ROOT / "valid"
WARN_DIR = ROOT / "warnings"
ERR_DIR = ROOT / "errors"

for d in (VALID_DIR, WARN_DIR, ERR_DIR):
    d.mkdir(parents=True, exist_ok=True)


def write_pdf_invoice(dest: Path, lines: list[str], title: str) -> None:
    c = canvas.Canvas(str(dest), pagesize=letter)
    width, height = letter
    y = height - 56
    c.setFont("Helvetica-Bold", 14)
    c.drawString(52, y, title)
    y -= 26
    c.setFont("Courier", 10)
    for line in lines:
        if y < 56:
            c.showPage()
            c.setFont("Courier", 10)
            y = height - 56
        c.drawString(52, y, line)
        y -= 15
    c.save()


def write_png_invoice(dest: Path, lines: list[str], noisy: bool = False) -> None:
    # High-contrast crisp image for reliable Tesseract OCR
    width, height = 1400, max(900, 120 + len(lines) * 38)
    img = Image.new("RGB", (width, height), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)

    font_path_options = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    ]
    font = None
    for fp in font_path_options:
        if Path(fp).exists():
            font = ImageFont.truetype(fp, 24)
            break
    if font is None:
        font = ImageFont.load_default()

    y = 60
    for line in lines:
        draw.text((64, y), line, fill=(15, 23, 42), font=font)
        y += 38

    if noisy:
        # Simulate slight photocopy blur & low-contrast paper smudge for low-confidence sample
        img = img.filter(ImageFilter.GaussianBlur(radius=0.8))
        draw_noisy = ImageDraw.Draw(img)
        for sx in range(80, width - 80, 140):
            draw_noisy.line([(sx, 40), (sx + 40, height - 40)], fill=(235, 235, 235), width=2)

    img.save(str(dest), format="PNG")


def build_samples() -> list[dict[str, Any]]:
    samples: list[dict[str, Any]] = []

    # =========================================================================
    # TEST 1 (VALID): Normal invoice with correct calculations
    # =========================================================================
    t1_lines = [
        "NORTHSTAR CLOUD SYSTEMS INC.",
        "400 Harbor View Suite 210, Seattle, WA 98101",
        "Invoice Number: INV-2026-1001",
        "Invoice Date: 2026-10-15",
        "Due Date: 2026-11-14",
        "PO Number: PO-8821",
        "Currency: USD",
        "",
        "Description                         Qty    Unit Price    Line Total",
        "-------------------------------------------------------------------",
        "Managed Kubernetes Cluster Node      10         45.00        450.00",
        "Object Storage Tier (5TB Block)       5         30.00        150.00",
        "",
        "Subtotal: $600.00",
        "Sales Tax (8.0%): $48.00",
        "Total: $648.00",
    ]
    t1_path = VALID_DIR / "test_01_normal_valid.pdf"
    write_pdf_invoice(t1_path, t1_lines, "NORTHSTAR CLOUD SYSTEMS INC. - INVOICE")
    samples.append({
        "test_id": "TEST-01",
        "name": "Normal Invoice with Correct Calculations",
        "category": "valid",
        "source_file": "valid/test_01_normal_valid.pdf",
        "expected_status": "VALID",
        "expected_extraction": {
            "vendor_name": "Northstar Cloud Systems Inc.",
            "vendor_address": "400 Harbor View Suite 210, Seattle, WA 98101",
            "invoice_number": "INV-2026-1001",
            "invoice_date": "2026-10-15",
            "due_date": "2026-11-14",
            "currency": "USD",
            "purchase_order_number": "PO-8821",
            "subtotal": "600.00",
            "discount": None,
            "tax": "48.00",
            "tax_rate": "8.0",
            "shipping": None,
            "total": "648.00",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.98,
            "line_items": [
                {"description": "Managed Kubernetes Cluster Node", "quantity": "10", "unit_price": "45.00", "line_total": "450.00"},
                {"description": "Object Storage Tier (5TB Block)", "quantity": "5", "unit_price": "30.00", "line_total": "150.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 2 (VALID): Different invoice layout with multiple items, discount, shipping
    # =========================================================================
    t2_lines = [
        "MERIDIAN INDUSTRIAL HARDWARE LTD.",
        "78 Foundry Industrial Way, Pittsburgh, PA 15201",
        "Document Ref: MIH-88412 | Issued: 2026-11-02 | Due: 2026-12-02",
        "Purchase Order: PO-4410 | Currency: USD",
        "",
        "Line Items:",
        "1. Torque Calibration Wrench       Qty: 4    @ 120.00    Total: 480.00",
        "2. Stainless Hex Bolt Pack (50ct)  Qty: 10   @  15.50    Total: 155.00",
        "3. Hydraulic Pressure Gauge        Qty: 2    @  85.00    Total: 170.00",
        "4. Steel Safety Enclosure          Qty: 1    @ 195.00    Total: 195.00",
        "",
        "Merchandise Subtotal: $1000.00",
        "Trade Discount: $50.00",
        "Tax (7.5% on discounted subtotal): $71.25",
        "Freight Shipping: $25.00",
        "Grand Total: $1046.25",
    ]
    t2_path = VALID_DIR / "test_02_multi_item_discount_shipping.pdf"
    write_pdf_invoice(t2_path, t2_lines, "MERIDIAN INDUSTRIAL HARDWARE LTD.")
    samples.append({
        "test_id": "TEST-02",
        "name": "Multi-Item Layout with Discount and Shipping",
        "category": "valid",
        "source_file": "valid/test_02_multi_item_discount_shipping.pdf",
        "expected_status": "VALID",
        "expected_extraction": {
            "vendor_name": "Meridian Industrial Hardware Ltd.",
            "vendor_address": "78 Foundry Industrial Way, Pittsburgh, PA 15201",
            "invoice_number": "MIH-88412",
            "invoice_date": "2026-11-02",
            "due_date": "2026-12-02",
            "currency": "USD",
            "purchase_order_number": "PO-4410",
            "subtotal": "1000.00",
            "discount": "50.00",
            "tax": "71.25",
            "tax_rate": "7.5",
            "shipping": "25.00",
            "total": "1046.25",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.97,
            "line_items": [
                {"description": "Torque Calibration Wrench", "quantity": "4", "unit_price": "120.00", "line_total": "480.00"},
                {"description": "Stainless Hex Bolt Pack (50ct)", "quantity": "10", "unit_price": "15.50", "line_total": "155.00"},
                {"description": "Hydraulic Pressure Gauge", "quantity": "2", "unit_price": "85.00", "line_total": "170.00"},
                {"description": "Steel Safety Enclosure", "quantity": "1", "unit_price": "195.00", "line_total": "195.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 3 (WARNING): Invoice with missing optional information
    # =========================================================================
    t3_lines = [
        "CRESTLINE COURIER SERVICES",
        "Invoice: CCS-2044",
        "Date: 2026-10-12",
        "Currency: USD",
        "",
        "Description                         Qty    Unit Price    Line Total",
        "-------------------------------------------------------------------",
        "Same-Day Metro Courier Delivery       6         25.00        150.00",
        "Cold-Chain Packaging Kit              3         50.00        150.00",
        "",
        "Subtotal: $300.00",
        "Sales Tax (10.0%): $30.00",
        "Total: $330.00",
    ]
    t3_path = WARN_DIR / "test_03_missing_optional.pdf"
    write_pdf_invoice(t3_path, t3_lines, "CRESTLINE COURIER SERVICES")
    samples.append({
        "test_id": "TEST-03",
        "name": "Missing Optional Metadata (Address, Due Date, PO)",
        "category": "warnings",
        "source_file": "warnings/test_03_missing_optional.pdf",
        "expected_status": "WARNING",
        "expected_extraction": {
            "vendor_name": "Crestline Courier Services",
            "vendor_address": None,
            "invoice_number": "CCS-2044",
            "invoice_date": "2026-10-12",
            "due_date": None,
            "currency": "USD",
            "purchase_order_number": None,
            "subtotal": "300.00",
            "discount": None,
            "tax": "30.00",
            "tax_rate": "10.0",
            "shipping": None,
            "total": "330.00",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.94,
            "line_items": [
                {"description": "Same-Day Metro Courier Delivery", "quantity": "6", "unit_price": "25.00", "line_total": "150.00"},
                {"description": "Cold-Chain Packaging Kit", "quantity": "3", "unit_price": "50.00", "line_total": "150.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 4 (ERROR): Apex Office Supply – Subtotal Mismatch (EXACT TEXT)
    # =========================================================================
    t4_text = """APEX OFFICE SUPPLY CO.
Purchase Invoice: AOS-44021
Date: 2026-10-29
Currency: USD

Item                                Qty   Unit Price   Line Total
Ergonomic Mesh Chair                  2       210.00       420.00
Monitor Arm Dual Mount                3        75.00       225.00

Subtotal: $615.00
Sales Tax: $49.20
Total: $664.20
"""
    t4_path = ERR_DIR / "test_04_apex_subtotal_mismatch.txt"
    t4_path.write_text(t4_text, encoding="utf-8")
    samples.append({
        "test_id": "TEST-04",
        "name": "Apex Office Supply - Subtotal Mismatch ($645 vs $615)",
        "category": "errors",
        "source_file": "errors/test_04_apex_subtotal_mismatch.txt",
        "expected_status": "ERROR",
        "expected_extraction": {
            "vendor_name": "APEX OFFICE SUPPLY CO.",
            "vendor_address": None,
            "invoice_number": "AOS-44021",
            "invoice_date": "2026-10-29",
            "due_date": None,
            "currency": "USD",
            "purchase_order_number": None,
            "subtotal": "615.00",
            "discount": None,
            "tax": "49.20",
            "tax_rate": None,
            "shipping": None,
            "total": "664.20",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.99,
            "line_items": [
                {"description": "Ergonomic Mesh Chair", "quantity": "2", "unit_price": "210.00", "line_total": "420.00"},
                {"description": "Monitor Arm Dual Mount", "quantity": "3", "unit_price": "75.00", "line_total": "225.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 5 (ERROR): Invoice with incorrect total
    # =========================================================================
    t5_lines = [
        "BEACON LOGISTICS GROUP",
        "1900 Freight Terminal Rd, Newark, NJ 07114",
        "Invoice Number: BLG-90210",
        "Invoice Date: 2026-10-18",
        "Due Date: 2026-11-17",
        "PO Number: PO-7720",
        "Currency: USD",
        "",
        "Item                                Qty   Unit Price   Line Total",
        "-----------------------------------------------------------------",
        "Palletized LTL Freight Tier A         2       450.00       900.00",
        "Customs Clearance Processing          3       100.00       300.00",
        "",
        "Subtotal: $1200.00",
        "Sales Tax (8.0%): $96.00",
        "Fuel & Handling Shipping: $45.00",
        "Total: $1391.00",
    ]
    t5_path = ERR_DIR / "test_05_incorrect_total.pdf"
    write_pdf_invoice(t5_path, t5_lines, "BEACON LOGISTICS GROUP - INVOICE")
    samples.append({
        "test_id": "TEST-05",
        "name": "Incorrect Grand Total ($1341 Expected vs $1391 Printed)",
        "category": "errors",
        "source_file": "errors/test_05_incorrect_total.pdf",
        "expected_status": "ERROR",
        "expected_extraction": {
            "vendor_name": "Beacon Logistics Group",
            "vendor_address": "1900 Freight Terminal Rd, Newark, NJ 07114",
            "invoice_number": "BLG-90210",
            "invoice_date": "2026-10-18",
            "due_date": "2026-11-17",
            "currency": "USD",
            "purchase_order_number": "PO-7720",
            "subtotal": "1200.00",
            "discount": None,
            "tax": "96.00",
            "tax_rate": "8.0",
            "shipping": "45.00",
            "total": "1391.00",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.98,
            "line_items": [
                {"description": "Palletized LTL Freight Tier A", "quantity": "2", "unit_price": "450.00", "line_total": "900.00"},
                {"description": "Customs Clearance Processing", "quantity": "3", "unit_price": "100.00", "line_total": "300.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 6 (WARNING): Invoice with missing critical vendor information
    # =========================================================================
    t6_text = """INVOICE SLIP
Invoice Number: INV-77401
Invoice Date: 2026-10-20
Due Date: 2026-11-19
PO Number: PO-5521
Currency: USD

Description                         Qty    Unit Price    Line Total
Network Rack Patch Cable 10ft        10         12.50        125.00
Cat6A Keystone Jack Box               5         25.00        125.00

Subtotal: $250.00
Sales Tax (8.0%): $20.00
Total: $270.00
"""
    t6_path = WARN_DIR / "test_06_missing_vendor.txt"
    t6_path.write_text(t6_text, encoding="utf-8")
    samples.append({
        "test_id": "TEST-06",
        "name": "Missing Critical Vendor Information",
        "category": "warnings",
        "source_file": "warnings/test_06_missing_vendor.txt",
        "expected_status": "WARNING",
        "expected_extraction": {
            "vendor_name": None,
            "vendor_address": None,
            "invoice_number": "INV-77401",
            "invoice_date": "2026-10-20",
            "due_date": "2026-11-19",
            "currency": "USD",
            "purchase_order_number": "PO-5521",
            "subtotal": "250.00",
            "discount": None,
            "tax": "20.00",
            "tax_rate": "8.0",
            "shipping": None,
            "total": "270.00",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.91,
            "line_items": [
                {"description": "Network Rack Patch Cable 10ft", "quantity": "10", "unit_price": "12.50", "line_total": "125.00"},
                {"description": "Cat6A Keystone Jack Box", "quantity": "5", "unit_price": "25.00", "line_total": "125.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 7 (ERROR): Invoice with invalid date
    # =========================================================================
    t7_text = """HARBOR TECH SUPPLY LLC
220 Dockside Ave, Boston, MA 02110
Invoice Number: HTS-3091
Invoice Date: 2026-02-30
Due Date: 2026-03-30
PO Number: PO-1088
Currency: USD

Description                         Qty    Unit Price    Line Total
USB-C Docking Station Pro             2        150.00        300.00
Wireless Mechanical Keyboard          1        100.00        100.00

Subtotal: $400.00
Sales Tax (8.0%): $32.00
Total: $432.00
"""
    t7_path = ERR_DIR / "test_07_invalid_date.txt"
    t7_path.write_text(t7_text, encoding="utf-8")
    samples.append({
        "test_id": "TEST-07",
        "name": "Invalid Calendar Date (2026-02-30)",
        "category": "errors",
        "source_file": "errors/test_07_invalid_date.txt",
        "expected_status": "ERROR",
        "expected_extraction": {
            "vendor_name": "Harbor Tech Supply LLC",
            "vendor_address": "220 Dockside Ave, Boston, MA 02110",
            "invoice_number": "HTS-3091",
            "invoice_date": "2026-02-30",
            "due_date": "2026-03-30",
            "currency": "USD",
            "purchase_order_number": "PO-1088",
            "subtotal": "400.00",
            "discount": None,
            "tax": "32.00",
            "tax_rate": "8.0",
            "shipping": None,
            "total": "432.00",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.96,
            "line_items": [
                {"description": "USB-C Docking Station Pro", "quantity": "2", "unit_price": "150.00", "line_total": "300.00"},
                {"description": "Wireless Mechanical Keyboard", "quantity": "1", "unit_price": "100.00", "line_total": "100.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 8 (WARNING): Invoice with low extraction confidence (degraded scan PNG)
    # =========================================================================
    t8_lines = [
        "VALLEY PAPER & INK SUPPLY",
        "95 Mill Creek Rd, Austin, TX 78701",
        "Invoice Number: VPI-1120",
        "Invoice Date: 2026-10-08",
        "Due Date: 2026-11-07",
        "PO Number: PO-3302",
        "Currency: USD",
        "",
        "Item                             Qty   Unit Price   Line Total",
        "Archival Bond Paper Case           3        45.00       135.00",
        "Pigment Ink Cartridge              1        45.00        45.00",
        "",
        "Subtotal: $180.00",
        "Tax (5.0%): $9.00",
        "Total: $189.00",
    ]
    t8_path = WARN_DIR / "test_08_low_confidence.png"
    write_png_invoice(t8_path, t8_lines, noisy=True)
    samples.append({
        "test_id": "TEST-08",
        "name": "Low Extraction Confidence Scan (0.58 < 0.75)",
        "category": "warnings",
        "source_file": "warnings/test_08_low_confidence.png",
        "expected_status": "WARNING",
        "expected_extraction": {
            "vendor_name": "Valley Paper & Ink Supply",
            "vendor_address": "95 Mill Creek Rd, Austin, TX 78701",
            "invoice_number": "VPI-1120",
            "invoice_date": "2026-10-08",
            "due_date": "2026-11-07",
            "currency": "USD",
            "purchase_order_number": "PO-3302",
            "subtotal": "180.00",
            "discount": None,
            "tax": "9.00",
            "tax_rate": "5.0",
            "shipping": None,
            "total": "189.00",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.58,
            "extraction_warnings": ["Degraded scan contrast and streak artifacts reduced OCR confidence."],
            "line_items": [
                {"description": "Archival Bond Paper Case", "quantity": "3", "unit_price": "45.00", "line_total": "135.00"},
                {"description": "Pigment Ink Cartridge", "quantity": "1", "unit_price": "45.00", "line_total": "45.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 9 (VALID): Invoice with correct tax and multiple line items
    # =========================================================================
    t9_lines = [
        "PACIFIC LAB SUPPLIES INC.",
        "5100 Science Park Blvd, San Diego, CA 92121",
        "Invoice Number: PLS-2026-309",
        "Invoice Date: 2026-09-22",
        "Due Date: 2026-10-22",
        "PO Number: PO-9910",
        "Currency: USD",
        "",
        "Item                                Qty   Unit Price   Line Total",
        "Borosilicate Beaker Set 500ml         4        35.00       140.00",
        "Digital Analytical Pipette            2       110.00       220.00",
        "Nitrile Lab Gloves (Case)             5        28.00       140.00",
        "pH Buffer Calibration Kit             3        40.00       120.00",
        "Fume Hood HEPA Pre-Filter             2        90.00       180.00",
        "",
        "Subtotal: $800.00",
        "California Tax (8.25%): $66.00",
        "Total: $866.00",
    ]
    t9_path = VALID_DIR / "test_09_multi_item_tax.pdf"
    write_pdf_invoice(t9_path, t9_lines, "PACIFIC LAB SUPPLIES INC.")
    samples.append({
        "test_id": "TEST-09",
        "name": "Correct 8.25% Tax with Five Line Items",
        "category": "valid",
        "source_file": "valid/test_09_multi_item_tax.pdf",
        "expected_status": "VALID",
        "expected_extraction": {
            "vendor_name": "Pacific Lab Supplies Inc.",
            "vendor_address": "5100 Science Park Blvd, San Diego, CA 92121",
            "invoice_number": "PLS-2026-309",
            "invoice_date": "2026-09-22",
            "due_date": "2026-10-22",
            "currency": "USD",
            "purchase_order_number": "PO-9910",
            "subtotal": "800.00",
            "discount": None,
            "tax": "66.00",
            "tax_rate": "8.25",
            "shipping": None,
            "total": "866.00",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.98,
            "line_items": [
                {"description": "Borosilicate Beaker Set 500ml", "quantity": "4", "unit_price": "35.00", "line_total": "140.00"},
                {"description": "Digital Analytical Pipette", "quantity": "2", "unit_price": "110.00", "line_total": "220.00"},
                {"description": "Nitrile Lab Gloves (Case)", "quantity": "5", "unit_price": "28.00", "line_total": "140.00"},
                {"description": "pH Buffer Calibration Kit", "quantity": "3", "unit_price": "40.00", "line_total": "120.00"},
                {"description": "Fume Hood HEPA Pre-Filter", "quantity": "2", "unit_price": "90.00", "line_total": "180.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 10 (ERROR): Invoice with incorrect line-item multiplication
    # =========================================================================
    t10_lines = [
        "SUMMIT FABRICATION CORP.",
        "840 Forge Ave, Cleveland, OH 44114",
        "Invoice Number: SFC-6102",
        "Invoice Date: 2026-10-25",
        "Due Date: 2026-11-24",
        "PO Number: PO-6109",
        "Currency: USD",
        "",
        "Item                                Qty   Unit Price   Line Total",
        "CNC Aluminum Bracket                  4       125.00       500.00",
        "Anodized Mounting Plate               3        60.00       195.00",
        "",
        "Subtotal: $695.00",
        "Sales Tax (8.0%): $55.60",
        "Total: $750.60",
    ]
    t10_path = ERR_DIR / "test_10_line_item_multiplication_error.pdf"
    write_pdf_invoice(t10_path, t10_lines, "SUMMIT FABRICATION CORP.")
    samples.append({
        "test_id": "TEST-10",
        "name": "Line-Item Multiplication Mismatch (3 x $60 = $180 vs $195)",
        "category": "errors",
        "source_file": "errors/test_10_line_item_multiplication_error.pdf",
        "expected_status": "ERROR",
        "expected_extraction": {
            "vendor_name": "Summit Fabrication Corp.",
            "vendor_address": "840 Forge Ave, Cleveland, OH 44114",
            "invoice_number": "SFC-6102",
            "invoice_date": "2026-10-25",
            "due_date": "2026-11-24",
            "currency": "USD",
            "purchase_order_number": "PO-6109",
            "subtotal": "695.00",
            "discount": None,
            "tax": "55.60",
            "tax_rate": "8.0",
            "shipping": None,
            "total": "750.60",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.97,
            "line_items": [
                {"description": "CNC Aluminum Bracket", "quantity": "4", "unit_price": "125.00", "line_total": "500.00"},
                {"description": "Anodized Mounting Plate", "quantity": "3", "unit_price": "60.00", "line_total": "195.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 11 (VALID): Different currency (EUR) and correct calculations
    # =========================================================================
    t11_lines = [
        "EUROTECH BERLIN GMBH",
        "Friedrichstrasse 118, 10117 Berlin, Germany",
        "Invoice Number: ETB-7730",
        "Invoice Date: 2026-10-10",
        "Due Date: 2026-11-09",
        "PO Number: PO-DE-112",
        "Currency: EUR",
        "",
        "Item                                Qty   Unit Price   Line Total",
        "Industrial Edge Gateway               3       250.00       750.00",
        "DIN Rail Power Supply 24V             5        40.00       200.00",
        "",
        "Subtotal: EUR 950.00",
        "VAT (19.0%): EUR 180.50",
        "Total: EUR 1130.50",
    ]
    t11_path = VALID_DIR / "test_11_eur_currency.pdf"
    write_pdf_invoice(t11_path, t11_lines, "EUROTECH BERLIN GMBH")
    samples.append({
        "test_id": "TEST-11",
        "name": "EUR Currency Invoice with 19% VAT",
        "category": "valid",
        "source_file": "valid/test_11_eur_currency.pdf",
        "expected_status": "VALID",
        "expected_extraction": {
            "vendor_name": "EuroTech Berlin GmbH",
            "vendor_address": "Friedrichstrasse 118, 10117 Berlin, Germany",
            "invoice_number": "ETB-7730",
            "invoice_date": "2026-10-10",
            "due_date": "2026-11-09",
            "currency": "EUR",
            "purchase_order_number": "PO-DE-112",
            "subtotal": "950.00",
            "discount": None,
            "tax": "180.50",
            "tax_rate": "19.0",
            "shipping": None,
            "total": "1130.50",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.98,
            "line_items": [
                {"description": "Industrial Edge Gateway", "quantity": "3", "unit_price": "250.00", "line_total": "750.00"},
                {"description": "DIN Rail Power Supply 24V", "quantity": "5", "unit_price": "40.00", "line_total": "200.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 12 (VALID): Scanned-style PNG invoice requiring OCR
    # =========================================================================
    t12_lines = [
        "CASCADE PRINT AND DESIGN",
        "312 Burnside St, Portland, OR 97209",
        "Invoice Number: CPD-5519",
        "Invoice Date: 2026-10-05",
        "Due Date: 2026-11-04",
        "PO Number: PO-319",
        "Currency: USD",
        "",
        "Item                             Qty   Unit Price   Line Total",
        "Annual Report Offset Print         4        80.00       320.00",
        "Foil Embossed Presentation         2        65.00       130.00",
        "",
        "Subtotal: $450.00",
        "Sales Tax (6.0%): $27.00",
        "Total: $477.00",
    ]
    t12_path = VALID_DIR / "test_12_scanned_ocr.png"
    write_png_invoice(t12_path, t12_lines, noisy=False)
    samples.append({
        "test_id": "TEST-12",
        "name": "Scanned PNG Invoice Requiring Tesseract OCR",
        "category": "valid",
        "source_file": "valid/test_12_scanned_ocr.png",
        "expected_status": "VALID",
        "expected_extraction": {
            "vendor_name": "Cascade Print and Design",
            "vendor_address": "312 Burnside St, Portland, OR 97209",
            "invoice_number": "CPD-5519",
            "invoice_date": "2026-10-05",
            "due_date": "2026-11-04",
            "currency": "USD",
            "purchase_order_number": "PO-319",
            "subtotal": "450.00",
            "discount": None,
            "tax": "27.00",
            "tax_rate": "6.0",
            "shipping": None,
            "total": "477.00",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.93,
            "line_items": [
                {"description": "Annual Report Offset Print", "quantity": "4", "unit_price": "80.00", "line_total": "320.00"},
                {"description": "Foil Embossed Presentation", "quantity": "2", "unit_price": "65.00", "line_total": "130.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 13 (WARNING): Missing tax information preventing full verification
    # =========================================================================
    t13_lines = [
        "SILVERLINE AUDIT ADVISORY",
        "600 State St Suite 1400, Chicago, IL 60605",
        "Invoice Number: SAA-4082",
        "Invoice Date: 2026-10-28",
        "Due Date: 2026-11-27",
        "PO Number: PO-2040",
        "Currency: USD",
        "",
        "Item                                Qty   Unit Price   Line Total",
        "Q3 Compliance Audit Review            2       250.00       500.00",
        "",
        "Subtotal: $500.00",
        "Tax: Not Itemized / Jurisdiction Pending",
        "Total: $500.00",
    ]
    t13_path = WARN_DIR / "test_13_missing_tax_info.pdf"
    write_pdf_invoice(t13_path, t13_lines, "SILVERLINE AUDIT ADVISORY")
    samples.append({
        "test_id": "TEST-13",
        "name": "Missing Tax Information Preventing Full Verification",
        "category": "warnings",
        "source_file": "warnings/test_13_missing_tax_info.pdf",
        "expected_status": "WARNING",
        "expected_extraction": {
            "vendor_name": "Silverline Audit Advisory",
            "vendor_address": "600 State St Suite 1400, Chicago, IL 60605",
            "invoice_number": "SAA-4082",
            "invoice_date": "2026-10-28",
            "due_date": "2026-11-27",
            "currency": "USD",
            "purchase_order_number": "PO-2040",
            "subtotal": "500.00",
            "discount": None,
            "tax": None,
            "tax_rate": None,
            "shipping": None,
            "total": "500.00",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.95,
            "line_items": [
                {"description": "Q3 Compliance Audit Review", "quantity": "2", "unit_price": "250.00", "line_total": "500.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 14 (ERROR): Subtotal AND Total inconsistencies
    # =========================================================================
    t14_lines = [
        "VANGUARD MEDIA SYSTEMS",
        "1450 Sunset Blvd, Los Angeles, CA 90028",
        "Invoice Number: VMS-8810",
        "Invoice Date: 2026-11-04",
        "Due Date: 2026-12-04",
        "PO Number: PO-7104",
        "Currency: USD",
        "",
        "Item                                Qty   Unit Price   Line Total",
        "Broadcast Audio Mixer                 2       300.00       600.00",
        "Shotgun Condenser Mic                 1       150.00       150.00",
        "",
        "Subtotal: $700.00",
        "Sales Tax (10.0%): $70.00",
        "Total: $810.00",
    ]
    t14_path = ERR_DIR / "test_14_subtotal_and_total_error.pdf"
    write_pdf_invoice(t14_path, t14_lines, "VANGUARD MEDIA SYSTEMS")
    samples.append({
        "test_id": "TEST-14",
        "name": "Combined Subtotal and Total Inconsistencies",
        "category": "errors",
        "source_file": "errors/test_14_subtotal_and_total_error.pdf",
        "expected_status": "ERROR",
        "expected_extraction": {
            "vendor_name": "Vanguard Media Systems",
            "vendor_address": "1450 Sunset Blvd, Los Angeles, CA 90028",
            "invoice_number": "VMS-8810",
            "invoice_date": "2026-11-04",
            "due_date": "2026-12-04",
            "currency": "USD",
            "purchase_order_number": "PO-7104",
            "subtotal": "700.00",
            "discount": None,
            "tax": "70.00",
            "tax_rate": "10.0",
            "shipping": None,
            "total": "810.00",
            "amount_paid": None,
            "balance_due": None,
            "confidence_score": 0.97,
            "line_items": [
                {"description": "Broadcast Audio Mixer", "quantity": "2", "unit_price": "300.00", "line_total": "600.00"},
                {"description": "Shotgun Condenser Mic", "quantity": "1", "unit_price": "150.00", "line_total": "150.00"},
            ],
        },
    })

    # =========================================================================
    # TEST 15 (VALID): Alternative layout with GBP and partial payment balance
    # =========================================================================
    t15_text = """============================================================
STATEMENT OF ACCOUNT & TAX INVOICE
Vendor: Thames Valley Consulting LLP
Address: 22 Bishopsgate, London EC2N 4BQ, UK
============================================================
Ref #: TVC-11804          Issue Date: 2026-11-12
PO Ref: PO-UK-99          Payment Due: 2026-12-12
Billing Currency: GBP

[Line Detail]
- Architecture Workshop (Day Rate) | 6 x 150.00 = 900.00 GBP
- Security Review Sign-Off         | 1 x 300.00 = 300.00 GBP
- Travel Reimbursement             | 2 x  50.00 = 100.00 GBP

[Summary]
Net Subtotal : 1300.00 GBP
UK VAT (20.0%) : 260.00 GBP
Invoice Total : 1560.00 GBP
Deposit Paid  : 500.00 GBP
Balance Due   : 1060.00 GBP
"""
    t15_path = VALID_DIR / "test_15_alt_layout_gbp.txt"
    t15_path.write_text(t15_text, encoding="utf-8")
    samples.append({
        "test_id": "TEST-15",
        "name": "Alternative Statement Layout (GBP, VAT 20%, Balance Due)",
        "category": "valid",
        "source_file": "valid/test_15_alt_layout_gbp.txt",
        "expected_status": "VALID",
        "expected_extraction": {
            "vendor_name": "Thames Valley Consulting LLP",
            "vendor_address": "22 Bishopsgate, London EC2N 4BQ, UK",
            "invoice_number": "TVC-11804",
            "invoice_date": "2026-11-12",
            "due_date": "2026-12-12",
            "currency": "GBP",
            "purchase_order_number": "PO-UK-99",
            "subtotal": "1300.00",
            "discount": None,
            "tax": "260.00",
            "tax_rate": "20.0",
            "shipping": None,
            "total": "1560.00",
            "amount_paid": "500.00",
            "balance_due": "1060.00",
            "confidence_score": 0.98,
            "line_items": [
                {"description": "Architecture Workshop (Day Rate)", "quantity": "6", "unit_price": "150.00", "line_total": "900.00"},
                {"description": "Security Review Sign-Off", "quantity": "1", "unit_price": "300.00", "line_total": "300.00"},
                {"description": "Travel Reimbursement", "quantity": "2", "unit_price": "50.00", "line_total": "100.00"},
            ],
        },
    })

    manifest = {
        "total": len(samples),
        "distribution": {
            "VALID": sum(1 for s in samples if s["expected_status"] == "VALID"),
            "WARNING": sum(1 for s in samples if s["expected_status"] == "WARNING"),
            "ERROR": sum(1 for s in samples if s["expected_status"] == "ERROR"),
        },
        "samples": samples,
    }
    (ROOT / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return samples


if __name__ == "__main__":
    items = build_samples()
    print(f"Generated {len(items)} sample invoices in {ROOT}")
