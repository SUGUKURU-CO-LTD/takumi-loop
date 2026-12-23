/**
 * Standalone Method B Tabular Business Test Evaluator
 *
 * Implements conventional table-driven business assertions directly from the
 * same public specifications (GEPS / GECS manuals, tax-rate rounding rules,
 * NTA issuer lookup rules) WITHOUT importing `core/adapters/`, `core/engine/`,
 * or reading `covered_by_method_b` flags.
 *
 * Realistic blind spots typical of spreadsheet/tabular tests:
 * - Checks exact `IBT-010` / `IBT-011` string values, NOT JP PINT XML cardinality
 *   (`ibt_010_count` / `ibt_011_count` 0..1), so a duplicate `IBT-010` passes!
 * - Single-tool assertions do NOT verify cross-tool parity between
 *   `lookup_invoice_issuer` and `verify_counterparty` (`UNCOVERED`).
 * - When independent expected inputs are missing (`UNSPECIFIED` destination,
 *   missing `expected_gecs_invoice_id`, `unspecified` rounding mode, or
 *   unconfirmed NTA CSV future expiration supply), there is no REVIEW-isolation
 *   row in the test table (`UNCOVERED`).
 */
import type { BenchmarkCase } from './unseen/cases-v1.js';
import type {
  InvoiceRoundingInput,
  InvoiceVerificationInput,
} from '../core/adapters/jp-invoice.js';
import type { IssuerHistoryInput, IssuerPeriod } from '../core/adapters/jp-issuer.js';

export type TabularEvalStatus = 'PASS' | 'FAIL' | 'REVIEW' | 'ERROR' | 'UNCOVERED';

function roundTaxYen(
  subtotal: number,
  ratePercent: 10 | 8,
  mode: 'round_half_up' | 'floor' | 'ceil',
): number {
  const scaled = subtotal * ratePercent;
  if (mode === 'floor') return Math.floor(scaled / 100);
  if (mode === 'ceil') return Math.floor((scaled + 99) / 100);
  return Math.floor((scaled + 50) / 100);
}

function buildPeriods(rows: IssuerHistoryInput['source_rows']): IssuerPeriod[] {
  if (rows.length === 0) return [];
  const sorted = [...rows].sort((a, b) => a.sequence_number - b.sequence_number);
  const latest = sorted.find((r) => r.latest === '1') ?? sorted[sorted.length - 1];
  if (latest?.process === '99' || sorted.every((r) => r.process === '99')) {
    return [];
  }
  const byReg = new Map<string, typeof sorted>();
  for (const row of sorted) {
    if (row.process === '99') continue;
    const reg = row.registration_date?.trim();
    if (!reg) continue;
    const bucket = byReg.get(reg) ?? [];
    bucket.push(row);
    byReg.set(reg, bucket);
  }
  const out: IssuerPeriod[] = [];
  for (const [regDate, group] of byReg.entries()) {
    const last = group[group.length - 1];
    out.push({
      registration_date: regDate,
      cancellation_date: last?.cancel_date?.trim() || null,
      expiration_date: last?.expire_date?.trim() || null,
    });
  }
  return out.sort((a, b) => a.registration_date.localeCompare(b.registration_date));
}

function checkRegistered(periods: ReadonlyArray<IssuerPeriod>, refDate: string): boolean | null {
  if (periods.length === 0) return null;
  return periods.some(
    (p) =>
      refDate >= p.registration_date &&
      (p.cancellation_date === null || refDate < p.cancellation_date) &&
      (p.expiration_date === null || refDate < p.expiration_date),
  );
}

function periodsMatch(a: ReadonlyArray<IssuerPeriod>, b: ReadonlyArray<IssuerPeriod>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const pa = a[i];
    const pb = b[i];
    if (
      !pa ||
      !pb ||
      pa.registration_date !== pb.registration_date ||
      pa.cancellation_date !== pb.cancellation_date ||
      pa.expiration_date !== pb.expiration_date
    ) {
      return false;
    }
  }
  return true;
}

