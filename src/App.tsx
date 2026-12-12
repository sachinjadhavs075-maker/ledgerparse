import React, { useCallback, useEffect, useState } from 'react';
import { Navbar, type NavTab } from './components/Navbar';
import { downloadCsvExport } from './services/api';
import type { LedgerRecord } from './types/invoice';
import { BackendDocsPage } from './pages/BackendDocsPage';
import { BatchLedgerPage } from './pages/BatchLedgerPage';
import { TestSuitePage } from './pages/TestSuitePage';
import { WorkbenchPage } from './pages/WorkbenchPage';

const STORAGE_KEY = 'ledgerparse_records_v1';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('workbench');
  const [ledgerRecords, setLedgerRecords] = useState<LedgerRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  const [workbenchLoadRecord, setWorkbenchLoadRecord] = useState<LedgerRecord | null>(null);
  const [workbenchSampleId, setWorkbenchSampleId] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ledgerRecords));
    } catch {
      // ignore storage quota errors
    }
  }, [ledgerRecords]);

  const handleSaveToLedger = useCallback((record: LedgerRecord) => {
    setLedgerRecords((prev) => {
      const existingIdx = prev.findIndex(
        (r) =>
          r.invoice.invoice_number &&
          record.invoice.invoice_number &&
          r.invoice.invoice_number === record.invoice.invoice_number &&
          r.filename === record.filename
      );
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = record;
        return copy;
      }
      return [record, ...prev];
    });
  }, []);

  const handleAddBatchRecords = useCallback((items: LedgerRecord[]) => {
    setLedgerRecords((prev) => [...items, ...prev]);
  }, []);

  const handleToggleReviewed = useCallback((id: string) => {
    setLedgerRecords((prev) =>
      prev.map((r) => (r.id === id ? { ...r, reviewed: !r.reviewed } : r))
    );
  }, []);

  const handleDeleteRecord = useCallback((id: string) => {
    setLedgerRecords((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const handleOpenInWorkbench = useCallback((record: LedgerRecord) => {
    setWorkbenchLoadRecord(record);
    setActiveTab('workbench');
  }, []);

  const handleOpenSampleInWorkbench = useCallback((testId: string) => {
    setWorkbenchSampleId(testId);
    setActiveTab('workbench');
  }, []);

  const handleClearExternalLoad = useCallback(() => {
    setWorkbenchLoadRecord(null);
    setWorkbenchSampleId(null);
  }, []);

  const reviewedRecords = ledgerRecords.filter((r) => r.reviewed && !r.extraction_error);

  const handleQuickExportCsv = async () => {
    if (reviewedRecords.length === 0) return;
    setGlobalError(null);
    try {
      await downloadCsvExport(reviewedRecords, false);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to export CSV.');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        reviewedCount={reviewedRecords.length}
        onQuickExportCsv={handleQuickExportCsv}
      />

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-6">
        {globalError && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800"
          >
            {globalError}
          </div>
        )}

        {activeTab === 'workbench' && (
          <WorkbenchPage
            onSaveToLedger={handleSaveToLedger}
            externalLoadRecord={workbenchLoadRecord}
            externalSampleId={workbenchSampleId}
            onClearExternalLoad={handleClearExternalLoad}
          />
        )}

        {activeTab === 'test-suite' && (
          <TestSuitePage onOpenSampleInWorkbench={handleOpenSampleInWorkbench} />
        )}

        {activeTab === 'batch-ledger' && (
          <BatchLedgerPage
            records={ledgerRecords}
            onAddBatchRecords={handleAddBatchRecords}
            onToggleReviewed={handleToggleReviewed}
            onDeleteRecord={handleDeleteRecord}
            onOpenInWorkbench={handleOpenInWorkbench}
          />
        )}

        {activeTab === 'backend-docs' && <BackendDocsPage />}
      </main>
    </div>
  );
}
