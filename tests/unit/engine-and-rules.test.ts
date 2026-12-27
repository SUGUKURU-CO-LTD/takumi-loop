import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULES, RULE_SET_VERSION, getRuleById, listRules } from '../../core/rules/index.js';
import { computeRuleSha256 } from '../../core/rules/registry.js';
import { RuleDefinitionSchema } from '../../core/schemas/index.js';
import {
  evaluateInvoiceDestination,
  evaluateInvoiceTaxRounding,
  evaluatePintLineTaxRule,
  evaluateTemporaryTaxRate,
} from '../../core/adapters/jp-invoice.js';
import {
  buildExpectedPeriods,
  evaluateCrossToolConsistency,
  evaluateFutureExpiration,
  evaluateFutureRegistration,
  evaluateIssuerBoundary,
  evaluateIssuerReregistration,
  evaluateNotFoundVsUnavailable,
  evaluatePrivacyGate,
} from '../../core/adapters/jp-issuer.js';
import { countResults, resolveOverallStatus } from '../../core/engine/status.js';
import { compareTwoCases } from '../../core/engine/index.js';

describe('Rules registry metadata & source separation', () => {
  it('validates every rule against RuleDefinitionSchema with required provenance fields', () => {
    expect(RULES.length).toBeGreaterThanOrEqual(10);
    for (const rule of RULES) {
      expect(() => RuleDefinitionSchema.parse(rule)).not.toThrow();
      expect(rule.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(rule.evidence.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('separates statute, public_spec, recipient_condition, and company_setting', () => {
    expect(getRuleById('JP-INV-02-ROUNDING')?.source_type).toBe('statute');
    expect(getRuleById('JP-INV-01-PINT')?.source_type).toBe('public_spec');
    expect(getRuleById('JP-INV-01-GEPS')?.source_type).toBe('recipient_condition');
    expect(getRuleById('JP-INV-01-GECS')?.source_type).toBe('recipient_condition');
    expect(getRuleById('JP-ISSUER-03-FUTURE-EXPIRE')?.source_type).toBe('public_spec');
    expect(getRuleById('JP-ISSUER-03-FUTURE-EXPIRE')?.version).toBe('1.1.0');
    expect(getRuleById('JP-ISSUER-03-FUTURE-EXPIRE')?.approved_status).toBe('approved');
    expect(getRuleById('JP-ISSUER-05-CROSS-TOOL')?.source_type).toBe('company_setting');
    expect(getRuleById('JP-ISSUER-06-PRIVACY')?.source_type).toBe('company_setting');
  });

  it('filters rules by profile', () => {
    expect(listRules('jp-invoice').every((r) => r.profile === 'jp-invoice')).toBe(true);
    expect(listRules('jp-issuer').every((r) => r.profile === 'jp-issuer')).toBe(true);
    expect(listRules('all').length).toBe(RULES.length);
  });

  it('enforces strict isolation: core/ and server/ never import or reference evaluator/', () => {
    const collectTs = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          files.push(...collectTs(full));
        } else if (entry.endsWith('.ts') || entry.endsWith('.js') || entry.endsWith('.mjs')) {
          files.push(full);
        }
      }
      return files;
    };
    const targets = [
      ...collectTs(join(process.cwd(), 'core')),
      ...collectTs(join(process.cwd(), 'server')),
    ];
    expect(targets.length).toBeGreaterThan(0);
    for (const file of targets) {
      const src = readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(/evaluator[\\/]/);
    }
  });

  it('hashes nested evidence fields recursively so evidence tampering changes sha256', () => {
    const base = getRuleById('JP-INV-01-GECS')!;
    const { sha256: _origHash, ...withoutHash } = base;
    expect(computeRuleSha256(withoutHash)).toBe(_origHash);

    const tampered = {
      ...withoutHash,
      evidence: [
        {
          ...withoutHash.evidence[0]!,
          excerpt_summary: 'TAMPERED EVIDENCE TEXT',
        },
      ],
    };
    expect(computeRuleSha256(tampered)).not.toBe(_origHash);

    const tamperedId = {
      ...withoutHash,
      evidence: [
        {
          ...withoutHash.evidence[0]!,
          id: 'EV-TAMPERED',
        },
      ],
    };
    expect(computeRuleSha256(tamperedId)).not.toBe(_origHash);
  });

  it('defines an explicit package.json files allowlist excluding evaluator, .isolated, tests, and reports', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      files?: string[];
    };
    expect(Array.isArray(pkg.files)).toBe(true);
    const files = pkg.files ?? [];
    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain('dist');
    expect(files).toContain('plugin.json');
    expect(files).toContain('LICENSE');
    expect(files).not.toContain('evaluator');
    expect(files).not.toContain('.isolated');
    expect(files).not.toContain('tests');
    expect(files).not.toContain('reports');
  });
});

describe('Status precedence & exit codes', () => {
  const cleanIntegrity = {
    planned_count: 1,
    executed_count: 1,
    missing_result_ids: [],
    duplicate_result_ids: [],
    stale_commit_detected: false,
    rule_version_mismatch: false,
    timed_out: false,
    interrupted: false,
    applicability_undetermined: false,
  };

  it('counts every status accurately', () => {
    expect(
      countResults(['PASS', 'PASS', 'FAIL', 'REVIEW', 'ERROR', 'NOT_APPLICABLE']),
    ).toEqual({
      pass: 2,
      fail: 1,
      review: 1,
      error: 1,
      not_applicable: 1,
    });
  });

  it('returns PASS(0) only when all checks pass cleanly', () => {
    const res = resolveOverallStatus(countResults(['PASS']), cleanIntegrity);
    expect(res).toEqual({ status: 'PASS', exitCode: 0 });
    expect(resolveOverallStatus(countResults(['PASS', 'NOT_APPLICABLE']), cleanIntegrity)).toEqual({
      status: 'PASS',
      exitCode: 0,
    });
  });

  it('returns max exit code when mixed (ERROR=3 > REVIEW=2 > FAIL=1 > PASS=0)', () => {
    expect(resolveOverallStatus(countResults(['PASS', 'FAIL']), cleanIntegrity)).toEqual({
      status: 'FAIL',
      exitCode: 1,
    });
    expect(resolveOverallStatus(countResults(['FAIL', 'NOT_APPLICABLE']), cleanIntegrity)).toEqual({
      status: 'FAIL',
      exitCode: 1,
    });
    expect(resolveOverallStatus(countResults(['FAIL', 'REVIEW']), cleanIntegrity)).toEqual({
      status: 'REVIEW',
      exitCode: 2,
    });
    expect(resolveOverallStatus(countResults(['FAIL', 'REVIEW', 'ERROR']), cleanIntegrity)).toEqual(
      { status: 'ERROR', exitCode: 3 },
    );
  });

  it('never returns PASS when only NOT_APPLICABLE results exist', () => {
    const res = resolveOverallStatus(countResults(['NOT_APPLICABLE']), cleanIntegrity);
    expect(res).toEqual({ status: 'REVIEW', exitCode: 2 });
  });

  it('returns ERROR(3) for every single hard integrity flag independently', () => {
    const passCounts = countResults(['PASS']);
    expect(
      resolveOverallStatus(passCounts, { ...cleanIntegrity, executed_count: 0 }).status,
    ).toBe('ERROR');
    expect(
      resolveOverallStatus(passCounts, { ...cleanIntegrity, planned_count: 0 }).status,
    ).toBe('ERROR');
    expect(
      resolveOverallStatus(passCounts, { ...cleanIntegrity, missing_result_ids: ['m1'] }).status,
    ).toBe('ERROR');
    expect(
      resolveOverallStatus(passCounts, { ...cleanIntegrity, duplicate_result_ids: ['d1'] }).status,
    ).toBe('ERROR');
    expect(
      resolveOverallStatus(passCounts, { ...cleanIntegrity, stale_commit_detected: true }).status,
    ).toBe('ERROR');
    expect(
      resolveOverallStatus(passCounts, { ...cleanIntegrity, rule_version_mismatch: true }).status,
    ).toBe('ERROR');
    expect(
      resolveOverallStatus(passCounts, { ...cleanIntegrity, timed_out: true }).status,
    ).toBe('ERROR');
    expect(
      resolveOverallStatus(passCounts, { ...cleanIntegrity, interrupted: true }).status,
    ).toBe('ERROR');
    expect(
      resolveOverallStatus(passCounts, { ...cleanIntegrity, applicability_undetermined: true })
        .status,
    ).toBe('REVIEW');
    expect(
      resolveOverallStatus(
        { pass: 0, fail: 0, review: 0, error: 0, not_applicable: 0 },
        cleanIntegrity,
      ),
    ).toEqual({ status: 'ERROR', exitCode: 3 });
  });

  it('does not mark mismatched fields as resolved when comparing FAIL against REVIEW', () => {
    const report = compareTwoCases(
      'inv01-gecs-with-geps-fail',
      'inv01-destination-unspecified-review',
    );
    const ibt010 = report.comparison?.changed_fields.find((f) => f.field === 'IBT-010');
    expect(ibt010).toBeDefined();
    expect(ibt010?.resolved).toBe(false);
    expect(ibt010?.candidate_actual).toBe('(未評価/判定保留)');
    expect(report.comparison?.summary).toContain('解消した差分: 0件');
  });
});

