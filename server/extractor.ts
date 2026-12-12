import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
import type { ExtractedInvoice, SourceInfo } from '../src/types/invoice.ts';
import { ExtractedInvoiceSchema } from './validator.ts';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.txt']);
export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 10 * 1024 * 1024);

export class ExtractionError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 500, code = 'EXTRACTION_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function validateUploadedFileBytes(
  filename: string,
  buffer: Buffer
): { ext: string; safeName: string } {
  if (!filename) {
    throw new ExtractionError('Filename is required.', 400, 'MISSING_FILENAME');
  }
  const safeName = path.basename(filename);
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new ExtractionError(
      `Unsupported file format '${ext || 'unknown'}'. Allowed formats: PDF, JPG, JPEG, PNG, TXT.`,
      400,
      'UNSUPPORTED_FILE_TYPE'
    );
  }
  if (buffer.length === 0) {
    throw new ExtractionError(`Uploaded file '${safeName}' is empty (0 bytes).`, 400, 'EMPTY_FILE');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    const mb = (MAX_UPLOAD_BYTES / (1024 * 1024)).toFixed(1);
    throw new ExtractionError(
      `File '${safeName}' exceeds the ${mb} MB upload limit.`,
      413,
      'FILE_TOO_LARGE'
    );
  }

  if (ext === '.pdf') {
    const trimmed = buffer.subarray(0, 16).toString('latin1').trimStart();
    if (!trimmed.startsWith('%PDF-')) {
      throw new ExtractionError(
        `File '${safeName}' has a .pdf extension but does not have a valid PDF header.`,
        400,
        'INVALID_PDF'
      );
    }
  } else if (ext === '.png') {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buffer.length < 8 || !buffer.subarray(0, 8).equals(pngSig)) {
      throw new ExtractionError(
        `File '${safeName}' has a .png extension but is not a valid PNG image.`,
        400,
        'INVALID_PNG'
      );
    }
  } else if (ext === '.jpg' || ext === '.jpeg') {
    if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw new ExtractionError(
        `File '${safeName}' has a ${ext} extension but is not a valid JPEG image.`,
        400,
        'INVALID_JPEG'
      );
    }
  }

  return { ext, safeName };
}

export function getConfiguredGeminiKey(): string {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  const placeholders = new Set(['', 'MY_GEMINI_API_KEY', 'YOUR_GEMINI_API_KEY', 'REPLACE_ME']);
  if (placeholders.has(key)) {
    throw new ExtractionError(
      'GEMINI_API_KEY is missing or unconfigured on the server. Configure GEMINI_API_KEY in AI Studio Secrets or server environment.',
      503,
      'MISSING_API_KEY'
    );
  }
  return key;
}

export function isGeminiKeyConfigured(): boolean {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  return !['', 'MY_GEMINI_API_KEY', 'YOUR_GEMINI_API_KEY', 'REPLACE_ME'].includes(key);
}

function recoverJsonObject(rawText: string): Record<string, unknown> {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // try substring extraction
  }
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch (err) {
      throw new ExtractionError(
        `Model returned malformed JSON that could not be recovered: ${err instanceof Error ? err.message : String(err)}`,
        502,
        'INVALID_JSON_RESPONSE'
      );
    }
  }
  throw new ExtractionError(
    'Model response did not contain a valid JSON object.',
    502,
    'INVALID_JSON_RESPONSE'
  );
}

const EXTRACTION_SYSTEM_INSTRUCTION = `You are a precision accounts-payable document parser for LedgerParse.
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
9. Put a faithful verbatim transcription of the visible document text into 'transcribed_text'.`;

