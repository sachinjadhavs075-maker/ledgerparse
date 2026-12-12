import type {
  BatchResponse,
  ExtractedInvoice,
  ExtractionAndValidationResponse,
  HealthResponse,
  LedgerRecord,
  SampleManifest,
  SamplePreviewResponse,
  TestSuiteReport,
  ValidationReport,
} from '../types/invoice';

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data?.detail === 'string') {
      return data.detail;
    }
    if (typeof data?.error === 'string') {
      return data.error;
    }
    if (typeof data?.message === 'string') {
      return data.message;
    }
    return JSON.stringify(data);
  } catch {
    return `HTTP ${response.status}: ${response.statusText || 'Request failed'}`;
  }
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function extractInvoiceDocument(params: {
  file?: File | null;
  pastedText?: string;
}): Promise<ExtractionAndValidationResponse> {
  const formData = new FormData();
  if (params.file) {
    formData.append('file', params.file);
  } else if (params.pastedText) {
    formData.append('pasted_text', params.pastedText);
  }

  const res = await fetch('/api/extract', {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function revalidateInvoice(
  invoice: ExtractedInvoice,
  tolerance = '0.01'
): Promise<ValidationReport> {
  const res = await fetch('/api/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ invoice, tolerance }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function processBatchFiles(files: File[]): Promise<BatchResponse> {
  const formData = new FormData();
  for (const file of files) {
    formData.append('files', file);
  }
  const res = await fetch('/api/batch', {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function fetchSamples(): Promise<SampleManifest> {
  const res = await fetch('/api/samples');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function fetchSamplePreview(testId: string): Promise<SamplePreviewResponse> {
  const res = await fetch(`/api/samples/${encodeURIComponent(testId)}/preview`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function runSampleInvoice(
  testId: string,
  useGemini = false
): Promise<ExtractionAndValidationResponse> {
  const res = await fetch(
    `/api/samples/${encodeURIComponent(testId)}/run?use_gemini=${useGemini ? 'true' : 'false'}`,
    { method: 'POST' }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function runAutomatedTestSuite(useGemini = false): Promise<TestSuiteReport> {
  const res = await fetch(`/api/test-suite/run?use_gemini=${useGemini ? 'true' : 'false'}`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function downloadCsvExport(
  records: LedgerRecord[],
  includeUnreviewed = false
): Promise<void> {
  const payload = records.map((rec) => ({
    vendor_name: rec.invoice.vendor_name,
    invoice_number: rec.invoice.invoice_number,
    invoice_date: rec.invoice.invoice_date,
    currency: rec.invoice.currency,
    subtotal: rec.invoice.subtotal,
    calculated_subtotal: rec.validation.calculated_subtotal,
    tax: rec.invoice.tax,
    total: rec.invoice.total,
    validation_status: rec.validation.status,
    reviewed: rec.reviewed,
    mismatch_details: rec.validation.issues.map((i) => i.message).join(' | '),
  }));

  const res = await fetch('/api/export-csv', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ records: payload, include_unreviewed: includeUnreviewed }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ledgerparse_export_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
