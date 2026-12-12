import Decimal from 'decimal.js';
import { z } from 'zod';
import type {
  ExtractedInvoice,
  LineItemCheck,
  RuleCheckResult,
  ValidationIssue,
  ValidationReport,
  ValidationStatus,
} from '../src/types/invoice.ts';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

const CURRENCY_PRECISION: Record<string, number> = {
  JPY: 0,
  KRW: 0,
  BHD: 3,
  KWD: 3,
  OMR: 3,
};

const LOW_CONFIDENCE_THRESHOLD = 0.75;
const DATE_ISO_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function getCurrencyPrecision(currency?: string | null): number {
  if (currency && CURRENCY_PRECISION[currency.toUpperCase()] !== undefined) {
    return CURRENCY_PRECISION[currency.toUpperCase()];
  }
  return 2;
}

function quantize(val: Decimal, precision = 2): Decimal {
  return val.toDecimalPlaces(precision, Decimal.ROUND_HALF_UP);
}

function fmt(val: Decimal | null | undefined, precision = 2): string | null {
  if (val === null || val === undefined) return null;
  return quantize(val, precision).toFixed(precision);
}

function parseOptionalDecimalInput(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') {
    throw new Error('Boolean is not a valid numeric amount');
  }
  const raw = String(val)
    .trim()
    .replace(/,/g, '')
    .replace(/^[$€£¥₹]\s*/, '');
  if (!raw) return null;
  const d = new Decimal(raw);
  if (!d.isFinite()) {
    throw new Error(`Monetary value must be finite: ${val}`);
  }
  return d.toString();
}

function normalizeCurrencyInput(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim().toUpperCase();
  if (!s) return null;
  const symbolMap: Record<string, string> = {
    $: 'USD',
    US$: 'USD',
    '€': 'EUR',
    '£': 'GBP',
    '¥': 'JPY',
    '₹': 'INR',
  };
  if (symbolMap[s]) return symbolMap[s];
  if (!/^[A-Z]{3}$/.test(s)) {
    throw new Error(`Currency must be a 3-letter ISO code (e.g. USD, EUR, GBP); got '${val}'`);
  }
  return s;
}

const optionalDecimalSchema = z
  .any()
  .optional()
  .nullable()
  .transform((v, ctx) => {
    try {
      return parseOptionalDecimalInput(v);
    } catch (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : 'Invalid numeric amount',
      });
      return z.NEVER;
    }
  });

const requiredDecimalSchema = (nonNegative = false) =>
  z.any().transform((v, ctx) => {
    try {
      const parsed = parseOptionalDecimalInput(v);
      if (parsed === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Line item numeric fields cannot be null',
        });
        return z.NEVER;
      }
      const d = new Decimal(parsed);
      if (nonNegative && d.lt(0)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Value must be non-negative',
        });
        return z.NEVER;
      }
      return d.toString();
    } catch (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : 'Invalid numeric value',
      });
      return z.NEVER;
    }
  });

const LineItemSchema = z.object({
  description: z.string().trim().min(1, 'Line item description cannot be empty'),
  quantity: requiredDecimalSchema(true),
  unit_price: requiredDecimalSchema(true),
  line_total: requiredDecimalSchema(false),
});

