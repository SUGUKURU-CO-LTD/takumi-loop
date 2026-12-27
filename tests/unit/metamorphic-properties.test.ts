import { describe, expect, it } from 'vitest';
import {
  evaluateInvoiceTaxRounding,
  type ProcurementDestination,
} from '../../core/adapters/jp-invoice.js';
import {
  buildExpectedPeriods,
  evaluateFutureExpiration,
  evaluateFutureRegistration,
  evaluateIssuerBoundary,
  expectedRegisteredOnDate,
  type IssuerHistoryInput,
} from '../../core/adapters/jp-issuer.js';
import {
  parseJpPintInvoiceXml,
  verifyJpPintInvoiceXml,
} from '../../core/adapters/jp-pint-xml.js';
import {
  addDaysIso,
  assertProperty,
  createSeededRng,
  makeSeeds,
  type SeededRng,
} from '../helpers/property-arb.js';

type RoundingMode = 'round_half_up' | 'floor' | 'ceil';
const CONCRETE_MODES: ReadonlyArray<RoundingMode> = ['floor', 'round_half_up', 'ceil'];

function refRoundedTax(subtotalYen: number, ratePercent: 8 | 10, mode: RoundingMode): number {
  const scaled = subtotalYen * ratePercent;
  if (mode === 'floor') return Math.floor(scaled / 100);
  if (mode === 'ceil') return Math.floor((scaled + 99) / 100);
  return Math.floor((scaled + 50) / 100);
}

function refLineLevelTax(
  lines: ReadonlyArray<number>,
  ratePercent: 8 | 10,
  mode: RoundingMode,
): number {
  return lines.reduce((sum, amount) => sum + refRoundedTax(amount, ratePercent, mode), 0);
}

function findPassingTaxViaAdapter(
  ratePercent: 8 | 10,
  mode: RoundingMode,
  lines: ReadonlyArray<number>,
  dataAsOf = '2026-12-24',
): number {
  const subtotal = lines.reduce((acc, n) => acc + n, 0);
  const center = Math.floor((subtotal * ratePercent) / 100);
  const matches: number[] = [];
  for (let candidate = Math.max(0, center - 1); candidate <= center + 2; candidate += 1) {
    const res = evaluateInvoiceTaxRounding({
      case_id: `probe-${mode}`,
      label: `probe-${mode}`,
      tax_rate_percent: ratePercent,
      configured_rounding_mode: mode,
      line_amounts_excl_tax: lines,
      observed_tax_amount_yen: candidate,
      data_as_of: dataAsOf,
    });
    if (res.status === 'PASS') matches.push(candidate);
  }
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

function makeIssuerRow(overrides: {
  sequence_number: number;
  process?: string;
  kind?: string;
  registration_date: string | null;
  update_date?: string | null;
  cancel_date?: string | null;
  expire_date?: string | null;
  latest: '0' | '1';
}): IssuerHistoryInput['source_rows'][number] {
  return {
    sequence_number: overrides.sequence_number,
    process: overrides.process ?? '01',
    kind: overrides.kind ?? '2',
    registration_date: overrides.registration_date,
    update_date: overrides.update_date ?? null,
    cancel_date: overrides.cancel_date ?? null,
    expire_date: overrides.expire_date ?? null,
    latest: overrides.latest,
  };
}

function encodeCharRefs(text: string, rng: SeededRng): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const roll = rng.int(0, 2);
    if (roll === 0) {
      out += ch;
    } else if (roll === 1) {
      const hex = cp.toString(16);
      out += `&#x${rng.bool() ? hex.toUpperCase() : hex};`;
    } else {
      out += `&#${cp};`;
    }
  }
  return out;
}

function wrapTextValue(
  text: string,
  rng: SeededRng,
  options: { useCdata: boolean; useCharRefs: boolean; padWhitespace: boolean },
): string {
  let body: string;
  if (options.useCdata && rng.bool(0.55) && !text.includes(']]>')) {
    body = `<![CDATA[${text}]]>`;
  } else if (options.useCharRefs && rng.bool(0.75)) {
    body = encodeCharRefs(text, rng);
  } else {
    body = text;
  }
  if (!options.padWhitespace || !rng.bool(0.55)) {
    return body;
  }
  const padChoices = [' ', '  ', '\t', '\n  ', '\r\n    '];
  return `${rng.pick(padChoices)}${body}${rng.pick(padChoices)}`;
}

interface GeneratedInvoiceSpec {
  customizationId: string;
  issueDate: string;
  documentCurrencyCode: string;
  destination: ProcurementDestination;
  expectedId: string | null;
  buyerRefs: string[];
  projectRef: string | null;
  lines: Array<{
    id: string;
    amount: number;
    category: 'S' | 'AA' | 'O' | 'AAA';
    percent: number | null;
  }>;
  subtotals: Array<{
    taxableAmount: number;
    taxAmount: number;
    currencyId: string;
    category: 'S' | 'AA' | 'AAA';
    percent: number;
  }>;
  roundingMode: 'round_half_up' | 'floor' | 'ceil' | 'unspecified' | undefined;
  transforms: {
    addBom: boolean;
    reindent: boolean;
    renamePrefixes: boolean;
    cbcAlias: string;
    cacAlias: string;
    insertComments: boolean;
    useCdata: boolean;
    useCharRefs: boolean;
    padTextWhitespace: boolean;
  };
}

