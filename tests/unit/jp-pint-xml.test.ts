import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_JP_PINT_XML_BYTES,
  parseJpPintInvoiceXml,
  verifyJpPintInvoiceXml,
} from '../../core/adapters/jp-pint-xml.js';

const XML_DIR = join(process.cwd(), 'examples', 'jp-invoice', 'xml');

function loadFixture(name: string): string {
  return readFileSync(join(XML_DIR, name), 'utf8');
}

describe('JP PINT UBL 2.1 XML parser & deterministic verifier', () => {
  it('verifies geps-valid.xml as PASS (exit 0) with independent GEPS designation', () => {
    const res = verifyJpPintInvoiceXml(loadFixture('geps-valid.xml'), {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
      rounding_mode: 'round_half_up',
    });
    expect(res.overall_status).toBe('PASS');
    expect(res.exit_code).toBe(0);
    expect(res.parsed_summary?.detected_spec_version).toBe('1.1.3');
    expect(res.parsed_summary?.ibt_010_buyer_reference).toBe('GEPS');
    expect(res.parsed_summary?.ibt_010_count).toBe(1);
    expect(res.parsed_summary?.ibt_011_project_reference).toBe('2026-00012345');
    expect(res.parsed_summary?.ibt_011_count).toBe(1);
    expect(res.llm_calls).toBe(0);
  });

  it('fails gecs-with-geps-fail.xml when caller designates GECS (never infers from XML)', () => {
    const res = verifyJpPintInvoiceXml(loadFixture('gecs-with-geps-fail.xml'), {
      buyer_designated_destination: 'GECS',
      expected_id: '123456789',
    });
    expect(res.overall_status).toBe('FAIL');
    expect(res.exit_code).toBe(1);
    expect(res.results.some((r) => r.rule_id === 'JP-INV-01-GECS' && r.status === 'FAIL')).toBe(
      true,
    );
  });

  it('returns REVIEW (exit 2) when destination is UNSPECIFIED even if XML says GEPS', () => {
    const res = verifyJpPintInvoiceXml(loadFixture('geps-valid.xml'), {
      buyer_designated_destination: 'UNSPECIFIED',
    });
    expect(res.overall_status).toBe('REVIEW');
    expect(res.exit_code).toBe(2);
  });

  it('fails ibt010-duplicate-fail.xml on JP PINT 0..1 cardinality violation', () => {
    const res = verifyJpPintInvoiceXml(loadFixture('ibt010-duplicate-fail.xml'), {
      buyer_designated_destination: 'GECS',
      expected_id: '123456789',
    });
    expect(res.overall_status).toBe('FAIL');
    expect(res.exit_code).toBe(1);
    expect(res.parsed_summary?.ibt_010_count).toBe(2);
    expect(res.results[0]?.rule_id).toBe('JP-INV-01-PINT');
  });

  it('distinguishes JP PINT 1.2.0 FAIL vs 1.1.3 REVIEW on missing taxable line tax rate', () => {
    const xml = loadFixture('pint120-missing-tax-rate-fail.xml');

    const res120 = verifyJpPintInvoiceXml(xml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
    });
    expect(res120.parsed_summary?.detected_spec_version).toBe('1.2.0');
    expect(res120.overall_status).toBe('FAIL');
    expect(res120.exit_code).toBe(1);
    expect(res120.results.some((r) => r.rule_id === 'JP-INV-03-PINT-120' && r.status === 'FAIL')).toBe(
      true,
    );

    const res113 = verifyJpPintInvoiceXml(xml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      spec_version: '1.1.3',
    });
    expect(res113.overall_status).toBe('REVIEW');
    expect(res113.exit_code).toBe(2);
  });

  it('detects line-level vs rate-level rounding mismatch under round_half_up and allows floor', () => {
    const xml = loadFixture('rounding-line-vs-rate-fail.xml');

    const halfUp = verifyJpPintInvoiceXml(xml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      rounding_mode: 'round_half_up',
    });
    expect(halfUp.overall_status).toBe('FAIL');
    expect(halfUp.exit_code).toBe(1);
    expect(halfUp.results.some((r) => r.rule_id === 'JP-INV-02-ROUNDING' && r.status === 'FAIL')).toBe(
      true,
    );

    const floor = verifyJpPintInvoiceXml(xml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      rounding_mode: 'floor',
    });
    expect(floor.overall_status).toBe('PASS');
    expect(floor.exit_code).toBe(0);
  });

  it('rejects XXE / DOCTYPE / ENTITY immediately as ERROR (exit 3)', () => {
    const res = verifyJpPintInvoiceXml(loadFixture('xxe-doctype-error.xml'), {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
    });
    expect(res.overall_status).toBe('ERROR');
    expect(res.exit_code).toBe(3);
    expect(res.error_code).toBe('XML_XXE_FORBIDDEN');
    expect(res.parsed_summary).toBeNull();
  });

  it('rejects empty, oversized (>1 MiB), and malformed/unclosed XML as ERROR (exit 3)', () => {
    const empty = parseJpPintInvoiceXml('   ');
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error_code).toBe('XML_EMPTY');

    const oversized = parseJpPintInvoiceXml(`<Invoice>${'a'.repeat(MAX_JP_PINT_XML_BYTES)}</Invoice>`);
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) expect(oversized.error_code).toBe('XML_TOO_LARGE');

    const noRoot = parseJpPintInvoiceXml('<CreditNote><cbc:ID>1</cbc:ID></CreditNote>');
    expect(noRoot.ok).toBe(false);
    if (!noRoot.ok) expect(noRoot.error_code).toBe('XML_MALFORMED');

    const unclosed = parseJpPintInvoiceXml('<Invoice><InvoiceLine><cbc:ID>1</cbc:ID></Invoice>');
    expect(unclosed.ok).toBe(false);
    if (!unclosed.ok) expect(unclosed.error_code).toBe('XML_MALFORMED');
  });

  it('returns REVIEW when only NOT_APPLICABLE checks exist (PRIVATE_COMPANY without lines/rounding)', () => {
    const minimalXml =
      '<Invoice><cbc:CustomizationID>urn:peppol:pint:billing-1@jp-1.1.3</cbc:CustomizationID><cbc:BuyerReference>INTERNAL</cbc:BuyerReference></Invoice>';
    const res = verifyJpPintInvoiceXml(minimalXml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
    });
    expect(res.overall_status).toBe('REVIEW');
    expect(res.exit_code).toBe(2);
    expect(res.counts.not_applicable).toBe(1);
  });

  it('decodes numeric XML entities safely, handles missing InvoiceLine ID fallback, and verifies 8% reduced-rate rounding', () => {
    const boundaryXml =
      '<Invoice><cbc:BuyerReference>&#x0;&#x10FFFF;&#0;&#1114111;</cbc:BuyerReference></Invoice>';
    const boundaryParsed = parseJpPintInvoiceXml(boundaryXml);
    expect(boundaryParsed.ok).toBe(true);
    if (boundaryParsed.ok) {
      expect(boundaryParsed.data.ibt_010_buyer_reference).toBe('\u0000\u{10FFFF}\u0000\u{10FFFF}');
    }

    const xml = `
      <Invoice>
        <cbc:CustomizationID>urn:peppol:pint:billing-1@jp-1.1.3</cbc:CustomizationID>
        <cbc:BuyerReference>&#x47;&#69;&#x50;&#83;&#x110000;&#1114112;</cbc:BuyerReference>
        <cac:ProjectReference><cbc:ID>2026-00088888</cbc:ID></cac:ProjectReference>
        <cac:InvoiceLine>
          <cbc:LineExtensionAmount>104</cbc:LineExtensionAmount>
          <cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>8</cbc:Percent></cac:ClassifiedTaxCategory>
        </cac:InvoiceLine>
        <cac:InvoiceLine>
          <cbc:LineExtensionAmount>104</cbc:LineExtensionAmount>
          <cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>8</cbc:Percent></cac:ClassifiedTaxCategory>
        </cac:InvoiceLine>
        <cac:TaxTotal>
          <cac:TaxSubtotal>
            <cbc:TaxAmount>17</cbc:TaxAmount>
            <cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>8</cbc:Percent></cac:TaxCategory>
          </cac:TaxSubtotal>
        </cac:TaxTotal>
      </Invoice>
    `;

    const parsed = parseJpPintInvoiceXml(xml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.ibt_010_buyer_reference).toBe('GEPS');
      expect(parsed.data.invoice_lines[0]?.id).toBe('line-1');
      expect(parsed.data.invoice_lines[1]?.id).toBe('line-2');
    }

    const passRes = verifyJpPintInvoiceXml(xml, {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00088888',
      rounding_mode: 'round_half_up',
    });
    expect(passRes.overall_status).toBe('PASS');
    expect(passRes.exit_code).toBe(0);
    expect(passRes.results).toHaveLength(4);
    expect(passRes.results.every((r) => r.status === 'PASS')).toBe(true);
    expect(
      passRes.results.some(
        (r) =>
          r.rule_id === 'JP-INV-02-ROUNDING' &&
          r.status === 'PASS' &&
          r.expected_summary.includes('17') &&
          r.actual_summary.includes('17'),
      ),
    ).toBe(true);

    const failXml = xml.replace('<cbc:TaxAmount>17</cbc:TaxAmount>', '<cbc:TaxAmount>16</cbc:TaxAmount>');
    const failRes = verifyJpPintInvoiceXml(failXml, {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00088888',
      rounding_mode: 'round_half_up',
    });
    expect(failRes.overall_status).toBe('FAIL');
    expect(failRes.exit_code).toBe(1);
    expect(
      failRes.results.some(
        (r) =>
          r.rule_id === 'JP-INV-02-ROUNDING' &&
          r.status === 'FAIL' &&
          r.expected_summary.includes('17') &&
          r.actual_summary.includes('16'),
      ),
    ).toBe(true);
  });

  it('does not leak nested TaxScheme ID ("VAT") as tax_category_code when category ID is omitted', () => {
    const xml = `
      <Invoice>
        <cbc:CustomizationID>urn:peppol:pint:billing-1@jp-1.2.0</cbc:CustomizationID>
        <cac:InvoiceLine>
          <cbc:ID>1</cbc:ID>
          <cbc:LineExtensionAmount>100</cbc:LineExtensionAmount>
          <cac:ClassifiedTaxCategory>
            <cbc:Percent>10</cbc:Percent>
            <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
          </cac:ClassifiedTaxCategory>
        </cac:InvoiceLine>
        <cac:TaxTotal>
          <cac:TaxSubtotal>
            <cbc:TaxAmount>10</cbc:TaxAmount>
            <cac:TaxCategory>
              <cbc:Percent>10</cbc:Percent>
              <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
            </cac:TaxCategory>
          </cac:TaxSubtotal>
        </cac:TaxTotal>
      </Invoice>
    `;
    const parsed = parseJpPintInvoiceXml(xml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.invoice_lines[0]?.tax_category_code).toBeNull();
      expect(parsed.data.tax_subtotals[0]?.tax_category_code).toBeNull();
    }
  });

  it('handles UTF-8 BOM, CDATA sections without double-decoding, and self-closing BuyerReference', () => {
    const bomXml = `\uFEFF${loadFixture('geps-valid.xml')}`;
    const bomRes = verifyJpPintInvoiceXml(bomXml, {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
      rounding_mode: 'round_half_up',
    });
    expect(bomRes.overall_status).toBe('PASS');
    expect(bomRes.exit_code).toBe(0);

    const cdataXml =
      '<Invoice><cbc:CustomizationID>urn:peppol:pint:billing-1@jp-1.1.3</cbc:CustomizationID><cbc:BuyerReference><![CDATA[GEPS]]></cbc:BuyerReference><cac:ProjectReference><cbc:ID><![CDATA[A&amp;B]]></cbc:ID></cac:ProjectReference></Invoice>';
    const cdataParsed = parseJpPintInvoiceXml(cdataXml);
    expect(cdataParsed.ok).toBe(true);
    if (cdataParsed.ok) {
      expect(cdataParsed.data.ibt_010_buyer_reference).toBe('GEPS');
      expect(cdataParsed.data.ibt_011_project_reference).toBe('A&amp;B');
    }

    const selfClosingXml =
      '<Invoice><cbc:CustomizationID>urn:peppol:pint:billing-1@jp-1.1.3</cbc:CustomizationID><cbc:BuyerReference/></Invoice>';
    const scParsed = parseJpPintInvoiceXml(selfClosingXml);
    expect(scParsed.ok).toBe(true);
    if (scParsed.ok) {
      expect(scParsed.data.ibt_010_count).toBe(0);
      expect(scParsed.data.ibt_010_buyer_reference).toBeNull();
    }
  });

  it('verifies mixed 10% and 8% tax subtotals independently in mixed-rates-10-8-pass.xml', () => {
    const xml = loadFixture('mixed-rates-10-8-pass.xml');
    const passRes = verifyJpPintInvoiceXml(xml, {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00055555',
      rounding_mode: 'round_half_up',
    });
    expect(passRes.overall_status).toBe('PASS');
    expect(passRes.exit_code).toBe(0);
    expect(passRes.results.filter((r) => r.rule_id === 'JP-INV-02-ROUNDING')).toHaveLength(2);

    const bad10 = xml.replace('<cbc:TaxAmount currencyID="JPY">21</cbc:TaxAmount>', '<cbc:TaxAmount currencyID="JPY">20</cbc:TaxAmount>');
    const fail10 = verifyJpPintInvoiceXml(bad10, {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00055555',
      rounding_mode: 'round_half_up',
    });
    expect(fail10.overall_status).toBe('FAIL');
    expect(fail10.exit_code).toBe(1);

    const bad8 = xml.replace('<cbc:TaxAmount currencyID="JPY">17</cbc:TaxAmount>', '<cbc:TaxAmount currencyID="JPY">16</cbc:TaxAmount>');
    const fail8 = verifyJpPintInvoiceXml(bad8, {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00055555',
      rounding_mode: 'round_half_up',
    });
    expect(fail8.overall_status).toBe('FAIL');
    expect(fail8.exit_code).toBe(1);
  });

  it('verifies pint120-valid-pass.xml (S+O), temp1pct-aaa-category-pass.xml (AAA 1%), unnamespaced XML, unknown spec, and mismatched tags', () => {
    const pint120 = verifyJpPintInvoiceXml(loadFixture('pint120-valid-pass.xml'), {
      buyer_designated_destination: 'GECS',
      expected_id: '987654321',
      rounding_mode: 'round_half_up',
    });
    expect(pint120.overall_status).toBe('PASS');
    expect(pint120.exit_code).toBe(0);
    expect(pint120.parsed_summary?.detected_spec_version).toBe('1.2.0');
    expect(pint120.parsed_summary?.invoice_lines[1]?.tax_category_code).toBe('O');
    expect(pint120.parsed_summary?.invoice_lines[1]?.tax_rate_percent).toBeNull();

    const temp1pct = verifyJpPintInvoiceXml(loadFixture('temp1pct-aaa-category-pass.xml'), {
      buyer_designated_destination: 'PRIVATE_COMPANY',
    });
    expect(temp1pct.overall_status).toBe('PASS');
    expect(temp1pct.exit_code).toBe(0);
    expect(temp1pct.parsed_summary?.invoice_lines[0]?.tax_category_code).toBe('AAA');
    expect(temp1pct.parsed_summary?.invoice_lines[0]?.tax_rate_percent).toBe(1);

    const unns = parseJpPintInvoiceXml(
      '<Invoice><CustomizationID>urn:example:custom</CustomizationID><InvoiceLine><ID>L9</ID><LineExtensionAmount>50</LineExtensionAmount></InvoiceLine></Invoice>',
    );
    expect(unns.ok).toBe(true);
    if (unns.ok) {
      expect(unns.data.detected_spec_version).toBe('unknown');
      expect(unns.data.invoice_lines[0]?.id).toBe('L9');
      expect(unns.data.invoice_lines[0]?.line_extension_amount).toBe(50);
    }

    const mismatch = parseJpPintInvoiceXml('<Invoice><InvoiceLine></TaxTotal></Invoice>');
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.error_code).toBe('XML_MALFORMED');
  });

  it('supports OpenPeppol UBL 2.1 document-level AllowanceCharge, @jp-1 profile detection, and flags mismatched tax', () => {
    const xml = loadFixture('doc-allowance-charge-pass.xml');
    const passRes = verifyJpPintInvoiceXml(xml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      rounding_mode: 'round_half_up',
    });
    expect(passRes.overall_status).toBe('PASS');
    expect(passRes.exit_code).toBe(0);
    expect(passRes.parsed_summary?.detected_spec_version).toBe('unknown');
    expect(passRes.parsed_summary?.recognized_pint_jp_profile).toBe(true);
    expect(passRes.parsed_summary?.document_currency_code).toBe('JPY');
    expect(passRes.parsed_summary?.document_allowance_charges).toHaveLength(2);
    expect(passRes.parsed_summary?.document_allowance_charges[0]).toEqual({
      charge_indicator: false,
      amount: 179,
      tax_category_code: 'S',
      tax_rate_percent: 10,
    });
    expect(passRes.parsed_summary?.document_allowance_charges[1]).toEqual({
      charge_indicator: true,
      amount: 7679,
      tax_category_code: 'S',
      tax_rate_percent: 10,
    });
    expect(passRes.parsed_summary?.tax_subtotals[0]?.currency_id).toBe('JPY');
    expect(passRes.results.some((r) => r.rule_id === 'JP-INV-02-ROUNDING' && r.status === 'PASS')).toBe(
      true,
    );

    const wrongTax = xml.replaceAll(
      '<cbc:TaxAmount currencyID="JPY">26000</cbc:TaxAmount>',
      '<cbc:TaxAmount currencyID="JPY">25250</cbc:TaxAmount>',
    );
    const failRes = verifyJpPintInvoiceXml(wrongTax, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      rounding_mode: 'round_half_up',
    });
    expect(failRes.overall_status).toBe('FAIL');
    expect(failRes.exit_code).toBe(1);
    expect(failRes.results.some((r) => r.rule_id === 'JP-INV-02-ROUNDING' && r.status === 'FAIL')).toBe(
      true,
    );
  });

  it('skips JPY rounding mismatch on foreign-currency TaxCurrencyCode and negative return/credit invoices', () => {
    const fxRes = verifyJpPintInvoiceXml(loadFixture('foreign-currency-tax-acct-pass.xml'), {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      rounding_mode: 'round_half_up',
    });
    expect(fxRes.overall_status).toBe('PASS');
    expect(fxRes.exit_code).toBe(0);
    expect(fxRes.parsed_summary?.recognized_pint_jp_profile).toBe(true);
    expect(fxRes.parsed_summary?.document_currency_code).toBe('EUR');
    expect(fxRes.parsed_summary?.tax_currency_code).toBe('JPY');
    expect(fxRes.parsed_summary?.tax_subtotals[0]?.currency_id).toBe('EUR');
    expect(fxRes.results.some((r) => r.rule_id === 'JP-INV-02-ROUNDING')).toBe(false);

    const retRes = verifyJpPintInvoiceXml(loadFixture('return-negative-amount-pass.xml'), {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      rounding_mode: 'round_half_up',
    });
    expect(retRes.overall_status).toBe('PASS');
    expect(retRes.exit_code).toBe(0);
    expect(retRes.parsed_summary?.recognized_pint_jp_profile).toBe(true);
    expect(retRes.results.some((r) => r.rule_id === 'JP-INV-02-ROUNDING')).toBe(false);
  });

  it('does not leak line-level AllowanceCharge into document_allowance_charges and recognizes selfbilling/nontaxinvoice profiles', () => {
    const xml = `
      <Invoice>
        <cbc:CustomizationID>urn:peppol:pint:selfbilling-1@jp-1</cbc:CustomizationID>
        <cbc:DocumentCurrencyCode>JPY</cbc:DocumentCurrencyCode>
        <cac:InvoiceLine>
          <cbc:ID>1</cbc:ID>
          <cbc:LineExtensionAmount>1000</cbc:LineExtensionAmount>
          <cac:AllowanceCharge>
            <cbc:ChargeIndicator>false</cbc:ChargeIndicator>
            <cbc:Amount currencyID="JPY">100</cbc:Amount>
          </cac:AllowanceCharge>
          <cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>10</cbc:Percent></cac:ClassifiedTaxCategory>
        </cac:InvoiceLine>
        <cac:TaxTotal>
          <cac:TaxSubtotal>
            <cbc:TaxAmount currencyID="JPY">100</cbc:TaxAmount>
            <cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>10</cbc:Percent></cac:TaxCategory>
          </cac:TaxSubtotal>
        </cac:TaxTotal>
      </Invoice>
    `;
    const parsed = parseJpPintInvoiceXml(xml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.recognized_pint_jp_profile).toBe(true);
      expect(parsed.data.document_allowance_charges).toHaveLength(0);
    }

    const custom = parseJpPintInvoiceXml(
      '<Invoice><cbc:CustomizationID>urn:example:non-pint</cbc:CustomizationID></Invoice>',
    );
    expect(custom.ok).toBe(true);
    if (custom.ok) {
      expect(custom.data.recognized_pint_jp_profile).toBe(false);
    }
  });

  it('does not swallow following elements after self-closing tags with whitespace and preserves slashes in attributes', () => {
    const xml = `
      <Invoice xmlns="http://example.com/ubl">
        <cbc:CustomizationID xmlns="http://example.com/ubl">urn:peppol:pint:billing-1@jp-1.1.3</cbc:CustomizationID>
        <cbc:BuyerReference />
        <cbc:BuyerReference xmlns="http://example.com/ubl" />
        <cbc:BuyerReference xmlns="http://example.com/ubl">GEPS</cbc:BuyerReference>
        <cac:AllowanceCharge />
        <cac:AllowanceCharge xmlns="http://example.com/ubl">
          <cbc:ChargeIndicator>true</cbc:ChargeIndicator>
          <cbc:Amount currencyID="JPY">500</cbc:Amount>
          <cac:TaxCategory>
            <cbc:ID>S</cbc:ID>
            <cbc:Percent>10</cbc:Percent>
          </cac:TaxCategory>
        </cac:AllowanceCharge>
      </Invoice>
    `;
    const parsed = parseJpPintInvoiceXml(xml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.customization_id).toBe('urn:peppol:pint:billing-1@jp-1.1.3');
      expect(parsed.data.ibt_010_count).toBe(1);
      expect(parsed.data.ibt_010_buyer_reference).toBe('GEPS');
      expect(parsed.data.document_allowance_charges).toHaveLength(1);
      expect(parsed.data.document_allowance_charges[0]).toEqual({
        charge_indicator: true,
        amount: 500,
        tax_category_code: 'S',
        tax_rate_percent: 10,
      });
    }
  });

  it('skips JPY integer rounding checks when DocumentCurrencyCode is JPY and TaxCurrencyCode is foreign (USD)', () => {
    const xml = `
      <Invoice>
        <cbc:CustomizationID>urn:peppol:pint:billing-1@jp-1.1.3</cbc:CustomizationID>
        <cbc:DocumentCurrencyCode>JPY</cbc:DocumentCurrencyCode>
        <cbc:TaxCurrencyCode>USD</cbc:TaxCurrencyCode>
        <cac:InvoiceLine>
          <cbc:ID>1</cbc:ID>
          <cbc:LineExtensionAmount>105</cbc:LineExtensionAmount>
          <cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>10</cbc:Percent></cac:ClassifiedTaxCategory>
        </cac:InvoiceLine>
        <cac:TaxTotal>
          <cac:TaxSubtotal>
            <cbc:TaxAmount currencyID="JPY">10.50</cbc:TaxAmount>
            <cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>10</cbc:Percent></cac:TaxCategory>
          </cac:TaxSubtotal>
        </cac:TaxTotal>
      </Invoice>
    `;
    const res = verifyJpPintInvoiceXml(xml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      rounding_mode: 'round_half_up',
    });
    expect(res.overall_status).toBe('PASS');
    expect(res.exit_code).toBe(0);
    expect(res.parsed_summary?.document_currency_code).toBe('JPY');
    expect(res.parsed_summary?.tax_currency_code).toBe('USD');
    expect(res.results.some((r) => r.rule_id === 'JP-INV-02-ROUNDING')).toBe(false);
  });

  it('computes SHA-256 input_sha256 for valid invoices and all parse error codes', () => {
    const validXml = loadFixture('geps-valid.xml');
    const validRes = verifyJpPintInvoiceXml(validXml, {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
      rounding_mode: 'round_half_up',
    });
    expect(validRes.input_sha256).toBe(createHash('sha256').update(validXml, 'utf8').digest('hex'));

    const emptyXml = '   ';
    const emptyRes = verifyJpPintInvoiceXml(emptyXml, {
      buyer_designated_destination: 'GEPS',
    });
    expect(emptyRes.error_code).toBe('XML_EMPTY');
    expect(emptyRes.input_sha256).toBe(createHash('sha256').update(emptyXml, 'utf8').digest('hex'));
    expect(emptyRes.error_location).toEqual({ startLine: 1, startColumn: 1 });

    const oversizedXml = `<Invoice>${'x'.repeat(MAX_JP_PINT_XML_BYTES)}</Invoice>`;
    const oversizedRes = verifyJpPintInvoiceXml(oversizedXml, {
      buyer_designated_destination: 'GEPS',
    });
    expect(oversizedRes.error_code).toBe('XML_TOO_LARGE');
    expect(oversizedRes.input_sha256).toBe(
      createHash('sha256').update(oversizedXml, 'utf8').digest('hex'),
    );
    expect(oversizedRes.error_location).toEqual({ startLine: 1, startColumn: 1 });

    const xxeXml = loadFixture('xxe-doctype-error.xml');
    const xxeRes = verifyJpPintInvoiceXml(xxeXml, {
      buyer_designated_destination: 'GEPS',
    });
    expect(xxeRes.error_code).toBe('XML_XXE_FORBIDDEN');
    expect(xxeRes.input_sha256).toBe(createHash('sha256').update(xxeXml, 'utf8').digest('hex'));
    expect(xxeRes.error_location?.startLine).toBeGreaterThanOrEqual(2);
    expect(xxeRes.error_location?.startColumn).toBe(1);

    const malformedXml = '<Invoice>\n  <!-- comment line -->\n  <InvoiceLine>\n    <ID>1</ID>\n</Invoice>';
    const malformedRes = verifyJpPintInvoiceXml(malformedXml, {
      buyer_designated_destination: 'GEPS',
    });
    expect(malformedRes.error_code).toBe('XML_MALFORMED');
    expect(malformedRes.input_sha256).toBe(
      createHash('sha256').update(malformedXml, 'utf8').digest('hex'),
    );
    expect(malformedRes.error_location).toMatchObject({ startLine: 5, startColumn: 1 });
    expect(malformedRes.error_message).toContain('行 5');
  });

  it('tracks accurate 1-based line and column locations across comments, multiline formatting, and nested elements', () => {
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!-- leading comment',
      '     spanning two lines -->',
      '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">',
      '  <CustomizationID>urn:peppol:pint:billing-1@jp-1.2.0</CustomizationID>',
      '  <BuyerReference>',
      '    GEPS',
      '  </BuyerReference>',
      '  <ProjectReference>',
      '    <ID>2026-00012345</ID>',
      '  </ProjectReference>',
      '  <TaxTotal>',
      '    <TaxAmount currencyID="JPY">100</TaxAmount>',
      '    <TaxSubtotal>',
      '      <TaxableAmount currencyID="JPY">1000</TaxableAmount>',
      '      <TaxAmount currencyID="JPY">100</TaxAmount>',
      '      <TaxCategory><ID>S</ID><Percent>10</Percent></TaxCategory>',
      '    </TaxSubtotal>',
      '  </TaxTotal>',
      '  <InvoiceLine>',
      '    <ID>L1</ID>',
      '    <LineExtensionAmount currencyID="JPY">1000</LineExtensionAmount>',
      '    <ClassifiedTaxCategory><ID>S</ID><Percent>10</Percent></ClassifiedTaxCategory>',
      '  </InvoiceLine>',
      '</Invoice>',
    ].join('\n');

    const res = verifyJpPintInvoiceXml(xml, {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
      rounding_mode: 'round_half_up',
    });
    expect(res.overall_status).toBe('PASS');
    expect(res.parsed_summary?.default_namespace).toBe(
      'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
    );
    expect(res.parsed_summary?.locations.customization_id).toMatchObject({
      startLine: 5,
      startColumn: 3,
    });
    expect(res.parsed_summary?.locations.ibt_010_buyer_reference).toMatchObject({
      startLine: 6,
      startColumn: 3,
      endLine: 8,
      endColumn: 20,
    });
    expect(res.parsed_summary?.locations.ibt_011_project_reference).toMatchObject({
      startLine: 10,
      startColumn: 5,
    });
    expect(res.parsed_summary?.locations.tax_subtotals[0]).toMatchObject({
      startLine: 14,
      startColumn: 5,
      endLine: 18,
      endColumn: 19,
    });
    expect(res.parsed_summary?.locations.invoice_lines[0]).toMatchObject({
      startLine: 20,
      startColumn: 3,
      endLine: 24,
      endColumn: 17,
    });
  });

  it('parses default-namespace XML and multiple TaxTotal blocks (document + JPY tax currency)', () => {
    const fxXml = loadFixture('foreign-currency-tax-acct-pass.xml');
    const parsed = parseJpPintInvoiceXml(fxXml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.default_namespace).toBe(
        'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
      );
      expect(parsed.data.document_currency_code).toBe('EUR');
      expect(parsed.data.tax_currency_code).toBe('JPY');
      expect(parsed.data.tax_totals).toHaveLength(2);
      expect(parsed.data.tax_totals[0]).toMatchObject({
        tax_amount: 250,
        currency_id: 'EUR',
        subtotal_count: 1,
      });
      expect(parsed.data.tax_totals[1]).toMatchObject({
        tax_amount: 32500,
        currency_id: 'JPY',
        subtotal_count: 0,
      });
      expect(parsed.data.tax_totals[0]?.location?.startLine).toBe(10);
      expect(parsed.data.tax_totals[1]?.location?.startLine).toBe(24);
    }

    const unprefixedDefaultNs = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">',
      '  <CustomizationID>urn:peppol:pint:billing-1@jp-1.1.3</CustomizationID>',
      '  <IssueDate>2026-12-24</IssueDate>',
      '  <BuyerReference>GECS</BuyerReference>',
      '  <ProjectReference><ID>123456789</ID></ProjectReference>',
      '  <InvoiceLine>',
      '    <ID>1</ID>',
      '    <LineExtensionAmount currencyID="JPY">1000</LineExtensionAmount>',
      '    <ClassifiedTaxCategory><ID>S</ID><Percent>10</Percent></ClassifiedTaxCategory>',
      '  </InvoiceLine>',
      '  <TaxTotal>',
      '    <TaxAmount currencyID="JPY">100</TaxAmount>',
      '    <TaxSubtotal>',
      '      <TaxableAmount currencyID="JPY">1000</TaxableAmount>',
      '      <TaxAmount currencyID="JPY">100</TaxAmount>',
      '      <TaxCategory><ID>S</ID><Percent>10</Percent></TaxCategory>',
      '    </TaxSubtotal>',
      '  </TaxTotal>',
      '</Invoice>',
    ].join('\n');
    const res = verifyJpPintInvoiceXml(unprefixedDefaultNs, {
      buyer_designated_destination: 'GECS',
      expected_id: '123456789',
      rounding_mode: 'round_half_up',
    });
    expect(res.overall_status).toBe('PASS');
    expect(res.exit_code).toBe(0);
    expect(res.parsed_summary?.default_namespace).toBe(
      'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
    );
  });

  it('reports location-aware Japanese diagnostics for full-width chars, full-width spaces, and lowercase typos', () => {
    const makeXml = (buyerRef: string, projectId = '2026-00012345') =>
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"',
        '         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"',
        '         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">',
        '  <cbc:CustomizationID>urn:peppol:pint:billing-1@jp-1.1.3</cbc:CustomizationID>',
        `  <cbc:BuyerReference>${buyerRef}</cbc:BuyerReference>`,
        `  <cac:ProjectReference><cbc:ID>${projectId}</cbc:ID></cac:ProjectReference>`,
        '</Invoice>',
      ].join('\n');

    const fwGeps = verifyJpPintInvoiceXml(makeXml('ＧＥＰＳ'), {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
    });
    expect(fwGeps.overall_status).toBe('FAIL');
    expect(fwGeps.results[0]?.reason).toContain('全角英数字');
    expect(fwGeps.results[0]?.reason).toContain('行 6, 列 3');
    expect(fwGeps.results[0]?.location).toMatchObject({ startLine: 6, startColumn: 3 });

    const fwGecs = verifyJpPintInvoiceXml(makeXml('ＧＥＣＳ', '123456789'), {
      buyer_designated_destination: 'GECS',
      expected_id: '123456789',
    });
    expect(fwGecs.overall_status).toBe('FAIL');
    expect(fwGecs.results[0]?.reason).toContain('全角英数字');
    expect(fwGecs.results[0]?.reason).toContain('GECS');
    expect(fwGecs.results[0]?.reason).toContain('行 6, 列 3');

    const fwSpace = verifyJpPintInvoiceXml(makeXml('GEPS\u3000'), {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
    });
    expect(fwSpace.overall_status).toBe('FAIL');
    expect(fwSpace.parsed_summary?.ibt_010_buyer_reference).toBe('GEPS\u3000');
    expect(fwSpace.results[0]?.reason).toContain('全角空白');
    expect(fwSpace.results[0]?.reason).toContain('行 6, 列 3');

    const lower = verifyJpPintInvoiceXml(makeXml('geps'), {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
    });
    expect(lower.overall_status).toBe('FAIL');
    expect(lower.results[0]?.reason).toContain('大文字・小文字');
    expect(lower.results[0]?.reason).toContain('行 6, 列 3');

    const fwProjectId = verifyJpPintInvoiceXml(makeXml('GEPS', '２０２６－０００１２３４５'), {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
    });
    expect(fwProjectId.overall_status).toBe('FAIL');
    expect(fwProjectId.results[0]?.reason).toContain('IBT-011');
    expect(fwProjectId.results[0]?.reason).toContain('全角英数字');
    expect(fwProjectId.results[0]?.reason).toContain('行 7, 列 25');
    expect(fwProjectId.results[0]?.location).toMatchObject({ startLine: 7, startColumn: 25 });
  });

  it('auto-evaluates JP-INV-05-T-NUMBER when supplier IBT-031 is present, preserves minimal-XML compatibility, and supports schematron: true', () => {
    // Minimal XML without AccountingSupplierParty stays backward-compatible under default options
    const minimalGeps = loadFixture('geps-valid.xml');
    const defaultMinRes = verifyJpPintInvoiceXml(minimalGeps, {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
      rounding_mode: 'round_half_up',
    });
    expect(defaultMinRes.overall_status).toBe('PASS');
    expect(defaultMinRes.results.some((r) => r.rule_id === 'JP-INV-05-T-NUMBER')).toBe(false);

    // Explicitly forcing check_t_number: true flags missing IBT-031 as REVIEW
    const forcedMinRes = verifyJpPintInvoiceXml(minimalGeps, {
      buyer_designated_destination: 'GEPS',
      expected_id: '2026-00012345',
      check_t_number: true,
    });
    expect(forcedMinRes.overall_status).toBe('REVIEW');
    expect(forcedMinRes.results.some((r) => r.rule_id === 'JP-INV-05-T-NUMBER' && r.status === 'REVIEW')).toBe(true);

    // Auto-evaluates valid supplier T-number -> PASS
    const tValidRes = verifyJpPintInvoiceXml(loadFixture('t-number-corp-valid-pass.xml'), {
      buyer_designated_destination: 'PRIVATE_COMPANY',
    });
    expect(tValidRes.overall_status).toBe('PASS');
    expect(tValidRes.parsed_summary?.locations.ibt_031_supplier_tax_id?.startLine).toBe(12);
    expect(tValidRes.results.some((r) => r.rule_id === 'JP-INV-05-T-NUMBER' && r.status === 'PASS')).toBe(true);

    // Fullwidth T-number -> FAIL with line/column location
    const tMalformed = verifyJpPintInvoiceXml(loadFixture('t-number-malformed-fullwidth-fail.xml'), {
      buyer_designated_destination: 'PRIVATE_COMPANY',
    });
    expect(tMalformed.overall_status).toBe('FAIL');
    const tMalResult = tMalformed.results.find((r) => r.rule_id === 'JP-INV-05-T-NUMBER');
    expect(tMalResult?.status).toBe('FAIL');
    expect(tMalResult?.location?.startLine).toBe(12);
    expect(tMalResult?.reason).toContain('行 12');

    // Non-Mod-9 T-number: REVIEW when unspecified, FAIL when corporation
    const tNonMod9Xml = loadFixture('t-number-non-mod9-unspecified-review.xml');
    const tReviewRes = verifyJpPintInvoiceXml(tNonMod9Xml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
    });
    expect(tReviewRes.overall_status).toBe('REVIEW');
    expect(tReviewRes.results.some((r) => r.rule_id === 'JP-INV-05-T-NUMBER' && r.status === 'REVIEW')).toBe(true);

    const tCorpFailRes = verifyJpPintInvoiceXml(tNonMod9Xml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      issuer_entity_type: 'corporation',
    });
    expect(tCorpFailRes.overall_status).toBe('FAIL');
    expect(tCorpFailRes.results.some((r) => r.rule_id === 'JP-INV-05-T-NUMBER' && r.status === 'FAIL')).toBe(true);

    // Optional OpenPeppol JP PINT Schematron conformance
    const schValidXml = loadFixture('peppol-schematron-full-valid.xml');
    const schPass = verifyJpPintInvoiceXml(schValidXml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      schematron: true,
    });
    expect(schPass.overall_status).toBe('PASS');
    expect(schPass.results.some((r) => r.rule_id === 'JP-INV-01-PINT' && r.status === 'PASS')).toBe(true);

    const schBrokenXml = schValidXml.replace(
      '<cbc:TaxInclusiveAmount currencyID="JPY">2180</cbc:TaxInclusiveAmount>',
      '<cbc:TaxInclusiveAmount currencyID="JPY">2999</cbc:TaxInclusiveAmount>',
    );
    const schFail = verifyJpPintInvoiceXml(schBrokenXml, {
      buyer_designated_destination: 'PRIVATE_COMPANY',
      schematron: true,
    });
    expect(schFail.overall_status).toBe('FAIL');
    const schFailResult = schFail.results.find((r) => r.rule_id === 'JP-INV-01-PINT' && r.status === 'FAIL');
    expect(schFailResult).toBeDefined();
    expect(schFailResult?.location?.startLine).toBeGreaterThanOrEqual(1);
  });
});
