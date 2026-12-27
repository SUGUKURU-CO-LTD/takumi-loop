import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_T_NUMBER_XML_BYTES,
  T_NUMBER_UNVERIFIED_SCOPE,
  computeCorporateCheckDigit,
  evaluateInvoiceDestination,
  evaluateInvoiceSupplierTNumber,
  evaluateSupplierTNumber,
  evaluateSupplierTNumberFromXml,
  extractSupplierTNumberFromXml,
  isValidCorporateNumberMod9,
  validateTNumber,
} from '../../core/adapters/jp-invoice.js';

const XML_DIR = join(process.cwd(), 'examples', 'jp-invoice', 'xml');

function loadFixture(name: string): string {
  return readFileSync(join(XML_DIR, name), 'utf8');
}

// すべて算式から生成した架空の合成番号（実在企業番号・PII 不使用）
const SYNTH_CORP_VALID = 'T8999000000001'; // base=999000000001, sum=46, mod9=1, C=8
const SYNTH_CORP_VALID_ALT = 'T7999000000002'; // base=999000000002, sum=47, mod9=2, C=7
const SYNTH_CORP_MISMATCH = 'T1999000000001'; // C=8 のところ 1
const SYNTH_LEADING_ZERO = 'T0999000000001'; // 先頭 0（法人番号 Mod-9 不可・個人事業者等では REVIEW）

