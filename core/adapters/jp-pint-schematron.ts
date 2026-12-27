/**
 * Zero-dependency offline OpenPeppol JP PINT (1.1.3 & 1.2.0) Schematron
 * conformance checker (`PINT-jurisdiction-aligned-rules.sch` + core `ibr-co-*`
 * monetary balance rules).
 *
 * Security & scope invariants:
 * - Zero external dependencies; zero network access; max 1 MiB input.
 * - Rejects `<!DOCTYPE` / `<!ENTITY` (XXE / Billion Laughs) fail-closed (`ERROR`, exit 3).
 * - Uses exact `BigInt` scaled decimal arithmetic (zero floating-point rounding drift).
 * - Uses a lightweight depth-aware XML element tree so nested elements never leak
 *   into parent checks (e.g., `InvoiceLine/ID` vs root `Invoice/ID`).
 * - Pre-submission conformance aid only: does NOT replace official XSLT/Schematron
 *   engine execution, full UN/ECE code-list validation, or live Peppol AP transmission.
 */
import { createHash } from 'node:crypto';
import type { JpPintSpecVersion } from './jp-invoice.js';

const MAX_BYTES = 1024 * 1024;

export interface SchematronLocation {
  startLine: number;
  startColumn: number;
}

export interface SchematronViolation {
  rule_id: string;
  severity: 'fatal';
  message: string;
  location?: SchematronLocation;
}

export type SchematronErrorCode =
  | 'XML_EMPTY'
  | 'XML_TOO_LARGE'
  | 'XML_XXE_FORBIDDEN'
  | 'XML_MALFORMED';

export interface SchematronConformanceReport {
  profile: 'jp-pint-schematron';
  spec_version: JpPintSpecVersion;
  input_sha256: string;
  overall_status: 'PASS' | 'FAIL' | 'ERROR';
  exit_code: 0 | 1 | 3;
  checked_rule_count: number;
  violation_count: number;
  violations: SchematronViolation[];
  error_code?: SchematronErrorCode;
  error_message?: string;
  unverified_scope: string[];
  llm_calls: 0;
}

export interface SchematronVerifyOptions {
  /** Override JP PINT specification version (`1.1.3` or `1.2.0`). */
  spec_version?: JpPintSpecVersion;
}

const DEFAULT_UNVERIFIED_SCOPE: ReadonlyArray<string> = [
  '実際の GEPS / GECS / Peppol アクセスポイントへのネットワーク送信・到達・受付結果',
  '公式 Saxon/XSLT による完全な PINT-UBL-validation-preprocessed.sch および全 UN/ECE コードリスト（ISO/UNCL/UNECERec20）の網羅照合',
  '国税庁公表データ上の適格請求書発行事業者登録有無・取引日時点有効性',
  '適法性・税務・会計判断',
];

interface XmlNode {
  localName: string;
  attrs: Map<string, string>;
  children: XmlNode[];
  rawText: string;
  startOffset: number;
}

interface DecimalValue {
  scaled: bigint;
  scale: number;
}

function sha256Hex(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function buildLineStarts(text: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLocation(lineStarts: ReadonlyArray<number>, offset: number): SchematronLocation {
  const clamped = Math.max(0, offset);
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid]! <= clamped) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const lineIdx = Math.max(0, hi);
  return {
    startLine: lineIdx + 1,
    startColumn: clamped - lineStarts[lineIdx]! + 1,
  };
}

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

function toLocalName(tag: string): string {
  const idx = tag.indexOf(':');
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function parseAttributes(attrText: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([a-zA-Z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    const key = m[1]!;
    const val = decodeXmlEntities(m[2] ?? m[3] ?? '');
    attrs.set(key, val);
  }
  return attrs;
}

function maskSameLength(raw: string): string {
  return raw.replace(/[^\r\n]/g, ' ');
}

function sanitizePreservingOffsets(xml: string): string {
  return xml
    .replace(/<!--[\s\S]*?-->/g, maskSameLength)
    .replace(/<\?[\s\S]*?\?>/g, maskSameLength);
}

function parseXmlTree(
  cleaned: string,
): { ok: true; root: XmlNode } | { ok: false; message: string; offset: number } {
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  let pos = 0;

  while (pos < cleaned.length) {
    const lt = cleaned.indexOf('<', pos);
    if (lt === -1) {
      if (stack.length > 0) {
        stack[stack.length - 1]!.rawText += cleaned.slice(pos);
      }
      break;
    }

    if (lt > pos && stack.length > 0) {
      stack[stack.length - 1]!.rawText += cleaned.slice(pos, lt);
    }

    if (cleaned.startsWith('<![CDATA[', lt)) {
      const end = cleaned.indexOf(']]>', lt + 9);
      if (end === -1) {
        return { ok: false, message: 'CDATA セクションが閉じられていません。', offset: lt };
      }
      if (stack.length > 0) {
        stack[stack.length - 1]!.rawText += cleaned.slice(lt, end + 3);
      }
      pos = end + 3;
      continue;
    }

    // Find tag end `>` respecting quoted attribute values
    let quote: string | null = null;
    let gt = -1;
    for (let i = lt + 1; i < cleaned.length; i++) {
      const ch = cleaned[i]!;
      if (quote !== null) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = i;
        break;
      }
    }
    if (gt === -1) {
      return { ok: false, message: 'XML タグの閉じ括弧 ">" が見つかりません。', offset: lt };
    }

    const inside = cleaned.slice(lt + 1, gt);
    const trimmed = inside.trim();
    if (!trimmed) {
      return { ok: false, message: '空の XML タグが検出されました。', offset: lt };
    }

    if (trimmed.startsWith('/')) {
      const closeName = toLocalName(trimmed.slice(1).trim());
      const top = stack.pop();
      if (!top || top.localName !== closeName) {
        return {
          ok: false,
          message: `閉じタグ </${closeName}> が開きタグと対応していません。`,
          offset: lt,
        };
      }
      pos = gt + 1;
      continue;
    }

    const selfClosing = trimmed.endsWith('/');
    const header = selfClosing ? trimmed.slice(0, -1).trimEnd() : trimmed;
    const nameMatch = /^([a-zA-Z_][\w.:-]*)/.exec(header);
    if (!nameMatch) {
      return { ok: false, message: `不正な XML タグ名です: <${header.slice(0, 32)}>`, offset: lt };
    }
    const localName = toLocalName(nameMatch[1]!);
    const attrText = header.slice(nameMatch[1]!.length);
    const node: XmlNode = {
      localName,
      attrs: parseAttributes(attrText),
      children: [],
      rawText: '',
      startOffset: lt,
    };

    if (stack.length === 0) {
      if (root !== null) {
        return {
          ok: false,
          message: `複数のルート要素が検出されました: <${localName}>`,
          offset: lt,
        };
      }
      root = node;
    } else {
      stack[stack.length - 1]!.children.push(node);
    }

    if (!selfClosing) {
      stack.push(node);
    }
    pos = gt + 1;
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1]!;
    return {
      ok: false,
      message: `要素 <${unclosed.localName}> が閉じられていません。`,
      offset: unclosed.startOffset,
    };
  }
  if (!root) {
    return { ok: false, message: 'XML ルート要素が見つかりません。', offset: 0 };
  }
  return { ok: true, root };
}

