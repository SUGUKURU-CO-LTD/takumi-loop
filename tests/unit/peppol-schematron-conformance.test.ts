import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyJpPintSchematronConformance } from '../../core/adapters/jp-pint-xml.js';

const FULL_VALID_PATH = join(
  process.cwd(),
  'examples',
  'jp-invoice',
  'xml',
  'peppol-schematron-full-valid.xml',
);

function loadFullValid(): string {
  return readFileSync(FULL_VALID_PATH, 'utf8');
}

describe('OpenPeppol JP PINT Schematron offline conformance verifier', () => {
  it('passes synthetic full JP PINT invoice for both 1.1.3 and 1.2.0 with input_sha256', () => {
    const xml = loadFullValid();
    for (const spec of ['1.1.3', '1.2.0'] as const) {
      const res = verifyJpPintSchematronConformance(xml, { spec_version: spec });
      expect(res.overall_status).toBe('PASS');
      expect(res.exit_code).toBe(0);
      expect(res.violation_count).toBe(0);
      expect(res.checked_rule_count).toBeGreaterThanOrEqual(30);
      expect(res.input_sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(res.llm_calls).toBe(0);
    }
  });

  it('fails XXE DOCTYPE/ENTITY, empty, and malformed inputs with ERROR (exit 3)', () => {
    const xxe = verifyJpPintSchematronConformance(
      '<!DOCTYPE Invoice [<!ENTITY xxe "bad">]><Invoice/>',
    );
    expect(xxe.overall_status).toBe('ERROR');
    expect(xxe.exit_code).toBe(3);
    expect(xxe.error_code).toBe('XML_XXE_FORBIDDEN');

    const empty = verifyJpPintSchematronConformance('   ');
    expect(empty.overall_status).toBe('ERROR');
    expect(empty.error_code).toBe('XML_EMPTY');

    const badRoot = verifyJpPintSchematronConformance('<CreditNote><ID>1</ID></CreditNote>');
    expect(badRoot.overall_status).toBe('ERROR');
    expect(badRoot.error_code).toBe('XML_MALFORMED');
  });

  it('enforces tax category code AAA difference between 1.1.3 and 1.2.0', () => {
    const xml = loadFullValid()
      .replace('<cbc:ID>AA</cbc:ID>', '<cbc:ID>AAA</cbc:ID>')
      .replace('<cbc:ID>AA</cbc:ID>', '<cbc:ID>AAA</cbc:ID>')
      .replace('<cbc:Percent>8</cbc:Percent>', '<cbc:Percent>1</cbc:Percent>')
      .replace('<cbc:Percent>8</cbc:Percent>', '<cbc:Percent>1</cbc:Percent>')
      .replace('<cbc:TaxAmount currencyID="JPY">80</cbc:TaxAmount>', '<cbc:TaxAmount currencyID="JPY">10</cbc:TaxAmount>')
      .replace('<cbc:TaxAmount currencyID="JPY">180</cbc:TaxAmount>', '<cbc:TaxAmount currencyID="JPY">110</cbc:TaxAmount>')
      .replace('<cbc:TaxInclusiveAmount currencyID="JPY">2180</cbc:TaxInclusiveAmount>', '<cbc:TaxInclusiveAmount currencyID="JPY">2110</cbc:TaxInclusiveAmount>')
      .replace('<cbc:PayableAmount currencyID="JPY">2180</cbc:PayableAmount>', '<cbc:PayableAmount currencyID="JPY">2110</cbc:PayableAmount>');

    const r113 = verifyJpPintSchematronConformance(xml, { spec_version: '1.1.3' });
    expect(r113.overall_status).toBe('FAIL');
    expect(r113.violations.some((v) => v.rule_id === 'aligned-ibrp-cl-01-jp')).toBe(true);

    const r120 = verifyJpPintSchematronConformance(xml, { spec_version: '1.2.0' });
    expect(r120.overall_status).toBe('PASS');
  });

  it('detects missing supplier T-number format, JPY decimal tax, ibr-co-10/13/15, and 1.2.0 missing line rate', () => {
    const badXml = loadFullValid()
      .replace('T8999000000001', 'BAD123')
      .replace('<cbc:TaxAmount currencyID="JPY">100</cbc:TaxAmount>', '<cbc:TaxAmount currencyID="JPY">100.5</cbc:TaxAmount>')
      .replace(
        /<cac:ClassifiedTaxCategory>\s*<cbc:ID>S<\/cbc:ID>\s*<cbc:Percent>10<\/cbc:Percent>/,
        '<cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID>',
      )
      .replace('<cbc:LineExtensionAmount currencyID="JPY">2000</cbc:LineExtensionAmount>', '<cbc:LineExtensionAmount currencyID="JPY">1999</cbc:LineExtensionAmount>')
      .replace('<cbc:TaxInclusiveAmount currencyID="JPY">2180</cbc:TaxInclusiveAmount>', '<cbc:TaxInclusiveAmount currencyID="JPY">2190</cbc:TaxInclusiveAmount>');

    const res = verifyJpPintSchematronConformance(badXml, { spec_version: '1.2.0' });
    expect(res.overall_status).toBe('FAIL');
    expect(res.exit_code).toBe(1);
    const ids = new Set(res.violations.map((v) => v.rule_id));
    expect(ids.has('aligned-ibr-jp-01')).toBe(true);
    expect(ids.has('aligned-ibr-jp-06')).toBe(true);
    expect(ids.has('aligned-ibrp-050-jp')).toBe(true);
    expect(ids.has('ibr-co-10')).toBe(true);
    expect(ids.has('ibr-co-13')).toBe(true);
    expect(ids.has('ibr-co-15')).toBe(true);
  });

  it('enforces O (outside scope) zero tax and missing Percent, plus PaymentMeans checks', () => {
    const badO = loadFullValid()
      .replace('<cbc:ID>AA</cbc:ID>', '<cbc:ID>O</cbc:ID>')
      .replace('<cbc:ID>AA</cbc:ID>', '<cbc:ID>O</cbc:ID>')
      .replace('<cbc:PaymentMeansCode>30</cbc:PaymentMeansCode>', '<cbc:PaymentMeansCode>49</cbc:PaymentMeansCode>');

    const res = verifyJpPintSchematronConformance(badO, { spec_version: '1.2.0' });
    expect(res.overall_status).toBe('FAIL');
    const ids = new Set(res.violations.map((v) => v.rule_id));
    expect(ids.has('aligned-ibrp-o-05')).toBe(true);
    expect(ids.has('aligned-ibrp-o-09')).toBe(true);
    expect(ids.has('aligned-ibrp-019')).toBe(true);
  });
});