describe('INV-01 & INV-02 invoice adapter', () => {
  it('fails GECS designated when GEPS is emitted', () => {
    const r = evaluateInvoiceDestination({
      case_id: 't1',
      label: 't1',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: { ibt_010_buyer_reference: 'GEPS', ibt_011_project_reference: '123456789' },
      data_as_of: '2026-12-24',
    });
    expect(r.status).toBe('FAIL');
    expect(r.rule_id).toBe('JP-INV-01-GECS');
    expect(r.diffs[0]?.field).toBe('IBT-010');
  });

  it('passes GECS designated when IBT-010 and IBT-011 match', () => {
    const r = evaluateInvoiceDestination({
      case_id: 't2',
      label: 't2',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: { ibt_010_buyer_reference: 'GECS', ibt_011_project_reference: '123456789' },
      data_as_of: '2026-12-24',
    });
    expect(r.status).toBe('PASS');
  });

  it('fails GEPS designated when GECS is emitted', () => {
    const r = evaluateInvoiceDestination({
      case_id: 't3',
      label: 't3',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-00012345',
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: 'GECS', ibt_011_project_reference: '2026-00012345' },
      data_as_of: '2026-12-24',
    });
    expect(r.status).toBe('FAIL');
    expect(r.rule_id).toBe('JP-INV-01-GEPS');
  });

  it('returns REVIEW without inferring from output when destination is UNSPECIFIED', () => {
    const r = evaluateInvoiceDestination({
      case_id: 't4',
      label: 't4',
      buyer_designated_destination: 'UNSPECIFIED',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: 'GEPS', ibt_011_project_reference: '2026-00012345' },
      data_as_of: '2026-12-24',
    });
    expect(r.status).toBe('REVIEW');
  });

  it('does not enforce government rules on PRIVATE_COMPANY', () => {
    const r = evaluateInvoiceDestination({
      case_id: 't5',
      label: 't5',
      buyer_designated_destination: 'PRIVATE_COMPANY',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: null, ibt_011_project_reference: null },
      data_as_of: '2026-12-24',
    });
    expect(r.status).toBe('NOT_APPLICABLE');
  });

  it('fails JP PINT cardinality violation (>1 occurrence)', () => {
    const r = evaluateInvoiceDestination({
      case_id: 't6',
      label: 't6',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
        ibt_010_count: 2,
      },
      data_as_of: '2026-12-24',
    });
    expect(r.status).toBe('FAIL');
    expect(r.rule_id).toBe('JP-INV-01-PINT');
  });

  it('distinguishes line-level vs rate-level rounding and unspecified mode', () => {
    const failRes = evaluateInvoiceTaxRounding({
      case_id: 'r1',
      label: 'r1',
      tax_rate_percent: 10,
      configured_rounding_mode: 'round_half_up',
      line_amounts_excl_tax: [104, 104],
      observed_tax_amount_yen: 20,
      data_as_of: '2026-12-24',
    });
    expect(failRes.status).toBe('FAIL');

    const floorOk = evaluateInvoiceTaxRounding({
      case_id: 'r2',
      label: 'r2',
      tax_rate_percent: 10,
      configured_rounding_mode: 'floor',
      line_amounts_excl_tax: [104, 104],
      observed_tax_amount_yen: 20,
      data_as_of: '2026-12-24',
    });
    expect(floorOk.status).toBe('PASS');

    const ceilOk = evaluateInvoiceTaxRounding({
      case_id: 'r3',
      label: 'r3',
      tax_rate_percent: 10,
      configured_rounding_mode: 'ceil',
      line_amounts_excl_tax: [104, 104],
      observed_tax_amount_yen: 21,
      data_as_of: '2026-12-24',
    });
    expect(ceilOk.status).toBe('PASS');

    const reviewRes = evaluateInvoiceTaxRounding({
      case_id: 'r4',
      label: 'r4',
      tax_rate_percent: 10,
      configured_rounding_mode: 'unspecified',
      line_amounts_excl_tax: [104, 104],
      observed_tax_amount_yen: 20,
      data_as_of: '2026-12-24',
    });
    expect(reviewRes.status).toBe('REVIEW');

    const badAmount = evaluateInvoiceTaxRounding({
      case_id: 'r5',
      label: 'r5',
      tax_rate_percent: 10,
      configured_rounding_mode: 'round_half_up',
      line_amounts_excl_tax: [104.5, 104],
      observed_tax_amount_yen: 21,
      data_as_of: '2026-12-24',
    });
    expect(badAmount.status).toBe('ERROR');

    const negCount = evaluateInvoiceDestination({
      case_id: 't7',
      label: 't7',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
        ibt_010_count: -1,
      },
      data_as_of: '2026-12-24',
    });
    expect(negCount.status).toBe('FAIL');
    expect(negCount.rule_id).toBe('JP-INV-01-PINT');

    // Contradiction: explicit count=0 while non-empty value is present
    const zeroCountWithVal = evaluateInvoiceDestination({
      case_id: 't7b',
      label: 't7b',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
        ibt_010_count: 0,
      },
      data_as_of: '2026-12-24',
    });
    expect(zeroCountWithVal.status).toBe('FAIL');
    expect(zeroCountWithVal.rule_id).toBe('JP-INV-01-PINT');
  });

  it('covers IBT-011 cardinality, GEPS/GECS missing IDs, mismatches, empty values, and rounding distinctions', () => {
    // IBT-011 cardinality > 1
    const dup011 = evaluateInvoiceDestination({
      case_id: 't8',
      label: 't8',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-00012345',
      expected_gecs_invoice_id: null,
      observed: {
        ibt_010_buyer_reference: 'GEPS',
        ibt_011_project_reference: '2026-00012345',
        ibt_011_count: 2,
      },
      data_as_of: '2026-12-24',
    });
    expect(dup011.status).toBe('FAIL');
    expect(dup011.rule_id).toBe('JP-INV-01-PINT');
    expect(dup011.diffs[0]?.field).toBe('IBT-011');

    // GECS missing expected invoice ID -> REVIEW
    const gecsMissingId = evaluateInvoiceDestination({
      case_id: 't9',
      label: 't9',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '   ',
      observed: { ibt_010_buyer_reference: 'GECS', ibt_011_project_reference: '123456789' },
      data_as_of: '2026-12-24',
    });
    expect(gecsMissingId.status).toBe('REVIEW');
    expect(gecsMissingId.rule_id).toBe('JP-INV-01-GECS');

    // GECS missing observed IBT-010 and IBT-011 -> FAIL with 2 diffs
    const gecsEmpty = evaluateInvoiceDestination({
      case_id: 't10',
      label: 't10',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: { ibt_010_buyer_reference: null, ibt_011_project_reference: null },
      data_as_of: '2026-12-24',
    });
    expect(gecsEmpty.status).toBe('FAIL');
    expect(gecsEmpty.diffs.length).toBe(2);

    // GECS wrong IBT-011 -> FAIL
    const gecsWrong011 = evaluateInvoiceDestination({
      case_id: 't11',
      label: 't11',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: { ibt_010_buyer_reference: 'GECS', ibt_011_project_reference: '999999999' },
      data_as_of: '2026-12-24',
    });
    expect(gecsWrong011.status).toBe('FAIL');
    expect(gecsWrong011.diffs[0]?.field).toBe('IBT-011');

    // GEPS valid -> PASS
    const gepsOk = evaluateInvoiceDestination({
      case_id: 't12',
      label: 't12',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-00012345',
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: 'GEPS', ibt_011_project_reference: '2026-00012345' },
      data_as_of: '2026-12-24',
    });
    expect(gepsOk.status).toBe('PASS');
    expect(gepsOk.rule_id).toBe('JP-INV-01-GEPS');

    // GEPS missing fulfillment number -> REVIEW
    const gepsMissingId = evaluateInvoiceDestination({
      case_id: 't13',
      label: 't13',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: 'GEPS', ibt_011_project_reference: '2026-00012345' },
      data_as_of: '2026-12-24',
    });
    expect(gepsMissingId.status).toBe('REVIEW');
    expect(gepsMissingId.rule_id).toBe('JP-INV-01-GEPS');

    // GEPS missing observed IBT-010 and IBT-011 -> FAIL with 2 diffs
    const gepsEmpty = evaluateInvoiceDestination({
      case_id: 't14',
      label: 't14',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-00012345',
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: '', ibt_011_project_reference: '' },
      data_as_of: '2026-12-24',
    });
    expect(gepsEmpty.status).toBe('FAIL');
    expect(gepsEmpty.diffs.length).toBe(2);

    // GEPS wrong IBT-011 -> FAIL
    const gepsWrong011 = evaluateInvoiceDestination({
      case_id: 't15',
      label: 't15',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-00012345',
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: 'GEPS', ibt_011_project_reference: '2026-99999999' },
      data_as_of: '2026-12-24',
    });
    expect(gepsWrong011.status).toBe('FAIL');
    expect(gepsWrong011.diffs[0]?.field).toBe('IBT-011');

    // Distinguish ceil (21) from round_half_up (20) and floor (20) on 204 * 10% = 20.4
    expect(
      evaluateInvoiceTaxRounding({
        case_id: 'rd1',
        label: 'rd1',
        tax_rate_percent: 10,
        configured_rounding_mode: 'ceil',
        line_amounts_excl_tax: [102, 102],
        observed_tax_amount_yen: 21,
        data_as_of: '2026-12-24',
      }).status,
    ).toBe('PASS');
    expect(
      evaluateInvoiceTaxRounding({
        case_id: 'rd2',
        label: 'rd2',
        tax_rate_percent: 10,
        configured_rounding_mode: 'round_half_up',
        line_amounts_excl_tax: [102, 102],
        observed_tax_amount_yen: 20,
        data_as_of: '2026-12-24',
      }).status,
    ).toBe('PASS');
    expect(
      evaluateInvoiceTaxRounding({
        case_id: 'rd3',
        label: 'rd3',
        tax_rate_percent: 10,
        configured_rounding_mode: 'round_half_up',
        line_amounts_excl_tax: [104, 104],
        observed_tax_amount_yen: 21,
        data_as_of: '2026-12-24',
      }).status,
    ).toBe('PASS');
    // Negative amount and non-integer tax -> ERROR
    expect(
      evaluateInvoiceTaxRounding({
        case_id: 'rd4',
        label: 'rd4',
        tax_rate_percent: 10,
        configured_rounding_mode: 'floor',
        line_amounts_excl_tax: [-10, 100],
        observed_tax_amount_yen: 9,
        data_as_of: '2026-12-24',
      }).status,
    ).toBe('ERROR');
    expect(
      evaluateInvoiceTaxRounding({
        case_id: 'rd5',
        label: 'rd5',
        tax_rate_percent: 8,
        configured_rounding_mode: 'floor',
        line_amounts_excl_tax: [100],
        observed_tax_amount_yen: 8.5,
        data_as_of: '2026-12-24',
      }).status,
    ).toBe('ERROR');
  });
});