function child(node: XmlNode, name: string): XmlNode | undefined {
  return node.children.find((c) => c.localName === name);
}

function children(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((c) => c.localName === name);
}

function descendants(node: XmlNode, name: string): XmlNode[] {
  const out: XmlNode[] = [];
  const visit = (cur: XmlNode): void => {
    for (const c of cur.children) {
      if (c.localName === name) out.push(c);
      visit(c);
    }
  };
  visit(node);
  return out;
}

function nodeText(node: XmlNode | undefined): string | null {
  if (!node) return null;
  return decodeXmlEntities(node.rawText).trim();
}

function parseDecimal(raw: string | null): DecimalValue | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!m) return null;
  const sign = m[1] === '-' ? -1n : 1n;
  const intPart = m[2]!;
  const fracPart = m[3] ?? '';
  const scale = fracPart.length;
  const scaled = BigInt(`${intPart}${fracPart}`) * sign;
  return { scaled, scale };
}

function pow10(n: number): bigint {
  let result = 1n;
  for (let i = 0; i < n; i++) result *= 10n;
  return result;
}

function normalizeScale(a: DecimalValue, b: DecimalValue): { a: bigint; b: bigint; scale: number } {
  const scale = Math.max(a.scale, b.scale);
  return {
    a: a.scaled * pow10(scale - a.scale),
    b: b.scaled * pow10(scale - b.scale),
    scale,
  };
}

function addDec(a: DecimalValue, b: DecimalValue): DecimalValue {
  const n = normalizeScale(a, b);
  return { scaled: n.a + n.b, scale: n.scale };
}

function subDec(a: DecimalValue, b: DecimalValue): DecimalValue {
  const n = normalizeScale(a, b);
  return { scaled: n.a - n.b, scale: n.scale };
}

function mulDec(a: DecimalValue, b: DecimalValue): DecimalValue {
  return { scaled: a.scaled * b.scaled, scale: a.scale + b.scale };
}

function eqDec(a: DecimalValue, b: DecimalValue): boolean {
  const n = normalizeScale(a, b);
  return n.a === n.b;
}

function isZeroDec(a: DecimalValue): boolean {
  return a.scaled === 0n;
}

function floorDivBigInt(num: bigint, den: bigint): bigint {
  const q = num / den;
  const r = num % den;
  if (r !== 0n && (r < 0n) !== (den < 0n)) {
    return q - 1n;
  }
  return q;
}

function ceilDivBigInt(num: bigint, den: bigint): bigint {
  const q = num / den;
  const r = num % den;
  if (r !== 0n && (r > 0n) === (den > 0n)) {
    return q + 1n;
  }
  return q;
}

function roundHalfAwayFromZeroInt(dec: DecimalValue): bigint {
  const den = pow10(dec.scale);
  const absNum = dec.scaled < 0n ? -dec.scaled : dec.scaled;
  const rounded = (absNum + den / 2n) / den;
  return dec.scaled < 0n ? -rounded : rounded;
}

function taxSchemeIdUpper(catNode: XmlNode): string | null {
  const ts = child(catNode, 'TaxScheme');
  const txt = nodeText(ts ? child(ts, 'ID') : undefined);
  return txt !== null ? txt.toUpperCase() : null;
}

function isVatCategory(catNode: XmlNode): boolean {
  return taxSchemeIdUpper(catNode) === 'VAT';
}

function detectSpecVersion(customizationId: string | null): JpPintSpecVersion {
  if (customizationId && /1\.2(?:\.0)?\b|pint-jp.*1\.2/i.test(customizationId)) {
    return '1.2.0';
  }
  return '1.1.3';
}

