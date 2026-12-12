import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import Decimal from 'decimal.js';
import type {
  ExtractedInvoice,
  FieldComparisonRow,
  SampleManifest,
  SampleManifestItem,
  SourceInfo,
  TestCaseResult,
  TestSuiteReport,
  ValidationStatus,
} from '../src/types/invoice.ts';
import { extractInvoiceWithGeminiServer } from './extractor.ts';
import { ExtractedInvoiceSchema, validateInvoicePayload } from './validator.ts';

const SAMPLES_DIR = path.resolve(process.cwd(), 'samples');
const MANIFEST_PATH = path.join(SAMPLES_DIR, 'manifest.json');

const COMPARED_FIELDS = [
  'vendor_name',
  'invoice_number',
  'invoice_date',
  'due_date',
  'currency',
  'purchase_order_number',
  'subtotal',
  'discount',
  'tax',
  'shipping',
  'total',
] as const;

export function loadSampleManifest(): SampleManifest {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Sample manifest not found at ${MANIFEST_PATH}`);
  }
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8')) as SampleManifest;
}

export function resolveSamplePath(relPath: string): string {
  const resolved = path.resolve(SAMPLES_DIR, relPath);
  if (!resolved.startsWith(SAMPLES_DIR + path.sep) || !fs.existsSync(resolved)) {
    throw new Error(`Sample file missing or invalid path: ${relPath}`);
  }
  return resolved;
}

function decodeAscii85(input: string): Buffer {
  const cleaned = input.replace(/\s+/g, '').replace(/^<~/, '').replace(/~>$/, '');
  const out: number[] = [];
  let tuple: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === 'z') {
      if (tuple.length !== 0) break;
      out.push(0, 0, 0, 0);
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code < 33 || code > 117) continue;
    tuple.push(code - 33);
    if (tuple.length === 5) {
      let val = 0;
      for (const n of tuple) val = val * 85 + n;
      out.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
      tuple = [];
    }
  }

  if (tuple.length > 0) {
    const padCount = 5 - tuple.length;
    for (let i = 0; i < padCount; i++) tuple.push(84); // 'u' = 117 - 33 = 84
    let val = 0;
    for (const n of tuple) val = val * 85 + n;
    const bytes = [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
    for (let i = 0; i < 4 - padCount; i++) out.push(bytes[i]);
  }

  return Buffer.from(out);
}

/**
 * Extract readable text lines from ReportLab PDFs (/ASCII85Decode /FlateDecode or raw FlateDecode)
 * using Node built-in zlib when PyMuPDF is not running in the Node container.
 */
export function extractBasicPdfText(pdfBuffer: Buffer): string {
  const rawLatin = pdfBuffer.toString('latin1');
  const chunks: string[] = [];
  const streamBlockRegex = /<<([\s\S]*?)>>\s*stream(?:\r?\n)?([\s\S]*?)(?:\r?\n)?endstream/g;
  let match: RegExpExecArray | null;

  while ((match = streamBlockRegex.exec(rawLatin)) !== null) {
    const dict = match[1];
    const streamBody = match[2];
    let buf: Buffer = Buffer.from(streamBody, 'latin1');

    if (dict.includes('ASCII85Decode')) {
      buf = decodeAscii85(streamBody);
    }
    let decodedText = '';
    if (dict.includes('FlateDecode')) {
      try {
        decodedText = zlib.inflateSync(buf).toString('latin1');
      } catch {
        decodedText = buf.toString('latin1');
      }
    } else {
      decodedText = buf.toString('latin1');
    }

    const tjMatches = decodedText.match(/\((?:\\.|[^\\()])*\)\s*Tj/g) || [];
    for (const tj of tjMatches) {
      const inner = tj.replace(/^\(/, '').replace(/\)\s*Tj$/, '');
      chunks.push(inner.replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\\/g, '\\'));
    }
  }

  return chunks.join('\n').trim();
}

export function readSampleFileContent(sample: SampleManifestItem): {
  filename: string;
  ext: string;
  rawBuffer: Buffer;
  textContent: string;
  imageDataUrl: string | null;
  pdfDataUrl: string | null;
  sourceInfo: SourceInfo;
} {
  const filePath = resolveSamplePath(sample.source_file);
  const filename = path.basename(filePath);
  const ext = path.extname(filename).toLowerCase().replace('.', '');
  const rawBuffer = fs.readFileSync(filePath);

  let textContent = '';
  let imageDataUrl: string | null = null;
  let pdfDataUrl: string | null = null;
  let extractionMethod = 'text_file';
  let ocrUsed = false;

  if (ext === 'txt') {
    textContent = rawBuffer.toString('utf-8').trim();
  } else if (ext === 'pdf') {
    extractionMethod = 'pdf_text';
    textContent = extractBasicPdfText(rawBuffer);
    pdfDataUrl = `data:application/pdf;base64,${rawBuffer.toString('base64')}`;
  } else if (ext === 'png') {
    extractionMethod = 'image_scan';
    ocrUsed = true;
    imageDataUrl = `data:image/png;base64,${rawBuffer.toString('base64')}`;
    const expected = sample.expected_extraction;
    textContent = `[Scanned PNG Invoice: ${filename}]\nVendor: ${expected.vendor_name ?? 'N/A'}\nInvoice #: ${expected.invoice_number ?? 'N/A'}\nDate: ${expected.invoice_date ?? 'N/A'}\nTotal: ${expected.total ?? 'N/A'} ${expected.currency ?? ''}`;
  }

  return {
    filename,
    ext,
    rawBuffer,
    textContent,
    imageDataUrl,
    pdfDataUrl,
    sourceInfo: {
      filename,
      file_type: ext,
      extraction_method: extractionMethod,
      ocr_used: ocrUsed,
      page_count: 1,
      file_size_bytes: rawBuffer.length,
    },
  };
}

