import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { RuleOutcomeBadge, ValidationBadge } from '../components/ValidationBadge';
import {
  downloadCsvExport,
  extractInvoiceDocument,
  fetchSamplePreview,
  fetchSamples,
  revalidateInvoice,
  runSampleInvoice,
} from '../services/api';
import type {
  ExtractedInvoice,
  LedgerRecord,
  SampleManifestItem,
  ValidationReport,
} from '../types/invoice';

interface WorkbenchPageProps {
  onSaveToLedger: (record: LedgerRecord) => void;
  externalLoadRecord?: LedgerRecord | null;
  externalSampleId?: string | null;
  onClearExternalLoad?: () => void;
}

const ALLOWED_EXTS = ['.pdf', '.jpg', '.jpeg', '.png', '.txt'];
const MAX_BYTES = 10 * 1024 * 1024;

export const WorkbenchPage: React.FC<WorkbenchPageProps> = ({
  onSaveToLedger,
  externalLoadRecord,
  externalSampleId,
  onClearExternalLoad,
}) => {
  const [inputMode, setInputMode] = useState<'file' | 'paste'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [sampleImageUrl, setSampleImageUrl] = useState<string | null>(null);
  const [samplePdfUrl, setSamplePdfUrl] = useState<string | null>(null);
  const [pastedText, setPastedText] = useState<string>('');
  const [isDragging, setIsDragging] = useState(false);

  const [samples, setSamples] = useState<SampleManifestItem[]>([]);
  const [selectedSampleId, setSelectedSampleId] = useState<string>('TEST-04');
  const [activeDocView, setActiveDocView] = useState<'document' | 'ocr'>('document');

  const [isExtracting, setIsExtracting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [ocrText, setOcrText] = useState<string>('');
  const [invoice, setInvoice] = useState<ExtractedInvoice | null>(null);
  const [validation, setValidation] = useState<ValidationReport | null>(null);
  const [hasUnsavedEdits, setHasUnsavedEdits] = useState(false);
  const [isReviewed, setIsReviewed] = useState(false);
  const [processingMs, setProcessingMs] = useState<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetchSamples()
      .then((m) => setSamples(m.samples))
      .catch(() => {
        // Handled cleanly if backend is starting up
      });
  }, []);

  useEffect(() => {
    return () => {
      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
    };
  }, [previewObjectUrl]);

  // Load record pushed from Batch Ledger
  useEffect(() => {
    if (externalLoadRecord) {
      setInvoice(structuredClone(externalLoadRecord.invoice));
      setValidation(structuredClone(externalLoadRecord.validation));
      setOcrText(externalLoadRecord.invoice.raw_text || '');
      setIsReviewed(externalLoadRecord.reviewed);
      setHasUnsavedEdits(false);
      setSampleImageUrl(null);
      setSelectedFile(null);
      setErrorMsg(null);
      setNoticeMsg(`Loaded '${externalLoadRecord.filename}' from Batch Ledger.`);
      onClearExternalLoad?.();
    }
  }, [externalLoadRecord, onClearExternalLoad]);

  // Load sample pushed from Test Suite
  useEffect(() => {
    if (externalSampleId) {
      setSelectedSampleId(externalSampleId);
      handleRunSample(externalSampleId, false);
      onClearExternalLoad?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSampleId]);

  const validateFileClient = (file: File): string | null => {
    const name = file.name.toLowerCase();
    const dotIdx = name.lastIndexOf('.');
    const ext = dotIdx >= 0 ? name.slice(dotIdx) : '';
    if (!ALLOWED_EXTS.includes(ext)) {
      return `Unsupported file type '${ext || 'unknown'}'. Allowed formats: PDF, JPG, JPEG, PNG, TXT.`;
    }
    if (file.size === 0) {
      return `File '${file.name}' is empty (0 bytes).`;
    }
    if (file.size > MAX_BYTES) {
      return `File '${file.name}' exceeds the 10.0 MB upload limit.`;
    }
    return null;
  };

  const handleFileChosen = (file: File) => {
    const err = validateFileClient(file);
    if (err) {
      setErrorMsg(err);
      return;
    }
    setErrorMsg(null);
    setNoticeMsg(null);
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
    }
    setSelectedFile(file);
    setSampleImageUrl(null);
    setSamplePdfUrl(null);
    setPreviewObjectUrl(URL.createObjectURL(file));
    setInputMode('file');

    if (file.name.toLowerCase().endsWith('.txt')) {
      file.text().then((txt) => setOcrText(txt));
    }
  };

  const handleClearUpload = () => {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
    }
    setSelectedFile(null);
    setPreviewObjectUrl(null);
    setSampleImageUrl(null);
    setSamplePdfUrl(null);
    setPastedText('');
    setOcrText('');
    setInvoice(null);
    setValidation(null);
    setErrorMsg(null);
    setNoticeMsg(null);
    setHasUnsavedEdits(false);
    setIsReviewed(false);
    setUploadProgress(0);
    setProcessingMs(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleExtract = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);

    if (inputMode === 'file' && !selectedFile) {
      setErrorMsg('Select a PDF, JPG, JPEG, PNG, or TXT invoice file first.');
      return;
    }
    if (inputMode === 'paste' && !pastedText.trim()) {
      setErrorMsg('Paste invoice or receipt text before running extraction.');
      return;
    }

    setIsExtracting(true);
    setUploadProgress(25);
    const timer = window.setInterval(() => {
      setUploadProgress((prev) => (prev < 85 ? prev + 12 : prev));
    }, 350);

    try {
      const res = await extractInvoiceDocument(
        inputMode === 'file' ? { file: selectedFile } : { pastedText }
      );
      setUploadProgress(100);
      setInvoice(res.invoice);
      setValidation(res.validation);
      setOcrText(res.ocr_text);
      setProcessingMs(res.processing_time_ms);
      setHasUnsavedEdits(false);
      setIsReviewed(false);
      setNoticeMsg(
        `Extracted via ${res.invoice.source_info?.extraction_method || 'text'} and validated in ${res.processing_time_ms} ms.`
      );
    } catch (err) {
      setUploadProgress(0);
      setErrorMsg(err instanceof Error ? err.message : 'Extraction failed.');
    } finally {
      window.clearInterval(timer);
      setIsExtracting(false);
    }
  };

  const handleRunSample = async (sampleId: string, useGemini: boolean) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    setIsExtracting(true);
    setUploadProgress(35);

    try {
      const [preview, result] = await Promise.all([
        fetchSamplePreview(sampleId),
        runSampleInvoice(sampleId, useGemini),
      ]);
      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
        setPreviewObjectUrl(null);
      }
      setSelectedFile(null);
      setSampleImageUrl(preview.image_data_url);
      setSamplePdfUrl(preview.pdf_data_url || null);
      setOcrText(result.ocr_text);
      setInvoice(result.invoice);
      setValidation(result.validation);
      setProcessingMs(result.processing_time_ms);
      setHasUnsavedEdits(false);
      setIsReviewed(false);
      setUploadProgress(100);
      setActiveDocView(preview.image_data_url || preview.pdf_data_url ? 'document' : 'ocr');
      setNoticeMsg(
        useGemini
          ? `Loaded ${sampleId} and extracted live with Gemini AI (${result.processing_time_ms} ms).`
          : `Loaded ${sampleId} (${preview.filename}) and executed Pydantic V2 + Decimal validation (${result.processing_time_ms} ms).`
      );
    } catch (err) {
      setUploadProgress(0);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to run sample invoice.');
    } finally {
      setIsExtracting(false);
    }
  };

  const updateScalarField = (field: keyof ExtractedInvoice, value: string) => {
    if (!invoice) return;
    setInvoice({
      ...invoice,
      [field]: value === '' ? null : value,
    });
    setHasUnsavedEdits(true);
    setIsReviewed(false);
  };

  const updateLineItem = (
    idx: number,
    field: 'description' | 'quantity' | 'unit_price' | 'line_total',
    value: string
  ) => {
    if (!invoice) return;
    const nextItems = invoice.line_items.map((item, i) =>
      i === idx ? { ...item, [field]: value } : item
    );
    setInvoice({ ...invoice, line_items: nextItems });
    setHasUnsavedEdits(true);
    setIsReviewed(false);
  };

  const addLineItem = () => {
    if (!invoice) return;
    setInvoice({
      ...invoice,
      line_items: [
        ...invoice.line_items,
        { description: 'New Line Item', quantity: '1', unit_price: '0.00', line_total: '0.00' },
      ],
    });
    setHasUnsavedEdits(true);
    setIsReviewed(false);
  };

  const removeLineItem = (idx: number) => {
    if (!invoice) return;
    setInvoice({
      ...invoice,
      line_items: invoice.line_items.filter((_, i) => i !== idx),
    });
    setHasUnsavedEdits(true);
    setIsReviewed(false);
  };

  const handleRevalidate = async (): Promise<ValidationReport | null> => {
    if (!invoice) return null;
    setErrorMsg(null);
    setIsRevalidating(true);
    try {
      const report = await revalidateInvoice(invoice);
      setValidation(report);
      setNoticeMsg(`Revalidation completed: status is ${report.status}.`);
      return report;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Revalidation failed.');
      return null;
    } finally {
      setIsRevalidating(false);
    }
  };

  const handleSaveChanges = async () => {
    if (!invoice) return;
    const updatedReport = await handleRevalidate();
    const reportToSave = updatedReport || validation;
    if (!reportToSave) return;

    const record: LedgerRecord = {
      id: `${invoice.invoice_number || 'INV'}-${Date.now()}`,
      filename:
        selectedFile?.name ||
        invoice.source_info?.filename ||
        (inputMode === 'paste' ? 'pasted-invoice.txt' : 'invoice-record'),
      invoice: structuredClone(invoice),
      validation: structuredClone(reportToSave),
      reviewed: true,
      savedAt: new Date().toISOString(),
    };
    onSaveToLedger(record);
    setHasUnsavedEdits(false);
    setIsReviewed(true);
    setNoticeMsg('Changes saved, revalidated, and marked Reviewed in Batch Ledger.');
  };

  const handleExportCurrentCsv = async () => {
    if (!invoice || !validation) return;
    setErrorMsg(null);
    setIsExporting(true);
    try {
      await downloadCsvExport(
        [
          {
            id: 'current-workbench',
            filename: invoice.source_info?.filename || 'workbench-invoice',
            invoice,
            validation,
            reviewed: isReviewed,
            savedAt: new Date().toISOString(),
          },
        ],
        true
      );
      setNoticeMsg('CSV export downloaded.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const sourceExt = selectedFile?.name.toLowerCase().split('.').pop() || invoice?.source_info?.file_type;

  return (
    <div className="space-y-6">
      {/* Top Upload & Sample Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900">
              Invoice Extraction Workbench
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Upload PDF, JPG, JPEG, PNG, or pasted invoice text for Gemini AI extraction, Pydantic V2 validation, and Decimal arithmetic auditing.
            </p>
          </div>

          {/* Segmented Input Mode Switch */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start lg:self-auto">
            <button
              type="button"
              onClick={() => setInputMode('file')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inputMode === 'file'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Upload Document
            </button>
            <button
              type="button"
              onClick={() => setInputMode('paste')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inputMode === 'paste'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Paste Invoice Text
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-5">
          {/* Left: Dropzone or Textarea */}
          <div className="lg:col-span-7 space-y-3">
            {inputMode === 'file' ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped) handleFileChosen(dropped);
                }}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors ${
                  isDragging
                    ? 'border-blue-600 bg-blue-50/60'
                    : 'border-slate-300 hover:border-slate-400 bg-slate-50/70'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileChosen(f);
                  }}
                />
                <Upload className="w-7 h-7 text-slate-500 mx-auto mb-2" aria-hidden="true" />
                {selectedFile ? (
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{selectedFile.name}</p>
                    <p className="text-xs text-slate-500 mt-1">
                      {(selectedFile.size / 1024).toFixed(1)} KB · Ready for extraction
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-sm font-medium text-slate-800">
                      Drag & drop an invoice or click to browse
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Supports PDF (text & scanned), JPG, JPEG, PNG, TXT · Max 10 MB
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <label htmlFor="paste-invoice-input" className="sr-only">
                  Paste invoice text
                </label>
                <textarea
                  id="paste-invoice-input"
                  rows={6}
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                  placeholder="Paste raw invoice or receipt text here (e.g., APEX OFFICE SUPPLY CO. Purchase Invoice: AOS-44021...)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
            )}

            {/* Progress Bar */}
            {(isExtracting || uploadProgress > 0) && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>{isExtracting ? 'Processing document & extracting fields...' : 'Extraction complete'}</span>
                  <span className="font-mono">{uploadProgress}%</span>
                </div>
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-700 transition-all duration-200"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleExtract}
                disabled={isExtracting}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isExtracting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{isExtracting ? 'Extracting...' : 'Extract Data'}</span>
              </button>

              <button
                type="button"
                onClick={handleClearUpload}
                disabled={isExtracting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear Upload</span>
              </button>
            </div>
          </div>

          {/* Right: 15 Reproducible Sample Loader */}
          <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 mb-1">
                <FolderOpen className="w-4 h-4 text-slate-600" aria-hidden="true" />
                <span>Load Sample Invoice Fixture (15 Cases)</span>
              </div>
              <p className="text-xs text-slate-600 mb-3">
                Inspect any of the 15 reproducible sample invoices (6 Valid, 4 Warning, 5 Error) including scanned PNG OCR and Apex Office Supply.
              </p>

              <label htmlFor="sample-select" className="sr-only">
                Choose sample invoice
              </label>
              <select
                id="sample-select"
                value={selectedSampleId}
                onChange={(e) => setSelectedSampleId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              >
                {samples.map((s) => (
                  <option key={s.test_id} value={s.test_id}>
                    {s.test_id} ({s.expected_status}) — {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isExtracting || samples.length === 0}
                onClick={() => handleRunSample(selectedSampleId, false)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <span>Load & Validate Sample</span>
              </button>
              <button
                type="button"
                disabled={isExtracting || samples.length === 0}
                onClick={() => handleRunSample(selectedSampleId, true)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <span>Run Live Gemini AI</span>
              </button>
            </div>
          </div>
        </div>

        {/* Status / Error Alerts */}
        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
        {noticeMsg && !errorMsg && (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" aria-hidden="true" />
            <span>{noticeMsg}</span>
          </div>
        )}
      </section>

      {/* Side-by-Side Original Preview & Extracted Validation Panel */}
      {invoice && validation ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* LEFT PANE: Original Document Preview */}
          <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Original Document
                </h2>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                  <span>{invoice.source_info?.filename || selectedFile?.name || 'Document'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="uppercase">{sourceExt || 'text'}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {invoice.source_info?.ocr_used ? 'Tesseract OCR' : invoice.source_info?.extraction_method || 'Text'}
                  </span>
                </div>
              </div>

              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setActiveDocView('document')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                    activeDocView === 'document'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Preview
                </button>
                <button
                  type="button"
                  onClick={() => setActiveDocView('ocr')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                    activeDocView === 'ocr'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Extracted Text
                </button>
              </div>
            </div>

            <div className="p-5 bg-slate-50 min-h-[480px] max-h-[820px] overflow-auto">
              {activeDocView === 'document' && sampleImageUrl ? (
                <img
                  src={sampleImageUrl}
                  alt="Scanned invoice preview"
                  referrerPolicy="no-referrer"
                  className="w-full rounded border border-slate-200 bg-white"
                />
              ) : activeDocView === 'document' &&
                previewObjectUrl &&
                selectedFile &&
                ['jpg', 'jpeg', 'png'].includes(sourceExt || '') ? (
                <img
                  src={previewObjectUrl}
                  alt={selectedFile.name}
                  referrerPolicy="no-referrer"
                  className="w-full rounded border border-slate-200 bg-white"
                />
              ) : activeDocView === 'document' && samplePdfUrl ? (
                <iframe
                  src={samplePdfUrl}
                  title="Sample PDF Preview"
                  className="w-full h-[640px] rounded border border-slate-200 bg-white"
                />
              ) : activeDocView === 'document' &&
                previewObjectUrl &&
                sourceExt === 'pdf' ? (
                <iframe
                  src={previewObjectUrl}
                  title="Uploaded PDF Preview"
                  className="w-full h-[640px] rounded border border-slate-200 bg-white"
                />
              ) : (
                <pre className="whitespace-pre-wrap text-xs font-mono leading-relaxed text-slate-800 bg-white border border-slate-200 rounded-lg p-4">
                  {ocrText || invoice.raw_text || 'No raw text available.'}
                </pre>
              )}
            </div>
          </section>

          {/* RIGHT PANE: Validation Summary, Calculation Breakdown & Editable Fields */}
          <section className="xl:col-span-7 space-y-6">
            {/* Validation Banner & Actions */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div className="flex flex-wrap items-center gap-3">
                  <ValidationBadge status={validation.status} />
                  <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
                    <span>
                      Confidence:{' '}
                      <strong className="font-mono text-slate-900">
                        {(invoice.confidence_score * 100).toFixed(0)}%
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Errors: <strong className="font-mono text-red-700">{validation.error_count}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Warnings: <strong className="font-mono text-amber-700">{validation.warning_count}</strong>
                    </span>
                    {processingMs !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{processingMs} ms</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRevalidate}
                    disabled={isRevalidating}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRevalidating ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Revalidate</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveChanges}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isReviewed && !hasUnsavedEdits ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{isReviewed && !hasUnsavedEdits ? 'Saved & Reviewed' : 'Save Changes'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCurrentCsv}
                    disabled={isExporting}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>CSV Export</span>
                  </button>
                </div>
              </div>

              {hasUnsavedEdits && (
                <div className="mt-3 flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>You have edited fields. Click Revalidate or Save Changes to recompute accounting rules.</span>
                </div>
              )}

              {/* Mathematical Calculation Breakdown KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-b border-slate-200">
                <div>
                  <div className="text-xs text-slate-500">Calculated Subtotal</div>
                  <div className="text-base font-semibold font-mono text-slate-900 mt-0.5">
                    {validation.calculated_subtotal ?? '—'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Printed Subtotal</div>
                  <div
                    className={`text-base font-semibold font-mono mt-0.5 ${
                      validation.subtotal_difference && Number(validation.subtotal_difference) > Number(validation.tolerance)
                        ? 'text-red-700'
                        : 'text-slate-900'
                    }`}
                  >
                    {validation.printed_subtotal ?? '—'}
                    {validation.subtotal_difference && Number(validation.subtotal_difference) > Number(validation.tolerance) && (
                      <span className="block text-xs font-normal text-red-600">
                        Diff: {validation.subtotal_difference}
                      </span>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Expected Total</div>
                  <div className="text-base font-semibold font-mono text-slate-900 mt-0.5">
                    {validation.expected_total ?? '—'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Printed Total</div>
                  <div
                    className={`text-base font-semibold font-mono mt-0.5 ${
                      validation.total_difference && Number(validation.total_difference) > Number(validation.tolerance)
                        ? 'text-red-700'
                        : 'text-slate-900'
                    }`}
                  >
                    {validation.printed_total ?? '—'}
                    {validation.total_difference && Number(validation.total_difference) > Number(validation.tolerance) && (
                      <span className="block text-xs font-normal text-red-600">
                        Diff: {validation.total_difference}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Highlighted Validation Issues */}
              <div className="pt-4">
                <h3 className="text-xs font-semibold text-slate-700 mb-2">
                  Detected Validation Issues ({validation.issues.length})
                </h3>
                {validation.issues.length === 0 ? (
                  <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
                    All schema, date, completeness, and Decimal arithmetic rules passed within ±{validation.tolerance}.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {validation.issues.map((issue, i) => (
                      <li
                        key={`${issue.code}-${i}`}
                        className={`rounded-md border px-3 py-2 text-xs ${
                          issue.severity === 'ERROR'
                            ? 'border-red-200 bg-red-50 text-red-900'
                            : 'border-amber-200 bg-amber-50 text-amber-900'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span>
                            {issue.severity}: {issue.rule}
                          </span>
                          {issue.field && <span className="font-mono text-[11px]">{issue.field}</span>}
                        </div>
                        <p className="mt-0.5">{issue.message}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Independent Rule Check Table */}
              <div className="pt-4">
                <h3 className="text-xs font-semibold text-slate-700 mb-2">
                  Independent Rule Verification Breakdown
                </h3>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 font-medium">Rule</th>
                        <th className="py-2 px-3 font-medium text-right">Calculated</th>
                        <th className="py-2 px-3 font-medium text-right">Printed</th>
                        <th className="py-2 px-3 font-medium text-right">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {validation.rule_checks.map((rc, idx) => (
                        <tr key={idx} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3">
                            <div className="font-medium text-slate-900">{rc.rule}</div>
                            <div className="text-[11px] text-slate-500">{rc.detail}</div>
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-800">
                            {rc.calculated_value ?? '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-800">
                            {rc.printed_value ?? '—'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <RuleOutcomeBadge outcome={rc.result} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Editable Extracted Invoice Fields */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Extracted Invoice Fields (Editable)
                </h3>
                <span className="text-xs text-slate-500">
                  Edit values and click Revalidate to verify
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {(
                  [
                    ['vendor_name', 'Vendor Name', 'text'],
                    ['vendor_address', 'Vendor Address', 'text'],
                    ['invoice_number', 'Invoice Number', 'text'],
                    ['invoice_date', 'Invoice Date (YYYY-MM-DD)', 'text'],
                    ['due_date', 'Due Date (YYYY-MM-DD)', 'text'],
                    ['currency', 'Currency (ISO 3-letter)', 'text'],
                    ['purchase_order_number', 'PO Number', 'text'],
                    ['subtotal', 'Printed Subtotal', 'mono'],
                    ['discount', 'Discount', 'mono'],
                    ['tax', 'Printed Tax', 'mono'],
                    ['tax_rate', 'Tax Rate (%)', 'mono'],
                    ['shipping', 'Shipping', 'mono'],
                    ['total', 'Printed Total', 'mono'],
                    ['amount_paid', 'Amount Paid', 'mono'],
                    ['balance_due', 'Balance Due', 'mono'],
                  ] as const
                ).map(([key, label, kind]) => (
                  <div key={key}>
                    <label
                      htmlFor={`field-${key}`}
                      className="block text-[11px] font-medium text-slate-600 mb-1"
                    >
                      {label}
                    </label>
                    <input
                      id={`field-${key}`}
                      type="text"
                      value={(invoice[key] as string | null) ?? ''}
                      placeholder="null"
                      onChange={(e) => updateScalarField(key, e.target.value)}
                      className={`w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-300 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 ${
                        kind === 'mono' ? 'font-mono' : ''
                      }`}
                    />
                  </div>
                ))}
              </div>

              {/* Editable Line Items Table */}
              <div className="pt-2">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold text-slate-700">
                    Line Items ({invoice.line_items.length})
                  </h4>
                  <button
                    type="button"
                    onClick={addLineItem}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add Line Item</span>
                  </button>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-2.5 font-medium">Description</th>
                        <th className="py-2 px-2.5 font-medium text-right w-20">Qty</th>
                        <th className="py-2 px-2.5 font-medium text-right w-28">Unit Price</th>
                        <th className="py-2 px-2.5 font-medium text-right w-28">Printed Line Total</th>
                        <th className="py-2 px-2.5 font-medium text-right w-28">Calc (Qty×Price)</th>
                        <th className="py-2 px-2 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {invoice.line_items.map((item, idx) => {
                        const check = validation.line_item_checks[idx];
                        const mismatch = check && !check.passed;
                        return (
                          <tr key={idx} className={mismatch ? 'bg-red-50/50' : ''}>
                            <td className="py-1.5 px-2">
                              <input
                                type="text"
                                aria-label={`Line item ${idx + 1} description`}
                                value={item.description}
                                onChange={(e) => updateLineItem(idx, 'description', e.target.value)}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                              />
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="text"
                                aria-label={`Line item ${idx + 1} quantity`}
                                value={String(item.quantity)}
                                onChange={(e) => updateLineItem(idx, 'quantity', e.target.value)}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-right"
                              />
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="text"
                                aria-label={`Line item ${idx + 1} unit price`}
                                value={String(item.unit_price)}
                                onChange={(e) => updateLineItem(idx, 'unit_price', e.target.value)}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-right"
                              />
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="text"
                                aria-label={`Line item ${idx + 1} line total`}
                                value={String(item.line_total)}
                                onChange={(e) => updateLineItem(idx, 'line_total', e.target.value)}
                                className={`w-full rounded border px-2 py-1 text-xs font-mono text-right ${
                                  mismatch
                                    ? 'border-red-400 bg-red-50 text-red-800'
                                    : 'border-slate-300 bg-white'
                                }`}
                              />
                            </td>
                            <td className="py-1.5 px-2.5 text-right font-mono text-slate-700">
                              {check ? check.calculated_line_total : '—'}
                            </td>
                            <td className="py-1.5 px-2 text-center">
                              <button
                                type="button"
                                aria-label={`Remove line item ${idx + 1}`}
                                onClick={() => removeLineItem(idx)}
                                className="text-slate-400 hover:text-red-600 cursor-pointer p-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      {invoice.line_items.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-4 text-center text-xs text-slate-500">
                            No line items extracted. Click Add Line Item to enter rows manually.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>
        </div>
      ) : (
        <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <FileText className="w-10 h-10 text-slate-400 mx-auto mb-3" aria-hidden="true" />
          <h2 className="font-display text-base font-semibold text-slate-900">
            No Invoice Loaded Yet
          </h2>
          <p className="text-sm text-slate-600 max-w-lg mx-auto mt-1">
            Upload a PDF, JPG, PNG, or TXT invoice above, paste raw receipt text, or select one of the 15 reproducible sample invoices (such as TEST-04 Apex Office Supply) to inspect side-by-side extraction and validation.
          </p>
        </section>
      )}
    </div>
  );
};
