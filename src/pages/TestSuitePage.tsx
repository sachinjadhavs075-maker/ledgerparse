import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Play,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { RuleOutcomeBadge, ValidationBadge } from '../components/ValidationBadge';
import { runAutomatedTestSuite } from '../services/api';
import type { TestSuiteReport } from '../types/invoice';

interface TestSuitePageProps {
  onOpenSampleInWorkbench: (testId: string) => void;
}

export const TestSuitePage: React.FC<TestSuitePageProps> = ({ onOpenSampleInWorkbench }) => {
  const [report, setReport] = useState<TestSuiteReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [geminiMode, setGeminiMode] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({ 'TEST-04': true });
  const [filterCat, setFilterCat] = useState<'ALL' | 'VALID' | 'WARNING' | 'ERROR'>('ALL');

  const executeSuite = async (useGemini: boolean) => {
    setLoading(true);
    setGeminiMode(useGemini);
    setErrorMsg(null);
    try {
      const res = await runAutomatedTestSuite(useGemini);
      setReport(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to execute test suite.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    executeSuite(false);
  }, []);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const filteredResults =
    report?.results.filter((r) => filterCat === 'ALL' || r.expected_status === filterCat) ?? [];

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900">
              Automated Verification Test Suite (15 Sample Invoices)
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Executes PyMuPDF PDF extraction, Tesseract OCR, Pydantic V2 schema validation, and independent Decimal accounting verification against 15 reproducible fixtures.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => executeSuite(false)}
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
            >
              {loading && !geminiMode ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Run Deterministic Suite</span>
            </button>
            <button
              type="button"
              onClick={() => executeSuite(true)}
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
            >
              {loading && geminiMode ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Run Live Gemini AI Suite</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        {report && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pt-5 mt-5 border-t border-slate-200">
            <div>
              <div className="text-xs text-slate-500">Total Tests</div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-0.5">
                {report.total_tests}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Expected Distribution</div>
              <div className="text-xs font-mono text-slate-800 mt-1.5">
                {report.expected_valid} VALID · {report.expected_warnings} WARN · {report.expected_errors} ERR
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Tests Passed</div>
              <div className="text-lg font-bold font-mono text-emerald-700 mt-0.5">
                {report.passed_count}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Tests Failed</div>
              <div
                className={`text-lg font-bold font-mono mt-0.5 ${
                  report.failed_count > 0 ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {report.failed_count}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Suite Mode</div>
              <div className="text-xs font-medium text-slate-800 mt-1.5">
                {geminiMode ? 'Live Gemini AI + Validator' : 'OCR/PDF + Pydantic + Validator'}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Execution Time</div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-0.5">
                {report.execution_time_ms.toFixed(1)} ms
              </div>
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* Filter Bar + Results Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['ALL', 'VALID', 'WARNING', 'ERROR'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setFilterCat(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  filterCat === cat
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat === 'ALL' ? `All (${report?.total_tests ?? 15})` : cat}
              </button>
            ))}
          </div>

          <p className="text-xs text-slate-500">
            Click any row to inspect Field-Level Extraction Accuracy vs Accounting Rule Validation
          </p>
        </div>

        {loading && !report ? (
          <div className="p-10 text-center text-sm text-slate-600">
            Running 15 backend test cases...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium w-8"></th>
                  <th className="py-2.5 px-3 font-medium">Test ID</th>
                  <th className="py-2.5 px-3 font-medium">Test Case & Fixture</th>
                  <th className="py-2.5 px-3 font-medium">Expected Status</th>
                  <th className="py-2.5 px-3 font-medium">Actual Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Extraction Match</th>
                  <th className="py-2.5 px-3 font-medium text-right">Test Outcome</th>
                  <th className="py-2.5 px-3 font-medium text-right">Time</th>
                  <th className="py-2.5 px-4 font-medium text-right">Workbench</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredResults.map((tc) => {
                  const isOpen = !!expandedIds[tc.test_id];
                  return (
                    <React.Fragment key={tc.test_id}>
                      <tr
                        onClick={() => toggleExpand(tc.test_id)}
                        className="hover:bg-slate-50/80 cursor-pointer"
                      >
                        <td className="py-3 px-4 text-slate-400">
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="w-4 h-4" aria-hidden="true" />
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {tc.test_id}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-slate-900">{tc.name}</div>
                          <div className="text-[11px] font-mono text-slate-500">{tc.source_file}</div>
                        </td>
                        <td className="py-3 px-3">
                          <ValidationBadge status={tc.expected_status} size="sm" />
                        </td>
                        <td className="py-3 px-3">
                          <ValidationBadge status={tc.actual_status} size="sm" />
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-800">
                          {tc.extraction_accuracy_pct.toFixed(1)}%
                        </td>
                        <td className="py-3 px-3 text-right">
                          {tc.passed ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 whitespace-nowrap">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>PASS</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-red-700 whitespace-nowrap">
                              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>FAIL</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-600 whitespace-nowrap">
                          {tc.execution_time_ms.toFixed(1)} ms
                        </td>
                        <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => onOpenSampleInWorkbench(tc.test_id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap cursor-pointer"
                          >
                            <span>Inspect</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="bg-slate-50/60">
                          <td colSpan={9} className="p-5 border-t border-slate-200">
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                              {/* Field Comparison Table */}
                              <div>
                                <h4 className="text-xs font-semibold text-slate-800 mb-2">
                                  Field-Level Extraction Comparison ({tc.extraction_accuracy_pct.toFixed(1)}% Match)
                                </h4>
                                <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                                  <table className="w-full text-left text-xs">
                                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                                      <tr>
                                        <th className="py-1.5 px-2.5 font-medium">Field</th>
                                        <th className="py-1.5 px-2.5 font-medium">Expected</th>
                                        <th className="py-1.5 px-2.5 font-medium">Actual</th>
                                        <th className="py-1.5 px-2.5 font-medium text-right">Extraction Result</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200">
                                      {tc.field_comparisons.map((fc) => (
                                        <tr key={fc.field}>
                                          <td className="py-1.5 px-2.5 font-mono text-slate-700">
                                            {fc.field}
                                          </td>
                                          <td className="py-1.5 px-2.5 font-mono text-slate-700">
                                            {fc.expected ?? 'null'}
                                          </td>
                                          <td className="py-1.5 px-2.5 font-mono text-slate-900">
                                            {fc.actual ?? 'null'}
                                          </td>
                                          <td className="py-1.5 px-2.5 text-right font-semibold">
                                            {fc.matched ? (
                                              <span className="text-emerald-700">MATCH</span>
                                            ) : (
                                              <span className="text-red-700">DIFF</span>
                                            )}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>

                              {/* Independent Accounting Validation Report */}
                              <div className="space-y-4">
                                <div>
                                  <h4 className="text-xs font-semibold text-slate-800 mb-2">
                                    Independent Accounting Validation Rules
                                  </h4>
                                  <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                                    <table className="w-full text-left text-xs">
                                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                                        <tr>
                                          <th className="py-1.5 px-2.5 font-medium">Rule</th>
                                          <th className="py-1.5 px-2.5 font-medium text-right">Calculated</th>
                                          <th className="py-1.5 px-2.5 font-medium text-right">Printed</th>
                                          <th className="py-1.5 px-2.5 font-medium text-right">Result</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-200">
                                        {tc.rule_checks.map((rc, idx) => (
                                          <tr key={idx}>
                                            <td className="py-1.5 px-2.5 font-medium text-slate-800">
                                              {rc.rule}
                                            </td>
                                            <td className="py-1.5 px-2.5 text-right font-mono text-slate-800">
                                              {rc.calculated_value ?? '—'}
                                            </td>
                                            <td className="py-1.5 px-2.5 text-right font-mono text-slate-800">
                                              {rc.printed_value ?? '—'}
                                            </td>
                                            <td className="py-1.5 px-2.5 text-right">
                                              <RuleOutcomeBadge outcome={rc.result} />
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>

                                <div>
                                  <h4 className="text-xs font-semibold text-slate-800 mb-1.5">
                                    Detailed Validation & Error Messages ({tc.error_messages.length})
                                  </h4>
                                  {tc.error_messages.length === 0 ? (
                                    <p className="text-xs text-emerald-700 bg-white border border-emerald-200 rounded-md px-3 py-2">
                                      No discrepancies or warnings detected.
                                    </p>
                                  ) : (
                                    <ul className="space-y-1.5">
                                      {tc.error_messages.map((msg, i) => (
                                        <li
                                          key={i}
                                          className="text-xs font-mono bg-white border border-slate-200 rounded-md px-3 py-2 text-slate-800"
                                        >
                                          {msg}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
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
