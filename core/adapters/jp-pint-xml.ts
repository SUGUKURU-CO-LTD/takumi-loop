/**
 * Zero-dependency, XXE-safe JP PINT UBL 2.1 Invoice XML parser & deterministic verifier.
 *
 * Security invariants (fail-closed -> ERROR / exit 3):
 * - Rejects inputs exceeding MAX_JP_PINT_XML_BYTES (1 MiB).
 * - Rejects empty inputs.
 * - Rejects any DTD / entity declaration (`<!DOCTYPE`, `<!ENTITY`) to prevent XXE & Billion Laughs.
 * - Rejects malformed XML (missing <Invoice> root or unbalanced key container tags).
 * - Never infers buyer-designated destination from XML `IBT-010`.
 * - Strictly isolated from unseen benchmark suites.
 */
import { RULE_SET_VERSION } from '../rules/index.js';
import { countResults, resolveOverallStatus } from '../engine/status.js';
import type { ResultCounts, VerificationStatus } from '../schemas/index.js';
import {
  evaluateInvoiceDestination,
  evaluateInvoiceTaxRounding,
  evaluatePintLineTaxRule,
  type AdapterEvaluationResult,
  type JpPintSpecVersion,
  type ProcurementDestination,
} from './jp-invoice.js';

export const MAX_JP_PINT_XML_BYTES = 1024 * 1024;

export interface ParsedJpPintInvoiceLine {
  id: string;
  line_extension_amount: number | null;
  tax_category_code: string | null;
  tax_rate_percent: number | null;
}

export interface ParsedJpPintAllowanceCharge {
  charge_indicator: boolean;
  amount: number | null;
  tax_category_code: string | null;
  tax_rate_percent: number | null;
}

export interface ParsedJpPintTaxSubtotal {
  taxable_amount: number | null;
  tax_amount: number | null;
  currency_id: string | null;
  tax_category_code: string | null;
  tax_rate_percent: number | null;
}

export interface ParsedJpPintXml {
  customization_id: string | null;
  detected_spec_version: JpPintSpecVersion | 'unknown';
  recognized_pint_jp_profile: boolean;
  document_currency_code: string | null;
  tax_currency_code: string | null;
  issue_date: string | null;
  ibt_010_buyer_reference: string | null;
  ibt_010_count: number;
  ibt_011_project_reference: string | null;
  ibt_011_count: number;
  invoice_lines: ParsedJpPintInvoiceLine[];
  document_allowance_charges: ParsedJpPintAllowanceCharge[];
  tax_subtotals: ParsedJpPintTaxSubtotal[];
}

export type JpPintXmlParseErrorCode =
  | 'XML_EMPTY'
  | 'XML_TOO_LARGE'
  | 'XML_XXE_FORBIDDEN'
  | 'XML_MALFORMED';

export type JpPintXmlParseResult =
  | { ok: true; data: ParsedJpPintXml }
  | { ok: false; error_code: JpPintXmlParseErrorCode; message: string };

export interface JpPintXmlVerifyOptions {
  /** Caller-designated destination (independent input; never inferred from XML). */
  buyer_designated_destination: ProcurementDestination;
  /** Optional explicit expected fulfillment number (GEPS) or invoice ID (GECS). */
  expected_id?: string | null;
  /** Optional spec version override (1.1.3 | 1.2.0). */
  spec_version?: JpPintSpecVersion;
  /** Optional rounding mode to validate TaxSubtotal against grouped InvoiceLine amounts. */
  rounding_mode?: 'round_half_up' | 'floor' | 'ceil' | 'unspecified';
  /** Data reference date (defaults to XML IssueDate or '2026-12-24'). */
  data_as_of?: string;
}

export interface JpPintXmlVerificationReport {
  profile: 'jp-invoice';
  input_format: 'jp_pint_ubl_xml';
  rule_set_version: string;
  overall_status: VerificationStatus;
  exit_code: 0 | 1 | 2 | 3;
  counts: ResultCounts;
  parsed_summary: ParsedJpPintXml | null;
  results: AdapterEvaluationResult[];
  error_code?: JpPintXmlParseErrorCode;
  error_message?: string;
  llm_calls: 0;
}