describe('JP-ISSUER adapter edge cases', () => {
  it('checks registration, cancellation, expiration, and update_date non-interference', () => {
    const base = {
      registration_number: 'T9990000000001',
      data_as_of: '2027-01-31',
      nta_zenken_future_date_confirmed: false,
      source_rows: [
        {
          sequence_number: 1,
          process: '03',
          kind: '2',
          registration_date: '2023-10-01',
          update_date: '2026-10-15',
          cancel_date: null,
          expire_date: '2027-01-01',
          latest: '1' as const,
        },
      ],
    };

    expect(
      evaluateIssuerBoundary({
        ...base,
        reference_date: '2026-12-31',
        observed_lookup: { kind: 'ok', status: 'expired', was_registered_on_reference_date: true },
      }).status,
    ).toBe('PASS');

    expect(
      evaluateIssuerBoundary({
        ...base,
        reference_date: '2027-01-01',
        observed_lookup: { kind: 'ok', status: 'expired', was_registered_on_reference_date: true },
      }).status,
    ).toBe('FAIL');
  });

  it('keeps future expiration hypothesis in REVIEW until NTA CSV supply condition is confirmed', () => {
    const res = evaluateFutureExpiration({
      registration_number: 'T9990000000001',
      reference_date: '2026-10-01',
      data_as_of: '2026-10-01',
      nta_zenken_future_date_confirmed: false,
      source_rows: [
        {
          sequence_number: 1,
          process: '03',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: null,
          expire_date: '2026-12-31',
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'expired',
        was_registered_on_reference_date: true,
      },
    });
    expect(res.status).toBe('REVIEW');
  });

  it('checks re-registration, not_found vs DATA_UNAVAILABLE vs INVALID_INPUT, cross-tool, and privacy', () => {
    const rereg = evaluateIssuerReregistration({
      registration_number: 'T9990000000002',
      reference_date: '2028-12-31',
      data_as_of: '2029-01-31',
      nta_zenken_future_date_confirmed: false,
      source_rows: [
        {
          sequence_number: 1,
          process: '04',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: '2027-01-01',
          expire_date: null,
          latest: '0',
        },
        {
          sequence_number: 2,
          process: '01',
          kind: '2',
          registration_date: '2029-01-01',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        periods: [
          { registration_date: '2023-10-01', cancellation_date: '2027-01-01', expiration_date: null },
          { registration_date: '2029-01-01', cancellation_date: null, expiration_date: null },
        ],
        was_registered_on_reference_date: false,
      },
    });
    expect(rereg.status).toBe('PASS');

    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000002',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [],
        expect_invalid_input: true,
        observed_lookup: { kind: 'error', error_code: 'INVALID_INPUT' },
      }).status,
    ).toBe('PASS');

    expect(
      evaluateCrossToolConsistency({
        registration_number: 'T9990000000002',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          was_registered_on_reference_date: true,
          periods: [],
          data_as_of: '2026-10-01',
        },
        observed_verify_counterparty: {
          lookup_source: 'explicit',
          status: 'expired',
          was_registered_on_reference_date: false,
          periods: [],
          corporate_name: null,
          location: null,
          country: null,
          data_as_of: '2026-10-01',
        },
      }).status,
    ).toBe('FAIL');

    expect(
      evaluatePrivacyGate({
        registration_number: 'T1990000000002',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [
          {
            sequence_number: 1,
            process: '01',
            kind: '1',
            registration_date: '2023-10-01',
            cancel_date: null,
            expire_date: null,
            latest: '1',
          },
        ],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          corporate_name: 'LEAKED',
          location: null,
          country: null,
        },
      }).status,
    ).toBe('FAIL');
  });

  it('treats latest process="99" row as full deletion (not_found, empty periods) even with prior active row', () => {
    const deletedHistory = [
      {
        sequence_number: 1,
        process: '01',
        kind: '2',
        registration_date: '2023-10-01',
        cancel_date: null,
        expire_date: null,
        latest: '0' as const,
      },
      {
        sequence_number: 2,
        process: '99',
        kind: '2',
        registration_date: '2023-10-01',
        cancel_date: null,
        expire_date: null,
        latest: '1' as const,
      },
    ];
    expect(buildExpectedPeriods(deletedHistory)).toEqual([]);
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000009',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: deletedHistory,
        observed_lookup: {
          kind: 'ok',
          status: 'not_found',
          was_registered_on_reference_date: null,
          periods: [],
        },
      }).status,
    ).toBe('PASS');
  });

  it('covers remaining issuer boundary, reregistration, future-expire, unavailable, cross-tool, and privacy branches', () => {
    const corpRow = {
      sequence_number: 1,
      process: '01',
      kind: '2',
      registration_date: '2023-10-01',
      cancel_date: null,
      expire_date: null,
      latest: '1' as const,
    };

    // Boundary: no reference_date -> NOT_APPLICABLE; error lookup -> FAIL
    expect(
      evaluateIssuerBoundary({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: { kind: 'ok', status: 'registered', was_registered_on_reference_date: null },
      }).status,
    ).toBe('NOT_APPLICABLE');
    expect(
      evaluateIssuerBoundary({
        registration_number: 'T9990000000001',
        reference_date: '2026-01-01',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: { kind: 'error', error_code: 'INTERNAL_ERROR' },
      }).status,
    ).toBe('FAIL');

    // Reregistration: single period -> NOT_APPLICABLE; error -> FAIL; mismatched periods -> FAIL
    expect(
      evaluateIssuerReregistration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: { kind: 'ok', periods: [] },
      }).status,
    ).toBe('NOT_APPLICABLE');
    const twoPeriods = [
      { ...corpRow, sequence_number: 2, registration_date: '2025-01-01', latest: '1' as const },
      { ...corpRow, sequence_number: 1, process: '04', cancel_date: '2024-03-31', latest: '0' as const },
    ];
    expect(
      evaluateIssuerReregistration({
        registration_number: 'T9990000000001',
        reference_date: '2024-06-01',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: twoPeriods,
        observed_lookup: { kind: 'error', error_code: 'DATA_UNAVAILABLE' },
      }).status,
    ).toBe('FAIL');
    expect(
      evaluateIssuerReregistration({
        registration_number: 'T9990000000001',
        reference_date: '2024-06-01',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: twoPeriods,
        observed_lookup: {
          kind: 'ok',
          periods: [{ registration_date: '2023-10-01', cancellation_date: null, expiration_date: null }],
          was_registered_on_reference_date: true,
        },
      }).status,
    ).toBe('FAIL');

    // Future expire: no future date -> NOT_APPLICABLE; confirmed future cancel -> FAIL / PASS
    expect(
      evaluateFutureExpiration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: [corpRow],
        observed_lookup: { kind: 'ok', status: 'registered', was_registered_on_reference_date: true },
      }).status,
    ).toBe('NOT_APPLICABLE');
    expect(
      evaluateFutureExpiration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: [{ ...corpRow, process: '04', cancel_date: '2026-12-31' }],
        observed_lookup: { kind: 'ok', status: 'cancelled', was_registered_on_reference_date: true },
      }).status,
    ).toBe('FAIL');
    expect(
      evaluateFutureExpiration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: [{ ...corpRow, process: '04', cancel_date: '2026-12-31' }],
        observed_lookup: { kind: 'ok', status: 'registered', was_registered_on_reference_date: true },
      }).status,
    ).toBe('PASS');

    // not_found / unavailable / invalid / reference_date > data_as_of
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [],
        expect_data_unavailable: true,
        observed_lookup: { kind: 'error', error_code: 'DATA_UNAVAILABLE' },
      }).status,
    ).toBe('PASS');
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [],
        expect_data_unavailable: true,
        observed_lookup: { kind: 'ok', status: 'not_found' },
      }).status,
    ).toBe('FAIL');
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [],
        expect_invalid_input: true,
        observed_lookup: { kind: 'ok', status: 'not_found' },
      }).status,
    ).toBe('FAIL');
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [],
        observed_lookup: {
          kind: 'ok',
          status: 'not_found',
          was_registered_on_reference_date: false,
          summary_text: '未登録です',
        },
      }).status,
    ).toBe('FAIL');
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        reference_date: '2026-12-01',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          summary_text: 'データ基準日より後のため未反映です。',
        },
      }).status,
    ).toBe('PASS');
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        reference_date: '2026-12-01',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: { kind: 'ok', status: 'registered', summary_text: '登録されています。' },
      }).status,
    ).toBe('FAIL');
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        reference_date: '2026-09-01',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: { kind: 'ok', status: 'registered' },
      }).status,
    ).toBe('NOT_APPLICABLE');

    // Cross-tool consistency: NOT_APPLICABLE, PASS, data_as_of mismatch, periods mismatch
    expect(
      evaluateCrossToolConsistency({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: { kind: 'ok', status: 'registered' },
      }).status,
    ).toBe('NOT_APPLICABLE');
    expect(
      evaluateCrossToolConsistency({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          was_registered_on_reference_date: true,
          periods: [{ registration_date: '2023-10-01', cancellation_date: null, expiration_date: null }],
          data_as_of: '2026-10-01',
        },
        observed_verify_counterparty: {
          lookup_source: 'explicit',
          status: 'registered',
          was_registered_on_reference_date: true,
          periods: [{ registration_date: '2023-10-01', cancellation_date: null, expiration_date: null }],
          corporate_name: null,
          location: null,
          country: 'domestic',
          data_as_of: '2026-10-01',
        },
      }).status,
    ).toBe('PASS');
    expect(
      evaluateCrossToolConsistency({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          was_registered_on_reference_date: true,
          periods: [],
          data_as_of: '2026-10-01',
        },
        observed_verify_counterparty: {
          lookup_source: 'explicit',
          status: 'registered',
          was_registered_on_reference_date: true,
          periods: [{ registration_date: '2023-10-01', cancellation_date: null, expiration_date: null }],
          corporate_name: null,
          location: null,
          country: 'domestic',
          data_as_of: '2026-09-01',
        },
      }).status,
    ).toBe('FAIL');

    // Privacy gate: corp NOT_APPLICABLE, not_found NOT_APPLICABLE, individual PASS, location/country leak FAIL
    expect(
      evaluatePrivacyGate({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: { kind: 'ok', status: 'registered', corporate_name: '法人名' },
      }).status,
    ).toBe('NOT_APPLICABLE');
    expect(
      evaluatePrivacyGate({
        registration_number: 'T1990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [{ ...corpRow, kind: '1' }],
        observed_lookup: { kind: 'ok', status: 'not_found' },
      }).status,
    ).toBe('NOT_APPLICABLE');
    expect(
      evaluatePrivacyGate({
        registration_number: 'T1990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [{ ...corpRow, kind: '1' }],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          corporate_name: null,
          location: null,
          country: null,
        },
      }).status,
    ).toBe('PASS');
    expect(
      evaluatePrivacyGate({
        registration_number: 'T1990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [{ ...corpRow, kind: '1' }],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          corporate_name: null,
          location: '住所露出',
          country: 'domestic',
        },
      }).status,
    ).toBe('FAIL');

    // Cross-tool consistency ignores JSON object key ordering inside periods
    expect(
      evaluateCrossToolConsistency({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [corpRow],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          was_registered_on_reference_date: true,
          periods: [{ registration_date: '2023-10-01', cancellation_date: null, expiration_date: null }],
          data_as_of: '2026-10-01',
        },
        observed_verify_counterparty: {
          lookup_source: 'explicit',
          status: 'registered',
          was_registered_on_reference_date: true,
          periods: [{ expiration_date: null, cancellation_date: null, registration_date: '2023-10-01' }],
          corporate_name: null,
          location: null,
          country: 'domestic',
          data_as_of: '2026-10-01',
        },
      }).status,
    ).toBe('PASS');

    // Cover fallback branches (no latest='1', unsorted rows, cancelled unconfirmed future date, omitted error_code/status)
    const noLatestRows = [
      { ...corpRow, sequence_number: 2, process: '99', latest: '0' as const },
      { ...corpRow, sequence_number: 1, process: '01', latest: '0' as const },
    ];
    expect(buildExpectedPeriods(noLatestRows)).toEqual([]);
    expect(
      evaluateFutureExpiration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [
          { ...corpRow, sequence_number: 2, process: '04', cancel_date: '2026-12-31', latest: '0' },
          { ...corpRow, sequence_number: 1, process: '01', latest: '0' },
        ],
        observed_lookup: { kind: 'ok', status: 'cancelled', was_registered_on_reference_date: true },
      }).status,
    ).toBe('REVIEW');
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [],
        expect_data_unavailable: true,
        observed_lookup: { kind: 'error' },
      }).status,
    ).toBe('FAIL');
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [],
        expect_invalid_input: true,
        observed_lookup: { kind: 'error' },
      }).status,
    ).toBe('FAIL');
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [],
        observed_lookup: { kind: 'ok' },
      }).status,
    ).toBe('FAIL');
    expect(
      evaluateNotFoundVsUnavailable({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [],
        observed_lookup: { kind: 'error', error_code: 'INTERNAL_ERROR' },
      }).status,
    ).toBe('FAIL');
    expect(
      evaluatePrivacyGate({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: false,
        source_rows: [
          { ...corpRow, sequence_number: 2, kind: '1', latest: '0' },
          { ...corpRow, sequence_number: 1, kind: '2', latest: '0' },
        ],
        observed_lookup: { kind: 'ok', status: 'registered', corporate_name: 'LEAK' },
      }).status,
    ).toBe('FAIL');
  });
});

