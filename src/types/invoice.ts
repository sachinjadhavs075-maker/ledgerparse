export type ValidationStatus = 'VALID' | 'WARNING' | 'ERROR';
export type IssueSeverity = 'INFO' | 'WARNING' | 'ERROR';
export type RuleOutcome = 'PASS' | 'WARNING' | 'FAIL' | 'SKIPPED';

export interface LineItem {
  description: string;
  quantity: string | number;
  unit_price: string | number;
  line_total: string | number;
}

export interface SourceInfo {
  filename?: string | null;
  file_type?: string | null;
  extraction_method: string;
  ocr_used: boolean;
  page_count?: number | null;
  file_size_bytes?: number | null;
}

export interface ExtractedInvoice {
  vendor_name: string | null;
  vendor_address: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  currency: string | null;
  purchase_order_number: string | null;
  subtotal: string | null;
  discount: string | null;
  tax: string | null;
  tax_rate: string | null;
  shipping: string | null;
  total: string | null;
  amount_paid: string | null;
  balance_due: string | null;
  line_items: LineItem[];
  confidence_score: number;
  missing_fields: string[];
  extraction_warnings: string[];
  raw_text: string;
  source_info?: SourceInfo | null;
}

export interface ValidationIssue {
  code: string;
  rule: string;
  severity: IssueSeverity;
  message: string;
  field?: string | null;
  calculated_value?: string | null;
  printed_value?: string | null;
  difference?: string | null;
}

export interface LineItemCheck {
  index: number;
  description: string;
  quantity: string;
  unit_price: string;
  calculated_line_total: string;
  printed_line_total: string;
  difference: string;
  passed: boolean;
}

export interface RuleCheckResult {
  rule: string;
  calculated_value?: string | null;
  printed_value?: string | null;
  difference?: string | null;
  result: RuleOutcome;
  detail: string;
}

export interface ValidationReport {
  status: ValidationStatus;
  schema_valid: boolean;
  schema_errors: string[];
  tolerance: string;
  currency_precision: number;
  calculated_subtotal: string | null;
  printed_subtotal: string | null;
  subtotal_difference: string | null;
  calculated_tax: string | null;
  printed_tax: string | null;
  expected_total: string | null;
  printed_total: string | null;
  total_difference: string | null;
  line_item_checks: LineItemCheck[];
  rule_checks: RuleCheckResult[];
  issues: ValidationIssue[];
  error_count: number;
  warning_count: number;
}

export interface ExtractionAndValidationResponse {
  invoice: ExtractedInvoice;
  validation: ValidationReport;
  ocr_text: string;
  processing_time_ms: number;
}

export interface BatchItemResult {
  id: string;
  filename: string;
  invoice: ExtractedInvoice | null;
  validation: ValidationReport | null;
  extraction_error: string | null;
  reviewed: boolean;
  processing_time_ms: number;
}

export interface BatchResponse {
  total_files: number;
  processed_count: number;
  failed_count: number;
  items: BatchItemResult[];
}

export interface FieldComparisonRow {
  field: string;
  expected: string | null;
  actual: string | null;
  matched: boolean;
}

export interface TestCaseResult {
  test_id: string;
  name: string;
  category: string;
  source_file: string;
  expected_status: ValidationStatus;
  actual_status: ValidationStatus;
  passed: boolean;
  extraction_accuracy_pct: number;
  field_comparisons: FieldComparisonRow[];
  rule_checks: RuleCheckResult[];
  issues: ValidationIssue[];
  error_messages: string[];
  execution_time_ms: number;
}

export interface TestSuiteReport {
  total_tests: number;
  expected_valid: number;
  expected_warnings: number;
  expected_errors: number;
  passed_count: number;
  failed_count: number;
  execution_time_ms: number;
  results: TestCaseResult[];
}

export interface SampleManifestItem {
  test_id: string;
  name: string;
  category: string;
  source_file: string;
  expected_status: ValidationStatus;
  expected_extraction: Record<string, unknown>;
}

export interface SampleManifest {
  total: number;
  distribution: {
    VALID: number;
    WARNING: number;
    ERROR: number;
  };
  samples: SampleManifestItem[];
}

export interface SamplePreviewResponse {
  sample: SampleManifestItem;
  filename: string;
  file_type: string;
  text_content: string;
  image_data_url: string | null;
  pdf_data_url?: string | null;
  source_info: SourceInfo;
}

export interface HealthResponse {
  status: string;
  service: string;
  execution_mode?: string;
  fastapi_external_configured?: boolean;
  gemini_api_configured: boolean;
  gemini_model: string;
  ocr_engine: string;
  pdf_engine: string;
}

export interface LedgerRecord {
  id: string;
  filename: string;
  invoice: ExtractedInvoice;
  validation: ValidationReport;
  reviewed: boolean;
  savedAt: string;
  extraction_error?: string | null;
}
