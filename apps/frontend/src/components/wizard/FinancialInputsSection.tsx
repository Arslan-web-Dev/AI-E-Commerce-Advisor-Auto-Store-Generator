'use client';

import React from 'react';
import {
  FINANCIAL_INPUT_DEFINITIONS,
  FINANCIAL_INPUT_GROUPS,
  FINANCIAL_INPUT_KEYS,
  countProvidedFinancialInputs,
  type FinancialInputKey,
  type FinancialInputUnit,
  type FinancialInputs,
} from '@/lib/finance/financial-inputs';
import { getCategoryInputProfile } from '@/lib/categories/registry';

export interface FinancialInputsSectionProps {
  category: string;
  values: FinancialInputs;
  errors: Record<string, string>;
  onChange: (key: FinancialInputKey, rawValue: string) => void;
  onToggleUnavailable: (key: FinancialInputKey) => void;
}

function unitPrefix(unit: FinancialInputUnit): string {
  if (unit === 'PKR') return 'Rs.';
  if (unit === 'sqft') return 'sq.ft';
  return '#';
}

/**
 * Step 2 itemized financial & operational inputs (14 fields).
 *
 * Every field accepts a user-provided estimate OR can be explicitly marked
 * unavailable. Blank/unavailable inputs are never coerced to zero and are
 * reported as missing downstream. Required/optional badges come from the
 * category input profile in the versioned registry.
 */
export default function FinancialInputsSection({
  category,
  values,
  errors,
  onChange,
  onToggleUnavailable,
}: FinancialInputsSectionProps) {
  const profile = category.trim() ? getCategoryInputProfile(category.trim()) : null;
  const requiredKeys = new Set(profile?.required_financial_inputs ?? []);
  const optionalKeys = new Set(profile?.optional_financial_inputs ?? []);
  const providedCount = countProvidedFinancialInputs(values);
  const unavailableCount = FINANCIAL_INPUT_KEYS.filter((key) => values[key] === null).length;

  return (
    <div className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="material-symbols-outlined text-primary text-[20px]">receipt_long</span>
          <h3 className="text-[15px] font-semibold text-foreground">
            Itemized Cost, Sales &amp; Operations Inputs
          </h3>
          <span className="ml-auto text-[11px] font-mono text-muted-foreground">
            {providedCount}/{FINANCIAL_INPUT_KEYS.length} provided
            {unavailableCount > 0 ? ` • ${unavailableCount} marked unavailable` : ''}
          </span>
        </div>
        <p className="text-[12px] text-muted-foreground leading-relaxed max-w-4xl">
          Enter your own estimate for any field you know (all amounts in PKR). If you do not know a
          value, leave it blank or use <strong className="text-foreground">Mark unavailable</strong> —
          unavailable inputs are stored as unavailable, are never silently converted to zero, and are
          reported as missing in the preliminary assessment. Inputs marked{' '}
          <strong className="text-primary">Required</strong> are needed by your selected category for
          a complete financial analysis; <strong className="text-foreground">Optional</strong> inputs
          can be skipped.
        </p>
        {!profile && (
          <p className="text-[11px] text-muted-foreground">
            Select a business category in Step 1 to see which inputs are required or optional for your
            category.
          </p>
        )}
      </div>

      {FINANCIAL_INPUT_GROUPS.map((group) => {
        const definitions = FINANCIAL_INPUT_DEFINITIONS.filter((def) => def.group === group.id);
        return (
          <div key={group.id} className="flex flex-col gap-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-[12px] uppercase tracking-wider font-semibold text-muted-foreground">
                {group.title}
              </span>
              <span className="text-[11px] text-muted-foreground">{group.description}</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {definitions.map((def) => {
                const value = values[def.key];
                const isUnavailable = value === null;
                const isRequired = requiredKeys.has(def.key);
                const isOptional = optionalKeys.has(def.key);
                const fieldError = errors[`financial_inputs.${def.key}`];
                const inputId = `financial-input-${def.key}`;

                return (
                  <div
                    key={def.key}
                    className="bg-card border border-border rounded-xl p-3.5 flex flex-col gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <label
                        htmlFor={inputId}
                        className="text-[13px] font-semibold text-foreground leading-snug"
                      >
                        {def.label}
                      </label>
                      {isRequired ? (
                        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border border-primary text-primary bg-primary/10">
                          Required
                        </span>
                      ) : isOptional ? (
                        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border border-border text-muted-foreground bg-muted">
                          Optional
                        </span>
                      ) : null}
                    </div>

                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground font-mono pointer-events-none">
                        {unitPrefix(def.unit)}
                      </span>
                      <input
                        id={inputId}
                        type="number"
                        inputMode="numeric"
                        min={def.min}
                        max={def.max}
                        step={1}
                        disabled={isUnavailable}
                        value={isUnavailable ? '' : typeof value === 'number' ? value : ''}
                        placeholder={isUnavailable ? 'Unavailable' : def.placeholder}
                        onChange={(e) => onChange(def.key, e.target.value)}
                        aria-invalid={fieldError ? true : undefined}
                        className="w-full bg-background/60 border border-border rounded-lg pl-14 pr-3 py-2 text-[14px] font-mono text-foreground focus:outline-none focus:border-primary transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      />
                    </div>

                    <span className="text-[11px] text-muted-foreground leading-relaxed">
                      {def.description}
                    </span>

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleUnavailable(def.key)}
                        className={`text-[11px] font-medium px-2.5 py-1 rounded-lg border transition-colors ${
                          isUnavailable
                            ? 'border-primary text-primary bg-primary/10 hover:bg-primary/20'
                            : 'border-border text-muted-foreground hover:text-foreground hover:bg-muted'
                        }`}
                      >
                        {isUnavailable ? 'Enter value' : 'Mark unavailable'}
                      </button>
                      {isUnavailable && (
                        <span className="text-[10px] text-muted-foreground">
                          Stored as unavailable — not zero
                        </span>
                      )}
                    </div>

                    {fieldError && (
                      <span className="text-destructive text-[12px]">{fieldError}</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