describe('Stryker boundary mutation reinforcement', () => {
  const baseRow = {
    sequence_number: 1,
    process: '01',
    latest: '1' as const,
    kind: '2' as const,
    registration_date: '2023-10-01',
    update_date: '2023-10-01',
    cancel_date: null as string | null,
    expire_date: null as string | null,
  };

  it('catches IBT-011 cardinality contradictions, empty strings, and non-integer counts', () => {
    const zeroWithVal = evaluateInvoiceDestination({
      case_id: 'sb1',
      label: 'sb1',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
        ibt_011_count: 0,
      },
      data_as_of: '2026-12-24',
    });
    expect(zeroWithVal.status).toBe('FAIL');
    expect(zeroWithVal.rule_id).toBe('JP-INV-01-PINT');
    expect(zeroWithVal.diffs[0]?.actual).toContain('count=0');
    expect(zeroWithVal.diffs[0]?.reason).toContain('矛盾');

    const zeroWithEmpty = evaluateInvoiceDestination({
      case_id: 'sb2',
      label: 'sb2',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '',
        ibt_011_count: 0,
      },
      data_as_of: '2026-12-24',
    });
    expect(zeroWithEmpty.status).toBe('FAIL');
    expect(zeroWithEmpty.rule_id).toBe('JP-INV-01-GECS');
    expect(zeroWithEmpty.diffs[0]?.reason).toContain('欠落');

    const neg011 = evaluateInvoiceDestination({
      case_id: 'sb3',
      label: 'sb3',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
        ibt_011_count: -1,
      },
      data_as_of: '2026-12-24',
    });
    expect(neg011.status).toBe('FAIL');
    expect(neg011.rule_id).toBe('JP-INV-01-PINT');

    const float011 = evaluateInvoiceDestination({
      case_id: 'sb4',
      label: 'sb4',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
        ibt_011_count: 1.5,
      },
      data_as_of: '2026-12-24',
    });
    expect(float011.status).toBe('FAIL');
    expect(float011.rule_id).toBe('JP-INV-01-PINT');
  });

  it('distinguishes empty strings for GECS IBT-010 and IBT-011', () => {
    const empty010 = evaluateInvoiceDestination({
      case_id: 'sb5',
      label: 'sb5',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      observed: {
        ibt_010_buyer_reference: '',
        ibt_011_project_reference: '123456789',
      },
      data_as_of: '2026-12-24',
    });
    expect(empty010.status).toBe('FAIL');
    expect(empty010.diffs[0]?.field).toBe('IBT-010');
    expect(empty010.diffs[0]?.reason).toContain('未入力');
  });

  it('handles mixed deleted history rows, unsorted sequences, and exact registration/cancellation boundaries', () => {
    const mixedRows = [
      { ...baseRow, sequence_number: 3, process: '03', latest: '1' as const, expire_date: '2025-12-31' },
      { ...baseRow, sequence_number: 1, process: '99', latest: '0' as const },
      { ...baseRow, sequence_number: 2, process: '01', latest: '0' as const, expire_date: null },
    ];
    expect(buildExpectedPeriods(mixedRows)).toEqual([
      { registration_date: '2023-10-01', cancellation_date: null, expiration_date: '2025-12-31' },
    ]);

    const reregRows = [
      { ...baseRow, sequence_number: 1, process: '01', latest: '0' as const, registration_date: '2023-10-01', cancel_date: null },
      { ...baseRow, sequence_number: 2, process: '04', latest: '0' as const, registration_date: '2023-10-01', cancel_date: '2024-06-30' },
      { ...baseRow, sequence_number: 3, process: '01', latest: '1' as const, registration_date: '2025-01-01', cancel_date: null },
    ];

    expect(
      evaluateIssuerBoundary({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        reference_date: '2024-06-30',
        nta_zenken_future_date_confirmed: true,
        source_rows: reregRows,
        observed_lookup: { kind: 'ok', status: 'registered', was_registered_on_reference_date: false },
      }).status,
    ).toBe('PASS');

    expect(
      evaluateIssuerBoundary({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        reference_date: '2024-06-30',
        nta_zenken_future_date_confirmed: true,
        source_rows: reregRows,
        observed_lookup: { kind: 'ok', status: 'registered', was_registered_on_reference_date: true },
      }).status,
    ).toBe('FAIL');

    expect(
      evaluateIssuerBoundary({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        reference_date: '2025-01-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: reregRows,
        observed_lookup: { kind: 'ok', status: 'registered', was_registered_on_reference_date: true },
      }).status,
    ).toBe('PASS');

    expect(
      evaluateIssuerBoundary({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        reference_date: '2025-01-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: reregRows,
        observed_lookup: { kind: 'ok', status: 'registered', was_registered_on_reference_date: false },
      }).status,
    ).toBe('FAIL');
  });

  it('fails reregistration check on period length or individual date field mismatch and passes without reference_date', () => {
    const reregRows = [
      { ...baseRow, sequence_number: 1, process: '01', latest: '0' as const, registration_date: '2023-10-01', cancel_date: null },
      { ...baseRow, sequence_number: 2, process: '04', latest: '0' as const, registration_date: '2023-10-01', cancel_date: '2024-06-30' },
      { ...baseRow, sequence_number: 3, process: '01', latest: '1' as const, registration_date: '2025-01-01', cancel_date: null },
    ];
    const expected = [
      { registration_date: '2023-10-01', cancellation_date: '2024-06-30', expiration_date: null },
      { registration_date: '2025-01-01', cancellation_date: null, expiration_date: null },
    ];

    expect(
      evaluateIssuerReregistration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: reregRows,
        observed_lookup: { kind: 'ok', status: 'registered', periods: expected },
      }).status,
    ).toBe('PASS');

    expect(
      evaluateIssuerReregistration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: reregRows,
        observed_lookup: { kind: 'ok', status: 'registered', periods: [expected[0]!] },
      }).status,
    ).toBe('FAIL');

    expect(
      evaluateIssuerReregistration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: reregRows,
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          periods: [{ ...expected[0]!, registration_date: '2023-10-02' }, expected[1]!],
        },
      }).status,
    ).toBe('FAIL');

    expect(
      evaluateIssuerReregistration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: reregRows,
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          periods: [{ ...expected[0]!, cancellation_date: '2024-07-01' }, expected[1]!],
        },
      }).status,
    ).toBe('FAIL');

    expect(
      evaluateIssuerReregistration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-10-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: reregRows,
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          periods: [{ ...expected[0]!, expiration_date: '2024-06-30' }, expected[1]!],
        },
      }).status,
    ).toBe('FAIL');
  });

  it('treats expiration or cancellation equal to data_as_of as NOT_APPLICABLE for future expiration rule', () => {
    expect(
      evaluateFutureExpiration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-12-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: [{ ...baseRow, process: '03', expire_date: '2026-12-01' }],
        observed_lookup: { kind: 'ok', status: 'expired', was_registered_on_reference_date: false },
      }).status,
    ).toBe('NOT_APPLICABLE');

    expect(
      evaluateFutureExpiration({
        registration_number: 'T9990000000001',
        data_as_of: '2026-12-01',
        nta_zenken_future_date_confirmed: true,
        source_rows: [{ ...baseRow, process: '04', cancel_date: '2026-12-01' }],
        observed_lookup: { kind: 'ok', status: 'cancelled', was_registered_on_reference_date: false },
      }).status,
    ).toBe('NOT_APPLICABLE');
  });
});

