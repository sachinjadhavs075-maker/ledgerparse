import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  ExternalLink,
  Files,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { ValidationBadge } from '../components/ValidationBadge';
import { downloadCsvExport, processBatchFiles } from '../services/api';
import type { LedgerRecord, ValidationStatus } from '../types/invoice';

interface BatchLedgerPageProps {
  records: LedgerRecord[];
  onAddBatchRecords: (items: LedgerRecord[]) => void;
  onToggleReviewed: (id: string) => void;
  onDeleteRecord: (id: string) => void;
  onOpenInWorkbench: (record: LedgerRecord) => void;
}

export const BatchLedgerPage: React.FC<BatchLedgerPageProps> = ({
  records,
  onAddBatchRecords,
  onToggleReviewed,
  onDeleteRecord,
  onOpenInWorkbench,
}) => {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [filterStatus, setFilterStatus] = useState<'ALL' | ValidationStatus>('ALL');
  const [includeUnreviewedExport, setIncludeUnreviewedExport] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList) return;
    const arr = Array.from(fileList);
    if (arr.length > 25) {
      setErrorMsg('Maximum 25 files can be processed in a single batch.');
      return;
    }
    setErrorMsg(null);
    setSelectedFiles(arr);
  };

  const handleRunBatch = async () => {
    if (selectedFiles.length === 0) {
      setErrorMsg('Select two or more invoice files (PDF, JPG, JPEG, PNG, TXT) to process.');
      return;
    }
    setIsProcessing(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await processBatchFiles(selectedFiles);
      const newRecords: LedgerRecord[] = res.items.map((item) => ({
        id: item.id,
        filename: item.filename,
        invoice: item.invoice ?? {
          vendor_name: null,
          vendor_address: null,
          invoice_number: null,
          invoice_date: null,
          due_date: null,
          currency: null,
          purchase_order_number: null,
          subtotal: null,
          discount: null,
          tax: null,
          tax_rate: null,
          shipping: null,
          total: null,
          amount_paid: null,
          balance_due: null,
          line_items: [],
          confidence_score: 0,
          missing_fields: [],
          extraction_warnings: item.extraction_error ? [item.extraction_error] : [],
          raw_text: '',
        },
        validation: item.validation ?? {
          status: 'ERROR',
          schema_valid: false,
          schema_errors: item.extraction_error ? [item.extraction_error] : [],
          tolerance: '0.01',
          currency_precision: 2,
          calculated_subtotal: null,
          printed_subtotal: null,
          subtotal_difference: null,
          calculated_tax: null,
          printed_tax: null,
          expected_total: null,
          printed_total: null,
          total_difference: null,
          line_item_checks: [],
          rule_checks: [],
          issues: item.extraction_error
            ? [
                {
                  code: 'BATCH_EXTRACTION_FAILED',
                  rule: 'Document Extraction',
                  severity: 'ERROR',
                  message: item.extraction_error,
                },
              ]
            : [],
          error_count: 1,
          warning_count: 0,
        },
        reviewed: false,
        savedAt: new Date().toISOString(),
        extraction_error: item.extraction_error,
      }));
      onAddBatchRecords(newRecords);
      setSelectedFiles([]);
      if (inputRef.current) inputRef.current.value = '';
      setNoticeMsg(
        `Batch complete: ${res.processed_count} extracted & validated, ${res.failed_count} failed.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Batch processing failed.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleExportCsv = async () => {
    const eligible = records.filter(
      (r) => !r.extraction_error && (includeUnreviewedExport || r.reviewed)
    );
    if (eligible.length === 0) {
      setErrorMsg(
        includeUnreviewedExport
          ? 'No valid extracted records available to export.'
          : 'No reviewed records yet. Mark records Reviewed or save edits from Workbench first.'
      );
      return;
    }
    setErrorMsg(null);
    setIsExporting(true);
    try {
      await downloadCsvExport(eligible, includeUnreviewedExport);
      setNoticeMsg(`Exported ${eligible.length} record(s) to CSV.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const filtered = records.filter(
    (r) => filterStatus === 'ALL' || r.validation.status === filterStatus
  );

  const validCount = records.filter((r) => r.validation.status === 'VALID').length;
  const warnCount = records.filter((r) => r.validation.status === 'WARNING').length;
  const errCount = records.filter((r) => r.validation.status === 'ERROR').length;
  const reviewedCount = records.filter((r) => r.reviewed && !r.extraction_error).length;

  return (
    <div className="space-y-6">
      {/* Multi-File Batch Upload Panel */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900">
              Batch Invoice Ledger
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Upload multiple invoices (PDF, JPG, PNG, TXT) to extract and validate individually, filter by accounting status, review discrepancies, and export reviewed records to CSV.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-700">
            {records.length} total · {reviewedCount} reviewed · {validCount} valid · {warnCount} warn · {errCount} error
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-5 items-center">
          <div className="lg:col-span-8">
            <div
              onClick={() => inputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
              className="border-2 border-dashed border-slate-300 hover:border-slate-400 bg-slate-50/70 rounded-lg p-5 text-center cursor-pointer transition-colors"
            >
              <input
                ref={inputRef}
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.txt"
                className="hidden"
                onChange={(e) => handleFilesSelected(e.target.files)}
              />
              <Files className="w-6 h-6 text-slate-500 mx-auto mb-1.5" aria-hidden="true" />
              {selectedFiles.length > 0 ? (
                <p className="text-xs font-semibold text-slate-900">
                  {selectedFiles.length} file(s) queued:{' '}
                  <span className="font-normal text-slate-600">
                    {selectedFiles.map((f) => f.name).join(', ')}
                  </span>
                </p>
              ) : (
                <p className="text-xs text-slate-700">
                  Click to select up to 25 invoices (PDF, JPG, JPEG, PNG, TXT) for batch processing
                </p>
              )}
            </div>
          </div>

          <div className="lg:col-span-4 flex flex-wrap items-center gap-2.5 lg:justify-end">
            <button
              type="button"
              onClick={handleRunBatch}
              disabled={isProcessing || selectedFiles.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
            >
              {isProcessing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isProcessing ? 'Processing Batch...' : 'Process Batch'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedFiles([]);
                if (inputRef.current) inputRef.current.value = '';
              }}
              disabled={isProcessing || selectedFiles.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <span>Clear Queue</span>
            </button>
          </div>
        </div>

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
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
            {noticeMsg}
          </div>
        )}
      </section>

      {/* Filter & Export Bar + Ledger Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['ALL', 'VALID', 'WARNING', 'ERROR'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilterStatus(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  filterStatus === st
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeUnreviewedExport}
                onChange={(e) => setIncludeUnreviewedExport(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span>Include unreviewed records in CSV</span>
            </label>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={isExporting || records.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export Ledger CSV</span>
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-600">
            No invoices in the ledger match the current filter. Upload a batch above or save an invoice from the Workbench.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Invoice #</th>
                  <th className="py-2.5 px-3 font-medium">Vendor</th>
                  <th className="py-2.5 px-3 font-medium">Date</th>
                  <th className="py-2.5 px-3 font-medium">Currency</th>
                  <th className="py-2.5 px-3 font-medium text-right">Total</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Issues</th>
                  <th className="py-2.5 px-3 font-medium">Review State</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((rec) => {
                  const issueCount = rec.validation.issues.length;
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">
                        {rec.invoice.invoice_number || '—'}
                        <div className="text-[11px] font-normal text-slate-500">{rec.filename}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-800">
                        {rec.invoice.vendor_name || (
                          <span className="text-slate-400 italic">Missing vendor</span>
                        )}
                        {rec.extraction_error && (
                          <div className="text-[11px] text-red-700 mt-0.5">{rec.extraction_error}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {rec.invoice.invoice_date || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700">
                        {rec.invoice.currency || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900">
                        {rec.invoice.total ?? '—'}
                      </td>
                      <td className="py-2.5 px-3">
                        <ValidationBadge status={rec.validation.status} size="sm" />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-800">
                        {issueCount}
                      </td>
                      <td className="py-2.5 px-3">
                        {rec.extraction_error ? (
                          <span className="text-xs font-medium text-red-700">Extraction Failed</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onToggleReviewed(rec.id)}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border cursor-pointer ${
                              rec.reviewed
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {rec.reviewed && <Check className="w-3 h-3" aria-hidden="true" />}
                            <span>{rec.reviewed ? 'Reviewed' : 'Mark Reviewed'}</span>
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {!rec.extraction_error && (
                            <button
                              type="button"
                              onClick={() => onOpenInWorkbench(rec)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                            >
                              <span>Edit</span>
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Remove ${rec.filename}`}
                            onClick={() => onDeleteRecord(rec.id)}
                            className="text-slate-400 hover:text-red-600 cursor-pointer p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