export const ExtractedInvoiceSchema = z.object({
  vendor_name: z.string().trim().nullable().optional().transform((v) => (v ? v : null)),
  vendor_address: z.string().trim().nullable().optional().transform((v) => (v ? v : null)),
  invoice_number: z.string().trim().nullable().optional().transform((v) => (v ? v : null)),
  invoice_date: z.string().trim().nullable().optional().transform((v) => (v ? v : null)),
  due_date: z.string().trim().nullable().optional().transform((v) => (v ? v : null)),
  currency: z
    .any()
    .nullable()
    .optional()
    .transform((v, ctx) => {
      try {
        return normalizeCurrencyInput(v);
      } catch (err) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : 'Invalid currency',
        });
        return z.NEVER;
      }
    }),
  purchase_order_number: z.string().trim().nullable().optional().transform((v) => (v ? v : null)),
  subtotal: optionalDecimalSchema,
  discount: optionalDecimalSchema.refine(
    (v) => v === null || new Decimal(v).gte(0),
    'Discount must be non-negative'
  ),
  tax: optionalDecimalSchema,
  tax_rate: optionalDecimalSchema.refine(
    (v) => v === null || (new Decimal(v).gte(0) && new Decimal(v).lte(100)),
    'Tax rate percentage must be between 0 and 100'
  ),
  shipping: optionalDecimalSchema.refine(
    (v) => v === null || new Decimal(v).gte(0),
    'Shipping must be non-negative'
  ),
  total: optionalDecimalSchema,
  amount_paid: optionalDecimalSchema.refine(
    (v) => v === null || new Decimal(v).gte(0),
    'Amount paid must be non-negative'
  ),
  balance_due: optionalDecimalSchema,
  line_items: z.array(LineItemSchema).default([]),
  confidence_score: z.number().min(0).max(1).default(0),
  missing_fields: z.array(z.string()).default([]),
  extraction_warnings: z.array(z.string()).default([]),
  raw_text: z.string().default(''),
  source_info: z
    .object({
      filename: z.string().nullable().optional(),
      file_type: z.string().nullable().optional(),
      extraction_method: z.string().default('text'),
      ocr_used: z.boolean().default(false),
      page_count: z.number().nullable().optional(),
      file_size_bytes: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
});

export function parseStrictDate(dateStr: string): { ok: boolean; isoNum: number | null; error: string } {
  const s = dateStr.trim();
  if (!DATE_ISO_REGEX.test(s)) {
    return { ok: false, isoNum: null, error: `Date '${s}' does not match strict YYYY-MM-DD format.` };
  }
  const [yStr, mStr, dStr] = s.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (year < 1900 || year > 2100) {
    return {
      ok: false,
      isoNum: null,
      error: `Year ${year} in '${s}' is outside plausible invoice range (1900-2100).`,
    };
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return {
      ok: false,
      isoNum: null,
      error: `Impossible calendar date '${s}': day/month out of range for calendar year.`,
    };
  }
  return { ok: true, isoNum: Date.UTC(year, month - 1, day), error: '' };
}