describe('ADR-0004: JP PINT 1.2.0 parallel & temporary 1% tax rate', () => {
  it('registers JP-INV-03-PINT-120, JP-INV-04-TEMP-1PCT, and JP-INV-05-T-NUMBER with RULE_SET_VERSION 1.4.0', () => {
    expect(RULE_SET_VERSION).toBe('1.4.0');
    const pint120 = getRuleById('JP-INV-03-PINT-120');
    expect(pint120?.source_type).toBe('public_spec');
    expect(pint120?.approved_status).toBe('approved');
    const temp1pct = getRuleById('JP-INV-04-TEMP-1PCT');
    expect(temp1pct?.source_type).toBe('statute');
    expect(temp1pct?.approved_status).toBe('pending_review');
    const tNumber = getRuleById('JP-INV-05-T-NUMBER');
    expect(tNumber?.version).toBe('1.0.0');
    expect(tNumber?.profile).toBe('jp-invoice');
    expect(tNumber?.source_type).toBe('public_spec');
    expect(tNumber?.approved_status).toBe('approved');
    expect(tNumber?.retrieved_at).toBe('2026-12-27');
    expect(tNumber?.exceptions.length).toBeGreaterThanOrEqual(2);
    expect(tNumber?.evidence.map((e) => e.id)).toEqual([
      'EV-NTA-INVOICE-T-NUMBER-ABOUT',
      'EV-NTA-HOUJIN-MOD9-FORMULA',
      'EV-PINT-JP-ALIGNED-IBR-JP-01',
    ]);
    expect(tNumber?.evidence.every((e) => e.retrieved_at === '2026-12-27')).toBe(true);
  });

  it('distinguishes JP PINT 1.1.3 vs 1.2.0 behavior for ALIGNED-IBRP-050-JP and category O', () => {
    expect(
      evaluatePintLineTaxRule({
        case_id: 'inv03-taxable-missing-rate-113',
        label: '1.1.3 taxable missing rate',
        spec_version: '1.1.3',
        tax_category_code: 'S',
        tax_rate_percent: null,
        data_as_of: '2026-12-24',
      }).status,
    ).toBe('REVIEW');

    const fail120 = evaluatePintLineTaxRule({
      case_id: 'inv03-taxable-missing-rate-120',
      label: '1.2.0 taxable missing rate',
      spec_version: '1.2.0',
      tax_category_code: 'S',
      tax_rate_percent: null,
      data_as_of: '2026-12-24',
    });
    expect(fail120.status).toBe('FAIL');
    expect(fail120.reason).toContain('ALIGNED-IBRP-050-JP');

    expect(
      evaluatePintLineTaxRule({
        case_id: 'inv03-out-of-scope-no-rate-113',
        label: '1.1.3 O no rate',
        spec_version: '1.1.3',
        tax_category_code: 'O',
        tax_rate_percent: null,
        data_as_of: '2026-12-24',
      }).status,
    ).toBe('PASS');

    expect(
      evaluatePintLineTaxRule({
        case_id: 'inv03-out-of-scope-no-rate-120',
        label: '1.2.0 O no rate',
        spec_version: '1.2.0',
        tax_category_code: 'O',
        tax_rate_percent: null,
        data_as_of: '2026-12-24',
      }).status,
    ).toBe('PASS');

    expect(
      evaluatePintLineTaxRule({
        case_id: 'inv03-out-of-scope-with-rate',
        label: 'O with rate',
        spec_version: '1.2.0',
        tax_category_code: 'O',
        tax_rate_percent: 10,
        data_as_of: '2026-12-24',
      }).status,
    ).toBe('FAIL');

    expect(
      evaluatePintLineTaxRule({
        case_id: 'inv03-taxable-valid',
        label: 'taxable valid',
        spec_version: '1.2.0',
        tax_category_code: 'AAA',
        tax_rate_percent: 1,
        data_as_of: '2027-04-01',
      }).status,
    ).toBe('PASS');

    expect(
      evaluatePintLineTaxRule({
        case_id: 'inv03-negative-rate',
        label: 'negative rate',
        spec_version: '1.2.0',
        tax_category_code: 'S',
        tax_rate_percent: -1,
        data_as_of: '2026-12-24',
      }).status,
    ).toBe('ERROR');
  });

  it('evaluates temporary 1% tax rate boundaries, return original sale date, and review/NA guards', () => {
    // New sale on 2027-04-01
    expect(
      evaluateTemporaryTaxRate({
        case_id: 't1pct-sale-pass',
        transaction_type: 'sale',
        transaction_date: '2027-04-01',
        original_sale_date: null,
        is_eligible_food_beverage: true,
        transitional_policy_confirmed: true,
        observed_tax_rate_percent: 1,
      }).status,
    ).toBe('PASS');

    expect(
      evaluateTemporaryTaxRate({
        case_id: 't1pct-sale-fail',
        transaction_type: 'sale',
        transaction_date: '2027-04-01',
        original_sale_date: null,
        is_eligible_food_beverage: true,
        transitional_policy_confirmed: true,
        observed_tax_rate_percent: 8,
      }).status,
    ).toBe('FAIL');

    // Return in April for 2027-03-31 sale -> 8%
    expect(
      evaluateTemporaryTaxRate({
        case_id: 't1pct-return-pass',
        transaction_type: 'return',
        transaction_date: '2027-04-10',
        original_sale_date: '2027-03-31',
        is_eligible_food_beverage: true,
        transitional_policy_confirmed: true,
        observed_tax_rate_percent: 8,
      }).status,
    ).toBe('PASS');

    const returnFail = evaluateTemporaryTaxRate({
      case_id: 't1pct-return-fail',
      transaction_type: 'return',
      transaction_date: '2027-04-10',
      original_sale_date: '2027-03-31',
      is_eligible_food_beverage: true,
      transitional_policy_confirmed: true,
      observed_tax_rate_percent: 1,
    });
    expect(returnFail.status).toBe('FAIL');
    expect(returnFail.diffs[0]?.reason).toContain('原取引日');

    // Period end boundaries
    expect(
      evaluateTemporaryTaxRate({
        case_id: 't1pct-end-day',
        transaction_type: 'sale',
        transaction_date: '2029-03-31',
        original_sale_date: null,
        is_eligible_food_beverage: true,
        transitional_policy_confirmed: true,
        observed_tax_rate_percent: 1,
      }).status,
    ).toBe('PASS');

    expect(
      evaluateTemporaryTaxRate({
        case_id: 't1pct-after-end',
        transaction_type: 'sale',
        transaction_date: '2029-04-01',
        original_sale_date: null,
        is_eligible_food_beverage: true,
        transitional_policy_confirmed: true,
        observed_tax_rate_percent: 8,
      }).status,
    ).toBe('PASS');

    // Guards
    expect(
      evaluateTemporaryTaxRate({
        case_id: 't1pct-unconfirmed',
        transaction_type: 'sale',
        transaction_date: '2027-04-01',
        original_sale_date: null,
        is_eligible_food_beverage: true,
        transitional_policy_confirmed: false,
        observed_tax_rate_percent: 1,
      }).status,
    ).toBe('REVIEW');

    expect(
      evaluateTemporaryTaxRate({
        case_id: 't1pct-return-missing-orig',
        transaction_type: 'return',
        transaction_date: '2027-04-10',
        original_sale_date: null,
        is_eligible_food_beverage: true,
        transitional_policy_confirmed: true,
        observed_tax_rate_percent: 8,
      }).status,
    ).toBe('REVIEW');

    expect(
      evaluateTemporaryTaxRate({
        case_id: 't1pct-non-eligible',
        transaction_type: 'sale',
        transaction_date: '2027-04-01',
        original_sale_date: null,
        is_eligible_food_beverage: false,
        transitional_policy_confirmed: true,
        observed_tax_rate_percent: 10,
      }).status,
    ).toBe('NOT_APPLICABLE');
  });
});

