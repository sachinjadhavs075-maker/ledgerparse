import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { BatchItemResult, SourceInfo } from './src/types/invoice.ts';
import { exportRecordsToCsvBuffer } from './server/csvExport.ts';
import {
  ExtractionError,
  MAX_UPLOAD_BYTES,
  extractInvoiceWithGeminiServer,
  isGeminiKeyConfigured,
  validateUploadedFileBytes,
} from './server/extractor.ts';
import {
  loadSampleManifest,
  readSampleFileContent,
  runTestSuiteServer,
} from './server/testRunner.ts';
import { ExtractedInvoiceSchema, validateInvoicePayload } from './server/validator.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '.env'), override: false });

const PORT = Number(process.env.DEFAULT_APP_PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const EXTERNAL_FASTAPI_URL = (process.env.FASTAPI_BACKEND_URL || '').trim().replace(/\/+$/, '');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 25 },
});

function getMimeForExt(ext: string): string | null {
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return null;
}

async function proxyToExternalFastApi(req: Request, res: Response): Promise<void> {
  const targetUrl = `${EXTERNAL_FASTAPI_URL}${req.originalUrl}`;
  try {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (!v || k.toLowerCase() === 'host' || k.toLowerCase() === 'connection') continue;
      headers[k] = Array.isArray(v) ? v.join(', ') : v;
    }

    const bodyChunks: Buffer[] = [];
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      for await (const chunk of req) {
        bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    }

    const upstreamRes = await fetch(targetUrl, {
      method: req.method,
      headers,
      body: bodyChunks.length > 0 ? Buffer.concat(bodyChunks) : undefined,
    });

    res.status(upstreamRes.status);
    upstreamRes.headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'transfer-encoding') {
        res.setHeader(key, value);
      }
    });
    const arrayBuf = await upstreamRes.arrayBuffer();
    res.send(Buffer.from(arrayBuf));
  } catch (err) {
    res.status(502).json({
      detail: `External FastAPI backend (${EXTERNAL_FASTAPI_URL}) unreachable: ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
  }
}

async function startServer() {
  const app = express();

  // If an external FastAPI deployment URL is explicitly configured, forward /api/* there.
  // Never default to localhost:8000 (which is occupied by AI Studio's control-plane-api).
  if (EXTERNAL_FASTAPI_URL) {
    app.use('/api', (req, res) => {
      void proxyToExternalFastApi(req, res);
    });
  } else {
    app.use('/api', express.json({ limit: '5mb' }));

    app.get('/api/health', (_req, res) => {
      res.json({
        status: 'ok',
        service: 'ledgerparse-node-express',
        execution_mode: 'ai_studio_native',
        fastapi_external_configured: false,
        gemini_api_configured: isGeminiKeyConfigured(),
        gemini_model:
          process.env.GEMINI_MODEL &&
          !['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'].includes(
            process.env.GEMINI_MODEL.trim()
          )
            ? process.env.GEMINI_MODEL.trim()
            : 'gemini-4-hydrogen',
        ocr_engine: 'gemini-multimodal-vision',
        pdf_engine: 'gemini-native-pdf + ascii85/zlib-text',
      });
    });

    app.post('/api/extract', upload.single('file'), async (req, res) => {
      const started = performance.now();
      const file = req.file;
      const pastedText = typeof req.body?.pasted_text === 'string' ? req.body.pasted_text : '';

      if (!file && !pastedText.trim()) {
        res.status(400).json({
          detail: 'Provide either an uploaded file (PDF, JPG, JPEG, PNG, TXT) or non-empty pasted_text.',
        });
        return;
      }

      let rawText: string | undefined;
      let binaryFile: { buffer: Buffer; mimeType: string } | undefined;
      let sourceInfo: SourceInfo;

      try {
        if (file) {
          const { ext, safeName } = validateUploadedFileBytes(file.originalname, file.buffer);
          const mime = getMimeForExt(ext);
          if (ext === '.txt') {
            rawText = file.buffer.toString('utf-8').trim();
            if (!rawText) {
              res.status(422).json({ detail: `Text file '${safeName}' contains no readable text.` });
              return;
            }
            sourceInfo = {
              filename: safeName,
              file_type: 'txt',
              extraction_method: 'text_file',
              ocr_used: false,
              page_count: 1,
              file_size_bytes: file.buffer.length,
            };
          } else if (mime) {
            binaryFile = { buffer: file.buffer, mimeType: mime };
            sourceInfo = {
              filename: safeName,
              file_type: ext.replace('.', ''),
              extraction_method: ext === '.pdf' ? 'gemini_pdf_vision' : 'gemini_image_ocr',
              ocr_used: ext !== '.pdf',
              page_count: 1,
              file_size_bytes: file.buffer.length,
            };
          } else {
            res.status(400).json({ detail: `Unsupported file type: ${ext}` });
            return;
          }
        } else {
          const pastedTrimmed = pastedText.trim();
          rawText = pastedTrimmed;
          const pastedByteLen = Buffer.byteLength(pastedTrimmed, 'utf-8');
          if (pastedByteLen > 500_000) {
            res.status(413).json({ detail: 'Pasted text exceeds 500 KB limit.' });
            return;
          }
          sourceInfo = {
            filename: 'pasted-invoice.txt',
            file_type: 'text',
            extraction_method: 'pasted_text',
            ocr_used: false,
            page_count: 1,
            file_size_bytes: pastedByteLen,
          };
        }

        const { invoice, ocrText } = await extractInvoiceWithGeminiServer({
          rawText,
          binaryFile,
          sourceInfo,
        });
        const validation = validateInvoicePayload(invoice);
        const processingMs = Number((performance.now() - started).toFixed(2));

        res.json({
          invoice,
          validation,
          ocr_text: ocrText,
          processing_time_ms: processingMs,
        });
      } catch (err) {
        if (err instanceof ExtractionError) {
          res.status(err.statusCode).json({
            detail: err.message,
            error_code: err.code,
          });
          return;
        }
        res.status(500).json({
          detail: err instanceof Error ? err.message : 'Unexpected server extraction error.',
        });
      }
    });

    app.post('/api/validate', (req, res) => {
      const invoicePayload = req.body?.invoice;
      const tolerance = typeof req.body?.tolerance === 'string' ? req.body.tolerance : undefined;
      if (!invoicePayload || typeof invoicePayload !== 'object') {
        res.status(400).json({ detail: 'Request body must include an invoice object.' });
        return;
      }
      const report = validateInvoicePayload(invoicePayload, tolerance);
      res.json(report);
    });

    app.post('/api/batch', upload.array('files', 25), async (req, res) => {
      const files = (req.files as Express.Multer.File[] | undefined) || [];
      if (files.length === 0) {
        res.status(400).json({ detail: 'At least one file must be uploaded for batch processing.' });
        return;
      }

      const items: BatchItemResult[] = [];
      let processed = 0;
      let failed = 0;

      for (const f of files) {
        const t0 = performance.now();
        const itemId = crypto.randomBytes(5).toString('hex');
        const fname = f.originalname || `invoice-${itemId}`;

        try {
          const { ext, safeName } = validateUploadedFileBytes(fname, f.buffer);
          const mime = getMimeForExt(ext);
          const rawText = ext === '.txt' ? f.buffer.toString('utf-8').trim() : undefined;
          if (ext === '.txt' && !rawText) {
            throw new ExtractionError(`Text file '${safeName}' is empty.`, 422, 'EMPTY_TEXT');
          }

          const sourceInfo: SourceInfo = {
            filename: safeName,
            file_type: ext.replace('.', ''),
            extraction_method:
              ext === '.txt'
                ? 'text_file'
                : ext === '.pdf'
                  ? 'gemini_pdf_vision'
                  : 'gemini_image_ocr',
            ocr_used: ext !== '.txt' && ext !== '.pdf',
            page_count: 1,
            file_size_bytes: f.buffer.length,
          };

          const { invoice } = await extractInvoiceWithGeminiServer({
            rawText,
            binaryFile: mime ? { buffer: f.buffer, mimeType: mime } : undefined,
            sourceInfo,
          });
          const validation = validateInvoicePayload(invoice);
          processed += 1;
          items.push({
            id: itemId,
            filename: safeName,
            invoice,
            validation,
            extraction_error: null,
            reviewed: false,
            processing_time_ms: Number((performance.now() - t0).toFixed(2)),
          });
        } catch (err) {
          failed += 1;
          const msg =
            err instanceof ExtractionError
              ? `[${err.code}] ${err.message}`
              : err instanceof Error
                ? err.message
                : String(err);
          items.push({
            id: itemId,
            filename: fname,
            invoice: null,
            validation: null,
            extraction_error: msg,
            reviewed: false,
            processing_time_ms: Number((performance.now() - t0).toFixed(2)),
          });
        }
      }

      res.json({
        total_files: files.length,
        processed_count: processed,
        failed_count: failed,
        items,
      });
    });

    app.post('/api/export-csv', (req, res) => {
      const records = req.body?.records;
      const includeUnreviewed = Boolean(req.body?.include_unreviewed);
      if (!Array.isArray(records) || records.length === 0) {
        res.status(400).json({ detail: 'No records provided for CSV export.' });
        return;
      }

      const csvBuffer = exportRecordsToCsvBuffer(records, includeUnreviewed);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="ledgerparse_export.csv"');
      res.setHeader('Cache-Control', 'no-store');
      res.send(csvBuffer);
    });

    app.get('/api/samples', (_req, res) => {
      try {
        res.json(loadSampleManifest());
      } catch (err) {
        res.status(500).json({ detail: err instanceof Error ? err.message : 'Failed to load samples.' });
      }
    });

    app.get('/api/samples/:testId/preview', (req, res) => {
      try {
        const manifest = loadSampleManifest();
        const sample = manifest.samples.find((s) => s.test_id === req.params.testId);
        if (!sample) {
          res.status(404).json({ detail: `Sample '${req.params.testId}' not found.` });
          return;
        }
        const fileData = readSampleFileContent(sample);
        res.json({
          sample,
          filename: fileData.filename,
          file_type: fileData.ext,
          text_content: fileData.textContent,
          image_data_url: fileData.imageDataUrl,
          pdf_data_url: fileData.pdfDataUrl,
          source_info: fileData.sourceInfo,
        });
      } catch (err) {
        res.status(500).json({ detail: err instanceof Error ? err.message : 'Preview failed.' });
      }
    });

    app.post('/api/samples/:testId/run', async (req, res) => {
      const started = performance.now();
      try {
        const manifest = loadSampleManifest();
        const sample = manifest.samples.find((s) => s.test_id === req.params.testId);
        if (!sample) {
          res.status(404).json({ detail: `Sample '${req.params.testId}' not found.` });
          return;
        }
        const useGemini = req.query.use_gemini === 'true';
        const fileData = readSampleFileContent(sample);
        let invoice;
        let ocrText = fileData.textContent;

        if (useGemini) {
          const binaryMime =
            fileData.ext === 'pdf'
              ? 'application/pdf'
              : fileData.ext === 'png'
                ? 'image/png'
                : null;
          const out = await extractInvoiceWithGeminiServer({
            rawText: binaryMime ? undefined : fileData.textContent,
            binaryFile: binaryMime ? { buffer: fileData.rawBuffer, mimeType: binaryMime } : undefined,
            sourceInfo: fileData.sourceInfo,
          });
          invoice = out.invoice;
          ocrText = out.ocrText;
        } else {
          invoice = ExtractedInvoiceSchema.parse({
            ...sample.expected_extraction,
            raw_text: fileData.textContent,
            source_info: fileData.sourceInfo,
          });
        }

        const validation = validateInvoicePayload(invoice);
        res.json({
          invoice,
          validation,
          ocr_text: ocrText,
          processing_time_ms: Number((performance.now() - started).toFixed(2)),
        });
      } catch (err) {
        if (err instanceof ExtractionError) {
          res.status(err.statusCode).json({ detail: err.message, error_code: err.code });
          return;
        }
        res.status(500).json({ detail: err instanceof Error ? err.message : 'Sample execution failed.' });
      }
    });

    app.get('/api/test-suite/run', async (req, res) => {
      try {
        const useGemini = req.query.use_gemini === 'true';
        const report = await runTestSuiteServer(useGemini);
        res.json(report);
      } catch (err) {
        res.status(500).json({ detail: err instanceof Error ? err.message : 'Test suite failed.' });
      }
    });

    // Multer / Express API error handler so upload size errors return clean JSON
    app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (err instanceof multer.MulterError) {
        const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
        res.status(status).json({ detail: err.message, error_code: err.code });
        return;
      }
      res.status(500).json({
        detail: err instanceof Error ? err.message : 'Internal server error',
      });
    });
  }

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `LedgerParse server listening on http://0.0.0.0:${PORT} (mode: ${
        EXTERNAL_FASTAPI_URL ? `external-fastapi -> ${EXTERNAL_FASTAPI_URL}` : 'ai-studio-native'
      })`
    );
  });

  const shutdown = () => {
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start LedgerParse server:', err);
  process.exit(1);
});
