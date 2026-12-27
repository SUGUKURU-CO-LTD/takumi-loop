import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SARIF_SCHEMA_URL,
  formatBatchXmlReportAsSarif,
  formatIssuerReportAsSarif,
  formatSchematronReportAsSarif,
  formatVerificationReportAsSarif,
  formatXmlReportAsSarif,
  runSyntheticVerification,
  type IssuerVerificationReport,
  type JpPintXmlBatchReport,
} from '../../core/engine/index.js';
import {
  verifyJpPintInvoiceXml,
  verifyJpPintSchematronConformance,
} from '../../core/adapters/jp-pint-xml.js';
import { requireRuleById, toRuleCitation } from '../../core/rules/index.js';

const XML_DIR = join(process.cwd(), 'examples', 'jp-invoice', 'xml');

describe('SARIF 2.1.0 formatter', () => {
  it('formats synthetic FAIL, REVIEW, PASS, and ERROR reports accurately', () => {
    const failSarif = formatVerificationReportAsSarif(
      runSyntheticVerification(['inv01-gecs-with-geps-fail']),
    );
    expect(failSarif.$schema).toBe(SARIF_SCHEMA_URL);
    expect(failSarif.version).toBe('2.1.0');
    expect(failSarif.runs[0]?.invocations[0]?.executionSuccessful).toBe(true);
    expect(failSarif.runs[0]?.invocations[0]?.exitCode).toBe(1);
    expect(failSarif.runs[0]?.results).toHaveLength(1);
    expect(failSarif.runs[0]?.results[0]?.ruleId).toBe('JP-INV-01-GECS');
    expect(failSarif.runs[0]?.results[0]?.level).toBe('error');
    expect(failSarif.runs[0]?.properties['llm_calls']).toBe(0);

    const reviewSarif = formatVerificationReportAsSarif(
      runSyntheticVerification(['inv01-destination-unspecified-review']),
    );
    expect(reviewSarif.runs[0]?.results[0]?.level).toBe('warning');
    expect(reviewSarif.runs[0]?.invocations[0]?.exitCode).toBe(2);

    const passSarif = formatVerificationReportAsSarif(
      runSyntheticVerification(['inv01-gecs-fixed-pass']),
    );
    expect(passSarif.runs[0]?.results).toHaveLength(0);
    expect(passSarif.runs[0]?.invocations[0]?.executionSuccessful).toBe(true);
    expect(passSarif.runs[0]?.invocations[0]?.exitCode).toBe(0);

    const errSarif = formatVerificationReportAsSarif(
      runSyntheticVerification(['inv01-missing-result-error']),
    );
    expect(errSarif.runs[0]?.invocations[0]?.executionSuccessful).toBe(false);
    expect(errSarif.runs[0]?.invocations[0]?.exitCode).toBe(3);
  });

  it('formats JP PINT XML FAIL, PASS, and XXE ERROR reports with artifactUri', () => {
    const failXml = readFileSync(join(XML_DIR, 'gecs-with-geps-fail.xml'), 'utf8');
    const failSarif = formatXmlReportAsSarif(
      verifyJpPintInvoiceXml(failXml, {
        buyer_designated_destination: 'GECS',
        expected_id: '123456789',
      }),
      'examples\\jp-invoice\\xml\\gecs-with-geps-fail.xml',
    );
    expect(failSarif.runs[0]?.results).toHaveLength(1);
    expect(failSarif.runs[0]?.results[0]?.ruleId).toBe('JP-INV-01-GECS');
    expect(
      failSarif.runs[0]?.results[0]?.locations?.[0]?.physicalLocation.artifactLocation.uri,
    ).toBe('examples/jp-invoice/xml/gecs-with-geps-fail.xml');

    const passXml = readFileSync(join(XML_DIR, 'geps-valid.xml'), 'utf8');
    const passSarif = formatXmlReportAsSarif(
      verifyJpPintInvoiceXml(passXml, {
        buyer_designated_destination: 'GEPS',
        expected_id: '2026-00012345',
        rounding_mode: 'round_half_up',
      }),
      'examples/jp-invoice/xml/geps-valid.xml',
    );
    expect(passSarif.runs[0]?.results).toHaveLength(0);
    expect(passSarif.runs[0]?.invocations[0]?.exitCode).toBe(0);

    const xxeXml = readFileSync(join(XML_DIR, 'xxe-doctype-error.xml'), 'utf8');
    const xxeSarif = formatXmlReportAsSarif(
      verifyJpPintInvoiceXml(xxeXml, {
        buyer_designated_destination: 'GEPS',
      }),
      'examples/jp-invoice/xml/xxe-doctype-error.xml',
    );
    expect(xxeSarif.runs[0]?.invocations[0]?.executionSuccessful).toBe(false);
    expect(xxeSarif.runs[0]?.invocations[0]?.exitCode).toBe(3);
    expect(xxeSarif.runs[0]?.results[0]?.ruleId).toBe('XML_XXE_FORBIDDEN');
    expect(xxeSarif.runs[0]?.results[0]?.level).toBe('error');
  });

  it('deduplicates rules across batch XML files, handles REVIEW/no-artifactUri, and NOT_APPLICABLE cases', () => {
    const naSarif = formatVerificationReportAsSarif(
      runSyntheticVerification(['inv01-private-company-na', 'inv01-gecs-with-geps-fail', 'inv01-geps-with-gecs-fail']),
    );
    expect(naSarif.runs[0]?.results).toHaveLength(2);
    const ruleIds = naSarif.runs[0]?.tool.driver.rules.map((r) => r.id) ?? [];
    expect(new Set(ruleIds).size).toBe(ruleIds.length);

    const xmlNoUri = formatXmlReportAsSarif(
      verifyJpPintInvoiceXml(readFileSync(join(XML_DIR, 'geps-valid.xml'), 'utf8'), {
        buyer_designated_destination: 'UNSPECIFIED',
      }),
    );
    expect(xmlNoUri.runs[0]?.results[0]?.level).toBe('warning');
    expect(xmlNoUri.runs[0]?.results[0]?.locations).toBeUndefined();

    const failReport = verifyJpPintInvoiceXml(
      readFileSync(join(XML_DIR, 'gecs-with-geps-fail.xml'), 'utf8'),
      { buyer_designated_destination: 'GECS', expected_id: '123456789' },
    );
    const passReport = verifyJpPintInvoiceXml(
      readFileSync(join(XML_DIR, 'geps-valid.xml'), 'utf8'),
      { buyer_designated_destination: 'GEPS', expected_id: '2026-00012345', rounding_mode: 'round_half_up' },
    );
    const errReport = verifyJpPintInvoiceXml(
      readFileSync(join(XML_DIR, 'xxe-doctype-error.xml'), 'utf8'),
      { buyer_designated_destination: 'GEPS' },
    );
    const batch: JpPintXmlBatchReport = {
      profile: 'jp-invoice',
      input_format: 'jp_pint_ubl_xml_batch',
      batch_dir: 'examples/jp-invoice/xml',
      rule_set_version: '1.3.0',
      file_count: 3,
      overall_status: 'ERROR',
      exit_code: 3,
      counts: { pass: 1, fail: 1, review: 0, error: 1, not_applicable: 0 },
      files: [
        { file: 'a/gecs-with-geps-fail.xml', report: failReport },
        { file: 'b/gecs-with-geps-fail.xml', report: failReport },
        { file: 'c/geps-valid.xml', report: passReport },
        { file: 'd/xxe-doctype-error.xml', report: errReport },
      ],
      llm_calls: 0,
    };
    const batchSarif = formatBatchXmlReportAsSarif(batch);
    expect(batchSarif.version).toBe('2.1.0');
    expect(batchSarif.runs[0]?.invocations[0]?.executionSuccessful).toBe(false);
    expect(batchSarif.runs[0]?.invocations[0]?.exitCode).toBe(3);
    expect(batchSarif.runs[0]?.results).toHaveLength(3);
    const batchRuleIds = batchSarif.runs[0]?.tool.driver.rules.map((r) => r.id) ?? [];
    expect(batchRuleIds.filter((id) => id === 'JP-INV-01-GECS')).toHaveLength(1);
    expect(batchRuleIds).toContain('XML_XXE_FORBIDDEN');
  });

  it('formats jp-issuer reports with PASS/NOT_APPLICABLE omitted, rule deduplication, levels, and artifactUri normalization', () => {
    const rule07 = requireRuleById('JP-ISSUER-07-FUTURE-REG');
    const rule01 = requireRuleById('JP-ISSUER-01-BOUNDARY');
    const citation07 = toRuleCitation(rule07);
    const citation01 = toRuleCitation(rule01);

    const report: IssuerVerificationReport = {
      profile: 'jp-issuer',
      overall_status: 'ERROR',
      exit_code: 3,
      counts: { pass: 1, fail: 2, review: 1, error: 1, not_applicable: 1 },
      results: [
        {
          registration_number: 'T9990000000001',
          status: 'PASS',
          rule_id: rule01.rule_id,
          expected_summary: 'ok',
          actual_summary: 'ok',
          reason: 'boundary matched',
          diffs: [],
          citation: citation01,
          unverified_scope: [],
        },
        {
          registration_number: 'T9990000000001',
          status: 'NOT_APPLICABLE',
          rule_id: rule07.rule_id,
          expected_summary: 'n/a',
          actual_summary: 'n/a',
          reason: 'no future registration date',
          diffs: [],
          citation: citation07,
          unverified_scope: [],
        },
        {
          registration_number: 'T9990000000002',
          status: 'FAIL',
          rule_id: rule07.rule_id,
          expected_summary: 'strict_as_of',
          actual_summary: 'registered',
          reason: 'future registration exposed',
          diffs: [
            {
              field: 'status',
              label: '登録ステータス',
              expected: 'not_found',
              actual: 'registered',
              reason: 'future registration exposed',
              severity: 'critical',
            },
          ],
          citation: citation07,
          unverified_scope: [],
        },
        {
          registration_number: 'T9990000000003',
          status: 'REVIEW',
          rule_id: rule07.rule_id,
          expected_summary: 'policy undecided',
          actual_summary: 'registered',
          reason: 'future registration policy undecided',
          diffs: [],
          citation: citation07,
          unverified_scope: [],
        },
        {
          registration_number: 'T9990000000004',
          status: 'FAIL',
          rule_id: rule01.rule_id,
          expected_summary: 'false',
          actual_summary: 'true',
          reason: 'off-by-one cancel date',
          diffs: [
            {
              field: 'was_registered_on_reference_date',
              label: '基準日登録判定',
              expected: 'false',
              actual: 'true',
              reason: 'off-by-one cancel date',
              severity: 'critical',
            },
          ],
          citation: citation01,
          unverified_scope: [],
        },
        {
          registration_number: 'T9990000000005',
          status: 'ERROR',
          rule_id: rule01.rule_id,
          expected_summary: 'valid output',
          actual_summary: 'missing field',
          reason: 'unexpected lookup failure',
          diffs: [],
          citation: citation01,
          unverified_scope: [],
        },
      ],
      llm_calls: 0,
    };

    const withWinUri = formatIssuerReportAsSarif(report, 'examples\\jp-issuer\\observed.ndjson');
    expect(withWinUri.$schema).toBe(SARIF_SCHEMA_URL);
    expect(withWinUri.version).toBe('2.1.0');
    const run = withWinUri.runs[0]!;
    expect(run.invocations[0]).toEqual({ executionSuccessful: false, exitCode: 3 });
    expect(run.properties['llm_calls']).toBe(0);
    expect(run.properties['overall_status']).toBe('ERROR');
    expect(run.tool.driver.rules.map((r) => r.id)).toEqual([rule01.rule_id, rule07.rule_id]);
    expect(run.results).toHaveLength(4);
    expect(run.results.map((r) => r.level)).toEqual(['error', 'warning', 'error', 'error']);
    expect(run.results.map((r) => r.properties['registration_number'])).toEqual([
      'T9990000000002',
      'T9990000000003',
      'T9990000000004',
      'T9990000000005',
    ]);
    for (const res of run.results) {
      expect(res.locations?.[0]?.physicalLocation.artifactLocation.uri).toBe(
        'examples/jp-issuer/observed.ndjson',
      );
    }

    const withoutUri = formatIssuerReportAsSarif({ ...report, overall_status: 'FAIL', exit_code: 1 });
    expect(withoutUri.runs[0]?.invocations[0]).toEqual({ executionSuccessful: true, exitCode: 1 });
    expect(withoutUri.runs[0]?.results[0]?.locations).toBeUndefined();
  });

  it('outputs semanticVersion 0.6.1 across all 5 formatters, input_sha256, and SARIF physicalLocation.region', () => {
    const syntheticReport = runSyntheticVerification(['inv01-gecs-with-geps-fail']);
    expect(syntheticReport.engine_version).toBe('0.6.1');
    const syntheticSarif = formatVerificationReportAsSarif(syntheticReport);
    expect(syntheticSarif.runs[0]?.tool.driver.semanticVersion).toBe('0.6.1');

    const failXml = readFileSync(join(XML_DIR, 'gecs-with-geps-fail.xml'), 'utf8');
    const failReport = verifyJpPintInvoiceXml(failXml, {
      buyer_designated_destination: 'GECS',
      expected_id: '123456789',
    });
    const xmlSarif = formatXmlReportAsSarif(failReport, 'examples/jp-invoice/xml/gecs-with-geps-fail.xml');
    expect(xmlSarif.runs[0]?.tool.driver.semanticVersion).toBe('0.6.1');
    expect(xmlSarif.runs[0]?.properties['input_sha256']).toBe(
      createHash('sha256').update(failXml, 'utf8').digest('hex'),
    );
    expect(xmlSarif.runs[0]?.results[0]?.locations?.[0]?.physicalLocation.region).toMatchObject({
      startLine: 8,
      startColumn: 3,
    });

    const xxeXml = readFileSync(join(XML_DIR, 'xxe-doctype-error.xml'), 'utf8');
    const xxeReport = verifyJpPintInvoiceXml(xxeXml, {
      buyer_designated_destination: 'GEPS',
    });
    const xxeSarif = formatXmlReportAsSarif(xxeReport, 'examples/jp-invoice/xml/xxe-doctype-error.xml');
    expect(xxeSarif.runs[0]?.properties['input_sha256']).toBe(
      createHash('sha256').update(xxeXml, 'utf8').digest('hex'),
    );
    expect(xxeSarif.runs[0]?.results[0]?.locations?.[0]?.physicalLocation.region?.startLine).toBeGreaterThanOrEqual(2);

    const batchSarif = formatBatchXmlReportAsSarif({
      profile: 'jp-invoice',
      input_format: 'jp_pint_ubl_xml_batch',
      batch_dir: 'examples/jp-invoice/xml',
      rule_set_version: '1.4.0',
      file_count: 1,
      overall_status: 'FAIL',
      exit_code: 1,
      counts: { pass: 0, fail: 1, review: 0, error: 0, not_applicable: 0 },
      files: [{ file: 'examples/jp-invoice/xml/gecs-with-geps-fail.xml', report: failReport }],
      llm_calls: 0,
    });
    expect(batchSarif.runs[0]?.tool.driver.semanticVersion).toBe('0.6.1');
    expect(batchSarif.runs[0]?.results[0]?.locations?.[0]?.physicalLocation.region).toMatchObject({
      startLine: 8,
      startColumn: 3,
    });

    const issuerSarif = formatIssuerReportAsSarif({
      profile: 'jp-issuer',
      overall_status: 'PASS',
      exit_code: 0,
      counts: { pass: 0, fail: 0, review: 0, error: 0, not_applicable: 0 },
      results: [],
      llm_calls: 0,
    });
    expect(issuerSarif.runs[0]?.tool.driver.semanticVersion).toBe('0.6.1');

    // v0.6.1: T-number failure SARIF includes physicalLocation.region for IBT-031
    const tFailXml = readFileSync(join(XML_DIR, 't-number-corp-checksum-fail.xml'), 'utf8');
    const tFailReport = verifyJpPintInvoiceXml(tFailXml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      issuer_entity_type: 'corporation',
    });
    const tFailSarif = formatXmlReportAsSarif(
      tFailReport,
      'examples/jp-invoice/xml/t-number-corp-checksum-fail.xml',
    );
    const tResult = tFailSarif.runs[0]?.results.find((r) => r.ruleId === 'JP-INV-05-T-NUMBER');
    expect(tResult).toBeDefined();
    expect(tResult?.level).toBe('error');
    expect(tResult?.locations?.[0]?.physicalLocation.region?.startLine).toBe(12);

    // v0.6.1: standalone Schematron SARIF formatter
    const schValidXml = readFileSync(join(XML_DIR, 'peppol-schematron-full-valid.xml'), 'utf8');
    const schBrokenXml = schValidXml.replace(
      '<cbc:TaxInclusiveAmount currencyID="JPY">2180</cbc:TaxInclusiveAmount>',
      '<cbc:TaxInclusiveAmount currencyID="JPY">2999</cbc:TaxInclusiveAmount>',
    );
    const schReport = verifyJpPintSchematronConformance(schBrokenXml);
    expect(schReport.overall_status).toBe('FAIL');
    const schSarif = formatSchematronReportAsSarif(
      schReport,
      'examples/jp-invoice/xml/broken-schematron.xml',
    );
    expect(schSarif.version).toBe('2.1.0');
    expect(schSarif.runs[0]?.tool.driver.semanticVersion).toBe('0.6.1');
    expect(schSarif.runs[0]?.properties['input_sha256']).toBe(
      createHash('sha256').update(schBrokenXml, 'utf8').digest('hex'),
    );
    expect(schSarif.runs[0]?.results.length).toBeGreaterThanOrEqual(1);
    expect(schSarif.runs[0]?.results[0]?.locations?.[0]?.physicalLocation.artifactLocation.uri).toBe(
      'examples/jp-invoice/xml/broken-schematron.xml',
    );
  });
});
