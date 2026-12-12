import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { fetchHealth } from '../services/api';
import type { HealthResponse } from '../types/invoice';

export const BackendDocsPage: React.FC = () => {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthErr, setHealthErr] = useState<string | null>(null);

  const loadHealth = () => {
    setHealthErr(null);
    fetchHealth()
      .then(setHealth)
      .catch((err) => setHealthErr(err instanceof Error ? err.message : 'Unavailable'));
  };

  useEffect(() => {
    loadHealth();
  }, []);

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Live Health Verification Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900">
              Backend Architecture & API Documentation
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Same-origin Express server runtime inside Google AI Studio with optional external Python FastAPI (PyMuPDF + Tesseract + Pydantic V2 + Pandas) deployment support.
            </p>
          </div>
          <button
            type="button"
            onClick={loadHealth}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Check /api/health</span>
          </button>
        </div>

        <div className="pt-4 text-xs">
          {health ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <div className="text-slate-500">Active API Runtime</div>
                <div className="font-mono font-semibold text-emerald-700 mt-0.5">
                  {health.status} ({health.service})
                </div>
              </div>
              <div>
                <div className="text-slate-500">Server GEMINI_API_KEY</div>
                <div
                  className={`font-mono font-semibold mt-0.5 ${
                    health.gemini_api_configured ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {health.gemini_api_configured ? 'Configured (server env)' : 'Not configured'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Document & OCR Engine</div>
                <div className="font-mono text-slate-900 mt-0.5">
                  {health.pdf_engine} · {health.ocr_engine}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Configured Model</div>
                <div className="font-mono text-slate-900 mt-0.5">{health.gemini_model}</div>
              </div>
            </div>
          ) : (
            <p className="text-red-700 font-mono">
              {healthErr || 'Checking backend health...'}
            </p>
          )}
        </div>
      </section>

      {/* Architecture Diagram */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="font-display text-base font-semibold text-slate-900">
          01. AI Studio Execution Architecture
        </h2>
        <p className="text-xs text-slate-600 leading-relaxed">
          All browser requests target relative <span className="font-mono">/api/*</span> endpoints on the same origin (port 3000). By default inside Google AI Studio Build, <span className="font-mono">server.ts</span> executes Gemini multimodal PDF/image/text extraction, Zod schema validation, <span className="font-mono">decimal.js</span> accounting checks, 15-fixture testing, and formula-safe CSV export directly on the server. When <span className="font-mono">FASTAPI_BACKEND_URL</span> is configured, <span className="font-mono">server.ts</span> proxies <span className="font-mono">/api/*</span> to the external Python FastAPI service.
        </p>
        <div className="overflow-x-auto border border-slate-200 rounded-lg bg-slate-50 p-4">
          <svg
            viewBox="0 0 960 190"
            className="w-full min-w-[760px] h-auto"
            role="img"
            aria-label="LedgerParse System Architecture Diagram"
          >
            <defs>
              <marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,0 L8,4 L0,8 Z" fill="#475569" />
              </marker>
            </defs>

            <rect x="16" y="45" width="150" height="86" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
            <text x="91" y="78" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0f172a">React + TS UI</text>
            <text x="91" y="98" textAnchor="middle" fontSize="10" fill="#475569">Same-Origin /api/*</text>
            <text x="91" y="114" textAnchor="middle" fontSize="10" fill="#475569">Workbench / Batch / Tests</text>

            <rect x="206" y="45" width="160" height="86" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
            <text x="286" y="78" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0f172a">Express Server (3000)</text>
            <text x="286" y="98" textAnchor="middle" fontSize="10" fill="#475569">Multer File Validation</text>
            <text x="286" y="114" textAnchor="middle" fontSize="10" fill="#475569">Optional FASTAPI Proxy</text>

            <rect x="406" y="45" width="160" height="86" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
            <text x="486" y="78" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0f172a">Server Gemini SDK</text>
            <text x="486" y="98" textAnchor="middle" fontSize="10" fill="#475569">PDF + Image + Text</text>
            <text x="486" y="114" textAnchor="middle" fontSize="10" fill="#475569">Preserves Printed Totals</text>

            <rect x="606" y="45" width="160" height="86" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
            <text x="686" y="78" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0f172a">Schema + Decimal</text>
            <text x="686" y="98" textAnchor="middle" fontSize="10" fill="#475569">Zod / Pydantic V2 Types</text>
            <text x="686" y="114" textAnchor="middle" fontSize="10" fill="#475569">Independent Math Audit</text>

            <rect x="806" y="45" width="138" height="86" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
            <text x="875" y="78" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0f172a">Sanitized CSV</text>
            <text x="875" y="98" textAnchor="middle" fontSize="10" fill="#475569">Formula-Safe Cells</text>
            <text x="875" y="114" textAnchor="middle" fontSize="10" fill="#475569">Reviewed Ledger</text>

            <line x1="166" y1="88" x2="202" y2="88" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />
            <line x1="366" y1="88" x2="402" y2="88" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />
            <line x1="566" y1="88" x2="602" y2="88" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />
            <line x1="766" y1="88" x2="802" y2="88" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />
          </svg>
        </div>
      </section>

      {/* Endpoints */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <h2 className="font-display text-base font-semibold text-slate-900">
          02. Implemented Server Endpoints
        </h2>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 font-medium">Method & Path</th>
                <th className="py-2 px-3 font-medium">Purpose</th>
                <th className="py-2 px-3 font-medium">Error Handling</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              <tr>
                <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">GET /api/health</td>
                <td className="py-2.5 px-3 text-slate-700">Reports active runtime mode, document/OCR engines, and whether server GEMINI_API_KEY is configured.</td>
                <td className="py-2.5 px-3 font-mono text-slate-600">200 OK</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">POST /api/extract</td>
                <td className="py-2.5 px-3 text-slate-700">Accepts multipart file (PDF, JPG, JPEG, PNG, TXT) or pasted_text; validates magic bytes, runs Gemini extraction, validates schema + Decimal rules.</td>
                <td className="py-2.5 px-3 font-mono text-slate-600">400 / 413 / 422 / 429 / 503</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">POST /api/validate</td>
                <td className="py-2.5 px-3 text-slate-700">Revalidates edited invoice JSON against strict schema and independent Decimal math rules.</td>
                <td className="py-2.5 px-3 font-mono text-slate-600">200 (ValidationReport)</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">POST /api/batch</td>
                <td className="py-2.5 px-3 text-slate-700">Processes up to 25 uploaded files individually, returning per-file extraction and validation outcomes.</td>
                <td className="py-2.5 px-3 font-mono text-slate-600">400 / Per-item error isolation</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">POST /api/export-csv</td>
                <td className="py-2.5 px-3 text-slate-700">Generates CSV export with spreadsheet formula injection neutralization (=, +, -, @, tab, CR).</td>
                <td className="py-2.5 px-3 font-mono text-slate-600">400 / text/csv download</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">GET /api/test-suite/run</td>
                <td className="py-2.5 px-3 text-slate-700">Runs all 15 sample invoices (6 VALID, 4 WARNING, 5 ERROR) through schema + Decimal validation (or live Gemini when use_gemini=true).</td>
                <td className="py-2.5 px-3 font-mono text-slate-600">200 (TestSuiteReport)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* External FastAPI Deployment & Validation Rules */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <h2 className="font-display text-base font-semibold text-slate-900">
            03. Optional External Python FastAPI Deployment
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Google AI Studio Build runs a Node.js container (port 8000 is reserved by AI Studio control-plane). The <span className="font-mono">backend/</span> Python FastAPI service works out of the box inside AI Studio via the native Express gateway, or can be deployed externally (e.g., Cloud Run) for standalone PyMuPDF + Tesseract + Pandas execution:
          </p>
          <pre className="text-xs font-mono bg-slate-900 text-slate-100 rounded-lg p-4 overflow-x-auto leading-relaxed">
{`# External Cloud Run / Docker deployment of backend/
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
PYTHONPATH=backend uvicorn app.main:app --host 0.0.0.0 --port 8080

# Connect AI Studio to the deployed FastAPI service:
# Set FASTAPI_BACKEND_URL="https://your-fastapi-service.run.app"
# in AI Studio Settings > Secrets`}
          </pre>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <h2 className="font-display text-base font-semibold text-slate-900">
            04. Independent Decimal Validation Rules
          </h2>
          <ul className="text-xs text-slate-700 space-y-2 leading-relaxed">
            <li><strong className="text-slate-900">A. Line-Item Check:</strong> <span className="font-mono">Decimal(quantity) × Decimal(unit_price)</span> compared to printed <span className="font-mono">line_total</span> within ±0.01.</li>
            <li><strong className="text-slate-900">B. Subtotal Check:</strong> <span className="font-mono">sum(line_totals)</span> compared to printed <span className="font-mono">subtotal</span> (flags Apex Office Supply $645 vs $615).</li>
            <li><strong className="text-slate-900">C. Tax Check:</strong> Verifies printed tax against taxable base only when an explicit percentage <span className="font-mono">tax_rate</span> is printed; flags missing tax info as <span className="font-mono">WARNING</span>.</li>
            <li><strong className="text-slate-900">D. Total Check:</strong> <span className="font-mono">subtotal + tax + shipping - discount</span> compared against printed <span className="font-mono">total</span>.</li>
            <li><strong className="text-slate-900">E. Calendar Date Check:</strong> Strict <span className="font-mono">YYYY-MM-DD</span> calendar verification rejecting impossible dates like <span className="font-mono">2026-02-30</span>.</li>
            <li><strong className="text-slate-900">F. Missing-Field & Confidence Checks:</strong> Flags missing core/optional fields and confidence &lt; 0.75 as <span className="font-mono">WARNING</span>.</li>
          </ul>
        </div>
      </section>
    </div>
  );
};