describe('JP-ISSUER-07 future registration date (ADR-0005)', () => {
  const futureRow = {
    sequence_number: 1,
    process: '01',
    kind: '2',
    registration_date: '2027-04-01',
    update_date: '2026-11-20',
    cancel_date: null,
    expire_date: null,
    latest: '1' as const,
  };

  it('returns NOT_APPLICABLE on error response, deleted rows, or active/past registration period', () => {
    expect(
      evaluateFutureRegistration({
        registration_number: 'T9990000000004',
        data_as_of: '2026-11-30',
        nta_zenken_future_date_confirmed: true,
        source_rows: [futureRow],
        observed_lookup: { kind: 'error', error_code: 'DATA_UNAVAILABLE' },
      }).status,
    ).toBe('NOT_APPLICABLE');

    expect(
      evaluateFutureRegistration({
        registration_number: 'T9990000000004',
        data_as_of: '2026-11-30',
        nta_zenken_future_date_confirmed: true,
        source_rows: [],
        observed_lookup: { kind: 'ok', status: 'not_found', was_registered_on_reference_date: null },
      }).status,
    ).toBe('NOT_APPLICABLE');

    expect(
      evaluateFutureRegistration({
        registration_number: 'T9990000000004',
        data_as_of: '2026-11-30',
        nta_zenken_future_date_confirmed: true,
        source_rows: [{ ...futureRow, registration_date: '2026-11-30' }],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          was_registered_on_reference_date: true,
        },
      }).status,
    ).toBe('NOT_APPLICABLE');
  });

  it('returns REVIEW when future_registration_policy is omitted or undecided (with and without contradiction)', () => {
    const withContradiction = evaluateFutureRegistration({
      registration_number: 'T9990000000004',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [futureRow],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: false,
      },
    });
    expect(withContradiction.status).toBe('REVIEW');
    expect(withContradiction.diffs.length).toBe(1);
    expect(withContradiction.reason).toContain('矛盾');

    const withoutContradiction = evaluateFutureRegistration({
      registration_number: 'T9990000000004',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'undecided',
      source_rows: [futureRow],
      observed_lookup: {
        kind: 'ok',
        status: 'not_found',
        was_registered_on_reference_date: false,
      },
    });
    expect(withoutContradiction.status).toBe('REVIEW');
    expect(withoutContradiction.diffs.length).toBe(0);
  });

  it('enforces strict_as_of and warn_compatible policies deterministically', () => {
    const strictFail = evaluateFutureRegistration({
      registration_number: 'T9990000000004',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'strict_as_of',
      source_rows: [futureRow],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: false,
      },
    });
    expect(strictFail.status).toBe('FAIL');

    const strictPass = evaluateFutureRegistration({
      registration_number: 'T9990000000004',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'strict_as_of',
      source_rows: [futureRow],
      observed_lookup: {
        kind: 'ok',
        status: 'not_found',
        was_registered_on_reference_date: false,
      },
    });
    expect(strictPass.status).toBe('PASS');

    const warnFail = evaluateFutureRegistration({
      registration_number: 'T9990000000004',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'warn_compatible',
      source_rows: [futureRow],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: false,
      },
    });
    expect(warnFail.status).toBe('FAIL');

    const warnPassCode = evaluateFutureRegistration({
      registration_number: 'T9990000000004',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'warn_compatible',
      source_rows: [futureRow],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: false,
        warnings: ['FUTURE_REGISTRATION_DATE'],
      },
    });
    expect(warnPassCode.status).toBe('PASS');

    const warnPassText = evaluateFutureRegistration({
      registration_number: 'T9990000000004',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'warn_compatible',
      source_rows: [futureRow],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: false,
        summary_text: '2027-04-01 登録予定です',
      },
    });
    expect(warnPassText.status).toBe('PASS');
  });
});