const KEY_CONTAINERS = new Set([
  'Invoice',
  'InvoiceLine',
  'TaxTotal',
  'TaxSubtotal',
  'ProjectReference',
  'ClassifiedTaxCategory',
  'TaxCategory',
]);

function decodeXmlEntities(raw: string): string {
  const decodePlain = (text: string): string =>
    text
      .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
        const cp = Number.parseInt(hex, 16);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#([0-9]+);/g, (_m, dec: string) => {
        const cp = Number.parseInt(dec, 10);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');

  if (!raw.includes('<![CDATA[')) return decodePlain(raw);

  const cdataRe = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
  let out = '';
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = cdataRe.exec(raw)) !== null) {
    out += decodePlain(raw.slice(lastIdx, m.index));
    out += m[1] ?? '';
    lastIdx = m.index + m[0].length;
  }
  out += decodePlain(raw.slice(lastIdx));
  return out;
}

function localName(tag: string): string {
  const idx = tag.indexOf(':');
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function hasBalancedKeyTags(xml: string): boolean {
  const withoutCdata = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const stack: string[] = [];
  const tagRe = /<\/?([a-zA-Z_][\w.-]*(?::[a-zA-Z_][\w.-]*)?)(?:\s[^<>]*?)?(\/?)>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(withoutCdata)) !== null) {
    const full = match[0];
    const name = localName(match[1] ?? '');
    const selfClosing = match[2] === '/';
    if (!KEY_CONTAINERS.has(name)) continue;
    if (full.startsWith('</')) {
      const top = stack.pop();
      if (top !== name) return false;
    } else if (!selfClosing) {
      stack.push(name);
    }
  }
  return stack.length === 0;
}

function extractAllBlocks(xml: string, elementName: string): string[] {
  const re = new RegExp(
    `<(?:[a-zA-Z_][\\w.-]*:)?${elementName}\\b(?:\\s(?:[^<>\\/]|\\/(?!>))*?)?>([\\s\\S]*?)<\\/(?:[a-zA-Z_][\\w.-]*:)?${elementName}\\s*>`,
    'g',
  );
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1] ?? '');
  }
  return out;
}

function extractFirstText(xml: string, elementName: string): string | null {
  const blocks = extractAllBlocks(xml, elementName);
  if (blocks.length === 0) return null;
  return decodeXmlEntities(blocks[0]!.trim());
}

function extractFirstAttr(xml: string, elementName: string, attrName: string): string | null {
  const re = new RegExp(`<(?:[a-zA-Z_][\\w.-]*:)?${elementName}\\b([^<>]*?)>`);
  const m = re.exec(xml);
  if (!m) return null;
  const attrs = m[1] ?? '';
  const attrRe = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const am = attrRe.exec(attrs);
  if (!am) return null;
  return decodeXmlEntities((am[1] ?? am[2] ?? '').trim());
}

function parseFiniteNumber(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : null;
}

function detectSpecVersion(customizationId: string | null): JpPintSpecVersion | 'unknown' {
  if (!customizationId) return 'unknown';
  if (/1\.2(?:\.0)?\b|pint-jp.*1\.2/i.test(customizationId)) return '1.2.0';
  if (/1\.1(?:\.3)?\b|pint-jp.*1\.1/i.test(customizationId)) return '1.1.3';
  return 'unknown';
}

function isRecognizedPintJpProfile(
  customizationId: string | null,
  detectedSpecVersion: JpPintSpecVersion | 'unknown',
): boolean {
  if (detectedSpecVersion !== 'unknown') return true;
  if (!customizationId) return false;
  return /^urn:peppol:pint:(?:billing|selfbilling|nontaxinvoice)-1@jp-1/i.test(customizationId);
}

