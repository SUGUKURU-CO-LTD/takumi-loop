import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SARIF_SCHEMA_URL,
  formatBatchXmlReportAsSarif,
  formatVerificationReportAsSarif,
  formatXmlReportAsSarif,
  runSyntheticVerification,
  type JpPintXmlBatchReport,
} from '../../core/engine/index.js';
import { verifyJpPintInvoiceXml } from '../../core/adapters/jp-pint-xml.js';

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
});