const INVOICE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    vendor_name: { type: Type.STRING, nullable: true },
    vendor_address: { type: Type.STRING, nullable: true },
    invoice_number: { type: Type.STRING, nullable: true },
    invoice_date: { type: Type.STRING, nullable: true },
    due_date: { type: Type.STRING, nullable: true },
    currency: { type: Type.STRING, nullable: true },
    purchase_order_number: { type: Type.STRING, nullable: true },
    subtotal: { type: Type.NUMBER, nullable: true },
    discount: { type: Type.NUMBER, nullable: true },
    tax: { type: Type.NUMBER, nullable: true },
    tax_rate: { type: Type.NUMBER, nullable: true },
    shipping: { type: Type.NUMBER, nullable: true },
    total: { type: Type.NUMBER, nullable: true },
    amount_paid: { type: Type.NUMBER, nullable: true },
    balance_due: { type: Type.NUMBER, nullable: true },
    line_items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          description: { type: Type.STRING },
          quantity: { type: Type.NUMBER },
          unit_price: { type: Type.NUMBER },
          line_total: { type: Type.NUMBER },
        },
        required: ['description', 'quantity', 'unit_price', 'line_total'],
      },
    },
    confidence_score: { type: Type.NUMBER },
    missing_fields: { type: Type.ARRAY, items: { type: Type.STRING } },
    extraction_warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
    transcribed_text: { type: Type.STRING },
  },
  required: ['line_items', 'confidence_score', 'missing_fields', 'extraction_warnings'],
};

export async function extractInvoiceWithGeminiServer(params: {
  rawText?: string;
  binaryFile?: { buffer: Buffer; mimeType: string };
  sourceInfo: SourceInfo;
}): Promise<{ invoice: ExtractedInvoice; ocrText: string }> {
  const apiKey = getConfiguredGeminiKey();
  const envModel = (process.env.GEMINI_MODEL || '').trim();
  const model =
    envModel && !['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'].includes(envModel)
      ? envModel
      : 'gemini-4-hydrogen';

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (params.binaryFile) {
    parts.push({
      inlineData: {
        mimeType: params.binaryFile.mimeType,
        data: params.binaryFile.buffer.toString('base64'),
      },
    });
  }

  const textPrompt = params.rawText
    ? `Extract all invoice/receipt fields from the following document. Remember: preserve printed figures verbatim even if the math is wrong.\n\n--- DOCUMENT TEXT ---\n${params.rawText}\n--- END DOCUMENT TEXT ---`
    : 'Extract all invoice/receipt fields from the attached document and provide a verbatim text transcription in transcribed_text. Remember: preserve printed figures verbatim even if the math is wrong.';

  parts.push({ text: textPrompt });

  let responseText = '';
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: INVOICE_RESPONSE_SCHEMA,
        },
      });
      responseText = (response.text || '').trim();
      break;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if ((msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
        continue;
      }
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        throw new ExtractionError(
          'Gemini API rate limit / quota exceeded (429 RESOURCE_EXHAUSTED). Please retry shortly.',
          429,
          'RATE_LIMITED'
        );
      }
      if (msg.includes('401') || msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
        throw new ExtractionError(
          'Gemini API authentication failed. Verify GEMINI_API_KEY in AI Studio Secrets.',
          502,
          'API_KEY_REJECTED'
        );
      }
      if (msg.includes('404') || msg.includes('NOT_FOUND')) {
        throw new ExtractionError(
          `Configured Gemini model '${model}' was not found (404).`,
          502,
          'MODEL_NOT_FOUND'
        );
      }
      if (attempt < 2 && (msg.includes('500') || msg.includes('503'))) {
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        continue;
      }
      throw new ExtractionError(`Gemini extraction failed: ${msg}`, 502, 'UPSTREAM_GEMINI_ERROR');
    }
  }

  if (!responseText) {
    throw new ExtractionError(
      `Gemini returned an empty response: ${lastError instanceof Error ? lastError.message : ''}`,
      502,
      'EMPTY_GEMINI_RESPONSE'
    );
  }

  const parsedDict = recoverJsonObject(responseText);
  const ocrText =
    params.rawText?.trim() ||
    (typeof parsedDict.transcribed_text === 'string' && parsedDict.transcribed_text.trim()) ||
    '';

  const validated = ExtractedInvoiceSchema.safeParse({
    ...parsedDict,
    raw_text: ocrText,
    source_info: params.sourceInfo,
  });

  if (!validated.success) {
    throw new ExtractionError(
      `Extracted JSON failed schema validation: ${validated.error.issues.map((i) => i.message).join('; ')}`,
      422,
      'SCHEMA_VALIDATION_FAILED'
    );
  }

  return {
    invoice: validated.data as ExtractedInvoice,
    ocrText,
  };
}