export function parseJpPintInvoiceXml(xmlRaw: string): JpPintXmlParseResult {
  const byteLength = Buffer.byteLength(xmlRaw, 'utf8');
  if (byteLength > MAX_JP_PINT_XML_BYTES) {
    return {
      ok: false,
      error_code: 'XML_TOO_LARGE',
      message: `XML 入力サイズ（${byteLength} bytes）が上限（${MAX_JP_PINT_XML_BYTES} bytes）を超えています。`,
    };
  }

  const withoutBom = xmlRaw.replace(/^\uFEFF/, '');
  if (withoutBom.trim().length === 0) {
    return {
      ok: false,
      error_code: 'XML_EMPTY',
      message: 'XML 入力が空です。',
    };
  }

  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(withoutBom)) {
    return {
      ok: false,
      error_code: 'XML_XXE_FORBIDDEN',
      message: 'セキュリティ上の理由により DOCTYPE / ENTITY 宣言を含む XML は拒否されました（XXE 防止）。',
    };
  }

  // Strip comments and processing instructions safely before structural extraction.
  const cleaned = withoutBom
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .trim();

  const invoiceOpenRe = /<(?:[a-zA-Z_][\w.-]*:)?Invoice\b(?:\s[^<>]*?)?>/;
  const invoiceCloseRe = /<\/(?:[a-zA-Z_][\w.-]*:)?Invoice\s*>/;
  if (!invoiceOpenRe.test(cleaned) || !invoiceCloseRe.test(cleaned)) {
    return {
      ok: false,
      error_code: 'XML_MALFORMED',
      message: 'UBL 2.1 <Invoice> ルート要素が見つからないか閉じられていません。',
    };
  }

  if (!hasBalancedKeyTags(cleaned)) {
    return {
      ok: false,
      error_code: 'XML_MALFORMED',
      message: 'XML の主要要素タグ（Invoice / InvoiceLine / TaxTotal / TaxSubtotal 等）が正しく対応していません。',
    };
  }

  const customizationId = extractFirstText(cleaned, 'CustomizationID');
  const detectedSpecVersion = detectSpecVersion(customizationId);
  const issueDate = extractFirstText(cleaned, 'IssueDate');

  const docWithoutLines = cleaned.replace(
    /<(?:[a-zA-Z_][\w.-]*:)?InvoiceLine\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z_][\w.-]*:)?InvoiceLine\s*>/g,
    '',
  );
  const documentCurrencyCode = extractFirstText(docWithoutLines, 'DocumentCurrencyCode');
  const taxCurrencyCode = extractFirstText(docWithoutLines, 'TaxCurrencyCode');

  const allowanceChargeBlocks = extractAllBlocks(docWithoutLines, 'AllowanceCharge');
  const documentAllowanceCharges: ParsedJpPintAllowanceCharge[] = allowanceChargeBlocks.map(
    (acBlock) => {
      const chargeIndRaw = extractFirstText(acBlock, 'ChargeIndicator');
      const chargeIndicator = chargeIndRaw?.toLowerCase() === 'true';
      const amount = parseFiniteNumber(extractFirstText(acBlock, 'Amount'));
      const catBlocks = extractAllBlocks(acBlock, 'TaxCategory');
      const catBlock = catBlocks[0] ?? '';
      const catHeader = catBlock.replace(
        /<(?:[a-zA-Z_][\w.-]*:)?TaxScheme\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z_][\w.-]*:)?TaxScheme\s*>/g,
        '',
      );
      const taxCategoryCode = catHeader ? extractFirstText(catHeader, 'ID') : null;
      const taxRatePercent = catBlock
        ? parseFiniteNumber(extractFirstText(catBlock, 'Percent'))
        : null;
      return {
        charge_indicator: chargeIndicator,
        amount,
        tax_category_code: taxCategoryCode,
        tax_rate_percent: taxRatePercent,
      };
    },
  );

  const buyerRefBlocks = extractAllBlocks(cleaned, 'BuyerReference');
  const ibt010Val = buyerRefBlocks.length > 0 ? decodeXmlEntities(buyerRefBlocks[0]!.trim()) : null;

  const projectRefBlocks = extractAllBlocks(cleaned, 'ProjectReference');
  const ibt011Val =
    projectRefBlocks.length > 0 ? extractFirstText(projectRefBlocks[0]!, 'ID') : null;

  const lineBlocks = extractAllBlocks(cleaned, 'InvoiceLine');
  const invoiceLines: ParsedJpPintInvoiceLine[] = lineBlocks.map((block, idx) => {
    const lineHeader = block.replace(
      /<(?:[a-zA-Z_][\w.-]*:)?(Item|ClassifiedTaxCategory|TaxScheme)\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z_][\w.-]*:)?\1\s*>/g,
      '',
    );
    const id = extractFirstText(lineHeader, 'ID') ?? `line-${idx + 1}`;
    const lineExtAmount = parseFiniteNumber(extractFirstText(block, 'LineExtensionAmount'));
    const catBlocks = extractAllBlocks(block, 'ClassifiedTaxCategory');
    const catBlock = catBlocks[0] ?? '';
    const catHeader = catBlock.replace(
      /<(?:[a-zA-Z_][\w.-]*:)?TaxScheme\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z_][\w.-]*:)?TaxScheme\s*>/g,
      '',
    );
    const taxCategoryCode = catHeader ? extractFirstText(catHeader, 'ID') : null;
    const taxRatePercent = catBlock ? parseFiniteNumber(extractFirstText(catBlock, 'Percent')) : null;
    return {
      id,
      line_extension_amount: lineExtAmount,
      tax_category_code: taxCategoryCode,
      tax_rate_percent: taxRatePercent,
    };
  });

  const taxTotalBlocks = extractAllBlocks(cleaned, 'TaxTotal');
  const taxSubtotals: ParsedJpPintTaxSubtotal[] = [];
  for (const totalBlock of taxTotalBlocks) {
    const subtotalBlocks = extractAllBlocks(totalBlock, 'TaxSubtotal');
    for (const subBlock of subtotalBlocks) {
      const catBlocks = extractAllBlocks(subBlock, 'TaxCategory');
      const catBlock = catBlocks[0] ?? '';
      const catHeader = catBlock.replace(
        /<(?:[a-zA-Z_][\w.-]*:)?TaxScheme\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z_][\w.-]*:)?TaxScheme\s*>/g,
        '',
      );
      taxSubtotals.push({
        taxable_amount: parseFiniteNumber(extractFirstText(subBlock, 'TaxableAmount')),
        tax_amount: parseFiniteNumber(extractFirstText(subBlock, 'TaxAmount')),
        currency_id: extractFirstAttr(subBlock, 'TaxAmount', 'currencyID'),
        tax_category_code: catHeader ? extractFirstText(catHeader, 'ID') : null,
        tax_rate_percent: catBlock ? parseFiniteNumber(extractFirstText(catBlock, 'Percent')) : null,
      });
    }
  }

  return {
    ok: true,
    data: {
      customization_id: customizationId,
      detected_spec_version: detectedSpecVersion,
      recognized_pint_jp_profile: isRecognizedPintJpProfile(customizationId, detectedSpecVersion),
      document_currency_code: documentCurrencyCode,
      tax_currency_code: taxCurrencyCode,
      issue_date: issueDate,
      ibt_010_buyer_reference: ibt010Val,
      ibt_010_count: buyerRefBlocks.length,
      ibt_011_project_reference: ibt011Val,
      ibt_011_count: projectRefBlocks.length,
      invoice_lines: invoiceLines,
      document_allowance_charges: documentAllowanceCharges,
      tax_subtotals: taxSubtotals,
    },
  };
}

