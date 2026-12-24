import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SARIF_SCHEMA_URL,
  formatVerificationReportAsSarif,
  formatXmlReportAsSarif,
  runSyntheticVerification,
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
});