const ALLOWED_CODES_113 = new Set(['AA', 'E', 'S', 'G', 'O']);
const ALLOWED_CODES_120 = new Set(['AA', 'AAA', 'E', 'S', 'G', 'O']);

/**
 * Verifies a JP PINT UBL 2.1 Invoice XML string against OpenPeppol JP PINT
 * (1.1.3 or 1.2.0) jurisdiction-aligned Schematron rules and core monetary
 * balance equations offline with zero external dependencies.
 */
export function verifyJpPintSchematronConformance(
  xmlRaw: string,
  options: SchematronVerifyOptions = {},
): SchematronConformanceReport {
  const inputSha256 = sha256Hex(xmlRaw);
  const byteLength = Buffer.byteLength(xmlRaw, 'utf8');

  const errorReport = (
    code: SchematronErrorCode,
    message: string,
    loc?: SchematronLocation,
  ): SchematronConformanceReport => ({
    profile: 'jp-pint-schematron',
    spec_version: options.spec_version ?? '1.1.3',
    input_sha256: inputSha256,
    overall_status: 'ERROR',
    exit_code: 3,
    checked_rule_count: 0,
    violation_count: 1,
    violations: [{ rule_id: code, severity: 'fatal', message, ...(loc ? { location: loc } : {}) }],
    error_code: code,
    error_message: message,
    unverified_scope: [...DEFAULT_UNVERIFIED_SCOPE],
    llm_calls: 0,
  });

  if (byteLength > MAX_BYTES) {
    return errorReport(
      'XML_TOO_LARGE',
      `XML 入力サイズ（${byteLength} bytes）が上限（${MAX_BYTES} bytes）を超えています。`,
    );
  }

  const withoutBom = xmlRaw.replace(/^\uFEFF/, '');
  if (withoutBom.trim().length === 0) {
    return errorReport('XML_EMPTY', 'XML 入力が空です。');
  }

  const lineStarts = buildLineStarts(withoutBom);
  const xxeMatch = /<!\s*(DOCTYPE|ENTITY)\b/i.exec(withoutBom);
  if (xxeMatch) {
    return errorReport(
      'XML_XXE_FORBIDDEN',
      'セキュリティ上の理由により DOCTYPE / ENTITY 宣言を含む XML は拒否されました（XXE 防止）。',
      offsetToLocation(lineStarts, xxeMatch.index),
    );
  }

  const sanitized = sanitizePreservingOffsets(withoutBom);
  const parsedTree = parseXmlTree(sanitized);
  if (!parsedTree.ok) {
    return errorReport(
      'XML_MALFORMED',
      parsedTree.message,
      offsetToLocation(lineStarts, parsedTree.offset),
    );
  }

  const root = parsedTree.root;
  if (root.localName !== 'Invoice') {
    return errorReport(
      'XML_MALFORMED',
      `ルート要素は <Invoice> である必要があります（検出: <${root.localName}>）。`,
      offsetToLocation(lineStarts, root.startOffset),
    );
  }

  const customizationNode = child(root, 'CustomizationID');
  const customizationId = nodeText(customizationNode);
  const specVersion: JpPintSpecVersion = options.spec_version ?? detectSpecVersion(customizationId);
  const violations: SchematronViolation[] = [];
  let checkedRuleCount = 0;

  const addViolation = (ruleId: string, message: string, node: XmlNode = root): void => {
    violations.push({
      rule_id: ruleId,
      severity: 'fatal',
      message,
      location: offsetToLocation(lineStarts, node.startOffset),
    });
  };

  // --- Core required elements (shared PINT) ---
  const idNode = child(root, 'ID');
  checkedRuleCount += 1;
  if (!nodeText(idNode)) {
    addViolation('ibr-002', '[ibr-002] 請求書番号 (cbc:ID / IBT-001) は必須です。');
  }

  const issueDateNode = child(root, 'IssueDate');
  const issueDate = nodeText(issueDateNode);
  checkedRuleCount += 1;
  if (!issueDate || !/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) {
    addViolation(
      'ibr-003',
      '[ibr-003] 請求書発行日 (cbc:IssueDate / IBT-002) は YYYY-MM-DD 形式で必須です。',
      issueDateNode ?? root,
    );
  }

  const docCurNode = child(root, 'DocumentCurrencyCode');
  const docCurrency = nodeText(docCurNode);
  checkedRuleCount += 1;
  if (!docCurrency || !/^[A-Z]{3}$/.test(docCurrency)) {
    addViolation(
      'ibr-005',
      '[ibr-005] 文書通貨コード (cbc:DocumentCurrencyCode / IBT-005) は ISO 4217 3桁大文字で必須です。',
      docCurNode ?? root,
    );
  }

  const supplierPartyNode = child(root, 'AccountingSupplierParty');
  checkedRuleCount += 1;
  if (!supplierPartyNode) {
    addViolation('ibr-008', '[ibr-008] 売り手情報 (cac:AccountingSupplierParty) は必須です。');
  }

  const customerPartyNode = child(root, 'AccountingCustomerParty');
  checkedRuleCount += 1;
  if (!customerPartyNode) {
    addViolation('ibr-010', '[ibr-010] 買い手情報 (cac:AccountingCustomerParty) は必須です。');
  }

  const lmtNode = child(root, 'LegalMonetaryTotal');
  checkedRuleCount += 1;
  if (!lmtNode) {
    addViolation('ibr-013', '[ibr-013] 請求金額合計 (cac:LegalMonetaryTotal) は必須です。');
  }

  const invoiceLines = children(root, 'InvoiceLine');
  checkedRuleCount += 1;
  if (invoiceLines.length === 0) {
    addViolation('ibr-016', '[ibr-016] 請求書明細 (cac:InvoiceLine) は1件以上必須です。');
  }

  // --- aligned-ibrp-001-jp ---
  checkedRuleCount += 1;
  const valid001 =
    customizationId !== null &&
    (specVersion === '1.2.0'
      ? customizationId.startsWith('urn:peppol:pint:billing-1@jp-1')
      : customizationId.startsWith('urn:fdc:peppol:jp:billing:3.0') ||
        customizationId.startsWith('urn:peppol:pint:billing-1@jp-1'));
  if (!valid001) {
    addViolation(
      'aligned-ibrp-001-jp',
      `[aligned-ibrp-001-jp] CustomizationID (IBT-024) が JP PINT ${specVersion} の許容接頭辞と一致しません（実測: "${customizationId ?? '(欠落)'}"）。`,
      customizationNode ?? root,
    );
  }

  // --- aligned-ibrp-002-jp ---
  const profileNode = child(root, 'ProfileID');
  const profileId = nodeText(profileNode);
  checkedRuleCount += 1;
  const valid002 =
    profileId !== null &&
    (specVersion === '1.2.0'
      ? profileId === 'urn:peppol:bis:billing'
      : profileId === 'urn:peppol:bis:billing' ||
        profileId === 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0');
  if (!valid002) {
    addViolation(
      'aligned-ibrp-002-jp',
      `[aligned-ibrp-002-jp] ProfileID (IBT-023) が JP PINT ${specVersion} の許容値と一致しません（実測: "${profileId ?? '(欠落)'}"）。`,
      profileNode ?? root,
    );
  }

  // --- aligned-ibrp-cl-02-jp ---
  const typeCodeNode = child(root, 'InvoiceTypeCode');
  const typeCode = nodeText(typeCodeNode);
  checkedRuleCount += 1;
  if (typeCode !== '380') {
    addViolation(
      'aligned-ibrp-cl-02-jp',
      `[aligned-ibrp-cl-02-jp] InvoiceTypeCode (IBT-003) は "380" である必要があります（実測: "${typeCode ?? '(欠落)'}"）。`,
      typeCodeNode ?? root,
    );
  }

  // --- aligned-ibrp-052 ---
  const allInvoicePeriods = descendants(root, 'InvoicePeriod');
  checkedRuleCount += 1;
  if (allInvoicePeriods.length === 0) {
    addViolation(
      'aligned-ibrp-052',
      '[aligned-ibrp-052] 請求書期間 (IBG-14) または明細期間 (IBG-26) のいずれか1つ以上の cac:InvoicePeriod が必須です。',
    );
  }

  // --- Supplier PartyTaxScheme checks: aligned-ibr-jp-04, 009, sr-12, sr-13, aligned-ibr-jp-01 ---
  const supplierParty = supplierPartyNode ? child(supplierPartyNode, 'Party') : undefined;
  const supplierTaxSchemes = supplierParty ? children(supplierParty, 'PartyTaxScheme') : [];
  const allSupplierCompanyIds: XmlNode[] = [];
  const vatSupplierCompanyIds: XmlNode[] = [];
  const nonVatSupplierCompanyIds: XmlNode[] = [];

  for (const pts of supplierTaxSchemes) {
    const cid = child(pts, 'CompanyID');
    if (!cid) continue;
    allSupplierCompanyIds.push(cid);
    if (isVatCategory(pts)) {
      vatSupplierCompanyIds.push(cid);
    } else {
      nonVatSupplierCompanyIds.push(cid);
    }
  }

  checkedRuleCount += 1;
  if (allSupplierCompanyIds.length === 0) {
    addViolation(
      'aligned-ibr-jp-04',
      '[aligned-ibr-jp-04] 売り手税識別子 (IBT-031: AccountingSupplierParty/Party/PartyTaxScheme/CompanyID) が必須です。',
      supplierPartyNode ?? root,
    );
  }

  checkedRuleCount += 1;
  if (vatSupplierCompanyIds.length > 1) {
    addViolation(
      'aligned-ibrp-009',
      `[aligned-ibrp-009] 売り手 VAT 税識別子 (IBT-031) は最大1件です（検出: ${vatSupplierCompanyIds.length}件）。`,
      vatSupplierCompanyIds[1]!,
    );
  }

  checkedRuleCount += 1;
  if (vatSupplierCompanyIds.length > 1) {
    addViolation(
      'aligned-ibrp-sr-12',
      `[aligned-ibrp-sr-12] 売り手 VAT 識別子 (IBT-031) は最大1件です（検出: ${vatSupplierCompanyIds.length}件）。`,
      vatSupplierCompanyIds[1]!,
    );
  }

  checkedRuleCount += 1;
  if (nonVatSupplierCompanyIds.length > 1) {
    addViolation(
      'aligned-ibrp-sr-13',
      `[aligned-ibrp-sr-13] 売り手 非VAT 税登録 (IBT-032) は最大1件です（検出: ${nonVatSupplierCompanyIds.length}件）。`,
      nonVatSupplierCompanyIds[1]!,
    );
  }

  // aligned-ibrp-010: TaxRepresentativeParty
  const taxRep = child(root, 'TaxRepresentativeParty');
  checkedRuleCount += 1;
  if (taxRep) {
    const repCompanyIds = children(taxRep, 'PartyTaxScheme').filter((p) => child(p, 'CompanyID'));
    if (repCompanyIds.length > 1) {
      addViolation(
        'aligned-ibrp-010',
        `[aligned-ibrp-010] 納税管理人税識別子 (IBT-063) は最大1件です（検出: ${repCompanyIds.length}件）。`,
        repCompanyIds[1]!,
      );
    }
  }

  // aligned-ibr-jp-01: On/after 2023-10-01 period requires ^T[0-9]{13}$ on VAT supplier CompanyID
  const periodDates: string[] = [];
  for (const p of allInvoicePeriods) {
    const s = nodeText(child(p, 'StartDate'));
    const e = nodeText(child(p, 'EndDate'));
    if (s && /^\d{4}-\d{2}-\d{2}$/.test(s)) periodDates.push(s);
    if (e && /^\d{4}-\d{2}-\d{2}$/.test(e)) periodDates.push(e);
  }
  const hasPostInvoiceDate = periodDates.some((d) => d >= '2023-10-01');
  checkedRuleCount += 1;
  if (hasPostInvoiceDate && vatSupplierCompanyIds.length > 0) {
    for (const cidNode of vatSupplierCompanyIds) {
      const val = nodeText(cidNode) ?? '';
      if (!/^T[0-9]{13}$/.test(val)) {
        addViolation(
          'aligned-ibr-jp-01',
          `[aligned-ibr-jp-01] 2023-10-01以降の期間を含む請求書では売り手登録番号 (IBT-031) が "T"+半角数字13桁である必要があります（実測: "${val}"）。`,
          cidNode,
        );
      }
    }
  }

  // --- TaxCurrencyCode & TaxTotal currency checks ---
  const taxCurNode = child(root, 'TaxCurrencyCode');
  const taxCurrency = nodeText(taxCurNode);
  checkedRuleCount += 1;
  if (taxCurrency !== null && taxCurrency !== 'JPY') {
    addViolation(
      'aligned-ibr-jp-05',
      `[aligned-ibr-jp-05] 税会計通貨コード (IBT-006: TaxCurrencyCode) を指定する場合は "JPY" である必要があります（実測: "${taxCurrency}"）。`,
      taxCurNode ?? root,
    );
  }

  const taxTotals = children(root, 'TaxTotal');
  const docCurrencyTaxTotals = taxTotals.filter((tt) => {
    const amt = child(tt, 'TaxAmount');
    return amt && amt.attrs.get('currencyID') === docCurrency;
  });
  checkedRuleCount += 1;
  if (docCurrency && docCurrencyTaxTotals.length > 1) {
    addViolation(
      'aligned-ibrp-053-jp',
      `[aligned-ibrp-053-jp] 文書通貨 (${docCurrency}) の TaxTotal/TaxAmount (IBT-110) は最大1件です（検出: ${docCurrencyTaxTotals.length}件）。`,
      docCurrencyTaxTotals[1]!,
    );
  }

  // --- Tax category scheme & code checks across all TaxCategory / ClassifiedTaxCategory ---
  const allTaxCats = [
    ...descendants(root, 'TaxCategory'),
    ...descendants(root, 'ClassifiedTaxCategory'),
  ];
  const allowedCodes = specVersion === '1.2.0' ? ALLOWED_CODES_120 : ALLOWED_CODES_113;

  checkedRuleCount += 2; // aligned-ibr-jp-03 + aligned-ibrp-cl-01-jp
  for (const cat of allTaxCats) {
    const ts = child(cat, 'TaxScheme');
    const tsIdNode = ts ? child(ts, 'ID') : undefined;
    const tsId = nodeText(tsIdNode);
    if (tsIdNode && (!tsId || !/VAT/.test(tsId))) {
      addViolation(
        'aligned-ibr-jp-03',
        `[aligned-ibr-jp-03] TaxScheme/ID は "VAT" である必要があります（実測: "${tsId ?? ''}"）。`,
        tsIdNode,
      );
    }

    const codeNode = child(cat, 'ID');
    const code = nodeText(codeNode);
    if (codeNode && (!code || !allowedCodes.has(code))) {
      addViolation(
        'aligned-ibrp-cl-01-jp',
        `[aligned-ibrp-cl-01-jp] JP PINT ${specVersion} で許容されない税区分コードです（実測: "${code ?? ''}"、許容: ${[...allowedCodes].join(', ')}）。`,
        codeNode,
      );
    }
  }

  // Gather tax codes used on lines / document AllowanceCharge
  const docAllowanceCharges = children(root, 'AllowanceCharge');
  const allTaxSubtotals: XmlNode[] = [];
  for (const tt of taxTotals) {
    allTaxSubtotals.push(...children(tt, 'TaxSubtotal'));
  }

  const hasSubtotalCodeO = allTaxSubtotals.some((sub) => {
    const cat = child(sub, 'TaxCategory');
    return cat !== undefined && isVatCategory(cat) && nodeText(child(cat, 'ID')) === 'O';
  });

  // --- aligned-ibrp-032-jp & 037-jp ---
  checkedRuleCount += 2;
  for (const ac of docAllowanceCharges) {
    const isCharge = nodeText(child(ac, 'ChargeIndicator')) === 'true';
    const cat = child(ac, 'TaxCategory');
    const isVat = cat !== undefined && isVatCategory(cat);
    const hasId = isVat && Boolean(nodeText(child(cat, 'ID')));
    const hasPercent = isVat && Boolean(nodeText(child(cat, 'Percent')));
    const okOutsideScope = hasSubtotalCodeO && !hasPercent;
    if (!(okOutsideScope || (hasId && hasPercent))) {
      const ruleId = isCharge ? 'aligned-ibrp-037-jp' : 'aligned-ibrp-032-jp';
      addViolation(
        ruleId,
        `[${ruleId}] 文書レベル ${isCharge ? '追加請求 (IBG-21)' : '値引き (IBG-20)'} は VAT 税区分コードおよび税率（対象外 'O' 例外時を除く）が必須です。`,
        ac,
      );
    }
  }

  // --- aligned-ibrp-050-jp (active in 1.2.0; 1.1.3 had broken /ubl:InvoiceLine context) ---
  if (specVersion === '1.2.0') {
    checkedRuleCount += 1;
    for (const line of invoiceLines) {
      const item = child(line, 'Item');
      const ctc = item ? child(item, 'ClassifiedTaxCategory') : undefined;
      const isVat = ctc !== undefined && isVatCategory(ctc);
      const id = isVat ? nodeText(child(ctc, 'ID')) : null;
      const pct = isVat ? nodeText(child(ctc, 'Percent')) : null;
      if (!id || (!pct && id !== 'O')) {
        addViolation(
          'aligned-ibrp-050-jp',
          '[aligned-ibrp-050-jp] JP PINT 1.2.0 では各明細 (IBG-25) に VAT 税区分コード (IBT-151) と税率 (IBT-152, "O" 以外) が必須です。',
          line,
        );
      }
    }
  }

  // --- E / G / O category presence & zero-rate / zero-tax checks ---
  const usedLineAndDocAcCats: Array<{ node: XmlNode; kind: 'line' | 'allowance' | 'charge' }> = [];
  for (const line of invoiceLines) {
    const ctc = child(child(line, 'Item') ?? root, 'ClassifiedTaxCategory');
    if (child(line, 'Item') && ctc) {
      usedLineAndDocAcCats.push({ node: ctc, kind: 'line' });
    }
  }
  for (const ac of docAllowanceCharges) {
    const isCharge = nodeText(child(ac, 'ChargeIndicator')) === 'true';
    const cat = child(ac, 'TaxCategory');
    if (cat) {
      usedLineAndDocAcCats.push({ node: cat, kind: isCharge ? 'charge' : 'allowance' });
    }
  }

  const checkCategoryGroup = (code: 'E' | 'G' | 'O', prefix: 'e' | 'g' | 'o'): void => {
    checkedRuleCount += 5; // 01, 05, 06, 07, 09
    const anyUsed = usedLineAndDocAcCats.some(
      (entry) => isVatCategory(entry.node) && nodeText(child(entry.node, 'ID')) === code,
    );
    const matchingSubtotals = allTaxSubtotals.filter((sub) => {
      const cat = child(sub, 'TaxCategory');
      return cat !== undefined && isVatCategory(cat) && nodeText(child(cat, 'ID')) === code;
    });
    if (anyUsed && matchingSubtotals.length !== 1) {
      addViolation(
        `aligned-ibrp-${prefix}-01`,
        `[aligned-ibrp-${prefix}-01] 税区分 "${code}" を使用する場合、TaxSubtotal (IBG-23) に "${code}" の内訳がちょうど1件必要です（検出: ${matchingSubtotals.length}件）。`,
      );
    }

    for (const entry of usedLineAndDocAcCats) {
      if (!isVatCategory(entry.node) || nodeText(child(entry.node, 'ID')) !== code) continue;
      const pctNode = child(entry.node, 'Percent');
      const pctDec = parseDecimal(nodeText(pctNode));
      const ruleNum = entry.kind === 'line' ? '05' : entry.kind === 'allowance' ? '06' : '07';
      if (code === 'O') {
        if (pctNode !== undefined) {
          addViolation(
            `aligned-ibrp-${prefix}-${ruleNum}`,
            `[aligned-ibrp-${prefix}-${ruleNum}] 税区分 "O"（不課税/対象外）には税率 (Percent) を記載できません。`,
            pctNode,
          );
        }
      } else if (pctDec === null || !isZeroDec(pctDec)) {
        addViolation(
          `aligned-ibrp-${prefix}-${ruleNum}`,
          `[aligned-ibrp-${prefix}-${ruleNum}] 税区分 "${code}" の税率 (Percent) は 0 である必要があります。`,
          pctNode ?? entry.node,
        );
      }
    }

    for (const sub of matchingSubtotals) {
      const amtNode = child(sub, 'TaxAmount');
      const amtDec = parseDecimal(nodeText(amtNode));
      if (amtDec === null || !isZeroDec(amtDec)) {
        addViolation(
          `aligned-ibrp-${prefix}-09`,
          `[aligned-ibrp-${prefix}-09] 税区分 "${code}" の TaxSubtotal/TaxAmount (IBT-117) は 0 である必要があります。`,
          amtNode ?? sub,
        );
      }
    }
  };

  checkCategoryGroup('E', 'e');
  checkCategoryGroup('G', 'g');
  checkCategoryGroup('O', 'o');

  // --- TaxSubtotal checks: aligned-ibrp-045/046/047/048/051-jp & aligned-ibr-jp-06 ---
  checkedRuleCount += 6;
  for (const sub of allTaxSubtotals) {
    const taxAmtNode = child(sub, 'TaxAmount');
    const taxAmtText = nodeText(taxAmtNode);
    const taxAmtCurrency = taxAmtNode?.attrs.get('currencyID') ?? null;
    const taxableNode = child(sub, 'TaxableAmount');
    const taxableText = nodeText(taxableNode);
    const cat = child(sub, 'TaxCategory');
    const isVat = cat !== undefined && isVatCategory(cat);
    const catCode = isVat ? nodeText(child(cat, 'ID')) : null;
    const pctNode = isVat ? child(cat, 'Percent') : undefined;
    const pctText = nodeText(pctNode);

    if (!taxAmtNode || taxAmtText === null || taxAmtText === '') {
      addViolation('aligned-ibrp-046', '[aligned-ibrp-046] TaxSubtotal/TaxAmount (IBT-117) は必須です。', sub);
    } else if (taxAmtCurrency === 'JPY' && taxAmtText.includes('.')) {
      addViolation(
        'aligned-ibr-jp-06',
        `[aligned-ibr-jp-06] JPY 通貨の TaxSubtotal/TaxAmount に小数点は使用できません（実測: "${taxAmtText}"）。`,
        taxAmtNode,
      );
    }

    if (!catCode) {
      addViolation('aligned-ibrp-047', '[aligned-ibrp-047] TaxSubtotal/TaxCategory/ID (IBT-118, VAT) は必須です。', sub);
    }

    if (!pctText && catCode !== 'O') {
      addViolation(
        'aligned-ibrp-048',
        '[aligned-ibrp-048] TaxSubtotal/TaxCategory/Percent (IBT-119) は "O" 以外で必須です。',
        sub,
      );
    }

    const isDocCurrencySub =
      docCurrency !== null && (taxAmtCurrency === docCurrency || taxAmtCurrency === null);
    if (isDocCurrencySub) {
      if (!taxableNode || taxableText === null || taxableText === '') {
        addViolation(
          'aligned-ibrp-045',
          '[aligned-ibrp-045] 文書通貨の TaxSubtotal/TaxableAmount (IBT-116) は必須です。',
          sub,
        );
      } else {
        const taxableDec = parseDecimal(taxableText);
        const taxAmtDec = parseDecimal(taxAmtText);
        const pctDec = parseDecimal(pctText);
        if (taxableDec !== null && taxAmtDec !== null && catCode !== null) {
          if (catCode === 'O') {
            if (pctNode !== undefined || !isZeroDec(taxAmtDec)) {
              addViolation(
                'aligned-ibrp-051-jp',
                '[aligned-ibrp-051-jp] 税区分 "O" の TaxSubtotal では Percent なし・TaxAmount = 0 が必要です。',
                sub,
              );
            }
          } else if (pctDec !== null) {
            if (roundHalfAwayFromZeroInt(pctDec) === 0n) {
              if (!isZeroDec(taxAmtDec)) {
                addViolation(
                  'aligned-ibrp-051-jp',
                  `[aligned-ibrp-051-jp] 税率 0% の TaxSubtotal/TaxAmount は 0 が必要です（実測: "${taxAmtText}"）。`,
                  taxAmtNode ?? sub,
                );
              }
            } else {
              const exact = mulDec(taxableDec, pctDec); // scaled by exact.scale + 2 (for /100)
              const den = pow10(exact.scale + 2);
              const lowerInt = floorDivBigInt(exact.scaled, den);
              const upperInt = ceilDivBigInt(exact.scaled, den);
              const lowerDec: DecimalValue = { scaled: lowerInt, scale: 0 };
              const upperDec: DecimalValue = { scaled: upperInt, scale: 0 };
              const normLo = normalizeScale(lowerDec, taxAmtDec);
              const normHi = normalizeScale(upperDec, taxAmtDec);
              if (normLo.b < normLo.a || normHi.b > normHi.a) {
                addViolation(
                  'aligned-ibrp-051-jp',
                  `[aligned-ibrp-051-jp] 税額 (${taxAmtText}) が許容範囲 [${lowerInt.toString()}, ${upperInt.toString()}] の範囲外です。`,
                  taxAmtNode ?? sub,
                );
              }
            }
          }
        }
      }
    }
  }

  // --- PaymentMeans checks: aligned-ibrp-014/016/017/019/049 ---
  const paymentMeansList = children(root, 'PaymentMeans');
  checkedRuleCount += 5;
  for (const pm of paymentMeansList) {
    const code = nodeText(child(pm, 'PaymentMeansCode'));
    if (!code) {
      addViolation('aligned-ibrp-049', '[aligned-ibrp-049] PaymentMeansCode (IBT-081) は必須です。', pm);
    }
    if (code === '30' || code === '58') {
      const acct = child(pm, 'PayeeFinancialAccount');
      if (acct && !nodeText(child(acct, 'ID'))) {
        addViolation(
          'aligned-ibrp-016',
          '[aligned-ibrp-016] 振込 (30/58) の PayeeFinancialAccount/ID (IBT-084) は必須です。',
          acct,
        );
      }
    }
    const card = child(pm, 'CardAccount');
    if (card) {
      const pan = nodeText(child(card, 'PrimaryAccountNumberID')) ?? '';
      if (pan.length < 4 || pan.length > 6) {
        addViolation(
          'aligned-ibrp-017',
          `[aligned-ibrp-017] カード番号末尾 (IBT-087) は4〜6桁である必要があります（実測: ${pan.length}桁）。`,
          card,
        );
      }
    }
    if (code === '49' || code === '59') {
      const mandate = child(pm, 'PaymentMandate');
      if (!mandate || !nodeText(child(mandate, 'ID'))) {
        addViolation(
          'aligned-ibrp-019',
          '[aligned-ibrp-019] 口座振替 (49/59) では PaymentMandate/ID (IBT-089) が必須です。',
          pm,
        );
      }
    }
  }

  if (specVersion === '1.2.0') {
    const pmPaymentIds = paymentMeansList.flatMap((pm) => children(pm, 'PaymentID'));
    if (pmPaymentIds.length > 1) {
      addViolation(
        'aligned-ibrp-014',
        `[aligned-ibrp-014] JP PINT 1.2.0 では PaymentMeans/PaymentID (IBT-083) は最大1件です（検出: ${pmPaymentIds.length}件）。`,
        pmPaymentIds[1]!,
      );
    }
  } else {
    const distinctIds = new Set(
      descendants(root, 'PaymentID')
        .map((n) => nodeText(n) ?? '')
        .filter((v) => v.length > 0),
    );
    if (distinctIds.size > 1) {
      addViolation(
        'aligned-ibrp-014',
        `[aligned-ibrp-014] 異なる PaymentID (IBT-083) が複数指定されています（検出: ${distinctIds.size}種）。`,
      );
    }
  }

  // --- Core monetary balance equations: ibr-co-10, ibr-co-13, ibr-co-15 ---
  if (lmtNode) {
    checkedRuleCount += 3;
    const lineExtSum = invoiceLines.reduce<DecimalValue | null>((acc, line) => {
      const v = parseDecimal(nodeText(child(line, 'LineExtensionAmount')));
      if (v === null || acc === null) return null;
      return addDec(acc, v);
    }, { scaled: 0n, scale: 0 });

    const lmtLineExt = parseDecimal(nodeText(child(lmtNode, 'LineExtensionAmount')));
    if (lineExtSum !== null && lmtLineExt !== null && !eqDec(lmtLineExt, lineExtSum)) {
      addViolation(
        'ibr-co-10',
        `[ibr-co-10] LegalMonetaryTotal/LineExtensionAmount (${nodeText(child(lmtNode, 'LineExtensionAmount'))}) が明細合計と一致しません。`,
        child(lmtNode, 'LineExtensionAmount') ?? lmtNode,
      );
    }

    const allowanceTotal = parseDecimal(nodeText(child(lmtNode, 'AllowanceTotalAmount'))) ?? {
      scaled: 0n,
      scale: 0,
    };
    const chargeTotal = parseDecimal(nodeText(child(lmtNode, 'ChargeTotalAmount'))) ?? {
      scaled: 0n,
      scale: 0,
    };
    const taxExcl = parseDecimal(nodeText(child(lmtNode, 'TaxExclusiveAmount')));
    if (lmtLineExt !== null && taxExcl !== null) {
      const expectedTaxExcl = addDec(subDec(lmtLineExt, allowanceTotal), chargeTotal);
      if (!eqDec(taxExcl, expectedTaxExcl)) {
        addViolation(
          'ibr-co-13',
          `[ibr-co-13] LegalMonetaryTotal/TaxExclusiveAmount (${nodeText(child(lmtNode, 'TaxExclusiveAmount'))}) が LineExtensionAmount - Allowance + Charge と一致しません。`,
          child(lmtNode, 'TaxExclusiveAmount') ?? lmtNode,
        );
      }
    }

    const taxIncl = parseDecimal(nodeText(child(lmtNode, 'TaxInclusiveAmount')));
    const docTaxTotalNode =
      docCurrencyTaxTotals.length === 1
        ? child(docCurrencyTaxTotals[0]!, 'TaxAmount')
        : taxTotals.length === 1
          ? child(taxTotals[0]!, 'TaxAmount')
          : undefined;
    const docTaxAmt = parseDecimal(nodeText(docTaxTotalNode));
    if (taxExcl !== null && taxIncl !== null && docTaxAmt !== null) {
      const expectedTaxIncl = addDec(taxExcl, docTaxAmt);
      if (!eqDec(taxIncl, expectedTaxIncl)) {
        addViolation(
          'ibr-co-15',
          `[ibr-co-15] LegalMonetaryTotal/TaxInclusiveAmount (${nodeText(child(lmtNode, 'TaxInclusiveAmount'))}) が TaxExclusiveAmount + TaxAmount と一致しません。`,
          child(lmtNode, 'TaxInclusiveAmount') ?? lmtNode,
        );
      }
    }
  }

  const passed = violations.length === 0;
  return {
    profile: 'jp-pint-schematron',
    spec_version: specVersion,
    input_sha256: inputSha256,
    overall_status: passed ? 'PASS' : 'FAIL',
    exit_code: passed ? 0 : 1,
    checked_rule_count: checkedRuleCount,
    violation_count: violations.length,
    violations,
    unverified_scope: [...DEFAULT_UNVERIFIED_SCOPE],
    llm_calls: 0,
  };
}
