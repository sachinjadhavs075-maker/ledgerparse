const FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const text = String(value);
  if (!text) return '';

  const stripped = text.trimStart();
  if (FORMULA_PREFIXES.some((p) => stripped.startsWith(p))) {
    if (stripped.startsWith('-') && /^\d+(?:\.\d+)?$/.test(stripped.slice(1))) {
      return text;
    }
    return `'${text}`;
  }
  return text;
}

function csvEscape(val: string): string {
  if (val.includes('"') || val.includes(',') || val.includes('\n') || val.includes('\r')) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function exportRecordsToCsvBuffer(
  records: Array<Record<string, unknown>>,
  includeUnreviewed = false
): Buffer {
  const columns = [
    'vendor_name',
    'invoice_number',
    'invoice_date',
    'currency',
    'subtotal',
    'calculated_subtotal',
    'tax',
    'total',
    'validation_status',
    'review_state',
    'mismatch_details',
  ];

  const lines: string[] = [columns.join(',')];

  for (const rec of records) {
    const reviewed = Boolean(rec.reviewed);
    const status = String(rec.validation_status || rec.status || 'UNVALIDATED');
    if (!includeUnreviewed && !reviewed && status === 'UNVALIDATED') {
      continue;
    }

    const rowValues = [
      sanitizeCsvCell(rec.vendor_name),
      sanitizeCsvCell(rec.invoice_number),
      sanitizeCsvCell(rec.invoice_date),
      sanitizeCsvCell(rec.currency),
      sanitizeCsvCell(rec.subtotal),
      sanitizeCsvCell(rec.calculated_subtotal),
      sanitizeCsvCell(rec.tax),
      sanitizeCsvCell(rec.total),
      sanitizeCsvCell(status),
      sanitizeCsvCell(reviewed ? 'Reviewed' : 'Unreviewed'),
      sanitizeCsvCell(rec.mismatch_details),
    ];

    lines.push(rowValues.map(csvEscape).join(','));
  }

  return Buffer.from(`${lines.join('\n')}\n`, 'utf-8');
}