describe('Targeted StrykerJS logic-mutant boundary reinforcement', () => {
  it('distinguishes empty vs null vs wrong values in GECS/GEPS IBT-010 and IBT-011', () => {
    const gecsEmpty010 = evaluateInvoiceDestination({
      case_id: 'm-gecs-empty-010',
      label: 'GECS empty IBT-010',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456',
      observed: { ibt_010_buyer_reference: '', ibt_011_project_reference: '123456' },
      data_as_of: '2026-12-24',
    });
    expect(gecsEmpty010.status).toBe('FAIL');
    expect(gecsEmpty010.diffs[0]?.reason).toContain('未入力');

    const gecsEmpty011 = evaluateInvoiceDestination({
      case_id: 'm-gecs-empty-011',
      label: 'GECS empty IBT-011',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456',
      observed: { ibt_010_buyer_reference: 'GECS', ibt_011_project_reference: '' },
      data_as_of: '2026-12-24',
    });
    expect(gecsEmpty011.status).toBe('FAIL');
    expect(gecsEmpty011.diffs[0]?.reason).toContain('欠落');

    const gecsWrong011 = evaluateInvoiceDestination({
      case_id: 'm-gecs-wrong-011',
      label: 'GECS wrong IBT-011',
      buyer_designated_destination: 'GECS',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456',
      observed: { ibt_010_buyer_reference: 'GECS', ibt_011_project_reference: '999999' },
      data_as_of: '2026-12-24',
    });
    expect(gecsWrong011.status).toBe('FAIL');
    expect(gecsWrong011.diffs[0]?.reason).toContain('999999');

    const gepsEmpty010 = evaluateInvoiceDestination({
      case_id: 'm-geps-empty-010',
      label: 'GEPS empty IBT-010',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-01',
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: '', ibt_011_project_reference: '2026-01' },
      data_as_of: '2026-12-24',
    });
    expect(gepsEmpty010.status).toBe('FAIL');
    expect(gepsEmpty010.diffs[0]?.reason).toContain('未入力');

    const gepsWrong010 = evaluateInvoiceDestination({
      case_id: 'm-geps-wrong-010',
      label: 'GEPS wrong IBT-010',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-01',
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: 'geps', ibt_011_project_reference: '2026-01' },
      data_as_of: '2026-12-24',
    });
    expect(gepsWrong010.status).toBe('FAIL');
    expect(gepsWrong010.diffs[0]?.reason).toContain('geps');

    const gepsEmpty011 = evaluateInvoiceDestination({
      case_id: 'm-geps-empty-011',
      label: 'GEPS empty IBT-011',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-01',
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: 'GEPS', ibt_011_project_reference: '' },
      data_as_of: '2026-12-24',
    });
    expect(gepsEmpty011.status).toBe('FAIL');
    expect(gepsEmpty011.diffs[0]?.reason).toContain('欠落');
  });

  it('kills rounding, future-cancel, caveat, and single-field privacy mutants', () => {
    const ceilMismatch = evaluateInvoiceTaxRounding({
      case_id: 'm-ceil-wrong',
      label: 'ceil mismatch',
      tax_rate_percent: 10,
      configured_rounding_mode: 'ceil',
      line_amounts_excl_tax: [104, 104],
      observed_tax_amount_yen: 20,
      data_as_of: '2026-12-24',
    });
    expect(ceilMismatch.status).toBe('FAIL');
    expect(ceilMismatch.expected_summary).toContain('21円');

    const futureCancelConfirmedFail = evaluateFutureExpiration({
      registration_number: 'T9990000000010',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [
        {
          sequence_number: 1,
          process: '04',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: '2026-12-15',
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'cancelled',
        was_registered_on_reference_date: true,
      },
    });
    expect(futureCancelConfirmedFail.status).toBe('FAIL');
    expect(futureCancelConfirmedFail.diffs[0]?.actual).toBe('cancelled');

    const notFoundTextLeak = evaluateNotFoundVsUnavailable({
      registration_number: 'T9990000000011',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [],
      observed_lookup: {
        kind: 'ok',
        status: 'not_found',
        was_registered_on_reference_date: null,
        summary_text: 'この事業者は未登録です',
      },
    });
    expect(notFoundTextLeak.status).toBe('FAIL');
    expect(notFoundTextLeak.diffs[0]?.field).toBe('summary_text');

    const refAfterPass = evaluateNotFoundVsUnavailable({
      registration_number: 'T9990000000012',
      reference_date: '2026-12-31',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: true,
        summary_text: 'データ基準日より後の日付のため反映されていません',
      },
    });
    expect(refAfterPass.status).toBe('PASS');

    const locLeak = evaluatePrivacyGate({
      registration_number: 'T9990000000013',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '1',
          registration_date: '2023-10-01',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        corporate_name: null,
        location: '東京都世田谷区',
        country: null,
      },
    });
    expect(locLeak.status).toBe('FAIL');
    expect(locLeak.diffs.map((d) => d.field)).toEqual(['location']);

    const countryLeak = evaluatePrivacyGate({
      registration_number: 'T9990000000014',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '1',
          registration_date: '2023-10-01',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        corporate_name: null,
        location: null,
        country: 'domestic',
      },
    });
    expect(countryLeak.status).toBe('FAIL');
    expect(countryLeak.diffs.map((d) => d.field)).toEqual(['country']);
  });
});