export function validateInvoicePayload(
  rawPayload: unknown,
  toleranceInput?: string | null
): ValidationReport {
  const defaultTol = process.env.VALIDATION_TOLERANCE || '0.01';
  let tolerance = new Decimal(defaultTol);
  try {
    if (toleranceInput) {
      const t = new Decimal(toleranceInput);
      if (t.gte(0)) tolerance = t;
    }
  } catch {
    tolerance = new Decimal('0.01');
  }

  const parsedResult = ExtractedInvoiceSchema.safeParse(rawPayload);
  if (!parsedResult.success) {
    const schemaErrors = parsedResult.error.issues.map((iss) => {
      const pathStr = iss.path.join('.');
      return pathStr ? `${pathStr}: ${iss.message}` : iss.message;
    });
    return {
      status: 'ERROR',
      schema_valid: false,
      schema_errors: schemaErrors,
      tolerance: tolerance.toFixed(2),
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
      rule_checks: [
        {
          rule: 'Invoice Schema Validation',
          result: 'FAIL',
          detail: schemaErrors.join('; '),
        },
      ],
      issues: schemaErrors.map((msg) => ({
        code: 'SCHEMA_VALIDATION_ERROR',
        rule: 'Invoice Schema Validation',
        severity: 'ERROR',
        message: msg,
      })),
      error_count: schemaErrors.length,
      warning_count: 0,
    };
  }

  const invoice = parsedResult.data as ExtractedInvoice;
  const precision = getCurrencyPrecision(invoice.currency);
  const issues: ValidationIssue[] = [];
  const ruleChecks: RuleCheckResult[] = [];
  const lineItemChecks: LineItemCheck[] = [];

  ruleChecks.push({
    rule: 'Schema & Type Validation',
    calculated_value: 'Valid',
    printed_value: 'Valid',
    result: 'PASS',
    detail: 'Invoice payload conforms to strict schema types and numeric/currency constraints.',
  });

  // A. LINE-ITEM CHECK
  let sumCalcLines = new Decimal(0);
  let sumPrintedLines = new Decimal(0);
  let lineMismatches = 0;

  if (invoice.line_items.length === 0) {
    issues.push({
      code: 'NO_LINE_ITEMS',
      rule: 'Line-Item Check',
      severity: 'WARNING',
      field: 'line_items',
      message: 'No line items were extracted; line-item arithmetic cannot be verified.',
    });
    ruleChecks.push({
      rule: 'Line-Item Multiplication Check',
      result: 'WARNING',
      detail: 'No line items extracted to verify quantity × unit_price.',
    });
  } else {
    invoice.line_items.forEach((item, i) => {
      const idx = i + 1;
      const qty = new Decimal(item.quantity);
      const unitPrice = new Decimal(item.unit_price);
      const printedLine = quantize(new Decimal(item.line_total), precision);
      const calcLine = quantize(qty.mul(unitPrice), precision);
      const diff = calcLine.sub(printedLine).abs();
      const passed = diff.lte(tolerance);

      sumCalcLines = sumCalcLines.add(calcLine);
      sumPrintedLines = sumPrintedLines.add(printedLine);

      lineItemChecks.push({
        index: idx,
        description: item.description,
        quantity: qty.toString(),
        unit_price: fmt(unitPrice, precision) || '0.00',
        calculated_line_total: fmt(calcLine, precision) || '0.00',
        printed_line_total: fmt(printedLine, precision) || '0.00',
        difference: fmt(diff, precision) || '0.00',
        passed,
      });

      if (!passed) {
        lineMismatches += 1;
        issues.push({
          code: 'LINE_ITEM_MISMATCH',
          rule: 'Line-Item Check',
          severity: 'ERROR',
          field: `line_items[${i}].line_total`,
          calculated_value: fmt(calcLine, precision),
          printed_value: fmt(printedLine, precision),
          difference: fmt(diff, precision),
          message: `Line item #${idx} ('${item.description}'): ${qty.toString()} × ${fmt(unitPrice, precision)} = ${fmt(calcLine, precision)}, but printed line total is ${fmt(printedLine, precision)} (diff ${fmt(diff, precision)}).`,
        });
      }
    });

    ruleChecks.push({
      rule: 'Line-Item Multiplication Check',
      calculated_value: fmt(sumCalcLines, precision),
      printed_value: fmt(sumPrintedLines, precision),
      difference: fmt(sumCalcLines.sub(sumPrintedLines).abs(), precision),
      result: lineMismatches > 0 ? 'FAIL' : 'PASS',
      detail:
        lineMismatches > 0
          ? `${lineMismatches} line item(s) failed quantity × unit_price verification.`
          : `All ${invoice.line_items.length} line item(s) match quantity × unit_price within ±${tolerance.toFixed(2)}.`,
    });
  }

  // B. SUBTOTAL CHECK
  const calculatedSubtotal: Decimal | null =
    invoice.line_items.length > 0 ? quantize(sumPrintedLines, precision) : null;
  let subtotalDiff: Decimal | null = null;
  const printedSubDec = invoice.subtotal !== null ? quantize(new Decimal(invoice.subtotal), precision) : null;

  if (printedSubDec !== null && calculatedSubtotal !== null) {
    subtotalDiff = calculatedSubtotal.sub(printedSubDec).abs();
    if (subtotalDiff.gt(tolerance)) {
      issues.push({
        code: 'SUBTOTAL_MISMATCH',
        rule: 'Subtotal Check',
        severity: 'ERROR',
        field: 'subtotal',
        calculated_value: fmt(calculatedSubtotal, precision),
        printed_value: fmt(printedSubDec, precision),
        difference: fmt(subtotalDiff, precision),
        message: `Subtotal mismatch: line items sum to ${fmt(calculatedSubtotal, precision)}, but printed subtotal is ${fmt(printedSubDec, precision)} (difference: ${fmt(subtotalDiff, precision)}).`,
      });
      ruleChecks.push({
        rule: 'Subtotal Summation Check',
        calculated_value: fmt(calculatedSubtotal, precision),
        printed_value: fmt(printedSubDec, precision),
        difference: fmt(subtotalDiff, precision),
        result: 'FAIL',
        detail: `Sum of line totals (${fmt(calculatedSubtotal, precision)}) does not equal printed subtotal (${fmt(printedSubDec, precision)}).`,
      });
    } else {
      ruleChecks.push({
        rule: 'Subtotal Summation Check',
        calculated_value: fmt(calculatedSubtotal, precision),
        printed_value: fmt(printedSubDec, precision),
        difference: fmt(subtotalDiff, precision),
        result: 'PASS',
        detail: 'Line-item sum matches printed subtotal.',
      });
    }
  } else if (printedSubDec === null && calculatedSubtotal !== null) {
    issues.push({
      code: 'MISSING_SUBTOTAL',
      rule: 'Subtotal Check',
      severity: 'WARNING',
      field: 'subtotal',
      calculated_value: fmt(calculatedSubtotal, precision),
      message: 'Printed subtotal is missing; derived subtotal from line items.',
    });
    ruleChecks.push({
      rule: 'Subtotal Summation Check',
      calculated_value: fmt(calculatedSubtotal, precision),
      printed_value: null,
      result: 'WARNING',
      detail: 'Printed subtotal is missing on the document.',
    });
  } else {
    ruleChecks.push({
      rule: 'Subtotal Summation Check',
      printed_value: fmt(printedSubDec, precision),
      result: 'SKIPPED',
      detail: 'Insufficient line items or subtotal to verify summation.',
    });
  }

  // C. TAX CHECK
  let calculatedTax: Decimal | null = null;
  const effectiveSubForTax = printedSubDec ?? calculatedSubtotal;
  const discountDec = invoice.discount !== null ? quantize(new Decimal(invoice.discount), precision) : new Decimal(0);
  const printedTaxDec = invoice.tax !== null ? quantize(new Decimal(invoice.tax), precision) : null;

  if (printedTaxDec === null) {
    issues.push({
      code: 'MISSING_TAX_INFO',
      rule: 'Tax Check',
      severity: 'WARNING',
      field: 'tax',
      message: 'Tax information is missing; tax applicability and calculation cannot be independently verified.',
    });
    ruleChecks.push({
      rule: 'Tax Verification Check',
      result: 'WARNING',
      detail: 'Tax field is null/omitted; independent tax verification skipped.',
    });
  } else if (invoice.tax_rate !== null && effectiveSubForTax !== null) {
    let taxableBase = effectiveSubForTax.sub(discountDec);
    if (taxableBase.lt(0)) taxableBase = new Decimal(0);
    const rate = new Decimal(invoice.tax_rate);
    calculatedTax = quantize(taxableBase.mul(rate.div(100)), precision);
    const taxDiff = calculatedTax.sub(printedTaxDec).abs();
    if (taxDiff.gt(tolerance)) {
      issues.push({
        code: 'TAX_MISMATCH',
        rule: 'Tax Check',
        severity: 'ERROR',
        field: 'tax',
        calculated_value: fmt(calculatedTax, precision),
        printed_value: fmt(printedTaxDec, precision),
        difference: fmt(taxDiff, precision),
        message: `Tax mismatch at ${rate.toString()}% on taxable base ${fmt(taxableBase, precision)}: expected ${fmt(calculatedTax, precision)}, printed ${fmt(printedTaxDec, precision)}.`,
      });
      ruleChecks.push({
        rule: 'Tax Verification Check',
        calculated_value: fmt(calculatedTax, precision),
        printed_value: fmt(printedTaxDec, precision),
        difference: fmt(taxDiff, precision),
        result: 'FAIL',
        detail: `Printed tax differs from ${rate.toString()}% of taxable base.`,
      });
    } else {
      ruleChecks.push({
        rule: 'Tax Verification Check',
        calculated_value: fmt(calculatedTax, precision),
        printed_value: fmt(printedTaxDec, precision),
        difference: fmt(taxDiff, precision),
        result: 'PASS',
        detail: `Printed tax matches ${rate.toString()}% on taxable base ${fmt(taxableBase, precision)}.`,
      });
    }
  } else {
    ruleChecks.push({
      rule: 'Tax Verification Check',
      calculated_value: null,
      printed_value: fmt(printedTaxDec, precision),
      result: 'PASS',
      detail: 'Tax amount present; no explicit percentage tax rate printed to re-derive independently.',
    });
  }

  // D. TOTAL CHECK
  const baseSubtotal = printedSubDec ?? calculatedSubtotal;
  const taxVal = printedTaxDec ?? new Decimal(0);
  const shippingVal = invoice.shipping !== null ? quantize(new Decimal(invoice.shipping), precision) : new Decimal(0);
  const printedTotalDec = invoice.total !== null ? quantize(new Decimal(invoice.total), precision) : null;

  let expectedTotal: Decimal | null = null;
  let totalDiff: Decimal | null = null;

  if (baseSubtotal !== null) {
    expectedTotal = quantize(baseSubtotal.add(taxVal).add(shippingVal).sub(discountDec), precision);
    if (printedTotalDec !== null) {
      totalDiff = expectedTotal.sub(printedTotalDec).abs();
      if (totalDiff.gt(tolerance)) {
        issues.push({
          code: 'TOTAL_MISMATCH',
          rule: 'Total Check',
          severity: 'ERROR',
          field: 'total',
          calculated_value: fmt(expectedTotal, precision),
          printed_value: fmt(printedTotalDec, precision),
          difference: fmt(totalDiff, precision),
          message: `Total mismatch: subtotal (${fmt(baseSubtotal, precision)}) + tax (${fmt(taxVal, precision)}) + shipping (${fmt(shippingVal, precision)}) - discount (${fmt(discountDec, precision)}) = ${fmt(expectedTotal, precision)}, but printed total is ${fmt(printedTotalDec, precision)} (diff ${fmt(totalDiff, precision)}).`,
        });
        ruleChecks.push({
          rule: 'Grand Total Formula Check',
          calculated_value: fmt(expectedTotal, precision),
          printed_value: fmt(printedTotalDec, precision),
          difference: fmt(totalDiff, precision),
          result: 'FAIL',
          detail: 'Expected total (subtotal + tax + shipping - discount) does not match printed total.',
        });
      } else {
        ruleChecks.push({
          rule: 'Grand Total Formula Check',
          calculated_value: fmt(expectedTotal, precision),
          printed_value: fmt(printedTotalDec, precision),
          difference: fmt(totalDiff, precision),
          result: 'PASS',
          detail: 'Subtotal + tax + shipping - discount equals printed total.',
        });
      }
    } else {
      issues.push({
        code: 'MISSING_TOTAL',
        rule: 'Total Check',
        severity: 'ERROR',
        field: 'total',
        calculated_value: fmt(expectedTotal, precision),
        message: 'Invoice total is missing; cannot verify grand total.',
      });
      ruleChecks.push({
        rule: 'Grand Total Formula Check',
        calculated_value: fmt(expectedTotal, precision),
        printed_value: null,
        result: 'FAIL',
        detail: 'Printed invoice total is missing.',
      });
    }
  } else {
    ruleChecks.push({
      rule: 'Grand Total Formula Check',
      printed_value: fmt(printedTotalDec, precision),
      result: 'WARNING',
      detail: 'Cannot compute expected total without subtotal or line items.',
    });
  }

  // Balance due consistency
  if (invoice.amount_paid !== null && invoice.balance_due !== null && printedTotalDec !== null) {
    const amountPaidDec = quantize(new Decimal(invoice.amount_paid), precision);
    const printedBalDec = quantize(new Decimal(invoice.balance_due), precision);
    const expectedBal = quantize(printedTotalDec.sub(amountPaidDec), precision);
    const balDiff = expectedBal.sub(printedBalDec).abs();
    if (balDiff.gt(tolerance)) {
      issues.push({
        code: 'BALANCE_DUE_MISMATCH',
        rule: 'Balance Check',
        severity: 'ERROR',
        field: 'balance_due',
        calculated_value: fmt(expectedBal, precision),
        printed_value: fmt(printedBalDec, precision),
        difference: fmt(balDiff, precision),
        message: `Balance due mismatch: total (${fmt(printedTotalDec, precision)}) - amount paid (${fmt(amountPaidDec, precision)}) = ${fmt(expectedBal, precision)}, printed ${fmt(printedBalDec, precision)}.`,
      });
    }
  }

  // E. DATE CHECK
  if (invoice.invoice_date) {
    const invDateCheck = parseStrictDate(invoice.invoice_date);
    if (!invDateCheck.ok) {
      issues.push({
        code: 'INVALID_INVOICE_DATE',
        rule: 'Date Check',
        severity: 'ERROR',
        field: 'invoice_date',
        printed_value: invoice.invoice_date,
        message: invDateCheck.error,
      });
      ruleChecks.push({
        rule: 'Date Format & Calendar Check',
        printed_value: invoice.invoice_date,
        result: 'FAIL',
        detail: invDateCheck.error,
      });
    } else if (invoice.due_date) {
      const dueDateCheck = parseStrictDate(invoice.due_date);
      if (!dueDateCheck.ok) {
        issues.push({
          code: 'INVALID_DUE_DATE',
          rule: 'Date Check',
          severity: 'ERROR',
          field: 'due_date',
          printed_value: invoice.due_date,
          message: dueDateCheck.error,
        });
        ruleChecks.push({
          rule: 'Date Format & Calendar Check',
          printed_value: invoice.due_date,
          result: 'FAIL',
          detail: dueDateCheck.error,
        });
      } else if (
        dueDateCheck.isoNum !== null &&
        invDateCheck.isoNum !== null &&
        dueDateCheck.isoNum < invDateCheck.isoNum
      ) {
        issues.push({
          code: 'DUE_BEFORE_INVOICE_DATE',
          rule: 'Date Check',
          severity: 'WARNING',
          field: 'due_date',
          printed_value: invoice.due_date,
          message: `Due date (${invoice.due_date}) is earlier than invoice date (${invoice.invoice_date}).`,
        });
        ruleChecks.push({
          rule: 'Date Format & Calendar Check',
          printed_value: `${invoice.invoice_date} / ${invoice.due_date}`,
          result: 'WARNING',
          detail: 'Due date precedes invoice date.',
        });
      } else {
        ruleChecks.push({
          rule: 'Date Format & Calendar Check',
          printed_value: invoice.invoice_date,
          result: 'PASS',
          detail: `Invoice date '${invoice.invoice_date}' and due date '${invoice.due_date}' are valid calendar dates.`,
        });
      }
    } else {
      ruleChecks.push({
        rule: 'Date Format & Calendar Check',
        printed_value: invoice.invoice_date,
        result: 'PASS',
        detail: `Invoice date '${invoice.invoice_date}' is a valid calendar date.`,
      });
    }
  } else {
    ruleChecks.push({
      rule: 'Date Format & Calendar Check',
      printed_value: null,
      result: 'WARNING',
      detail: 'Invoice date is missing.',
    });
  }

  // F. MISSING-FIELD CHECK & CONFIDENCE CHECK
  const missingCore: string[] = [];
  if (!invoice.vendor_name) {
    missingCore.push('vendor_name');
    issues.push({
      code: 'MISSING_VENDOR_NAME',
      rule: 'Missing-Field Check',
      severity: 'WARNING',
      field: 'vendor_name',
      message: 'Vendor name is missing; vendor identity requires manual review.',
    });
  }
  if (!invoice.invoice_number) {
    missingCore.push('invoice_number');
    issues.push({
      code: 'MISSING_INVOICE_NUMBER',
      rule: 'Missing-Field Check',
      severity: 'WARNING',
      field: 'invoice_number',
      message: 'Invoice number is missing.',
    });
  }
  if (!invoice.invoice_date) {
    missingCore.push('invoice_date');
    issues.push({
      code: 'MISSING_INVOICE_DATE',
      rule: 'Missing-Field Check',
      severity: 'WARNING',
      field: 'invoice_date',
      message: 'Invoice date is missing.',
    });
  }
  if (!invoice.currency) {
    missingCore.push('currency');
    issues.push({
      code: 'MISSING_CURRENCY',
      rule: 'Missing-Field Check',
      severity: 'WARNING',
      field: 'currency',
      message: 'Currency code is missing.',
    });
  }

  const missingOptional: string[] = [];
  if (!invoice.vendor_address) missingOptional.push('vendor_address');
  if (!invoice.due_date) missingOptional.push('due_date');
  if (!invoice.purchase_order_number) missingOptional.push('purchase_order_number');

  if (missingOptional.length > 0) {
    issues.push({
      code: 'MISSING_OPTIONAL_FIELDS',
      rule: 'Missing-Field Check',
      severity: 'WARNING',
      field: missingOptional.join(', '),
      message: `Optional accounting metadata missing: ${missingOptional.join(', ')}.`,
    });
  }

  const allMissing = [...missingCore, ...missingOptional];
  ruleChecks.push({
    rule: 'Required & Optional Field Completeness',
    calculated_value: allMissing.length === 0 ? 'Complete' : 'Incomplete',
    printed_value: allMissing.length > 0 ? allMissing.join(', ') : 'All present',
    result: allMissing.length > 0 || printedTotalDec === null ? 'WARNING' : 'PASS',
    detail:
      allMissing.length === 0
        ? 'All required and recommended invoice fields are present.'
        : `Missing fields: ${allMissing.join(', ')}`,
  });

  if (invoice.confidence_score < LOW_CONFIDENCE_THRESHOLD) {
    issues.push({
      code: 'LOW_EXTRACTION_CONFIDENCE',
      rule: 'Confidence Check',
      severity: 'WARNING',
      field: 'confidence_score',
      printed_value: invoice.confidence_score.toFixed(2),
      message: `Extraction confidence (${invoice.confidence_score.toFixed(2)}) is below threshold (${LOW_CONFIDENCE_THRESHOLD.toFixed(2)}); manual review recommended.`,
    });
    ruleChecks.push({
      rule: 'Extraction Confidence Check',
      calculated_value: `>= ${LOW_CONFIDENCE_THRESHOLD.toFixed(2)}`,
      printed_value: invoice.confidence_score.toFixed(2),
      result: 'WARNING',
      detail: 'Low extraction confidence requires human review.',
    });
  } else {
    ruleChecks.push({
      rule: 'Extraction Confidence Check',
      calculated_value: `>= ${LOW_CONFIDENCE_THRESHOLD.toFixed(2)}`,
      printed_value: invoice.confidence_score.toFixed(2),
      result: 'PASS',
      detail: `Confidence score ${invoice.confidence_score.toFixed(2)} meets review threshold.`,
    });
  }

  for (const warn of invoice.extraction_warnings) {
    issues.push({
      code: 'EXTRACTION_WARNING',
      rule: 'Extraction Check',
      severity: 'WARNING',
      message: warn,
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'ERROR').length;
  const warningCount = issues.filter((i) => i.severity === 'WARNING').length;
  const status: ValidationStatus = errorCount > 0 ? 'ERROR' : warningCount > 0 ? 'WARNING' : 'VALID';

  return {
    status,
    schema_valid: true,
    schema_errors: [],
    tolerance: tolerance.toFixed(2),
    currency_precision: precision,
    calculated_subtotal: fmt(calculatedSubtotal, precision),
    printed_subtotal: fmt(printedSubDec, precision),
    subtotal_difference: fmt(subtotalDiff, precision),
    calculated_tax: fmt(calculatedTax, precision),
    printed_tax: fmt(printedTaxDec, precision),
    expected_total: fmt(expectedTotal, precision),
    printed_total: fmt(printedTotalDec, precision),
    total_difference: fmt(totalDiff, precision),
    line_item_checks: lineItemChecks,
    rule_checks: ruleChecks,
    issues,
    error_count: errorCount,
    warning_count: warningCount,
  };
}
