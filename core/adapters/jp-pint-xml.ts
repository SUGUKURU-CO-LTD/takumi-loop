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
import { createHash } from 'node:crypto';
import { requireRuleById, RULE_SET_VERSION, toRuleCitation } from '../rules/index.js';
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
import {
  evaluateSupplierTNumberFromXml,
  extractSupplierTNumberFromXml,
  type IssuerEntityType,
} from './jp-t-number.js';
import { verifyJpPintSchematronConformance } from './jp-pint-schematron.js';

export const MAX_JP_PINT_XML_BYTES = 1024 * 1024;

export interface XmlSourceLocation {
  startLine: number;
  startColumn: number;
  endLine?: number;
  endColumn?: number;
}

export interface ParsedJpPintXmlLocations {
  customization_id?: XmlSourceLocation;
  ibt_010_buyer_reference?: XmlSourceLocation;
  ibt_010_all?: XmlSourceLocation[];
  ibt_011_project_reference?: XmlSourceLocation;
  ibt_011_all?: XmlSourceLocation[];
  ibt_031_supplier_tax_id?: XmlSourceLocation;
  invoice_lines: XmlSourceLocation[];
  tax_subtotals: XmlSourceLocation[];
}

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

export interface ParsedJpPintTaxTotal {
  tax_amount: number | null;
  currency_id: string | null;
  subtotal_count: number;
  location?: XmlSourceLocation;
}

export interface ParsedJpPintXml {
  customization_id: string | null;
  default_namespace: string | null;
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
  tax_totals: ParsedJpPintTaxTotal[];
  tax_subtotals: ParsedJpPintTaxSubtotal[];
  locations: ParsedJpPintXmlLocations;
}

export type JpPintXmlParseErrorCode =
  | 'XML_EMPTY'
  | 'XML_TOO_LARGE'
  | 'XML_XXE_FORBIDDEN'
  | 'XML_MALFORMED';

export type JpPintXmlParseResult =
  | { ok: true; data: ParsedJpPintXml }
  | {
      ok: false;
      error_code: JpPintXmlParseErrorCode;
      message: string;
      location: XmlSourceLocation;
    };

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
  /** Independent caller-supplied issuer entity type for IBT-031 Mod-9 checking. */
  issuer_entity_type?: IssuerEntityType;
  /** Explicitly enable/disable IBT-031 (JP-INV-05-T-NUMBER) validation. Defaults to auto-on when supplier PartyTaxScheme/CompanyID is present or issuer_entity_type is given. */
  check_t_number?: boolean;
  /** When true, also run OpenPeppol JP PINT Schematron conformance rules (aligned-ibr-* / ibr-co-*). */
  schematron?: boolean;
}

export interface JpPintXmlEvaluationResult extends AdapterEvaluationResult {
  location?: XmlSourceLocation;
}

export interface JpPintXmlVerificationReport {
  profile: 'jp-invoice';
  input_format: 'jp_pint_ubl_xml';
  rule_set_version: string;
  input_sha256: string;
  overall_status: VerificationStatus;
  exit_code: 0 | 1 | 2 | 3;
  counts: ResultCounts;
  parsed_summary: ParsedJpPintXml | null;
  results: JpPintXmlEvaluationResult[];
  error_code?: JpPintXmlParseErrorCode;
  error_message?: string;
  error_location?: XmlSourceLocation;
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

function computeSha256(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 10) {
      starts.push(i + 1);
    } else if (ch === 13) {
      if (i + 1 < text.length && text.charCodeAt(i + 1) === 10) {
        i++;
      }
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLineColumn(
  lineStarts: ReadonlyArray<number>,
  offset: number,
): { line: number; column: number } {
  const clamped = Math.max(0, offset);
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid]! <= clamped) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return {
    line: lo + 1,
    column: clamped - lineStarts[lo]! + 1,
  };
}

function spanToLocation(
  lineStarts: ReadonlyArray<number>,
  startOffset: number,
  endOffset?: number,
): XmlSourceLocation {
  const start = offsetToLineColumn(lineStarts, startOffset);
  if (endOffset !== undefined && endOffset > startOffset) {
    const end = offsetToLineColumn(lineStarts, endOffset);
    return {
      startLine: start.line,
      startColumn: start.column,
      endLine: end.line,
      endColumn: end.column,
    };
  }
  return {
    startLine: start.line,
    startColumn: start.column,
  };
}