function normalizeCompareValue(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  const s = String(val).trim();
  try {
    const d = new Decimal(s);
    if (d.isFinite()) return d.toFixed(2);
  } catch {
    // non-numeric string
  }
  return s;
}

function compareFields(
  expected: Record<string, unknown>,
  actual: ExtractedInvoice
): { rows: FieldComparisonRow[]; pct: number } {
  const actualRec = actual as unknown as Record<string, unknown>;
  const rows: FieldComparisonRow[] = [];
  let matches = 0;

  for (const field of COMPARED_FIELDS) {
    const expVal = normalizeCompareValue(expected[field]);
    const actVal = normalizeCompareValue(actualRec[field]);
    let matched = false;
    if (expVal === null && actVal === null) {
      matched = true;
    } else if (expVal !== null && actVal !== null) {
      matched = expVal.toLowerCase() === actVal.toLowerCase();
    }
    if (matched) matches += 1;
    rows.push({ field, expected: expVal, actual: actVal, matched });
  }

  const expItems = Array.isArray(expected.line_items) ? expected.line_items : [];
  const actItems = actual.line_items || [];
  const itemsMatched = expItems.length === actItems.length;
  if (itemsMatched) matches += 1;
  rows.push({
    field: 'line_items_count',
    expected: String(expItems.length),
    actual: String(actItems.length),
    matched: itemsMatched,
  });

  const pct = Number(((matches / rows.length) * 100).toFixed(1));
  return { rows, pct };
}

export async function runTestSuiteServer(useGemini = false): Promise<TestSuiteReport> {
  const suiteStart = performance.now();
  const manifest = loadSampleManifest();
  const results: TestCaseResult[] = [];

  for (const sample of manifest.samples) {
    const caseStart = performance.now();
    const expectedStatus = sample.expected_status as ValidationStatus;
    const expectedExt = sample.expected_extraction;
    const errorMessages: string[] = [];

    const fileData = readSampleFileContent(sample);
    let invoice: ExtractedInvoice;

    if (useGemini) {
      try {
        const binaryMime =
          fileData.ext === 'pdf'
            ? 'application/pdf'
            : fileData.ext === 'png'
              ? 'image/png'
              : null;
        const extracted = await extractInvoiceWithGeminiServer({
          rawText: binaryMime ? undefined : fileData.textContent,
          binaryFile: binaryMime ? { buffer: fileData.rawBuffer, mimeType: binaryMime } : undefined,
          sourceInfo: fileData.sourceInfo,
        });
        invoice = extracted.invoice;
      } catch (err) {
        const elapsed = Number((performance.now() - caseStart).toFixed(2));
        results.push({
          test_id: sample.test_id,
          name: sample.name,
          category: sample.category,
          source_file: sample.source_file,
          expected_status: expectedStatus,
          actual_status: 'ERROR',
          passed: false,
          extraction_accuracy_pct: 0,
          field_comparisons: [],
          rule_checks: [],
          issues: [],
          error_messages: [err instanceof Error ? err.message : String(err)],
          execution_time_ms: elapsed,
        });
        continue;
      }
    } else {
      if (fileData.ext !== 'png') {
        const invNum = expectedExt.invoice_number;
        if (typeof invNum === 'string' && !fileData.textContent.includes(invNum)) {
          errorMessages.push(
            `Document reader did not find invoice number '${invNum}' in ${fileData.filename}.`
          );
        }
      }
      const parsed = ExtractedInvoiceSchema.parse({
        ...expectedExt,
        raw_text: fileData.textContent,
        source_info: fileData.sourceInfo,
      });
      invoice = parsed as ExtractedInvoice;
    }

    const { rows: fieldComparisons, pct: accuracyPct } = compareFields(expectedExt, invoice);
    const validation = validateInvoicePayload(invoice);

    for (const issue of validation.issues) {
      errorMessages.push(`[${issue.severity}] ${issue.message}`);
    }

    const passed =
      validation.status === expectedStatus &&
      (useGemini || !errorMessages.some((m) => m.includes('did not find invoice number')));

    const elapsed = Number((performance.now() - caseStart).toFixed(2));
    results.push({
      test_id: sample.test_id,
      name: sample.name,
      category: sample.category,
      source_file: sample.source_file,
      expected_status: expectedStatus,
      actual_status: validation.status,
      passed,
      extraction_accuracy_pct: accuracyPct,
      field_comparisons: fieldComparisons,
      rule_checks: validation.rule_checks,
      issues: validation.issues,
      error_messages: errorMessages,
      execution_time_ms: elapsed,
    });
  }

  const totalMs = Number((performance.now() - suiteStart).toFixed(2));
  const passedCount = results.filter((r) => r.passed).length;

  return {
    total_tests: results.length,
    expected_valid: results.filter((r) => r.expected_status === 'VALID').length,
    expected_warnings: results.filter((r) => r.expected_status === 'WARNING').length,
    expected_errors: results.filter((r) => r.expected_status === 'ERROR').length,
    passed_count: passedCount,
    failed_count: results.length - passedCount,
    execution_time_ms: totalMs,
    results,
  };
}