export function verifyJpPintInvoiceXml(
  xmlRaw: string,
  options: JpPintXmlVerifyOptions,
): JpPintXmlVerificationReport {
  const parsed = parseJpPintInvoiceXml(xmlRaw);
  if (!parsed.ok) {
    const emptyCounts: ResultCounts = {
      pass: 0,
      fail: 0,
      review: 0,
      error: 1,
      not_applicable: 0,
    };
    return {
      profile: 'jp-invoice',
      input_format: 'jp_pint_ubl_xml',
      rule_set_version: RULE_SET_VERSION,
      overall_status: 'ERROR',
      exit_code: 3,
      counts: emptyCounts,
      parsed_summary: null,
      results: [],
      error_code: parsed.error_code,
      error_message: parsed.message,
      llm_calls: 0,
    };
  }

  const data = parsed.data;
  const dataAsOf = options.data_as_of ?? data.issue_date ?? '2026-12-24';
  const specVersion: JpPintSpecVersion =
    options.spec_version ??
    (data.detected_spec_version !== 'unknown' ? data.detected_spec_version : '1.1.3');
  const results: AdapterEvaluationResult[] = [];

  // 1. INV-01: Destination-specific IBT-010 / IBT-011 check (destination is ALWAYS independent caller input).
  results.push(
    evaluateInvoiceDestination({
      case_id: 'xml-inv01',
      label: `JP PINT XML (spec=${specVersion})`,
      buyer_designated_destination: options.buyer_designated_destination,
      expected_fulfillment_number:
        options.buyer_designated_destination === 'GEPS' ? (options.expected_id ?? null) : null,
      expected_gecs_invoice_id:
        options.buyer_designated_destination === 'GECS' ? (options.expected_id ?? null) : null,
      observed: {
        ibt_010_buyer_reference: data.ibt_010_buyer_reference,
        ibt_011_project_reference: data.ibt_011_project_reference,
        ibt_010_count: data.ibt_010_count,
        ibt_011_count: data.ibt_011_count,
      },
      data_as_of: dataAsOf,
    }),
  );

  // 2. INV-03: JP PINT 1.1.3 / 1.2.0 line-level tax rate check.
  for (const line of data.invoice_lines) {
    if (!line.tax_category_code) continue;
    results.push(
      evaluatePintLineTaxRule({
        case_id: `xml-line-${line.id}`,
        label: `明細 ${line.id} (spec=${specVersion})`,
        spec_version: specVersion,
        tax_category_code: line.tax_category_code,
        tax_rate_percent: line.tax_rate_percent,
        data_as_of: dataAsOf,
      }),
    );
  }

  // 3. INV-02: Tax-rate-level rounding check (when caller specifies rounding_mode).
  if (
    options.rounding_mode !== undefined &&
    (data.document_currency_code === null || data.document_currency_code === 'JPY') &&
    (data.tax_currency_code === null || data.tax_currency_code === 'JPY')
  ) {
    for (const sub of data.tax_subtotals) {
      if (sub.tax_rate_percent !== 10 && sub.tax_rate_percent !== 8) continue;
      if (sub.tax_amount === null) continue;
      if (sub.currency_id !== null && sub.currency_id !== 'JPY') continue;
      const matchingLines = data.invoice_lines
        .filter((l) => l.tax_rate_percent === sub.tax_rate_percent && l.line_extension_amount !== null)
        .map((l) => l.line_extension_amount!);
      if (matchingLines.length === 0) continue;

      const rateAllowanceDelta = data.document_allowance_charges
        .filter(
          (ac) =>
            ac.tax_rate_percent === sub.tax_rate_percent &&
            ac.amount !== null &&
            (sub.tax_category_code === null ||
              ac.tax_category_code === null ||
              ac.tax_category_code === sub.tax_category_code),
        )
        .reduce((sum, ac) => sum + (ac.charge_indicator ? ac.amount! : -ac.amount!), 0);

      const netTaxableBase =
        matchingLines.reduce((sum, v) => sum + v, 0) + rateAllowanceDelta;

      if (
        matchingLines.some((v) => v < 0) ||
        sub.tax_amount < 0 ||
        netTaxableBase < 0
      ) {
        continue;
      }

      results.push(
        evaluateInvoiceTaxRounding({
          case_id: `xml-rounding-${sub.tax_rate_percent}`,
          label: `税率 ${sub.tax_rate_percent}% 端数処理`,
          tax_rate_percent: sub.tax_rate_percent,
          configured_rounding_mode: options.rounding_mode,
          line_amounts_excl_tax: rateAllowanceDelta === 0 ? matchingLines : [netTaxableBase],
          observed_tax_amount_yen: sub.tax_amount,
          data_as_of: dataAsOf,
        }),
      );
    }
  }

  const counts = countResults(results.map((r) => r.status));
  const { status, exitCode } = resolveOverallStatus(counts, {
    planned_count: results.length,
    executed_count: results.length,
    missing_result_ids: [],
    duplicate_result_ids: [],
    stale_commit_detected: false,
    rule_version_mismatch: false,
    timed_out: false,
    interrupted: false,
    applicability_undetermined: counts.review > 0,
  });

  return {
    profile: 'jp-invoice',
    input_format: 'jp_pint_ubl_xml',
    rule_set_version: RULE_SET_VERSION,
    overall_status: status,
    exit_code: exitCode,
    counts,
    parsed_summary: data,
    results,
    llm_calls: 0,
  };
}