function maskPreservingNewlines(text: string): string {
  return text.replace(/[^\r\n]/g, ' ');
}

/**
 * Masks XML comments and processing instructions with equal-length spaces while
 * keeping CDATA sections and line endings intact so offsets match the source 1:1.
 */
function maskNonContentPreservingLayout(input: string): string {
  return input.replace(
    /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g,
    (m) => (m.startsWith('<![CDATA[') ? m : maskPreservingNewlines(m)),
  );
}

/**
 * Replaces matching non-self-closing element blocks with equal-length spaces
 * while preserving line breaks so subsequent offsets remain 1:1 accurate.
 */
function maskElementBlocksPreservingLayout(text: string, elementNamePattern: string): string {
  const re = new RegExp(
    `<(?:[a-zA-Z_][\\w.-]*:)?(?:${elementNamePattern})\\b(?:\\s(?:[^<>\\/]|\\/(?!>))*?)?>[\\s\\S]*?<\\/(?:[a-zA-Z_][\\w.-]*:)?(?:${elementNamePattern})\\s*>`,
    'g',
  );
  return text.replace(re, (m) => maskPreservingNewlines(m));
}

/**
 * Trims only XML 1.0 whitespace (SP, HTAB, CR, LF), deliberately preserving
 * full-width ideographic spaces (U+3000) so contamination is detected instead of hidden.
 */
function trimXmlWhitespace(value: string): string {
  return value.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
}

function localName(tag: string): string {
  const idx = tag.indexOf(':');
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function findUnbalancedKeyTag(
  xml: string,
  lineStarts: ReadonlyArray<number>,
): { unbalanced: false } | { unbalanced: true; location: XmlSourceLocation; detail: string } {
  const withoutCdata = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, (m) => maskPreservingNewlines(m));
  const stack: Array<{ name: string; start: number; end: number }> = [];
  const tagRe = /<\/?([a-zA-Z_][\w.-]*(?::[a-zA-Z_][\w.-]*)?)(?:\s[^<>]*?)?(\/?)>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(withoutCdata)) !== null) {
    const full = match[0];
    const name = localName(match[1] ?? '');
    const selfClosing = match[2] === '/';
    if (!KEY_CONTAINERS.has(name)) continue;
    const tagStart = match.index;
    const tagEnd = match.index + full.length;
    if (full.startsWith('</')) {
      const top = stack.pop();
      if (!top || top.name !== name) {
        return {
          unbalanced: true,
          location: spanToLocation(lineStarts, tagStart, tagEnd),
          detail: top
            ? `閉じタグ </${name}> が対応する開始タグ <${top.name}> と一致しません`
            : `開始タグのない閉じタグ </${name}> が見つかりました`,
        };
      }
    } else if (!selfClosing) {
      stack.push({ name, start: tagStart, end: tagEnd });
    }
  }
  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1]!;
    return {
      unbalanced: true,
      location: spanToLocation(lineStarts, unclosed.start, unclosed.end),
      detail: `開始タグ <${unclosed.name}> が閉じられていません`,
    };
  }
  return { unbalanced: false };
}

interface LocatedBlock {
  content: string;
  tagStart: number;
  tagEnd: number;
  contentStart: number;
}

function extractAllBlocksWithLocation(
  xml: string,
  baseOffset: number,
  elementName: string,
): LocatedBlock[] {
  const re = new RegExp(
    `(<(?:[a-zA-Z_][\\w.-]*:)?${elementName}\\b(?:\\s(?:[^<>\\/]|\\/(?!>))*?)?>)([\\s\\S]*?)<\\/(?:[a-zA-Z_][\\w.-]*:)?${elementName}\\s*>`,
    'g',
  );
  const out: LocatedBlock[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const openTag = m[1] ?? '';
    out.push({
      content: m[2] ?? '',
      tagStart: baseOffset + m.index,
      tagEnd: baseOffset + m.index + m[0].length,
      contentStart: baseOffset + m.index + openTag.length,
    });
  }
  return out;
}

