/**
 * Standalone Method A Baseline Evaluator
 *
 * Models what the existing unit tests in `mcp-houjin-bangou` (`fd5775f7`:
 * `tests/unit/invoice-repository.test.ts` and `tests/unit/lookup-invoice-issuer.test.ts`)
 * actually verify — written independently WITHOUT importing `core/adapters/`,
 * `core/engine/`, or reading `covered_by_method_a` flags.
 *
 * Scope covered by the real unit tests in `mcp-houjin-bangou`:
 * - Invoice issuer registration/cancel/expire boundaries (single period & re-registration)
 * - `not_found` (`status === 'not_found' && was_registered_on_reference_date === null`)
 * - `DATA_UNAVAILABLE` and `INVALID_INPUT` distinction
 * - Individual / unknown privacy masking (`kind !== '2'` => name/location/country all null)
 *
 * Explicitly NOT covered by those unit tests (returns `UNCOVERED`):
 * - JP PINT / GEPS / GECS digital invoice destination rules (`inv_destination`)
 * - Invoice tax-rate rounding rules (`inv_rounding`)
 * - Future expiration date vs `data_as_of` CSV supply-condition isolation (`issuer_future_expire`)
 * - Cross-tool parity between `lookup_invoice_issuer` and `verify_counterparty` (`issuer_cross_tool`)
 */
import type { BenchmarkCase } from './unseen/cases-v1.js';
import type { IssuerHistoryInput, IssuerPeriod } from '../core/adapters/jp-issuer.js';

export type BaselineEvalStatus = 'PASS' | 'FAIL' | 'REVIEW' | 'ERROR' | 'UNCOVERED';

function buildPeriodsFromRows(rows: IssuerHistoryInput['source_rows']): IssuerPeriod[] {
  if (rows.length === 0) return [];
  const sorted = [...rows].sort((a, b) => a.sequence_number - b.sequence_number);
  const latest = sorted.find((r) => r.latest === '1') ?? sorted[sorted.length - 1];
  if (latest?.process === '99' || sorted.every((r) => r.process === '99')) {
    return [];
  }
  const byReg = new Map<string, typeof sorted>();
  for (const r of sorted) {
    if (r.process === '99') continue;
    const reg = r.registration_date?.trim();
    if (!reg) continue;
    const list = byReg.get(reg) ?? [];
    list.push(r);
    byReg.set(reg, list);
  }
  const periods: IssuerPeriod[] = [];
  for (const [regDate, group] of byReg.entries()) {
    const last = group[group.length - 1];
    periods.push({
      registration_date: regDate,
      cancellation_date: last?.cancel_date?.trim() || null,
      expiration_date: last?.expire_date?.trim() || null,
    });
  }
  return periods.sort((a, b) => a.registration_date.localeCompare(b.registration_date));
}

function isRegisteredOn(periods: ReadonlyArray<IssuerPeriod>, referenceDate: string): boolean | null {
  if (periods.length === 0) return null;
  return periods.some((p) => {
    const geReg = referenceDate >= p.registration_date;
    const ltCancel = p.cancellation_date === null || referenceDate < p.cancellation_date;
    const ltExpire = p.expiration_date === null || referenceDate < p.expiration_date;
    return geReg && ltCancel && ltExpire;
  });
}

function periodsEqual(a: ReadonlyArray<IssuerPeriod>, b: ReadonlyArray<IssuerPeriod>): boolean {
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

export function evaluateWithMethodA(bc: BenchmarkCase): BaselineEvalStatus {
  switch (bc.rule_kind) {
    case 'inv_destination':
    case 'inv_rounding':
    case 'issuer_future_expire':
    case 'issuer_cross_tool':
      return 'UNCOVERED';

    case 'issuer_boundary': {
      const input = bc.payload as IssuerHistoryInput;
      if (!input.reference_date) return 'UNCOVERED';
      if (input.observed_lookup.kind !== 'ok') return 'FAIL';
      const periods = buildPeriodsFromRows(input.source_rows);
      const expected = isRegisteredOn(periods, input.reference_date);
      const actual = input.observed_lookup.was_registered_on_reference_date ?? null;
      return actual === expected ? 'PASS' : 'FAIL';
    }

    case 'issuer_reregistration': {
      const input = bc.payload as IssuerHistoryInput;
      const expectedPeriods = buildPeriodsFromRows(input.source_rows);
      if (expectedPeriods.length < 2) return 'UNCOVERED';
      if (input.observed_lookup.kind !== 'ok') return 'FAIL';
      const actualPeriods = input.observed_lookup.periods ?? [];
      if (!periodsEqual(expectedPeriods, actualPeriods)) return 'FAIL';
      if (input.reference_date !== undefined) {
        const expected = isRegisteredOn(expectedPeriods, input.reference_date);
        const actual = input.observed_lookup.was_registered_on_reference_date ?? null;
        if (actual !== expected) return 'FAIL';
      }
      return 'PASS';
    }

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
      const periods = buildPeriodsFromRows(input.source_rows);
      if (periods.length === 0) {
        if (input.observed_lookup.kind !== 'ok') return 'FAIL';
        if (input.observed_lookup.status !== 'not_found') return 'FAIL';
        if (input.observed_lookup.was_registered_on_reference_date !== null) return 'FAIL';
        return 'PASS';
      }
      return 'UNCOVERED';
    }

    case 'issuer_privacy': {
      const input = bc.payload as IssuerHistoryInput;
      if (input.observed_lookup.kind !== 'ok' || input.observed_lookup.status === 'not_found') {
        return 'UNCOVERED';
      }
      const sorted = [...input.source_rows].sort((a, b) => a.sequence_number - b.sequence_number);
      const latest = sorted.find((r) => r.latest === '1') ?? sorted[sorted.length - 1];
      if (latest?.kind === '2') return 'UNCOVERED';
      const leaked =
        input.observed_lookup.corporate_name !== null ||
        input.observed_lookup.location !== null ||
        input.observed_lookup.country !== null;
      return leaked ? 'FAIL' : 'PASS';
    }
  }
}
