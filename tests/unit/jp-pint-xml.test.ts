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
});