function extractFirstTextWithLocation(
  xml: string,
  baseOffset: number,
  elementName: string,
  lineStarts: ReadonlyArray<number>,
): { value: string | null; location?: XmlSourceLocation } {
  const blocks = extractAllBlocksWithLocation(xml, baseOffset, elementName);
  if (blocks.length === 0) return { value: null };
  const first = blocks[0]!;
  return {
    value: decodeXmlEntities(trimXmlWhitespace(first.content)),
    location: spanToLocation(lineStarts, first.tagStart, first.tagEnd),
  };
}

function extractFirstText(xml: string, elementName: string): string | null {
  const blocks = extractAllBlocksWithLocation(xml, 0, elementName);
  if (blocks.length === 0) return null;
  return decodeXmlEntities(trimXmlWhitespace(blocks[0]!.content));
}

function extractFirstAttr(xml: string, elementName: string, attrName: string): string | null {
  const re = new RegExp(`<(?:[a-zA-Z_][\\w.-]*:)?${elementName}\\b([^<>]*?)>`);
  const m = re.exec(xml);
  if (!m) return null;
  const attrs = m[1] ?? '';
  const attrRe = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const am = attrRe.exec(attrs);
  if (!am) return null;
  return decodeXmlEntities(trimXmlWhitespace(am[1] ?? am[2] ?? ''));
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

function formatLocationSuffix(location?: XmlSourceLocation): string {
  if (!location) return '';
  return ` [行 ${location.startLine}, 列 ${location.startColumn}]`;
}

function diagnoseReferenceValue(
  fieldName: 'IBT-010' | 'IBT-011',
  value: string | null,
  expectedValue: string | null,
  location?: XmlSourceLocation,
): string | null {
  if (value === null || value === '') return null;
  const issues: string[] = [];
  const hasFullWidthAlnum = /[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\uFF0D]/.test(value);
  const hasFullWidthSpace = value.includes('\u3000');
  const normalizedHalf = value
    .replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\uFF0D]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
    )
    .replace(/\u3000/g, '')
    .trim();

  if (hasFullWidthAlnum) {
    issues.push('全角英数字が混入しています（半角文字へ修正してください）');
  }
  if (hasFullWidthSpace) {
    issues.push('全角空白（U+3000）が混入しています（除去してください）');
  }
  if (
    expectedValue !== null &&
    expectedValue !== '' &&
    value !== expectedValue &&
    !hasFullWidthAlnum &&
    !hasFullWidthSpace &&
    value.toUpperCase() === expectedValue.toUpperCase() &&
    value !== value.toUpperCase()
  ) {
    issues.push(`大文字・小文字が一致していません（半角大文字 "${expectedValue}" が必要です）`);
  } else if (
    expectedValue !== null &&
    expectedValue !== '' &&
    value !== expectedValue &&
    (hasFullWidthAlnum || hasFullWidthSpace) &&
    normalizedHalf.toUpperCase() === expectedValue.toUpperCase()
  ) {
    issues.push(`正規化すると "${expectedValue}" に一致する入力です`);
  }

  if (issues.length === 0) return null;
  return `${fieldName}${formatLocationSuffix(location)}: ${issues.join('・')}。`;
}