function renderInvoiceXml(spec: GeneratedInvoiceSpec, transformed: boolean): string {
  const t = spec.transforms;
  const cbc = transformed && t.renamePrefixes ? t.cbcAlias : 'cbc';
  const cac = transformed && t.renamePrefixes ? t.cacAlias : 'cac';
  const nl = transformed && t.reindent ? '\r\n' : '\n';
  const ind = transformed && t.reindent ? '    ' : '  ';
  const comment = (label: string): string =>
    transformed && t.insertComments ? `<!-- ${label} -->${nl}` : '';
  const val = (raw: string): string =>
    transformed
      ? wrapTextValue(raw, createSeededRng(raw.length * 31 + spec.lines.length + (t.useCdata ? 7 : 3) + t.cbcAlias.charCodeAt(0)), {
          useCdata: t.useCdata,
          useCharRefs: t.useCharRefs,
          padWhitespace: t.padTextWhitespace,
        })
      : raw;

  const parts: string[] = [];
  if (transformed && t.addBom) parts.push('\uFEFF');
  parts.push(comment('before root'));
  parts.push(
    `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:${cac}="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:${cbc}="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">${nl}`,
  );
  parts.push(`${ind}${comment('header')}`);
  parts.push(`${ind}<${cbc}:CustomizationID>${val(spec.customizationId)}</${cbc}:CustomizationID>${nl}`);
  parts.push(`${ind}<${cbc}:IssueDate>${val(spec.issueDate)}</${cbc}:IssueDate>${nl}`);
  parts.push(
    `${ind}<${cbc}:DocumentCurrencyCode>${val(spec.documentCurrencyCode)}</${cbc}:DocumentCurrencyCode>${nl}`,
  );

  for (const ref of spec.buyerRefs) {
    parts.push(`${ind}<${cbc}:BuyerReference>${val(ref)}</${cbc}:BuyerReference>${nl}`);
  }

  if (spec.projectRef !== null) {
    parts.push(
      `${ind}<${cac}:ProjectReference>${nl}${ind}${ind}<${cbc}:ID>${val(spec.projectRef)}</${cbc}:ID>${nl}${ind}</${cac}:ProjectReference>${nl}`,
    );
  }

  parts.push(`${ind}${comment('lines section')}`);
  for (const line of spec.lines) {
    parts.push(`${ind}<${cac}:InvoiceLine>${nl}`);
    parts.push(`${ind}${ind}<${cbc}:ID>${val(line.id)}</${cbc}:ID>${nl}`);
    parts.push(
      `${ind}${ind}<${cbc}:LineExtensionAmount currencyID="JPY">${val(String(line.amount))}</${cbc}:LineExtensionAmount>${nl}`,
    );
    parts.push(`${ind}${ind}<${cac}:Item>${nl}`);
    parts.push(`${ind}${ind}${ind}<${cac}:ClassifiedTaxCategory>${nl}`);
    parts.push(`${ind}${ind}${ind}${ind}<${cbc}:ID>${val(line.category)}</${cbc}:ID>${nl}`);
    if (line.percent !== null) {
      parts.push(
        `${ind}${ind}${ind}${ind}<${cbc}:Percent>${val(String(line.percent))}</${cbc}:Percent>${nl}`,
      );
    }
    parts.push(
      `${ind}${ind}${ind}${ind}<${cac}:TaxScheme><${cbc}:ID>VAT</${cbc}:ID></${cac}:TaxScheme>${nl}`,
    );
    parts.push(`${ind}${ind}${ind}</${cac}:ClassifiedTaxCategory>${nl}`);
    parts.push(`${ind}${ind}</${cac}:Item>${nl}`);
    parts.push(`${ind}</${cac}:InvoiceLine>${nl}`);
  }

  parts.push(`${ind}${comment('tax total section')}`);
  parts.push(`${ind}<${cac}:TaxTotal>${nl}`);
  for (const sub of spec.subtotals) {
    parts.push(`${ind}${ind}<${cac}:TaxSubtotal>${nl}`);
    parts.push(
      `${ind}${ind}${ind}<${cbc}:TaxableAmount currencyID="${sub.currencyId}">${val(String(sub.taxableAmount))}</${cbc}:TaxableAmount>${nl}`,
    );
    parts.push(
      `${ind}${ind}${ind}<${cbc}:TaxAmount currencyID="${sub.currencyId}">${val(String(sub.taxAmount))}</${cbc}:TaxAmount>${nl}`,
    );
    parts.push(`${ind}${ind}${ind}<${cac}:TaxCategory>${nl}`);
    parts.push(`${ind}${ind}${ind}${ind}<${cbc}:ID>${val(sub.category)}</${cbc}:ID>${nl}`);
    parts.push(`${ind}${ind}${ind}${ind}<${cbc}:Percent>${val(String(sub.percent))}</${cbc}:Percent>${nl}`);
    parts.push(`${ind}${ind}${ind}${ind}<${cac}:TaxScheme><${cbc}:ID>VAT</${cbc}:ID></${cac}:TaxScheme>${nl}`);
    parts.push(`${ind}${ind}${ind}</${cac}:TaxCategory>${nl}`);
    parts.push(`${ind}${ind}</${cac}:TaxSubtotal>${nl}`);
  }
  parts.push(`${ind}</${cac}:TaxTotal>${nl}`);
  parts.push(`</Invoice>`);
  parts.push(comment('after root'));
  return parts.join('');
}

