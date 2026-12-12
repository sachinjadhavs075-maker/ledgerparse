import React from 'react';
import { AlertTriangle, CheckCircle2, MinusCircle, XCircle } from 'lucide-react';
import type { RuleOutcome, ValidationStatus } from '../types/invoice';

interface ValidationBadgeProps {
  status: ValidationStatus;
  size?: 'sm' | 'md';
}

export const ValidationBadge: React.FC<ValidationBadgeProps> = ({ status, size = 'md' }) => {
  const padding = size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs';

  if (status === 'VALID') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 font-semibold rounded border border-emerald-200 bg-emerald-50 text-emerald-700 whitespace-nowrap shrink-0 ${padding}`}
      >
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>VALID</span>
      </span>
    );
  }

  if (status === 'WARNING') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 font-semibold rounded border border-amber-200 bg-amber-50 text-amber-800 whitespace-nowrap shrink-0 ${padding}`}
      >
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>WARNING</span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-semibold rounded border border-red-200 bg-red-50 text-red-700 whitespace-nowrap shrink-0 ${padding}`}
    >
      <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>ERROR</span>
    </span>
  );
};

export const RuleOutcomeBadge: React.FC<{ outcome: RuleOutcome }> = ({ outcome }) => {
  if (outcome === 'PASS') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        <span>PASS</span>
      </span>
    );
  }
  if (outcome === 'WARNING') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
        <span>WARNING</span>
      </span>
    );
  }
  if (outcome === 'FAIL') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
        <span>FAIL</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 whitespace-nowrap">
      <MinusCircle className="w-3.5 h-3.5" aria-hidden="true" />
      <span>SKIPPED</span>
    </span>
  );
};