export function parseJpPintInvoiceXml(xmlRaw: string): JpPintXmlParseResult {
  const defaultLoc: XmlSourceLocation = { startLine: 1, startColumn: 1 };
  const byteLength = Buffer.byteLength(xmlRaw, 'utf8');
  if (byteLength > MAX_JP_PINT_XML_BYTES) {
    return {
      ok: false,
      error_code: 'XML_TOO_LARGE',
      message: `XML 入力サイズ（${byteLength} bytes）が上限（${MAX_JP_PINT_XML_BYTES} bytes）を超えています。`,
      location: defaultLoc,
    };
  }

  const withoutBom = xmlRaw.replace(/^\uFEFF/, '');
  if (withoutBom.trim().length === 0) {
    return {
      ok: false,
      error_code: 'XML_EMPTY',
      message: 'XML 入力が空です。',
      location: defaultLoc,
    };
  }

  const lineStarts = buildLineStarts(withoutBom);

  const xxeMatch = /<!\s*(DOCTYPE|ENTITY)\b/i.exec(withoutBom);
  if (xxeMatch) {
    const loc = spanToLocation(lineStarts, xxeMatch.index, xxeMatch.index + xxeMatch[0].length);
    return {
      ok: false,
      error_code: 'XML_XXE_FORBIDDEN',
      message: `セキュリティ上の理由により DOCTYPE / ENTITY 宣言を含む XML は拒否されました（XXE 防止）。${formatLocationSuffix(loc)}`,
      location: loc,
    };
  }

  // Mask comments and processing instructions preserving line/column coordinates.
  const masked = maskNonContentPreservingLayout(withoutBom);

  const invoiceOpenRe = /<(?:[a-zA-Z_][\w.-]*:)?Invoice\b(?:\s[^<>]*?)?>/;
  const invoiceCloseRe = /<\/(?:[a-zA-Z_][\w.-]*:)?Invoice\s*>/;
  const openMatch = invoiceOpenRe.exec(masked);
  const closeMatch = invoiceCloseRe.exec(masked);
  if (!openMatch || !closeMatch) {
    const loc = openMatch
      ? spanToLocation(lineStarts, openMatch.index, openMatch.index + openMatch[0].length)
      : closeMatch
        ? spanToLocation(lineStarts, closeMatch.index, closeMatch.index + closeMatch[0].length)
        : defaultLoc;
    return {
      ok: false,
      error_code: 'XML_MALFORMED',
      message: `UBL 2.1 <Invoice> ルート要素が見つからないか閉じられていません。${formatLocationSuffix(loc)}`,
      location: loc,
    };
  }

  const balanceCheck = findUnbalancedKeyTag(masked, lineStarts);
  if (balanceCheck.unbalanced) {
    return {
      ok: false,
      error_code: 'XML_MALFORMED',
      message: `XML の主要要素タグ（Invoice / InvoiceLine / TaxTotal / TaxSubtotal 等）が正しく対応していません（${balanceCheck.detail}）。${formatLocationSuffix(balanceCheck.location)}`,
      location: balanceCheck.location,
    };
  }

  const defaultNamespace = extractFirstAttr(masked, 'Invoice', 'xmlns');
  const customizationExtracted = extractFirstTextWithLocation(masked, 0, 'CustomizationID', lineStarts);
  const customizationId = customizationExtracted.value;
  const detectedSpecVersion = detectSpecVersion(customizationId);
  const issueDate = extractFirstText(masked, 'IssueDate');

  const docWithoutLines = maskElementBlocksPreservingLayout(masked, 'InvoiceLine');
  const documentCurrencyCode = extractFirstText(docWithoutLines, 'DocumentCurrencyCode');
  const taxCurrencyCode = extractFirstText(docWithoutLines, 'TaxCurrencyCode');

  const allowanceChargeBlocks = extractAllBlocksWithLocation(docWithoutLines, 0, 'AllowanceCharge');
  const documentAllowanceCharges: ParsedJpPintAllowanceCharge[] = allowanceChargeBlocks.map(
    (acBlock) => {
      const chargeIndRaw = extractFirstText(acBlock.content, 'ChargeIndicator');
      const chargeIndicator = chargeIndRaw?.toLowerCase() === 'true';
      const amount = parseFiniteNumber(extractFirstText(acBlock.content, 'Amount'));
      const catBlocks = extractAllBlocksWithLocation(acBlock.content, acBlock.contentStart, 'TaxCategory');
      const catContent = catBlocks[0]?.content ?? '';
      const catHeader = maskElementBlocksPreservingLayout(catContent, 'TaxScheme');
      const taxCategoryCode = catHeader ? extractFirstText(catHeader, 'ID') : null;
      const taxRatePercent = catContent
        ? parseFiniteNumber(extractFirstText(catContent, 'Percent'))
        : null;
      return {
        charge_indicator: chargeIndicator,
        amount,
        tax_category_code: taxCategoryCode,
        tax_rate_percent: taxRatePercent,
      };
    },
  );

  const buyerRefBlocks = extractAllBlocksWithLocation(masked, 0, 'BuyerReference');
  const ibt010Val =
    buyerRefBlocks.length > 0
      ? decodeXmlEntities(trimXmlWhitespace(buyerRefBlocks[0]!.content))
      : null;
  const ibt010AllLocations = buyerRefBlocks.map((b) =>
    spanToLocation(lineStarts, b.tagStart, b.tagEnd),
  );

  const projectRefBlocks = extractAllBlocksWithLocation(masked, 0, 'ProjectReference');
  const ibt011Val =
    projectRefBlocks.length > 0 ? extractFirstText(projectRefBlocks[0]!.content, 'ID') : null;
  const ibt011AllLocations = projectRefBlocks.map((b) => {
    const idBlock = extractAllBlocksWithLocation(b.content, b.contentStart, 'ID')[0];
    return idBlock
      ? spanToLocation(lineStarts, idBlock.tagStart, idBlock.tagEnd)
      : spanToLocation(lineStarts, b.tagStart, b.tagEnd);
  });

  // Locate supplier IBT-031 (<AccountingSupplierParty> -> <PartyTaxScheme> -> <CompanyID>)
  let ibt031Location: XmlSourceLocation | undefined;
  let ibt031FirstFallback: XmlSourceLocation | undefined;
  const supplierBlocks = extractAllBlocksWithLocation(masked, 0, 'AccountingSupplierParty');
  for (const supBlock of supplierBlocks) {
    const ptsBlocks = extractAllBlocksWithLocation(
      supBlock.content,
      supBlock.contentStart,
      'PartyTaxScheme',
    );
    for (const ptsBlock of ptsBlocks) {
      const cidBlock = extractAllBlocksWithLocation(
        ptsBlock.content,
        ptsBlock.contentStart,
        'CompanyID',
      )[0];
      if (!cidBlock) continue;
      const cidLoc = spanToLocation(lineStarts, cidBlock.tagStart, cidBlock.tagEnd);
      if (!ibt031FirstFallback) ibt031FirstFallback = cidLoc;
      const taxSchemeInner = extractAllBlocksWithLocation(
        ptsBlock.content,
        ptsBlock.contentStart,
        'TaxScheme',
      )[0];
      const schemeId = taxSchemeInner ? extractFirstText(taxSchemeInner.content, 'ID')?.trim() : null;
      if (schemeId?.toUpperCase() === 'VAT' && !ibt031Location) {
        ibt031Location = cidLoc;
      }
    }
  }
  ibt031Location = ibt031Location ?? ibt031FirstFallback;

  const lineBlocks = extractAllBlocksWithLocation(masked, 0, 'InvoiceLine');
  const invoiceLineLocations: XmlSourceLocation[] = [];
  const invoiceLines: ParsedJpPintInvoiceLine[] = lineBlocks.map((block, idx) => {
    invoiceLineLocations.push(spanToLocation(lineStarts, block.tagStart, block.tagEnd));
    const lineHeader = maskElementBlocksPreservingLayout(
      block.content,
      'Item|ClassifiedTaxCategory|TaxScheme',
    );
    const id = extractFirstText(lineHeader, 'ID') ?? `line-${idx + 1}`;
    const lineExtAmount = parseFiniteNumber(extractFirstText(block.content, 'LineExtensionAmount'));
    const catBlocks = extractAllBlocksWithLocation(
      block.content,
      block.contentStart,
      'ClassifiedTaxCategory',
    );
    const catContent = catBlocks[0]?.content ?? '';
    const catHeader = maskElementBlocksPreservingLayout(catContent, 'TaxScheme');
    const taxCategoryCode = catHeader ? extractFirstText(catHeader, 'ID') : null;
    const taxRatePercent = catContent
      ? parseFiniteNumber(extractFirstText(catContent, 'Percent'))
      : null;
    return {
      id,
      line_extension_amount: lineExtAmount,
      tax_category_code: taxCategoryCode,
      tax_rate_percent: taxRatePercent,
    };
  });

  const taxTotalBlocks = extractAllBlocksWithLocation(masked, 0, 'TaxTotal');
  const taxTotals: ParsedJpPintTaxTotal[] = [];
  const taxSubtotals: ParsedJpPintTaxSubtotal[] = [];
  const taxSubtotalLocations: XmlSourceLocation[] = [];
  for (const totalBlock of taxTotalBlocks) {
    const subtotalBlocks = extractAllBlocksWithLocation(
      totalBlock.content,
      totalBlock.contentStart,
      'TaxSubtotal',
    );
    const totalHeader = maskElementBlocksPreservingLayout(totalBlock.content, 'TaxSubtotal');
    taxTotals.push({
      tax_amount: parseFiniteNumber(extractFirstText(totalHeader, 'TaxAmount')),
      currency_id: extractFirstAttr(totalHeader, 'TaxAmount', 'currencyID'),
      subtotal_count: subtotalBlocks.length,
      location: spanToLocation(lineStarts, totalBlock.tagStart, totalBlock.tagEnd),
    });
    for (const subBlock of subtotalBlocks) {
      taxSubtotalLocations.push(spanToLocation(lineStarts, subBlock.tagStart, subBlock.tagEnd));
      const catBlocks = extractAllBlocksWithLocation(
        subBlock.content,
        subBlock.contentStart,
        'TaxCategory',
      );
      const catContent = catBlocks[0]?.content ?? '';
      const catHeader = maskElementBlocksPreservingLayout(catContent, 'TaxScheme');
      taxSubtotals.push({
        taxable_amount: parseFiniteNumber(extractFirstText(subBlock.content, 'TaxableAmount')),
        tax_amount: parseFiniteNumber(extractFirstText(subBlock.content, 'TaxAmount')),
        currency_id: extractFirstAttr(subBlock.content, 'TaxAmount', 'currencyID'),
        tax_category_code: catHeader ? extractFirstText(catHeader, 'ID') : null,
        tax_rate_percent: catContent
          ? parseFiniteNumber(extractFirstText(catContent, 'Percent'))
          : null,
      });
    }
  }

  return {
    ok: true,
    data: {
      customization_id: customizationId,
      default_namespace: defaultNamespace,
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
      tax_totals: taxTotals,
      tax_subtotals: taxSubtotals,
      locations: {
        ...(customizationExtracted.location
          ? { customization_id: customizationExtracted.location }
          : {}),
        ...(ibt010AllLocations[0] ? { ibt_010_buyer_reference: ibt010AllLocations[0] } : {}),
        ...(ibt010AllLocations.length > 0 ? { ibt_010_all: ibt010AllLocations } : {}),
        ...(ibt011AllLocations[0] ? { ibt_011_project_reference: ibt011AllLocations[0] } : {}),
        ...(ibt011AllLocations.length > 0 ? { ibt_011_all: ibt011AllLocations } : {}),
        ...(ibt031Location ? { ibt_031_supplier_tax_id: ibt031Location } : {}),
        invoice_lines: invoiceLineLocations,
        tax_subtotals: taxSubtotalLocations,
      },
    },
  };
}