export function evaluateWithMethodB(bc: BenchmarkCase): TabularEvalStatus {
  switch (bc.rule_kind) {
    case 'inv_destination': {
      const input = bc.payload as InvoiceVerificationInput;
      if (input.buyer_designated_destination === 'UNSPECIFIED') {
        return 'UNCOVERED';
      }
      if (input.buyer_designated_destination === 'PRIVATE_COMPANY') {
        return 'PASS';
      }
      if (input.buyer_designated_destination === 'GECS') {
        if (!input.expected_gecs_invoice_id) return 'UNCOVERED';
        const ok010 = input.observed.ibt_010_buyer_reference === 'GECS';
        const ok011 = input.observed.ibt_011_project_reference === input.expected_gecs_invoice_id;
        // Intentional realistic omission: does NOT verify ibt_010_count / ibt_011_count (0..1)
        return ok010 && ok011 ? 'PASS' : 'FAIL';
      }
      // GEPS
      if (!input.expected_fulfillment_number) return 'UNCOVERED';
      const ok010 = input.observed.ibt_010_buyer_reference === 'GEPS';
      const ok011 = input.observed.ibt_011_project_reference === input.expected_fulfillment_number;
      return ok010 && ok011 ? 'PASS' : 'FAIL';
    }

    case 'inv_rounding': {
      const input = bc.payload as InvoiceRoundingInput;
      if (input.configured_rounding_mode === 'unspecified') {
        return 'UNCOVERED';
      }
      const subtotal = input.line_amounts_excl_tax.reduce((sum, amt) => sum + amt, 0);
      const expected = roundTaxYen(subtotal, input.tax_rate_percent, input.configured_rounding_mode);
      return input.observed_tax_amount_yen === expected ? 'PASS' : 'FAIL';
    }

    case 'issuer_boundary': {
      const input = bc.payload as IssuerHistoryInput;
      if (!input.reference_date) return 'UNCOVERED';
      if (input.observed_lookup.kind !== 'ok') return 'FAIL';
      const periods = buildPeriods(input.source_rows);
      const expected = checkRegistered(periods, input.reference_date);
      return (input.observed_lookup.was_registered_on_reference_date ?? null) === expected
        ? 'PASS'
        : 'FAIL';
    }

    case 'issuer_reregistration': {
      const input = bc.payload as IssuerHistoryInput;
      const expectedPeriods = buildPeriods(input.source_rows);
      if (expectedPeriods.length < 2) return 'UNCOVERED';
      if (input.observed_lookup.kind !== 'ok') return 'FAIL';
      if (!periodsMatch(expectedPeriods, input.observed_lookup.periods ?? [])) return 'FAIL';
      if (input.reference_date !== undefined) {
        const expected = checkRegistered(expectedPeriods, input.reference_date);
        if ((input.observed_lookup.was_registered_on_reference_date ?? null) !== expected) {
          return 'FAIL';
        }
      }
      return 'PASS';
    }

    case 'issuer_future_expire':
      // Standard tabular tests do not encode unconfirmed NTA CSV supply conditions as REVIEW.
      return 'UNCOVERED';

    case 'issuer_notfound_unavailable': {
      const input = bc.payload as IssuerHistoryInput;
      if (input.expect_data_unavailable) {
        return input.observed_lookup.kind === 'error' &&
          input.observed_lookup.error_code === 'DATA_UNAVAILABLE'
          ? 'PASS'
          : 'FAIL';
      }
      if (input.expect_invalid_input) {
        return input.observed_lookup.kind === 'error' &&
          input.observed_lookup.error_code === 'INVALID_INPUT'
          ? 'PASS'
          : 'FAIL';
      }
      const periods = buildPeriods(input.source_rows);
      if (periods.length === 0) {
        return input.observed_lookup.kind === 'ok' &&
          input.observed_lookup.status === 'not_found' &&
          input.observed_lookup.was_registered_on_reference_date === null
          ? 'PASS'
          : 'FAIL';
      }
      return 'UNCOVERED';
    }

    case 'issuer_cross_tool':
      // Single-tool tabular tests do not assert cross-tool consistency.
      return 'UNCOVERED';

    case 'issuer_privacy': {
      const input = bc.payload as IssuerHistoryInput;
      if (input.observed_lookup.kind !== 'ok' || input.observed_lookup.status === 'not_found') {
        return 'UNCOVERED';
      }
      const sorted = [...input.source_rows].sort((a, b) => a.sequence_number - b.sequence_number);
      const latest = sorted.find((r) => r.latest === '1') ?? sorted[sorted.length - 1];
      if (latest?.kind === '2') return 'UNCOVERED';
      return input.observed_lookup.corporate_name === null &&
        input.observed_lookup.location === null &&
        input.observed_lookup.country === null
        ? 'PASS'
        : 'FAIL';
    }
  }
}