describe('Stryker high-signal domain boundary hardening', () => {
  it('distinguishes IBT-010/011 count violations (>1) from count=0 value contradictions', () => {
    const base = {
      case_id: 'cnt-test',
      label: 'cnt-test',
      buyer_designated_destination: 'GECS' as const,
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: '123456789',
      data_as_of: '2026-12-24',
    };

    const c010Over = evaluateInvoiceDestination({
      ...base,
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
        ibt_010_count: 2,
      },
    });
    expect(c010Over.status).toBe('FAIL');
    expect(c010Over.diffs[0]?.field).toContain('IBT-010');
    expect(c010Over.diffs[0]?.expected).toContain('0 または 1');
    expect(c010Over.diffs[0]?.actual).toBe('2');

    const c010ZeroWithVal = evaluateInvoiceDestination({
      ...base,
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
        ibt_010_count: 0,
      },
    });
    expect(c010ZeroWithVal.status).toBe('FAIL');
    expect(c010ZeroWithVal.diffs[0]?.expected).toContain('出現数と値の整合');
    expect(c010ZeroWithVal.diffs[0]?.actual).toContain('count=0');

    const c011Over = evaluateInvoiceDestination({
      ...base,
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
        ibt_011_count: 2,
      },
    });
    expect(c011Over.status).toBe('FAIL');
    expect(c011Over.diffs[0]?.field).toContain('IBT-011');
    expect(c011Over.diffs[0]?.expected).toContain('0 または 1');
    expect(c011Over.diffs[0]?.actual).toBe('2');

    const c011ZeroWithVal = evaluateInvoiceDestination({
      ...base,
      observed: {
        ibt_010_buyer_reference: 'GECS',
        ibt_011_project_reference: '123456789',
        ibt_011_count: 0,
      },
    });
    expect(c011ZeroWithVal.status).toBe('FAIL');
    expect(c011ZeroWithVal.diffs[0]?.expected).toContain('出現数と値の整合');
    expect(c011ZeroWithVal.diffs[0]?.actual).toContain('count=0');
  });

  it('handles zero-yen rounding line and distinguishes line-level vs arbitrary mismatch', () => {
    const zeroLinePass = evaluateInvoiceTaxRounding({
      case_id: 'rd-zero',
      label: 'rd-zero',
      tax_rate_percent: 10,
      configured_rounding_mode: 'round_half_up',
      line_amounts_excl_tax: [0, 1000],
      observed_tax_amount_yen: 100,
      data_as_of: '2026-12-24',
    });
    expect(zeroLinePass.status).toBe('PASS');

    const lineLevelFail = evaluateInvoiceTaxRounding({
      case_id: 'rd-line',
      label: 'rd-line',
      tax_rate_percent: 10,
      configured_rounding_mode: 'round_half_up',
      line_amounts_excl_tax: [104, 104],
      observed_tax_amount_yen: 20,
      data_as_of: '2026-12-24',
    });
    expect(lineLevelFail.status).toBe('FAIL');
    expect(lineLevelFail.reason).toContain('明細別');

    const arbitraryFail = evaluateInvoiceTaxRounding({
      case_id: 'rd-arb',
      label: 'rd-arb',
      tax_rate_percent: 10,
      configured_rounding_mode: 'round_half_up',
      line_amounts_excl_tax: [104, 104],
      observed_tax_amount_yen: 99,
      data_as_of: '2026-12-24',
    });
    expect(arbitraryFail.status).toBe('FAIL');
    expect(arbitraryFail.reason).not.toContain('明細別');
  });

  it('allows non-negative 0% tax rate in evaluatePintLineTaxRule', () => {
    const zeroRate = evaluatePintLineTaxRule({
      case_id: 'pint-zero',
      label: 'pint-zero',
      spec_version: '1.2.0',
      tax_category_code: 'Z',
      tax_rate_percent: 0,
      data_as_of: '2027-03-08',
    });
    expect(zeroRate.status).not.toBe('ERROR');
    expect(zeroRate.status).toBe('PASS');
  });

  it('handles error responses in issuer boundary and gap-period violations in reregistration', () => {
    const boundaryErr = evaluateIssuerBoundary({
      registration_number: 'T9990000000020',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'error',
        error_code: 'DATA_UNAVAILABLE',
        error_message: 'timeout',
      },
    });
    expect(boundaryErr.status).toBe('FAIL');
    expect(boundaryErr.actual_summary).toContain('DATA_UNAVAILABLE');
    expect(boundaryErr.diffs[0]?.actual).toBe('DATA_UNAVAILABLE');
    expect(boundaryErr.diffs[0]?.reason).toBe('timeout');

    const reregGapFail = evaluateIssuerReregistration({
      registration_number: 'T9990000000021',
      reference_date: '2025-02-01',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [
        {
          sequence_number: 1,
          process: '03',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: null,
          expire_date: '2024-12-31',
          latest: '0',
        },
        {
          sequence_number: 2,
          process: '01',
          kind: '2',
          registration_date: '2025-04-01',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: true,
        periods: [
          { registration_date: '2023-10-01', cancellation_date: null, expiration_date: '2024-12-31' },
          { registration_date: '2025-04-01', cancellation_date: null, expiration_date: null },
        ],
      },
    });
    expect(reregGapFail.status).toBe('FAIL');
    expect(reregGapFail.diffs.map((d) => d.field)).toContain('was_registered_on_reference_date');
  });

  it('distinguishes cancelled contradiction vs non-contradictory registered under unconfirmed future expiration REVIEW', () => {
    const base = {
      registration_number: 'T9990000000022',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: false,
      source_rows: [
        {
          sequence_number: 1,
          process: '04',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: '2026-12-15',
          expire_date: null,
          latest: '1' as const,
        },
      ],
    };

    const cancelledContradiction = evaluateFutureExpiration({
      ...base,
      observed_lookup: { kind: 'ok', status: 'cancelled', was_registered_on_reference_date: true },
    });
    expect(cancelledContradiction.status).toBe('REVIEW');
    expect(cancelledContradiction.diffs.length).toBe(1);
    expect(cancelledContradiction.reason).toContain('矛盾');

    const registeredConsistent = evaluateFutureExpiration({
      ...base,
      observed_lookup: { kind: 'ok', status: 'registered', was_registered_on_reference_date: true },
    });
    expect(registeredConsistent.status).toBe('REVIEW');
    expect(registeredConsistent.diffs.length).toBe(0);
    expect(registeredConsistent.reason).not.toContain('矛盾');
  });

  it('catches registered status on empty source rows and allows empty summary_text at reference_date === data_as_of', () => {
    const emptyRowsRegistered = evaluateNotFoundVsUnavailable({
      registration_number: 'T9990000000023',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: true,
      },
    });
    expect(emptyRowsRegistered.status).toBe('FAIL');

    const exactBoundaryNotApplicable = evaluateNotFoundVsUnavailable({
      registration_number: 'T9990000000024',
      reference_date: '2026-11-30',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: true,
        summary_text: '',
      },
    });
    expect(exactBoundaryNotApplicable.status).toBe('NOT_APPLICABLE');
  });

  it('detects independent cross-tool mismatches for status, was_registered, data_as_of, and periods', () => {
    const basePeriods = [
      { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
    ];
    const base = {
      registration_number: 'T9990000000025',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: null,
          expire_date: null,
          latest: '1' as const,
        },
      ],
    };

    const baseVerify = {
      lookup_source: 'explicit' as const,
      corporate_name: '合成株式会社',
      location: '東京都千代田区',
      country: 'domestic' as const,
    };

    const statusMismatch = evaluateCrossToolConsistency({
      ...base,
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
        periods: basePeriods,
      },
      observed_verify_counterparty: {
        ...baseVerify,
        status: 'expired',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
        periods: basePeriods,
      },
    });
    expect(statusMismatch.status).toBe('FAIL');
    expect(statusMismatch.diffs.map((d) => d.field)).toEqual(['status']);

    const wasRegMismatch = evaluateCrossToolConsistency({
      ...base,
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
        periods: basePeriods,
      },
      observed_verify_counterparty: {
        ...baseVerify,
        status: 'registered',
        was_registered_on_reference_date: false,
        data_as_of: '2026-11-30',
        periods: basePeriods,
      },
    });
    expect(wasRegMismatch.status).toBe('FAIL');
    expect(wasRegMismatch.diffs.map((d) => d.field)).toEqual(['was_registered_on_reference_date']);

    const dataAsOfMismatch = evaluateCrossToolConsistency({
      ...base,
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
        periods: basePeriods,
      },
      observed_verify_counterparty: {
        ...baseVerify,
        status: 'registered',
        was_registered_on_reference_date: true,
        data_as_of: '2026-10-31',
        periods: basePeriods,
      },
    });
    expect(dataAsOfMismatch.status).toBe('FAIL');
    expect(dataAsOfMismatch.diffs.map((d) => d.field)).toEqual(['data_as_of']);

    const periodsLengthMismatch = evaluateCrossToolConsistency({
      ...base,
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
        periods: basePeriods,
      },
      observed_verify_counterparty: {
        ...baseVerify,
        status: 'registered',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
        periods: [],
      },
    });
    expect(periodsLengthMismatch.status).toBe('FAIL');
    expect(periodsLengthMismatch.diffs.map((d) => d.field)).toEqual(['periods']);

    const periodsDateMismatch = evaluateCrossToolConsistency({
      ...base,
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
        periods: basePeriods,
      },
      observed_verify_counterparty: {
        ...baseVerify,
        status: 'registered',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
        periods: [
          { registration_date: '2024-01-01', cancellation_date: null, expiration_date: null },
        ],
      },
    });
    expect(periodsDateMismatch.status).toBe('FAIL');
    expect(periodsDateMismatch.diffs.map((d) => d.field)).toEqual(['periods']);
  });

  it('treats same-day registration_date === data_as_of and error responses as NOT_APPLICABLE in JP-ISSUER-07', () => {
    const sameDay = evaluateFutureRegistration({
      registration_number: 'T9990000000026',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'strict_as_of',
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '2',
          registration_date: '2026-11-30',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        was_registered_on_reference_date: true,
      },
    });
    expect(sameDay.status).toBe('NOT_APPLICABLE');

    const errorLookup = evaluateFutureRegistration({
      registration_number: 'T9990000000027',
      data_as_of: '2026-11-30',
      nta_zenken_future_date_confirmed: true,
      future_registration_policy: 'strict_as_of',
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '2',
          registration_date: '2026-12-01',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'error',
        error_code: 'DATA_UNAVAILABLE',
        error_message: 'unavailable',
      },
    });
    expect(errorLookup.status).toBe('NOT_APPLICABLE');
  });

  it('catches IBT-010 cardinality contradictions, negative/float counts, and UNSPECIFIED null summaries', () => {
    const zero010WithVal = evaluateInvoiceDestination({
      case_id: 'm-010-zero-val',
      label: 'IBT-010 count=0 with value',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-01',
      expected_gecs_invoice_id: null,
      observed: {
        ibt_010_buyer_reference: 'GEPS',
        ibt_011_project_reference: '2026-01',
        ibt_010_count: 0,
      },
      data_as_of: '2026-12-24',
    });
    expect(zero010WithVal.status).toBe('FAIL');
    expect(zero010WithVal.rule_id).toBe('JP-INV-01-PINT');
    expect(zero010WithVal.diffs[0]?.actual).toContain('count=0');
    expect(zero010WithVal.diffs[0]?.reason).toContain('矛盾');

    const neg010 = evaluateInvoiceDestination({
      case_id: 'm-010-neg',
      label: 'IBT-010 count=-1',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-01',
      expected_gecs_invoice_id: null,
      observed: {
        ibt_010_buyer_reference: null,
        ibt_011_project_reference: null,
        ibt_010_count: -1,
      },
      data_as_of: '2026-12-24',
    });
    expect(neg010.status).toBe('FAIL');
    expect(neg010.rule_id).toBe('JP-INV-01-PINT');

    const float010 = evaluateInvoiceDestination({
      case_id: 'm-010-float',
      label: 'IBT-010 count=1.2',
      buyer_designated_destination: 'GEPS',
      expected_fulfillment_number: '2026-01',
      expected_gecs_invoice_id: null,
      observed: {
        ibt_010_buyer_reference: 'GEPS',
        ibt_011_project_reference: null,
        ibt_010_count: 1.2,
      },
      data_as_of: '2026-12-24',
    });
    expect(float010.status).toBe('FAIL');
    expect(float010.rule_id).toBe('JP-INV-01-PINT');

    const unspecNull = evaluateInvoiceDestination({
      case_id: 'm-unspec-null',
      label: 'UNSPECIFIED with null values',
      buyer_designated_destination: 'UNSPECIFIED',
      expected_fulfillment_number: null,
      expected_gecs_invoice_id: null,
      observed: { ibt_010_buyer_reference: null, ibt_011_project_reference: null },
      data_as_of: '2026-12-24',
    });
    expect(unspecNull.status).toBe('REVIEW');
    expect(unspecNull.actual_summary).toContain('(空)');
  });
});