describe('Japanese T-number (IBT-031) offline validator & XML extractor', () => {
  describe('computeCorporateCheckDigit & isValidCorporateNumberMod9 (Mod-9)', () => {
    it('computes deterministic Mod-9 check digits in range 1..9 per MyNumber Order Art. 35', () => {
      // 999000000001 -> 9*2 + 9*1 + 9*2 + 1*1 = 46 -> 9 - (46 % 9) = 8
      expect(computeCorporateCheckDigit('999000000001')).toBe(8);
      // 999000000002 -> 47 -> 9 - (47 % 9) = 7
      expect(computeCorporateCheckDigit('999000000002')).toBe(7);
      // 000000000000 -> sum=0 -> 9 - 0 = 9 (always 1..9, never 0)
      expect(computeCorporateCheckDigit('000000000000')).toBe(9);

      // Base numbers covering every check digit 1..9
      const seen = new Set<number>();
      for (let i = 0; i < 9; i++) {
        const base = `99900000000${i}`;
        const c = computeCorporateCheckDigit(base);
        expect(c).toBeGreaterThanOrEqual(1);
        expect(c).toBeLessThanOrEqual(9);
        seen.add(c);
        expect(isValidCorporateNumberMod9(`${c}${base}`)).toBe(true);
      }
      expect(seen.size).toBe(9);
    });

    it('throws RangeError for invalid 12-digit base input', () => {
      expect(() => computeCorporateCheckDigit('12345')).toThrow(RangeError);
      expect(() => computeCorporateCheckDigit('99900000000a')).toThrow(RangeError);
      expect(() => computeCorporateCheckDigit('９９９００００００００１')).toThrow(RangeError);
    });

    it('rejects mismatched check digit, leading zero, all-zeros, and invalid lengths', () => {
      expect(isValidCorporateNumberMod9('8999000000001')).toBe(true);
      expect(isValidCorporateNumberMod9('1999000000001')).toBe(false);
      expect(isValidCorporateNumberMod9('0999000000001')).toBe(false);
      expect(isValidCorporateNumberMod9('0000000000000')).toBe(false);
      expect(isValidCorporateNumberMod9('899900000000')).toBe(false);
    });
  });

  describe('4-state validation & zero false rejection for non-corporate issuers', () => {
    it('returns PASS for valid Mod-9 T-number and always records unverified_scope', () => {
      const res = evaluateSupplierTNumber(SYNTH_CORP_VALID, {
        issuer_entity_type: 'corporation',
      });
      expect(res.status).toBe('PASS');
      expect(res.rule_id).toBe('JP-INV-05-T-NUMBER');
      expect(res.citation.rule_id).toBe('JP-INV-05-T-NUMBER');
      expect(res.diffs).toEqual([]);
      expect(res.unverified_scope).toContain(T_NUMBER_UNVERIFIED_SCOPE);
    });

    it('returns FAIL when issuer_entity_type is corporation and Mod-9 does not match', () => {
      const mismatch = evaluateSupplierTNumber(SYNTH_CORP_MISMATCH, {
        issuer_entity_type: 'corporation',
      });
      expect(mismatch.status).toBe('FAIL');
      expect(mismatch.diffs).toHaveLength(1);
      expect(mismatch.diffs[0]?.field).toBe('IBT-031');
      expect(mismatch.diffs[0]?.severity).toBe('critical');
      expect(mismatch.reason).toContain('期待検査用数字は 8');

      const leadingZero = evaluateSupplierTNumber(SYNTH_LEADING_ZERO, {
        issuer_entity_type: 'corporation',
      });
      expect(leadingZero.status).toBe('FAIL');
      expect(leadingZero.reason).toContain('先頭桁 0');
    });

    it('returns REVIEW (never FAIL) when issuer_entity_type is unspecified or individual_or_association', () => {
      for (const number of [SYNTH_CORP_MISMATCH, SYNTH_LEADING_ZERO]) {
        const unspecifiedDefault = evaluateSupplierTNumber(number);
        expect(unspecifiedDefault.status).toBe('REVIEW');
        expect(unspecifiedDefault.diffs[0]?.field).toBe('IBT-031');
        expect(unspecifiedDefault.diffs[0]?.severity).toBe('warning');
        expect(unspecifiedDefault.reason).toContain('国税庁');

        const unspecifiedExplicit = evaluateSupplierTNumber(number, {
          issuer_entity_type: 'unspecified',
        });
        expect(unspecifiedExplicit.status).toBe('REVIEW');

        const individual = evaluateSupplierTNumber(number, {
          issuer_entity_type: 'individual_or_association',
        });
        expect(individual.status).toBe('REVIEW');
        expect(individual.reason).toContain('個人事業者');
        expect(individual.unverified_scope).toContain(T_NUMBER_UNVERIFIED_SCOPE);
      }
    });

    it('never infers issuer_entity_type from the T-number itself', () => {
      const asCorp = validateTNumber(SYNTH_LEADING_ZERO, { issuer_entity_type: 'corporation' });
      const asDefault = validateTNumber(SYNTH_LEADING_ZERO);
      const asIndividual = validateTNumber(SYNTH_LEADING_ZERO, {
        issuer_entity_type: 'individual_or_association',
      });

      expect(asCorp.status).toBe('FAIL');
      expect(asCorp.issuer_entity_type).toBe('corporation');
      expect(asDefault.status).toBe('REVIEW');
      expect(asDefault.issuer_entity_type).toBe('unspecified');
      expect(asIndividual.status).toBe('REVIEW');
      expect(asIndividual.issuer_entity_type).toBe('individual_or_association');
    });
  });

  describe('syntax validation FAIL diagnostics (Japanese explicit reasons)', () => {
    it.each([
      { label: 'null', value: null, expectedKeyword: '未入力' },
      { label: 'empty string', value: '', expectedKeyword: '空文字' },
      { label: 'fullwidth T', value: 'Ｔ8999000000001', expectedKeyword: '全角の「Ｔ」' },
      { label: 'fullwidth digits', value: 'T８999000000001', expectedKeyword: '全角数字' },
      { label: 'fullwidth space', value: 'T8999000000001\u3000', expectedKeyword: '全角空白' },
      { label: 'halfwidth space', value: ' T8999000000001', expectedKeyword: '半角空白' },
      { label: 'hyphen', value: 'T-8999-0000-00001', expectedKeyword: 'ハイフン' },
      { label: 'long vowel mark', value: 'Tー8999000000001', expectedKeyword: 'ハイフン' },
      { label: 'lowercase prefix', value: 't8999000000001', expectedKeyword: '小文字 "t"' },
      { label: 'missing T prefix', value: '8999000000001', expectedKeyword: '欠落' },
      { label: 'too short (12 digits)', value: 'T899900000001', expectedKeyword: '12桁' },
      { label: 'too long (14 digits)', value: 'T89990000000001', expectedKeyword: '14桁' },
      { label: 'invalid letter', value: 'T899900000000A', expectedKeyword: '使用できない文字' },
      { label: 'all zeros', value: 'T0000000000000', expectedKeyword: '全桁0' },
    ])('rejects $label with deterministic FAIL', ({ value, expectedKeyword }) => {
      const res = evaluateSupplierTNumber(value, {
        issuer_entity_type: 'individual_or_association',
      });
      expect(res.status).toBe('FAIL');
      expect(res.diffs[0]?.field).toBe('IBT-031');
      expect(res.reason).toContain(expectedKeyword);
      expect(res.unverified_scope).toContain(T_NUMBER_UNVERIFIED_SCOPE);
    });
  });

  describe('synthetic XML fixtures & XXE-safe extraction', () => {
    it('evaluates t-number-corp-valid-pass.xml as PASS and ignores buyer/legal CompanyID', () => {
      const xml = loadFixture('t-number-corp-valid-pass.xml');
      const extracted = extractSupplierTNumberFromXml(xml);
      expect(extracted.ok).toBe(true);
      if (extracted.ok) {
        expect(extracted.data.value).toBe(SYNTH_CORP_VALID);
        expect(extracted.data.tax_scheme_id).toBe('VAT');
        expect(extracted.data.count).toBe(1);
      }

      const res = evaluateSupplierTNumberFromXml(xml, { issuer_entity_type: 'corporation' });
      expect(res.status).toBe('PASS');
      expect(res.unverified_scope).toContain(T_NUMBER_UNVERIFIED_SCOPE);
    });

    it('evaluates t-number-corp-checksum-fail.xml as FAIL for corporation and REVIEW when unspecified', () => {
      const xml = loadFixture('t-number-corp-checksum-fail.xml');

      const corp = evaluateSupplierTNumberFromXml(xml, { issuer_entity_type: 'corporation' });
      expect(corp.status).toBe('FAIL');
      expect(corp.diffs[0]?.field).toBe('IBT-031');

      const unspecified = evaluateSupplierTNumberFromXml(xml);
      expect(unspecified.status).toBe('REVIEW');
    });

    it('evaluates t-number-non-mod9-unspecified-review.xml as REVIEW (default & individual) and FAIL (corporation)', () => {
      const xml = loadFixture('t-number-non-mod9-unspecified-review.xml');

      expect(evaluateSupplierTNumberFromXml(xml).status).toBe('REVIEW');
      expect(
        evaluateSupplierTNumberFromXml(xml, {
          issuer_entity_type: 'individual_or_association',
        }).status,
      ).toBe('REVIEW');
      expect(
        evaluateSupplierTNumberFromXml(xml, { issuer_entity_type: 'corporation' }).status,
      ).toBe('FAIL');
    });

    it('evaluates t-number-malformed-fullwidth-fail.xml as FAIL with fullwidth diagnostic', () => {
      const xml = loadFixture('t-number-malformed-fullwidth-fail.xml');
      const res = evaluateSupplierTNumberFromXml(xml);
      expect(res.status).toBe('FAIL');
      expect(res.reason).toContain('全角の「Ｔ」');
    });

    it('never confuses AccountingCustomerParty or PartyLegalEntity CompanyID with supplier IBT-031', () => {
      const xmlWithoutSupplierTaxId = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>合成社名</cbc:RegistrationName>
        <cbc:CompanyID>${SYNTH_CORP_VALID}</cbc:CompanyID>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${SYNTH_CORP_VALID_ALT}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingCustomerParty>
</Invoice>`;

      const extracted = extractSupplierTNumberFromXml(xmlWithoutSupplierTaxId);
      expect(extracted.ok).toBe(true);
      if (extracted.ok) {
        expect(extracted.data.found).toBe(false);
        expect(extracted.data.value).toBeNull();
        expect(extracted.data.has_supplier_party).toBe(true);
      }

      const evaluated = evaluateSupplierTNumberFromXml(xmlWithoutSupplierTaxId);
      expect(evaluated.status).toBe('REVIEW');
      expect(evaluated.diffs[0]?.field).toBe('IBT-031');
    });

    it('handles pretty-printed multiline XML cleanly while preserving fullwidth and inline spaces', () => {
      const prettyXml = `<Invoice>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>
          ${SYNTH_CORP_VALID}
        </cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
</Invoice>`;
      expect(evaluateSupplierTNumberFromXml(prettyXml).status).toBe('PASS');

      const fullwidthSpaceXml = `<Invoice><AccountingSupplierParty><Party><PartyTaxScheme><CompanyID>${SYNTH_CORP_VALID}\u3000</CompanyID></PartyTaxScheme></Party></AccountingSupplierParty></Invoice>`;
      const fwRes = evaluateSupplierTNumberFromXml(fullwidthSpaceXml);
      expect(fwRes.status).toBe('FAIL');
      expect(fwRes.reason).toContain('全角空白');

      const trailingSpaceXml = `<Invoice><AccountingSupplierParty><Party><PartyTaxScheme><CompanyID>${SYNTH_CORP_VALID} </CompanyID></PartyTaxScheme></Party></AccountingSupplierParty></Invoice>`;
      const spRes = evaluateSupplierTNumberFromXml(trailingSpaceXml);
      expect(spRes.status).toBe('FAIL');
      expect(spRes.reason).toContain('半角空白');
    });

    it('prefers VAT TaxScheme and fails on duplicate VAT supplier CompanyID', () => {
      const mixedSchemesXml = `<Invoice>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>OTHER-TAX-999</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>LOCAL</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${SYNTH_CORP_VALID}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
</Invoice>`;
      expect(evaluateSupplierTNumberFromXml(mixedSchemesXml).status).toBe('PASS');

      const duplicateVatXml = `<Invoice>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${SYNTH_CORP_VALID}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${SYNTH_CORP_VALID_ALT}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
</Invoice>`;
      const dupRes = evaluateSupplierTNumberFromXml(duplicateVatXml);
      expect(dupRes.status).toBe('FAIL');
      expect(dupRes.reason).toContain('重複');
    });

    it('rejects XXE / DOCTYPE / ENTITY, empty, oversized, and malformed XML fail-closed as ERROR', () => {
      const xxe = loadFixture('xxe-doctype-error.xml');
      const xxeExtract = extractSupplierTNumberFromXml(xxe);
      expect(xxeExtract.ok).toBe(false);
      if (!xxeExtract.ok) expect(xxeExtract.error_code).toBe('XML_XXE_FORBIDDEN');
      expect(evaluateSupplierTNumberFromXml(xxe).status).toBe('ERROR');

      const entityDecl = '<!ENTITY xxe "boom"><Invoice/>';
      const entityExtract = extractSupplierTNumberFromXml(entityDecl);
      expect(entityExtract.ok).toBe(false);
      if (!entityExtract.ok) expect(entityExtract.error_code).toBe('XML_XXE_FORBIDDEN');

      expect(evaluateSupplierTNumberFromXml('   ').status).toBe('ERROR');
      expect(
        evaluateSupplierTNumberFromXml(`<Invoice>${'a'.repeat(MAX_T_NUMBER_XML_BYTES)}</Invoice>`)
          .status,
      ).toBe('ERROR');
      expect(evaluateSupplierTNumberFromXml('<CreditNote/>').status).toBe('ERROR');
      expect(
        evaluateSupplierTNumberFromXml('<Invoice><AccountingSupplierParty></Invoice>').status,
      ).toBe('ERROR');
    });
  });

  describe('non-destructive integration with jp-invoice.ts', () => {
    it('supports optional supplier_t_number & issuer_entity_type without altering evaluateInvoiceDestination', () => {
      const input = {
        case_id: 'SYN-INTEGRATION-001',
        label: '非破壊連携テスト',
        buyer_designated_destination: 'GEPS' as const,
        expected_fulfillment_number: '2026-00012345',
        expected_gecs_invoice_id: null,
        observed: {
          ibt_010_buyer_reference: 'GEPS',
          ibt_011_project_reference: '2026-00012345',
        },
        supplier_t_number: SYNTH_LEADING_ZERO,
        issuer_entity_type: 'unspecified' as const,
        data_as_of: '2026-12-24',
      };

      const destRes = evaluateInvoiceDestination(input);
      expect(destRes.status).toBe('PASS');

      const tNumRes = evaluateInvoiceSupplierTNumber(input);
      expect(tNumRes.status).toBe('REVIEW');
    });
  });
});