describe('property-arb helper contract', () => {
  it('reproduces identical sequences for identical seeds and reports seed + input JSON on failure', () => {
    const a = createSeededRng(424242);
    const b = createSeededRng(424242);
    expect(a.array(8, 8, (r) => r.int(0, 10_000))).toEqual(
      b.array(8, 8, (r) => r.int(0, 10_000)),
    );
    expect(addDaysIso('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDaysIso('2024-02-29', 1)).toBe('2024-03-01');
    expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28');

    let caughtMessage = '';
    try {
      assertProperty({
        name: 'synthetic-failure-report-check',
        seeds: [1337],
        generate: (rng) => ({ amount: rng.int(10, 99), tag: rng.xmlSafeString(4, 4) }),
        run: (input) => {
          throw new Error(`boom:${input.amount}`);
        },
      });
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : String(err);
    }
    expect(caughtMessage).toContain('synthetic-failure-report-check');
    expect(caughtMessage).toContain('seed=1337');
    expect(caughtMessage).toContain('"amount":');
    expect(caughtMessage).toContain('"tag":');
    expect(caughtMessage).toContain('boom:');
  });
});

describe('Domain (a): INV-02 tax-rate rounding metamorphic properties (350 seeds each)', () => {
  it('maintains monotonicity (floor <= round_half_up <= ceil) and ceil - floor <= 1 for 8% and 10%', () => {
    const summary = assertProperty({
      name: 'inv02-rounding-monotonicity-and-unit-bound',
      seeds: makeSeeds(350, 10_001),
      generate: (rng) => ({
        rate: rng.pick([8, 10] as const),
        lines: rng.array(0, 12, (r) => r.int(0, 2_500_000)),
      }),
      run: ({ rate, lines }) => {
        const floorTax = findPassingTaxViaAdapter(rate, 'floor', lines);
        const halfUpTax = findPassingTaxViaAdapter(rate, 'round_half_up', lines);
        const ceilTax = findPassingTaxViaAdapter(rate, 'ceil', lines);

        expect(floorTax).toBeLessThanOrEqual(halfUpTax);
        expect(halfUpTax).toBeLessThanOrEqual(ceilTax);
        expect(ceilTax - floorTax).toBeLessThanOrEqual(1);

        const subtotal = lines.reduce((acc, n) => acc + n, 0);
        const exact = (subtotal * rate) % 100 === 0;
        expect(ceilTax === floorTax).toBe(exact);

        for (const mode of CONCRETE_MODES) {
          const expected = refRoundedTax(subtotal, rate, mode);
          const below = evaluateInvoiceTaxRounding({
            case_id: `below-${mode}`,
            label: `below-${mode}`,
            tax_rate_percent: rate,
            configured_rounding_mode: mode,
            line_amounts_excl_tax: lines,
            observed_tax_amount_yen: expected - 1,
            data_as_of: '2026-12-24',
          });
          const above = evaluateInvoiceTaxRounding({
            case_id: `above-${mode}`,
            label: `above-${mode}`,
            tax_rate_percent: rate,
            configured_rounding_mode: mode,
            line_amounts_excl_tax: lines,
            observed_tax_amount_yen: expected + 1,
            data_as_of: '2026-12-24',
          });
          expect(below.status).toBe('FAIL');
          expect(below.diffs).toHaveLength(1);
          expect(above.status).toBe('FAIL');
          expect(above.diffs).toHaveLength(1);
        }
      },
    });
    expect(summary.checked).toBe(350);
  });

  it('is permutation-invariant under arbitrary line shuffling for both PASS and FAIL observations', () => {
    const summary = assertProperty({
      name: 'inv02-permutation-invariance',
      seeds: makeSeeds(350, 11_001),
      generate: (rng) => {
        const rate = rng.pick([8, 10] as const);
        const mode = rng.pick(CONCRETE_MODES);
        const lines = rng.array(2, 16, (r) => r.int(0, 500_000));
        const permuted = rng.shuffle(lines);
        const subtotal = lines.reduce((acc, n) => acc + n, 0);
        const expectedTax = refRoundedTax(subtotal, rate, mode);
        const lineSum = refLineLevelTax(lines, rate, mode);
        const wrongObserved = lineSum !== expectedTax ? lineSum : expectedTax + 1;
        return { rate, mode, lines, permuted, expectedTax, wrongObserved };
      },
      run: ({ rate, mode, lines, permuted, expectedTax, wrongObserved }) => {
        const basePass = evaluateInvoiceTaxRounding({
          case_id: 'base-pass',
          label: 'base',
          tax_rate_percent: rate,
          configured_rounding_mode: mode,
          line_amounts_excl_tax: lines,
          observed_tax_amount_yen: expectedTax,
          data_as_of: '2026-12-24',
        });
        const permPass = evaluateInvoiceTaxRounding({
          case_id: 'perm-pass',
          label: 'perm',
          tax_rate_percent: rate,
          configured_rounding_mode: mode,
          line_amounts_excl_tax: permuted,
          observed_tax_amount_yen: expectedTax,
          data_as_of: '2026-12-24',
        });
        expect(basePass.status).toBe('PASS');
        expect(permPass.status).toBe('PASS');
        expect(permPass.expected_summary).toBe(basePass.expected_summary);
        expect(permPass.reason).toBe(basePass.reason);

        const baseFail = evaluateInvoiceTaxRounding({
          case_id: 'base-fail',
          label: 'base',
          tax_rate_percent: rate,
          configured_rounding_mode: mode,
          line_amounts_excl_tax: lines,
          observed_tax_amount_yen: wrongObserved,
          data_as_of: '2026-12-24',
        });
        const permFail = evaluateInvoiceTaxRounding({
          case_id: 'perm-fail',
          label: 'perm',
          tax_rate_percent: rate,
          configured_rounding_mode: mode,
          line_amounts_excl_tax: permuted,
          observed_tax_amount_yen: wrongObserved,
          data_as_of: '2026-12-24',
        });
        expect(baseFail.status).toBe('FAIL');
        expect(permFail.status).toBe('FAIL');
        expect(permFail.expected_summary).toBe(baseFail.expected_summary);
        expect(permFail.reason).toBe(baseFail.reason);
        expect(permFail.diffs).toEqual(baseFail.diffs);
      },
    });
    expect(summary.checked).toBe(350);
  });

  it('preserves rate-level expected tax under line splitting (A + B -> A, B) and flags line-level rounding mismatch', () => {
    let divergentCasesObserved = 0;
    const summary = assertProperty({
      name: 'inv02-line-split-and-line-level-detection',
      seeds: makeSeeds(350, 12_001),
      generate: (rng) => {
        const rate = rng.pick([8, 10] as const);
        const mode = rng.pick(CONCRETE_MODES);
        const rest = rng.array(0, 6, (r) => r.int(0, 50_000));
        // Bias half the seeds toward small fractional amounts that guarantee divergence.
        const useDivergentPair = rng.bool(0.6);
        let a: number;
        let b: number;
        if (useDivergentPair) {
          if (rate === 10) {
            if (mode === 'floor') {
              a = 5;
              b = 5;
            } else if (mode === 'ceil') {
              a = 1;
              b = 1;
            } else {
              a = 4;
              b = 4;
            }
          } else {
            if (mode === 'floor') {
              a = 7;
              b = 7;
            } else if (mode === 'ceil') {
              a = 1;
              b = 1;
            } else {
              a = 6;
              b = 6;
            }
          }
          const mult = rng.int(0, 40) * 100;
          a += mult;
          b += rng.int(0, 40) * 100;
        } else {
          a = rng.int(0, 100_000);
          b = rng.int(0, 100_000);
        }
        const merged = [...rest, a + b];
        const split = [...rest, a, b];
        return { rate, mode, merged, split };
      },
      run: ({ rate, mode, merged, split }) => {
        const subtotal = merged.reduce((acc, n) => acc + n, 0);
        const expectedTax = refRoundedTax(subtotal, rate, mode);
        const mergedPass = evaluateInvoiceTaxRounding({
          case_id: 'merged',
          label: 'merged',
          tax_rate_percent: rate,
          configured_rounding_mode: mode,
          line_amounts_excl_tax: merged,
          observed_tax_amount_yen: expectedTax,
          data_as_of: '2026-12-24',
        });
        const splitPass = evaluateInvoiceTaxRounding({
          case_id: 'split',
          label: 'split',
          tax_rate_percent: rate,
          configured_rounding_mode: mode,
          line_amounts_excl_tax: split,
          observed_tax_amount_yen: expectedTax,
          data_as_of: '2026-12-24',
        });
        expect(mergedPass.status).toBe('PASS');
        expect(splitPass.status).toBe('PASS');
        expect(splitPass.expected_summary).toBe(mergedPass.expected_summary);

        const lineSumSplit = refLineLevelTax(split, rate, mode);
        if (lineSumSplit !== expectedTax) {
          divergentCasesObserved += 1;
          const badRes = evaluateInvoiceTaxRounding({
            case_id: 'line-level-bad',
            label: 'line-level-bad',
            tax_rate_percent: rate,
            configured_rounding_mode: mode,
            line_amounts_excl_tax: split,
            observed_tax_amount_yen: lineSumSplit,
            data_as_of: '2026-12-24',
          });
          expect(badRes.status).toBe('FAIL');
          expect(badRes.reason).toContain('明細別端数処理');
          expect(badRes.diffs[0]?.field).toBe('tax_amount_yen');
          expect(badRes.diffs[0]?.expected).toBe(`${expectedTax}円`);
          expect(badRes.diffs[0]?.actual).toBe(`${lineSumSplit}円`);
        }
      },
    });
    expect(summary.checked).toBe(350);
    expect(divergentCasesObserved).toBeGreaterThanOrEqual(150);
  });

  it('behaves deterministically for unspecified rounding mode and negative/non-integer line amounts', () => {
    const summary = assertProperty({
      name: 'inv02-unspecified-and-negative-determinism',
      seeds: makeSeeds(350, 13_001),
      generate: (rng) => {
        const rate = rng.pick([8, 10] as const);
        const lines = rng.array(1, 8, (r) => r.int(-10_000, 10_000));
        // Force at least one negative amount for the concrete-mode error check.
        const negIndex = rng.int(0, lines.length - 1);
        const negLines = [...lines];
        negLines[negIndex] = -rng.int(1, 10_000);
        const mode = rng.pick(CONCRETE_MODES);
        const observed = rng.int(-5_000, 50_000);
        return { rate, lines, negLines, mode, observed };
      },
      run: ({ rate, lines, negLines, mode, observed }) => {
        const unspec1 = evaluateInvoiceTaxRounding({
          case_id: 'unspec-1',
          label: 'unspec',
          tax_rate_percent: rate,
          configured_rounding_mode: 'unspecified',
          line_amounts_excl_tax: lines,
          observed_tax_amount_yen: observed,
          data_as_of: '2026-12-24',
        });
        const unspec2 = evaluateInvoiceTaxRounding({
          case_id: 'unspec-2',
          label: 'unspec',
          tax_rate_percent: rate,
          configured_rounding_mode: 'unspecified',
          line_amounts_excl_tax: lines,
          observed_tax_amount_yen: observed,
          data_as_of: '2026-12-24',
        });
        expect(unspec1).toEqual(unspec2);
        expect(unspec1.status).toBe('REVIEW');
        expect(unspec1.diffs).toEqual([]);

        const err1 = evaluateInvoiceTaxRounding({
          case_id: 'neg-1',
          label: 'neg',
          tax_rate_percent: rate,
          configured_rounding_mode: mode,
          line_amounts_excl_tax: negLines,
          observed_tax_amount_yen: observed,
          data_as_of: '2026-12-24',
        });
        const err2 = evaluateInvoiceTaxRounding({
          case_id: 'neg-2',
          label: 'neg',
          tax_rate_percent: rate,
          configured_rounding_mode: mode,
          line_amounts_excl_tax: negLines,
          observed_tax_amount_yen: observed,
          data_as_of: '2026-12-24',
        });
        expect(err1).toEqual(err2);
        expect(err1.status).toBe('ERROR');
        expect(err1.diffs).toEqual([]);
      },
    });
    expect(summary.checked).toBe(350);
  });
});

describe('Domain (b): JP-ISSUER ±1 day boundary transitions (350 seeds each)', () => {
  it('enforces single-period ±1 day state transitions and update_date non-interference', () => {
    const summary = assertProperty({
      name: 'jp-issuer-single-period-boundary-and-update-invariance',
      seeds: makeSeeds(350, 20_001),
      generate: (rng) => {
        const regDate = addDaysIso('2023-10-01', rng.int(0, 1_500));
        const endKind = rng.pick(['none', 'cancel', 'expire', 'both'] as const);
        const duration1 = rng.int(1, 730);
        const duration2 = rng.int(1, 730);
        const cancelDate =
          endKind === 'cancel' || endKind === 'both' ? addDaysIso(regDate, duration1) : null;
        const expireDate =
          endKind === 'expire' || endKind === 'both' ? addDaysIso(regDate, duration2) : null;
        const updateDateA = rng.bool(0.8) ? addDaysIso(regDate, rng.int(-365, 900)) : null;
        const updateDateB = rng.bool(0.8) ? addDaysIso(regDate, rng.int(-365, 900)) : null;
        const kind = rng.pick(['1', '2'] as const);
        return { regDate, cancelDate, expireDate, updateDateA, updateDateB, kind };
      },
      run: ({ regDate, cancelDate, expireDate, updateDateA, updateDateB, kind }) => {
        const rowsA = [
          makeIssuerRow({
            sequence_number: 1,
            kind,
            registration_date: regDate,
            update_date: updateDateA,
            cancel_date: cancelDate,
            expire_date: expireDate,
            latest: '1',
          }),
        ];
        const rowsB = [
          makeIssuerRow({
            sequence_number: 1,
            kind,
            registration_date: regDate,
            update_date: updateDateB,
            cancel_date: cancelDate,
            expire_date: expireDate,
            latest: '1',
          }),
        ];

        const periodsA = buildExpectedPeriods(rowsA);
        const periodsB = buildExpectedPeriods(rowsB);
        expect(periodsA).toEqual(periodsB);
        expect(periodsA).toEqual([
          {
            registration_date: regDate,
            cancellation_date: cancelDate,
            expiration_date: expireDate,
          },
        ]);

        const effectiveEnd =
          cancelDate !== null && expireDate !== null
            ? cancelDate < expireDate
              ? cancelDate
              : expireDate
            : (cancelDate ?? expireDate);

        const probes: Array<{ date: string; expected: boolean }> = [
          { date: addDaysIso(regDate, -1), expected: false },
          { date: regDate, expected: true },
        ];
        if (effectiveEnd !== null) {
          probes.push({ date: addDaysIso(effectiveEnd, -1), expected: true });
          probes.push({ date: effectiveEnd, expected: false });
          probes.push({ date: addDaysIso(effectiveEnd, 1), expected: false });
        }

        for (const probe of probes) {
          expect(expectedRegisteredOnDate(periodsA, probe.date)).toBe(probe.expected);
          expect(expectedRegisteredOnDate(periodsB, probe.date)).toBe(probe.expected);

          const makeInput = (
            rows: IssuerHistoryInput['source_rows'],
            observedWas: boolean,
          ): IssuerHistoryInput => ({
            registration_number: 'T1234567890123',
            reference_date: probe.date,
            data_as_of: '2026-12-24',
            nta_zenken_future_date_confirmed: true,
            source_rows: rows,
            observed_lookup: {
              kind: 'ok',
              status: 'registered',
              was_registered_on_reference_date: observedWas,
              periods: periodsA,
            },
          });

          const passA = evaluateIssuerBoundary(makeInput(rowsA, probe.expected));
          const passB = evaluateIssuerBoundary(makeInput(rowsB, probe.expected));
          const passRepeat = evaluateIssuerBoundary(makeInput(rowsA, probe.expected));
          expect(passA.status).toBe('PASS');
          expect(passB).toEqual(passA);
          expect(passRepeat).toEqual(passA);

          const failA = evaluateIssuerBoundary(makeInput(rowsA, !probe.expected));
          expect(failA.status).toBe('FAIL');
          expect(failA.diffs[0]?.field).toBe('was_registered_on_reference_date');
        }
      },
    });
    expect(summary.checked).toBe(350);
  });

  it('handles multi-period re-registration gaps, process="99" deletions, and row shuffling', () => {
    const summary = assertProperty({
      name: 'jp-issuer-multi-period-and-process99-invariance',
      seeds: makeSeeds(350, 21_001),
      generate: (rng) => {
        const periodCount = rng.int(2, 3);
        const periods: Array<{ reg: string; end: string | null; endType: 'cancel' | 'expire' }> = [];
        let cursor = addDaysIso('2023-10-01', rng.int(0, 400));
        for (let i = 0; i < periodCount; i += 1) {
          const isLast = i === periodCount - 1;
          const lengthDays = rng.int(1, 200);
          const endType = rng.pick(['cancel', 'expire'] as const);
          const end = isLast && rng.bool(0.4) ? null : addDaysIso(cursor, lengthDays);
          periods.push({ reg: cursor, end, endType });
          if (end !== null) {
            // Leave at least a 2-day gap before any re-registration.
            cursor = addDaysIso(end, rng.int(2, 120));
          }
        }

        const rows: IssuerHistoryInput['source_rows'][number][] = [];
        let seq = 1;
        for (let i = 0; i < periods.length; i += 1) {
          const p = periods[i]!;
          const isLastPeriod = i === periods.length - 1;
          // Optionally inject an earlier update row with identical reg date and mutated update_date.
          if (rng.bool(0.5)) {
            rows.push(
              makeIssuerRow({
                sequence_number: seq++,
                process: '01',
                registration_date: p.reg,
                update_date: addDaysIso(p.reg, rng.int(-30, 30)),
                cancel_date: null,
                expire_date: null,
                latest: '0',
              }),
            );
          }
          rows.push(
            makeIssuerRow({
              sequence_number: seq++,
              process: p.end === null ? '01' : p.endType === 'cancel' ? '03' : '04',
              registration_date: p.reg,
              update_date: addDaysIso(p.reg, rng.int(-60, 250)),
              cancel_date: p.endType === 'cancel' ? p.end : null,
              expire_date: p.endType === 'expire' ? p.end : null,
              latest: isLastPeriod ? '1' : '0',
            }),
          );
          // Inject non-latest process='99' deleted noise row.
          if (rng.bool(0.6)) {
            rows.push(
              makeIssuerRow({
                sequence_number: seq++,
                process: '99',
                registration_date: addDaysIso(p.reg, 1),
                update_date: addDaysIso(p.reg, 2),
                cancel_date: null,
                expire_date: null,
                latest: '0',
              }),
            );
          }
        }

        const shuffled = rng.shuffle(rows);
        const deletedLatestRows = [
          ...rows.map((r) => ({ ...r, latest: '0' as const })),
          makeIssuerRow({
            sequence_number: seq + 10,
            process: '99',
            registration_date: periods[0]!.reg,
            update_date: '2026-12-24',
            cancel_date: null,
            expire_date: null,
            latest: '1',
          }),
        ];
        return { periods, rows, shuffled, deletedLatestRows };
      },
      run: ({ periods, rows, shuffled, deletedLatestRows }) => {
        const expected = periods.map((p) => ({
          registration_date: p.reg,
          cancellation_date: p.endType === 'cancel' ? p.end : null,
          expiration_date: p.endType === 'expire' ? p.end : null,
        }));

        const builtFromOrdered = buildExpectedPeriods(rows);
        const builtFromShuffled = buildExpectedPeriods(shuffled);
        expect(builtFromOrdered).toEqual(expected);
        expect(builtFromShuffled).toEqual(expected);

        for (const p of periods) {
          expect(expectedRegisteredOnDate(builtFromShuffled, addDaysIso(p.reg, -1))).toBe(false);
          expect(expectedRegisteredOnDate(builtFromShuffled, p.reg)).toBe(true);
          if (p.end !== null) {
            expect(expectedRegisteredOnDate(builtFromShuffled, addDaysIso(p.end, -1))).toBe(true);
            expect(expectedRegisteredOnDate(builtFromShuffled, p.end)).toBe(false);
          }
        }

        // Latest process='99' erases the entire registration history.
        const deletedPeriods = buildExpectedPeriods(deletedLatestRows);
        expect(deletedPeriods).toEqual([]);
        expect(expectedRegisteredOnDate(deletedPeriods, periods[0]!.reg)).toBeNull();
      },
    });
    expect(summary.checked).toBe(350);
  });

  it('satisfies evaluateFutureExpiration invariants across -1/0/+1 day offsets around data_as_of', () => {
    const summary = assertProperty({
      name: 'jp-issuer-future-expiration-offsets',
      seeds: makeSeeds(350, 22_001),
      generate: (rng) => {
        const dataAsOf = addDaysIso('2025-01-01', rng.int(0, 730));
        const offset = rng.pick([-1, 0, 1] as const);
        const targetEnd = addDaysIso(dataAsOf, offset);
        const endField = rng.pick(['expire', 'cancel', 'both'] as const);
        const confirmed = rng.bool();
        const obsStatus = rng.pick(['registered', 'cancelled', 'expired'] as const);
        const obsWas = rng.pick([true, false, null] as const);
        const updateDateA = addDaysIso(dataAsOf, rng.int(-200, 200));
        const updateDateB = addDaysIso(dataAsOf, rng.int(-200, 200));
        return { dataAsOf, offset, targetEnd, endField, confirmed, obsStatus, obsWas, updateDateA, updateDateB };
      },
      run: ({ dataAsOf, offset, targetEnd, endField, confirmed, obsStatus, obsWas, updateDateA, updateDateB }) => {
        const buildInput = (updateDate: string): IssuerHistoryInput => ({
          registration_number: 'T1234567890123',
          reference_date: dataAsOf,
          data_as_of: dataAsOf,
          nta_zenken_future_date_confirmed: confirmed,
          source_rows: [
            makeIssuerRow({
              sequence_number: 1,
              process: '04',
              registration_date: addDaysIso(dataAsOf, -365),
              update_date: updateDate,
              cancel_date: endField === 'cancel' || endField === 'both' ? targetEnd : null,
              expire_date: endField === 'expire' || endField === 'both' ? targetEnd : null,
              latest: '1',
            }),
          ],
          observed_lookup: {
            kind: 'ok',
            status: obsStatus,
            was_registered_on_reference_date: obsWas,
          },
        });

        const resA = evaluateFutureExpiration(buildInput(updateDateA));
        const resB = evaluateFutureExpiration(buildInput(updateDateB));
        expect(resA).toEqual(resB);

        const isContradictory = (obsStatus === 'expired' || obsStatus === 'cancelled') && obsWas === true;
        if (offset <= 0) {
          expect(resA.status).toBe('NOT_APPLICABLE');
        } else if (!confirmed) {
          expect(resA.status).toBe('REVIEW');
          expect(resA.diffs.length > 0).toBe(isContradictory);
        } else {
          expect(resA.status).toBe(isContradictory ? 'FAIL' : 'PASS');
        }
      },
    });
    expect(summary.checked).toBe(350);
  });

  it('satisfies evaluateFutureRegistration invariants across -1/0/+1 day offsets and policy states', () => {
    const summary = assertProperty({
      name: 'jp-issuer-future-registration-policy-transitions',
      seeds: makeSeeds(350, 23_001),
      generate: (rng) => {
        const dataAsOf = addDaysIso('2025-01-01', rng.int(0, 730));
        const offset = rng.pick([-1, 0, 1] as const);
        const regDate = addDaysIso(dataAsOf, offset);
        const includePastPeriod = rng.bool(0.2);
        const policy = rng.pick(['undecided', 'strict_as_of', 'warn_compatible'] as const);
        const obsStatus = rng.pick(['registered', 'cancelled', 'expired', 'not_found'] as const);
        const obsWas = rng.pick([true, false, null] as const);
        const hasWarningCode = rng.bool();
        const hasWarningText = rng.bool();
        const updateDateA = addDaysIso(dataAsOf, rng.int(-200, 200));
        const updateDateB = addDaysIso(dataAsOf, rng.int(-200, 200));
        return {
          dataAsOf,
          offset,
          regDate,
          includePastPeriod,
          policy,
          obsStatus,
          obsWas,
          hasWarningCode,
          hasWarningText,
          updateDateA,
          updateDateB,
        };
      },
      run: ({
        dataAsOf,
        offset,
        regDate,
        includePastPeriod,
        policy,
        obsStatus,
        obsWas,
        hasWarningCode,
        hasWarningText,
        updateDateA,
        updateDateB,
      }) => {
        const buildInput = (updateDate: string): IssuerHistoryInput => {
          const rows: IssuerHistoryInput['source_rows'][number][] = [];
          if (includePastPeriod) {
            rows.push(
              makeIssuerRow({
                sequence_number: 1,
                process: '04',
                registration_date: addDaysIso(dataAsOf, -200),
                update_date: updateDate,
                expire_date: addDaysIso(dataAsOf, -100),
                latest: '0',
              }),
            );
          }
          rows.push(
            makeIssuerRow({
              sequence_number: 2,
              process: '01',
              registration_date: regDate,
              update_date: updateDate,
              latest: '1',
            }),
          );
          return {
            registration_number: 'T1234567890123',
            reference_date: dataAsOf,
            data_as_of: dataAsOf,
            nta_zenken_future_date_confirmed: true,
            future_registration_policy: policy,
            source_rows: rows,
            observed_lookup: {
              kind: 'ok',
              status: obsStatus,
              was_registered_on_reference_date: obsWas,
              warnings: hasWarningCode ? ['FUTURE_REGISTRATION_DATE'] : [],
              summary_text: hasWarningText ? 'この事業者は将来登録予定です' : '通常の照会結果',
            },
          };
        };

        const resA = evaluateFutureRegistration(buildInput(updateDateA));
        const resB = evaluateFutureRegistration(buildInput(updateDateB));
        expect(resA).toEqual(resB);

        if (offset <= 0 || includePastPeriod) {
          expect(resA.status).toBe('NOT_APPLICABLE');
        } else if (policy === 'undecided') {
          expect(resA.status).toBe('REVIEW');
          expect(resA.diffs.length > 0).toBe(obsStatus === 'registered' && obsWas === false);
        } else if (policy === 'strict_as_of') {
          expect(resA.status).toBe(obsStatus === 'registered' ? 'FAIL' : 'PASS');
        } else {
          expect(resA.status).toBe(hasWarningCode || hasWarningText ? 'PASS' : 'FAIL');
        }
      },
    });
    expect(summary.checked).toBe(350);
  });
});

describe('Domain (c): JP PINT XML structural transformation equivalence (350 seeds)', () => {
  it('yields identical parse and verification outputs across BOM, whitespace, prefix aliases, comments, CDATA, and numeric char references', () => {
    const cbcAliases = ['c_basic', 'b1', 'ubl_b', 'nsB', 'cbc_alt'];
    const cacAliases = ['c_agg', 'a2', 'ubl_a', 'nsA', 'cac_alt'];

    const summary = assertProperty({
      name: 'jp-pint-xml-semantic-transform-equivalence',
      seeds: makeSeeds(350, 30_001),
      generate: (rng): GeneratedInvoiceSpec => {
        const customizationId = rng.pick([
          'urn:peppol:pint:billing-1@jp-1.1.3',
          'urn:peppol:pint:billing-1@jp-1.2.0',
          'urn:peppol:pint:billing-1@jp-1',
        ]);
        const issueDate = addDaysIso('2026-01-01', rng.int(0, 360));
        const destination = rng.pick([
          'GEPS',
          'GECS',
          'PRIVATE_COMPANY',
          'UNSPECIFIED',
        ] as const);
        const includeUnicode = rng.bool(0.5);
        const expectedId = rng.bool(0.85) ? rng.xmlSafeString(5, 12, { includeUnicode }) : null;

        let buyerRefs: string[];
        const buyerRefMode = rng.pick(['match', 'wrong', 'missing', 'duplicate'] as const);
        if (buyerRefMode === 'missing') {
          buyerRefs = [];
        } else if (buyerRefMode === 'duplicate') {
          buyerRefs = ['GEPS', 'GECS'];
        } else if (buyerRefMode === 'match' && (destination === 'GEPS' || destination === 'GECS')) {
          buyerRefs = [destination];
        } else {
          buyerRefs = [rng.xmlSafeString(3, 10, { includeUnicode })];
        }

        const projectRef =
          rng.bool(0.75) && expectedId !== null
            ? rng.bool(0.7)
              ? expectedId
              : rng.xmlSafeString(4, 10, { includeUnicode })
            : rng.bool(0.5)
              ? rng.xmlSafeString(4, 10, { includeUnicode })
              : null;

        const lines = rng.array(1, 5, (r, idx) => {
          const category = r.pick(['S', 'AA', 'O', 'AAA'] as const);
          const percent =
            category === 'O'
              ? null
              : category === 'AAA'
                ? 1
                : category === 'AA'
                  ? r.bool(0.1)
                    ? null
                    : 8
                  : r.bool(0.1)
                    ? null
                    : 10;
          return {
            id: `L${idx + 1}-${r.xmlSafeString(1, 4)}`,
            amount: r.int(1, 100_000),
            category,
            percent,
          };
        });

        const subtotals: GeneratedInvoiceSpec['subtotals'] = [];
        for (const [cat, pct] of [
          ['S', 10],
          ['AA', 8],
          ['AAA', 1],
        ] as const) {
          const matching = lines.filter((l) => l.category === cat && l.percent === pct);
          if (matching.length === 0) continue;
          const taxableAmount = matching.reduce((acc, l) => acc + l.amount, 0);
          const exactTax = Math.floor((taxableAmount * pct) / 100);
          const tweak = rng.pick([0, 0, 1] as const);
          subtotals.push({
            taxableAmount,
            taxAmount: exactTax + tweak,
            currencyId: 'JPY',
            category: cat,
            percent: pct,
          });
        }

        const roundingMode = rng.pick([
          'round_half_up',
          'floor',
          'ceil',
          'unspecified',
          undefined,
        ] as const);

        const cbcAlias = rng.pick(cbcAliases);
        const cacAlias = rng.pick(cacAliases);

        return {
          customizationId,
          issueDate,
          documentCurrencyCode: 'JPY',
          destination,
          expectedId,
          buyerRefs,
          projectRef,
          lines,
          subtotals,
          roundingMode,
          transforms: {
            addBom: rng.bool(0.6),
            reindent: rng.bool(0.7),
            renamePrefixes: rng.bool(0.7),
            cbcAlias,
            cacAlias,
            insertComments: rng.bool(0.7),
            useCdata: rng.bool(0.7),
            useCharRefs: rng.bool(0.7),
            padTextWhitespace: rng.bool(0.7),
          },
        };
      },
      run: (spec) => {
        const baseXml = renderInvoiceXml(spec, false);
        const transformedXml = renderInvoiceXml(spec, true);

        const baseParsed = parseJpPintInvoiceXml(baseXml);
        const transParsed = parseJpPintInvoiceXml(transformedXml);
        expect(baseParsed.ok).toBe(true);
        expect(transParsed.ok).toBe(true);
        if (!baseParsed.ok || !transParsed.ok) return;

        expect(transParsed.data.ibt_010_buyer_reference).toBe(
          baseParsed.data.ibt_010_buyer_reference,
        );
        expect(transParsed.data.ibt_010_count).toBe(baseParsed.data.ibt_010_count);
        expect(transParsed.data.ibt_011_project_reference).toBe(
          baseParsed.data.ibt_011_project_reference,
        );
        expect(transParsed.data.ibt_011_count).toBe(baseParsed.data.ibt_011_count);
        expect(transParsed.data.invoice_lines).toEqual(baseParsed.data.invoice_lines);
        expect(transParsed.data.tax_subtotals).toEqual(baseParsed.data.tax_subtotals);

        const verifyOptions = {
          buyer_designated_destination: spec.destination,
          expected_id: spec.expectedId,
          rounding_mode: spec.roundingMode,
          data_as_of: spec.issueDate,
        };
        const baseReport = verifyJpPintInvoiceXml(baseXml, verifyOptions);
        const transReport = verifyJpPintInvoiceXml(transformedXml, verifyOptions);

        expect(transReport.overall_status).toBe(baseReport.overall_status);
        expect(transReport.exit_code).toBe(baseReport.exit_code);
        expect(transReport.counts).toEqual(baseReport.counts);
        expect(transReport.parsed_summary?.ibt_010_buyer_reference).toBe(
          baseReport.parsed_summary?.ibt_010_buyer_reference,
        );
        expect(transReport.parsed_summary?.ibt_011_project_reference).toBe(
          baseReport.parsed_summary?.ibt_011_project_reference,
        );
        expect(transReport.parsed_summary?.invoice_lines).toEqual(
          baseReport.parsed_summary?.invoice_lines,
        );
        expect(transReport.parsed_summary?.tax_subtotals).toEqual(
          baseReport.parsed_summary?.tax_subtotals,
        );
      },
    });
    expect(summary.checked).toBe(350);
  });
});