export function verifyJpPintInvoiceXml(
  xmlRaw: string,
  options: JpPintXmlVerifyOptions,
): JpPintXmlVerificationReport {
  const inputSha256 = computeSha256(xmlRaw);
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
      input_sha256: inputSha256,
      overall_status: 'ERROR',
      exit_code: 3,
      counts: emptyCounts,
      parsed_summary: null,
      results: [],
      error_code: parsed.error_code,
      error_message: parsed.message,
      error_location: parsed.location,
      llm_calls: 0,
    };
  }

  const data = parsed.data;
  const dataAsOf = options.data_as_of ?? data.issue_date ?? '2026-12-24';
  const specVersion: JpPintSpecVersion =
    options.spec_version ??
    (data.detected_spec_version !== 'unknown' ? data.detected_spec_version : '1.1.3');
  const results: JpPintXmlEvaluationResult[] = [];

  // 1. INV-01: Destination-specific IBT-010 / IBT-011 check (destination is ALWAYS independent caller input).
  const inv01Base = evaluateInvoiceDestination({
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
  });

  const ibt010Loc =
    data.ibt_010_count > 1
      ? (data.locations.ibt_010_all?.[1] ?? data.locations.ibt_010_buyer_reference)
      : data.locations.ibt_010_buyer_reference;
  const ibt011Loc =
    data.ibt_011_count > 1
      ? (data.locations.ibt_011_all?.[1] ?? data.locations.ibt_011_project_reference)
      : data.locations.ibt_011_project_reference;

  const has010Diff = inv01Base.diffs.some((d) => d.field === 'IBT-010');
  const has011Diff = inv01Base.diffs.some((d) => d.field === 'IBT-011');
  const inv01Location = has010Diff
    ? (ibt010Loc ?? data.locations.customization_id)
    : has011Diff
      ? (ibt011Loc ?? ibt010Loc ?? data.locations.customization_id)
      : (ibt010Loc ?? ibt011Loc ?? data.locations.customization_id);

  const expected010 =
    options.buyer_designated_destination === 'GEPS'
      ? 'GEPS'
      : options.buyer_designated_destination === 'GECS'
        ? 'GECS'
        : null;
  const expected011 =
    options.buyer_designated_destination === 'GEPS' ||
    options.buyer_designated_destination === 'GECS'
      ? (options.expected_id ?? null)
      : null;

  let inv01Reason = inv01Base.reason;
  let inv01Diffs = inv01Base.diffs;
  if (inv01Base.status === 'FAIL' || inv01Base.status === 'REVIEW') {
    const diag010 = has010Diff
      ? diagnoseReferenceValue('IBT-010', data.ibt_010_buyer_reference, expected010, ibt010Loc)
      : null;
    const diag011 = has011Diff
      ? diagnoseReferenceValue('IBT-011', data.ibt_011_project_reference, expected011, ibt011Loc)
      : null;
    const extras = [diag010, diag011].filter((s): s is string => s !== null);
    if (extras.length > 0) {
      inv01Diffs = inv01Base.diffs.map((d) => {
        if (d.field === 'IBT-010' && diag010) {
          return { ...d, reason: `${d.reason}（${diag010}）` };
        }
        if (d.field === 'IBT-011' && diag011) {
          return { ...d, reason: `${d.reason}（${diag011}）` };
        }
        return d;
      });
      inv01Reason = `${inv01Base.reason} / ${extras.join(' ')}`;
    } else if (inv01Location) {
      inv01Reason = `${inv01Base.reason}${formatLocationSuffix(inv01Location)}`;
    }
  }

  results.push({
    ...inv01Base,
    reason: inv01Reason,
    diffs: inv01Diffs,
    ...(inv01Location ? { location: inv01Location } : {}),
  });

  // 2. INV-03: JP PINT 1.1.3 / 1.2.0 line-level tax rate check.
  for (let lineIdx = 0; lineIdx < data.invoice_lines.length; lineIdx++) {
    const line = data.invoice_lines[lineIdx]!;
    if (!line.tax_category_code) continue;
    const lineLoc = data.locations.invoice_lines[lineIdx];
    const lineRes = evaluatePintLineTaxRule({
      case_id: `xml-line-${line.id}`,
      label: `明細 ${line.id} (spec=${specVersion})`,
      spec_version: specVersion,
      tax_category_code: line.tax_category_code,
      tax_rate_percent: line.tax_rate_percent,
      data_as_of: dataAsOf,
    });
    results.push({
      ...lineRes,
      reason:
        lineLoc && (lineRes.status === 'FAIL' || lineRes.status === 'REVIEW')
          ? `${lineRes.reason}${formatLocationSuffix(lineLoc)}`
          : lineRes.reason,
      ...(lineLoc ? { location: lineLoc } : {}),
    });
  }

  // 3. INV-02: Tax-rate-level rounding check (when caller specifies rounding_mode).
  if (
    options.rounding_mode !== undefined &&
    (data.document_currency_code === null || data.document_currency_code === 'JPY') &&
    (data.tax_currency_code === null || data.tax_currency_code === 'JPY')
  ) {
    for (let subIdx = 0; subIdx < data.tax_subtotals.length; subIdx++) {
      const sub = data.tax_subtotals[subIdx]!;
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

      const subLoc = data.locations.tax_subtotals[subIdx];
      const roundingRes = evaluateInvoiceTaxRounding({
        case_id: `xml-rounding-${sub.tax_rate_percent}`,
        label: `税率 ${sub.tax_rate_percent}% 端数処理`,
        tax_rate_percent: sub.tax_rate_percent,
        configured_rounding_mode: options.rounding_mode,
        line_amounts_excl_tax: rateAllowanceDelta === 0 ? matchingLines : [netTaxableBase],
        observed_tax_amount_yen: sub.tax_amount,
        data_as_of: dataAsOf,
      });
      results.push({
        ...roundingRes,
        reason:
          subLoc && (roundingRes.status === 'FAIL' || roundingRes.status === 'REVIEW')
            ? `${roundingRes.reason}${formatLocationSuffix(subLoc)}`
            : roundingRes.reason,
        ...(subLoc ? { location: subLoc } : {}),
      });
    }
  }

  // 4. JP-INV-05-T-NUMBER (IBT-031): auto-run when supplier PartyTaxScheme/CompanyID is present,
  // or when caller explicitly sets check_t_number: true / issuer_entity_type.
  // Minimal snippets omitting AccountingSupplierParty remain backward-compatible under default options.
  if (options.check_t_number !== false) {
    const extractedT = extractSupplierTNumberFromXml(xmlRaw);
    const shouldEvaluateTNumber =
      options.check_t_number === true ||
      options.issuer_entity_type !== undefined ||
      !extractedT.ok ||
      extractedT.data.found;
    if (shouldEvaluateTNumber) {
      const tRes = evaluateSupplierTNumberFromXml(xmlRaw, {
        ...(options.issuer_entity_type !== undefined
          ? { issuer_entity_type: options.issuer_entity_type }
          : {}),
      });
      const tLoc = data.locations.ibt_031_supplier_tax_id;
      const shouldAppendLoc =
        tLoc !== undefined &&
        (tRes.status === 'FAIL' || tRes.status === 'REVIEW') &&
        !tRes.reason.includes('[行 ');
      results.push({
        ...tRes,
        reason: shouldAppendLoc ? `${tRes.reason}${formatLocationSuffix(tLoc)}` : tRes.reason,
        ...(tLoc ? { location: tLoc } : {}),
      });
    }
  }

  // 5. Optional OpenPeppol JP PINT Schematron conformance check (aligned-ibr-* / ibr-co-*).
  if (options.schematron === true) {
    const sch = verifyJpPintSchematronConformance(xmlRaw, { spec_version: specVersion });
    const pintRule = requireRuleById('JP-INV-01-PINT');
    const pintCitation = toRuleCitation(pintRule);
    if (sch.overall_status === 'ERROR') {
      const errCode = sch.error_code ?? 'XML_ERROR';
      const errMsg = sch.error_message ?? 'Schematron XML解析エラー';
      results.push({
        status: 'ERROR',
        rule_id: pintRule.rule_id,
        expected_summary: `OpenPeppol JP PINT ${sch.spec_version} Schematron 解析可能な UBL 2.1 Invoice XML`,
        actual_summary: errCode,
        reason: errMsg,
        diffs: [
          {
            field: errCode,
            label: 'JP PINT Schematron 解析',
            expected: '妥当な UBL 2.1 Invoice XML',
            actual: errCode,
            reason: errMsg,
            severity: 'critical',
          },
        ],
        citation: pintCitation,
        unverified_scope: sch.unverified_scope,
      });
    } else if (sch.overall_status === 'PASS') {
      results.push({
        status: 'PASS',
        rule_id: pintRule.rule_id,
        expected_summary: `OpenPeppol JP PINT ${sch.spec_version} Schematron 整合性（${sch.checked_rule_count}規則）`,
        actual_summary: `違反 0件（${sch.checked_rule_count}規則検査済）`,
        reason: `OpenPeppol JP PINT ${sch.spec_version} Schematron 主要整合性（${sch.checked_rule_count}規則：aligned-ibr-*・ibr-co-* 金額バランス等）に適合しています。`,
        diffs: [],
        citation: pintCitation,
        unverified_scope: sch.unverified_scope,
      });
    } else {
      for (const v of sch.violations) {
        results.push({
          status: 'FAIL',
          rule_id: pintRule.rule_id,
          expected_summary: `OpenPeppol JP PINT ${sch.spec_version} Schematron 規則 [${v.rule_id}] 適合`,
          actual_summary: `Schematron 違反 [${v.rule_id}]`,
          reason: `[${v.rule_id}] ${v.message}${v.location ? formatLocationSuffix(v.location) : ''}`,
          diffs: [
            {
              field: v.rule_id,
              label: `JP PINT Schematron (${v.rule_id})`,
              expected: '適合（fatal違反なし）',
              actual: v.message,
              reason: v.message,
              severity: 'critical',
            },
          ],
          citation: pintCitation,
          unverified_scope: sch.unverified_scope,
          ...(v.location ? { location: v.location } : {}),
        });
      }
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
    input_sha256: inputSha256,
    overall_status: status,
    exit_code: exitCode,
    counts,
    parsed_summary: data,
    results,
    llm_calls: 0,
  };
}

export {
  verifyJpPintSchematronConformance,
  type SchematronConformanceReport,
  type SchematronErrorCode,
  type SchematronLocation,
  type SchematronVerifyOptions,
  type SchematronViolation,
} from './jp-pint-schematron.js';
