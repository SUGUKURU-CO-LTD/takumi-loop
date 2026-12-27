/**
 * Zero-dependency, offline Japanese Qualified Invoice Issuer Registration Number
 * (T-number / 適格請求書発行事業者登録番号 / IBT-031) deterministic validator &
 * XXE-safe UBL 2.1 XML extractor.
 *
 * Legal & specification basis:
 * - Corporate Number check digit (Mod-9): マイナンバー法施行令第35条
 *   (12-digit base number, from right n=1..12: Q_n = 1 if odd else 2;
 *    C = 9 - ((sum P_n * Q_n) mod 9), always in 1..9).
 * - Public spec: 国税庁 適格請求書発行事業者登録番号仕様（"T" + 13 half-width digits）。
 *   ※個人事業者・人格のない社団等に新規採番される13桁番号については、
 *     法人番号 Mod-9 の成立が公的仕様で保証されていないため、独立入力
 *     `issuer_entity_type` が `'corporation'` の場合のみ Mod-9 不一致を `FAIL` とし、
 *     `'unspecified'` / `'individual_or_association'` では `REVIEW` を返す。
 *
 * Security & correctness invariants:
 * - Zero external dependencies; zero network access.
 * - Never infers `issuer_entity_type` from the T-number itself.
 * - Rejects DOCTYPE / ENTITY declarations (XXE / Billion Laughs) fail-closed.
 * - Extracts `IBT-031` strictly from `<cac:AccountingSupplierParty>` ->
 *   `<cac:PartyTaxScheme>` -> `<cbc:CompanyID>`, ignoring
 *   `<cac:AccountingCustomerParty>` and `<cac:PartyLegalEntity>`.
 * - Uses existing approved rule `JP-INV-01-PINT` as citation while `core/rules/registry.ts`
 *   remains frozen; see ADR-0007 for the `JP-INV-05-T-NUMBER` promotion draft.
 */
import type { FieldDiff } from '../schemas/index.js';
import { requireRuleById, toRuleCitation } from '../rules/index.js';
import type { AdapterEvaluationResult } from './jp-invoice.js';

export const MAX_T_NUMBER_XML_BYTES = 1024 * 1024;

export const T_NUMBER_UNVERIFIED_SCOPE =
  'オフライン構文・検査数字整合のみ確認。国税庁公表データ上の実際の登録有無・取引日時点の有効性は未検証';

export const T_NUMBER_UNVERIFIED_SCOPE_LIST: ReadonlyArray<string> = [
  T_NUMBER_UNVERIFIED_SCOPE,
  '次期昇格候補ルール JP-INV-05-T-NUMBER の確定まで、引用メタデータには既存ルール JP-INV-01-PINT を暫定使用（ADR-0007 参照）',
];

/**
 * 呼び出し側／発注者側から与えられる独立入力の発行者種別。
 * 登録番号の値そのものから事業者種別を推定してはならない。
 */
export type IssuerEntityType = 'corporation' | 'individual_or_association' | 'unspecified';

export type TNumberValidationStatus = 'PASS' | 'FAIL' | 'REVIEW';

export interface TNumberValidationOptions {
  /** 独立入力の発行者種別（既定: `'unspecified'`） */
  issuer_entity_type?: IssuerEntityType;
}

export interface TNumberValidationResult {
  status: TNumberValidationStatus;
  input: string | null;
  issuer_entity_type: IssuerEntityType;
  syntax_valid: boolean;
  mod9_valid: boolean | null;
  actual_check_digit: number | null;
  expected_check_digit: number | null;
  syntax_issues: string[];
  reason: string;
  unverified_scope: string[];
}

export interface SupplierTNumberExtraction {
  found: boolean;
  /** Pretty-print の改行インデントのみ除去した値（全角空白・行内前後空白は保持） */
  value: string | null;
  /** XML 要素内のデコード済み生テキスト */
  raw_value: string | null;
  /** 抽出候補件数（VAT 指定があれば VAT 優先でカウント） */
  count: number;
  values: string[];
  tax_scheme_id: string | null;
  has_supplier_party: boolean;
}

export type SupplierTNumberXmlErrorCode =
  | 'XML_EMPTY'
  | 'XML_TOO_LARGE'
  | 'XML_XXE_FORBIDDEN'
  | 'XML_MALFORMED';

export type SupplierTNumberXmlExtractResult =
  | { ok: true; data: SupplierTNumberExtraction }
  | { ok: false; error_code: SupplierTNumberXmlErrorCode; message: string };

const T_NUMBER_FORMAT_RE = /^T\d{13}$/;
const BASE_12_DIGITS_RE = /^\d{12}$/;
const DIGITS_13_RE = /^\d{13}$/;
const ALL_ZERO_13 = '0000000000000';

const KEY_CONTAINERS = new Set([
  'Invoice',
  'AccountingSupplierParty',
  'AccountingCustomerParty',
  'Party',
  'PartyTaxScheme',
  'PartyLegalEntity',
  'TaxScheme',
]);

/**
 * マイナンバー法施行令第35条の算式により、法人番号（12桁基礎番号）から
 * 検査用数字（1〜9）を決定論的に算出する。
 *
 * 12桁基礎番号の右端から数えた第 n 桁 P_n に対し:
 *   Q_n = 1 (n が奇数), Q_n = 2 (n が偶数)
 *   C = 9 - ((Σ P_n * Q_n) mod 9)
 */
export function computeCorporateCheckDigit(base12Digits: string): number {
  if (!BASE_12_DIGITS_RE.test(base12Digits)) {
    throw new RangeError(
      `法人番号の基礎番号は半角数字12桁である必要があります（入力: "${base12Digits}"）`,
    );
  }
  let sum = 0;
  for (let n = 1; n <= 12; n++) {
    const ch = base12Digits.charCodeAt(12 - n);
    const p = ch - 48; // '0' === 48
    const q = n % 2 === 1 ? 1 : 2;
    sum += p * q;
  }
  return 9 - (sum % 9);
}

/**
 * 13桁半角数字が法人番号 Mod-9 検査用数字（1〜9）に整合するか判定する。
 * 全桁0や13桁以外の文字列は false を返す。
 */
export function isValidCorporateNumberMod9(digits13: string): boolean {
  if (!DIGITS_13_RE.test(digits13)) return false;
  if (digits13 === ALL_ZERO_13) return false;
  const actualCheckDigit = digits13.charCodeAt(0) - 48;
  const expectedCheckDigit = computeCorporateCheckDigit(digits13.slice(1));
  return actualCheckDigit === expectedCheckDigit;
}

/**
 * 登録番号文字列の構文不正要因を日本語で列挙する。
 * 入力の正規化（全角→半角、トリム、ハイフン除去等）は一切行わない。
 */
export function diagnoseTNumberSyntaxIssues(raw: string): string[] {
  const issues: string[] = [];

  if (raw.length === 0) {
    issues.push('登録番号が空文字です');
    return issues;
  }

  if (/[Ｔｔ]/.test(raw)) {
    issues.push('全角の「Ｔ」が含まれています（半角大文字 "T" が必要）');
  }
  if (/[０-９]/.test(raw)) {
    issues.push('全角数字（０〜９）が含まれています（半角数字 0〜9 が必要）');
  }
  if (/\u3000/.test(raw)) {
    issues.push('全角空白が含まれています（空白を含めず入力してください）');
  }
  if (/[ \t\r\n]/.test(raw)) {
    issues.push('半角空白・タブ・改行が含まれています（空白を含めず入力してください）');
  }
  if (/[-‐‑‒–—―−ー]/.test(raw)) {
    issues.push('ハイフン・ダッシュ・長音記号が含まれています（記号なしで13桁連続が必要です）');
  }

  if (raw.startsWith('t')) {
    issues.push('先頭プレフィックスが小文字 "t" です（半角大文字 "T" が必要）');
  } else if (!raw.startsWith('T') && !raw.startsWith('Ｔ')) {
    issues.push('先頭プレフィックス "T" が欠落しています');
  }

  if (raw.length > 0 && !T_NUMBER_FORMAT_RE.test(raw)) {
    // プレフィックス・全角・空白・ハイフン以外の不正文字チェック
    const cleanedKnown = raw.replace(/[TtＴｔ0-9０-９ \t\r\n\u3000\-‐‑‒–—―−ー]/g, '');
    if (cleanedKnown.length > 0) {
      issues.push(`使用できない文字（"${cleanedKnown}"）が含まれています`);
    }

    const bodyForLength = raw.startsWith('T') || raw.startsWith('t') || raw.startsWith('Ｔ') || raw.startsWith('ｔ')
      ? raw.slice(1)
      : raw;
    const digitMatches = bodyForLength.match(/[0-9０-９]/g) ?? [];
    if (digitMatches.length !== 13) {
      issues.push(
        `数字の桁数が13桁ではありません（検出: ${digitMatches.length}桁、全体長: ${raw.length}文字）`,
      );
    }
  }

  if (raw === `T${ALL_ZERO_13}` || raw === ALL_ZERO_13) {
    issues.push('全桁0（T0000000000000）は無効な登録番号です');
  }

  return issues;
}

/**
 * 登録番号（T番号）のオフライン4状態検証（構造化結果）。
 *
 * 判定規約:
 * 1. `^T\d{13}$` 不一致または全桁0 -> `FAIL`
 * 2. `^T\d{13}$` 一致かつ Mod-9 整合 -> `PASS`（実登録有無は未検証）
 * 3. `^T\d{13}$` 一致かつ Mod-9 不一致（先頭 `0` 含む）:
 *    - `issuer_entity_type === 'corporation'` -> `FAIL`
 *    - `'unspecified'` / `'individual_or_association'` -> `REVIEW`
 */
export function validateTNumber(
  tNumber: string | null | undefined,
  options: TNumberValidationOptions = {},
): TNumberValidationResult {
  const entityType: IssuerEntityType = options.issuer_entity_type ?? 'unspecified';
  const unverifiedScope = [...T_NUMBER_UNVERIFIED_SCOPE_LIST];

  if (tNumber === null || tNumber === undefined) {
    return {
      status: 'FAIL',
      input: tNumber ?? null,
      issuer_entity_type: entityType,
      syntax_valid: false,
      mod9_valid: null,
      actual_check_digit: null,
      expected_check_digit: null,
      syntax_issues: ['登録番号が未入力（null / undefined）です'],
      reason: '登録番号（IBT-031）が未入力のため構文検証に失敗しました。半角大文字 "T" と半角数字13桁が必要です。',
      unverified_scope: unverifiedScope,
    };
  }

  if (tNumber === `T${ALL_ZERO_13}`) {
    return {
      status: 'FAIL',
      input: tNumber,
      issuer_entity_type: entityType,
      syntax_valid: false,
      mod9_valid: false,
      actual_check_digit: 0,
      expected_check_digit: null,
      syntax_issues: ['全桁0（T0000000000000）は無効な登録番号です'],
      reason: '登録番号が全桁0（T0000000000000）のため無効（FAIL）と判定しました。',
      unverified_scope: unverifiedScope,
    };
  }

  if (!T_NUMBER_FORMAT_RE.test(tNumber)) {
    const issues = diagnoseTNumberSyntaxIssues(tNumber);
    const issueSummary =
      issues.length > 0 ? issues.join(' / ') : '半角大文字 "T" + 半角数字13桁の形式ではありません';
    return {
      status: 'FAIL',
      input: tNumber,
      issuer_entity_type: entityType,
      syntax_valid: false,
      mod9_valid: null,
      actual_check_digit: null,
      expected_check_digit: null,
      syntax_issues: issues,
      reason: `登録番号 "${tNumber}" は構文不正（FAIL）です: ${issueSummary}。`,
      unverified_scope: unverifiedScope,
    };
  }

  const digits13 = tNumber.slice(1);
  const actualCheckDigit = digits13.charCodeAt(0) - 48;
  const expectedCheckDigit = computeCorporateCheckDigit(digits13.slice(1));
  const mod9Valid = actualCheckDigit === expectedCheckDigit;

  if (mod9Valid) {
    return {
      status: 'PASS',
      input: tNumber,
      issuer_entity_type: entityType,
      syntax_valid: true,
      mod9_valid: true,
      actual_check_digit: actualCheckDigit,
      expected_check_digit: expectedCheckDigit,
      syntax_issues: [],
      reason:
        `登録番号 "${tNumber}" は構文（^T\\d{13}$）および法人番号 Mod-9 検査用数字（先頭=${actualCheckDigit}）と整合しました。` +
        'ただしオフライン検証のため、国税庁公表データ上の実登録有無・取引日時点の有効性は未検証です。',
      unverified_scope: unverifiedScope,
    };
  }

  const leadingZeroNote =
    actualCheckDigit === 0
      ? '法人番号の検査用数字は 1〜9 のため、先頭桁 0 は法人番号 Mod-9 に一致しません。'
      : `法人番号 Mod-9 の期待検査用数字は ${expectedCheckDigit} ですが、先頭桁は ${actualCheckDigit} です。`;

  if (entityType === 'corporation') {
    return {
      status: 'FAIL',
      input: tNumber,
      issuer_entity_type: entityType,
      syntax_valid: true,
      mod9_valid: false,
      actual_check_digit: actualCheckDigit,
      expected_check_digit: expectedCheckDigit,
      syntax_issues: [],
      reason:
        `発行者種別が法人（corporation）として独立指定されていますが、登録番号 "${tNumber}" の検査用数字が法人番号 Mod-9 算式と一致しません（転記・入力誤りの可能性）。` +
        leadingZeroNote,
      unverified_scope: unverifiedScope,
    };
  }

  const entityLabel =
    entityType === 'individual_or_association'
      ? '個人事業者・人格のない社団等（individual_or_association）'
      : '種別未指定（unspecified）';

  return {
    status: 'REVIEW',
    input: tNumber,
    issuer_entity_type: entityType,
    syntax_valid: true,
    mod9_valid: false,
    actual_check_digit: actualCheckDigit,
    expected_check_digit: expectedCheckDigit,
    syntax_issues: [],
    reason:
      `登録番号 "${tNumber}" は構文（^T\\d{13}$）を満たしますが、法人番号 Mod-9 と一致しません。${leadingZeroNote}` +
      `発行者種別が ${entityLabel} のため、個人事業者・人格のない社団等に国税庁が新規採番する13桁登録番号（法人番号 Mod-9 の成立が公的仕様で保証されない番号）の誤排除を防ぐ目的で FAIL と断定せず REVIEW としました。国税庁適格請求書発行事業者公表サイト／Web-API で実在性・有効性を照合してください。`,
    unverified_scope: unverifiedScope,
  };
}

/**
 * AdapterEvaluationResult 形式で登録番号（IBT-031）を評価する。
 * `core/rules/registry.ts`（保護対象）を変更せず、既存ルール `JP-INV-01-PINT` を citation に使用する。
 */
export function evaluateSupplierTNumber(
  tNumber: string | null | undefined,
  options: TNumberValidationOptions = {},
): AdapterEvaluationResult {
  const pintRule = requireRuleById('JP-INV-01-PINT');
  const validated = validateTNumber(tNumber, options);
  const actualSummary =
    validated.input === null ? '(空)' : `"${validated.input}"（issuer_entity_type=${validated.issuer_entity_type}）`;

  if (validated.status === 'PASS') {
    return {
      status: 'PASS',
      rule_id: pintRule.rule_id,
      expected_summary: 'IBT-031 が ^T\\d{13}$ かつ法人番号 Mod-9（検査用数字1〜9）に整合すること',
      actual_summary: actualSummary,
      reason: validated.reason,
      diffs: [],
      citation: toRuleCitation(pintRule),
      unverified_scope: validated.unverified_scope,
    };
  }

  const diffs: FieldDiff[] = [
    {
      field: 'IBT-031',
      label: '売り手登録番号 (Seller tax identifier / T番号)',
      expected:
        validated.status === 'REVIEW'
          ? '国税庁公表データとの照合（個人事業者・人格のない社団等は Mod-9 非保証）'
          : validated.syntax_valid && validated.expected_check_digit !== null
            ? `法人番号 Mod-9 検査用数字=${validated.expected_check_digit}（半角大文字 "T" + 半角数字13桁）`
            : '半角大文字 "T" + 半角数字13桁（^T\\d{13}$、全桁0不可）',
      actual: validated.input,
      reason: validated.reason,
      severity: validated.status === 'FAIL' ? 'critical' : 'warning',
    },
  ];

  return {
    status: validated.status,
    rule_id: pintRule.rule_id,
    expected_summary:
      validated.status === 'REVIEW'
        ? '国税庁公表データ照合または発行者種別（issuer_entity_type）の独立指定'
        : 'IBT-031 が ^T\\d{13}$ かつ（法人指定時）法人番号 Mod-9 に整合すること',
    actual_summary: actualSummary,
    reason: validated.reason,
    diffs,
    citation: toRuleCitation(pintRule),
    unverified_scope: validated.unverified_scope,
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

/**
 * 整形済みマルチライン XML の改行インデントのみ除去し、
 * 行内の半角空白や全角空白（\u3000）は誤入力として検出できるよう保持する。
 */
function stripPrettyPrintNewlinesOnly(decoded: string): string {
  return decoded.replace(/^\r?\n[ \t]*/, '').replace(/\r?\n[ \t]*$/, '');
}

/**
 * UBL 2.1 XML から売り手（`<cac:AccountingSupplierParty>` 配下の
 * `<cac:PartyTaxScheme><cbc:CompanyID>`、`IBT-031`）のみを安全に抽出する。
 *
 * - `<!DOCTYPE` / `<!ENTITY` を含む XML は fail-closed で拒否（XXE 防止）。
 * - `<cac:AccountingCustomerParty>` や `<cac:PartyLegalEntity>` の `CompanyID` は絶対に取得しない。
 */
export function extractSupplierTNumberFromXml(xmlRaw: string): SupplierTNumberXmlExtractResult {
  const byteLength = Buffer.byteLength(xmlRaw, 'utf8');
  if (byteLength > MAX_T_NUMBER_XML_BYTES) {
    return {
      ok: false,
      error_code: 'XML_TOO_LARGE',
      message: `XML 入力サイズ（${byteLength} bytes）が上限（${MAX_T_NUMBER_XML_BYTES} bytes）を超えています。`,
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

  // コメント除去前に XXE / DTD / ENTITY を fail-closed で拒否
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(withoutBom)) {
    return {
      ok: false,
      error_code: 'XML_XXE_FORBIDDEN',
      message: 'セキュリティ上の理由により DOCTYPE / ENTITY 宣言を含む XML は拒否されました（XXE 防止）。',
    };
  }

  const cleaned = withoutBom
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .trim();

  const invoiceBlocks = extractAllBlocks(cleaned, 'Invoice');
  if (invoiceBlocks.length === 0) {
    return {
      ok: false,
      error_code: 'XML_MALFORMED',
      message: 'ルート要素 <Invoice> が見つからないか、閉じタグが不正です。',
    };
  }

  if (!hasBalancedKeyTags(cleaned)) {
    return {
      ok: false,
      error_code: 'XML_MALFORMED',
      message: 'XML 構造の閉じタグが不整合です（主要コンテナ要素の不均衡）。',
    };
  }

  const invoiceBody = invoiceBlocks[0] ?? '';
  const supplierBlocks = extractAllBlocks(invoiceBody, 'AccountingSupplierParty');
  if (supplierBlocks.length === 0) {
    return {
      ok: true,
      data: {
        found: false,
        value: null,
        raw_value: null,
        count: 0,
        values: [],
        tax_scheme_id: null,
        has_supplier_party: false,
      },
    };
  }

  interface Candidate {
    value: string;
    rawValue: string;
    schemeId: string | null;
  }

  const candidates: Candidate[] = [];
  for (const supplierBlock of supplierBlocks) {
    // PartyTaxScheme のみを対象にし、PartyLegalEntity の CompanyID は絶対に参照しない
    const taxSchemeBlocks = extractAllBlocks(supplierBlock, 'PartyTaxScheme');
    for (const partyTaxScheme of taxSchemeBlocks) {
      const companyIdBlocks = extractAllBlocks(partyTaxScheme, 'CompanyID');
      if (companyIdBlocks.length === 0) continue;
      const taxSchemeInner = extractAllBlocks(partyTaxScheme, 'TaxScheme')[0];
      const schemeIdRaw = taxSchemeInner ? extractAllBlocks(taxSchemeInner, 'ID')[0] : undefined;
      const schemeId = schemeIdRaw !== undefined ? decodeXmlEntities(schemeIdRaw).trim() : null;
      for (const cidBlock of companyIdBlocks) {
        const rawDecoded = decodeXmlEntities(cidBlock);
        const value = stripPrettyPrintNewlinesOnly(rawDecoded);
        candidates.push({ value, rawValue: rawDecoded, schemeId });
      }
    }
  }

  if (candidates.length === 0) {
    return {
      ok: true,
      data: {
        found: false,
        value: null,
        raw_value: null,
        count: 0,
        values: [],
        tax_scheme_id: null,
        has_supplier_party: true,
      },
    };
  }

  const vatCandidates = candidates.filter((c) => c.schemeId?.toUpperCase() === 'VAT');
  const selected = vatCandidates.length > 0 ? vatCandidates : candidates;
  const primary = selected[0]!;

  return {
    ok: true,
    data: {
      found: true,
      value: primary.value,
      raw_value: primary.rawValue,
      count: selected.length,
      values: selected.map((c) => c.value),
      tax_scheme_id: primary.schemeId,
      has_supplier_party: true,
    },
  };
}

/**
 * UBL 2.1 XML から売り手登録番号（IBT-031）を抽出し、そのまま4状態検証を実行する。
 */
export function evaluateSupplierTNumberFromXml(
  xmlRaw: string,
  options: TNumberValidationOptions = {},
): AdapterEvaluationResult {
  const pintRule = requireRuleById('JP-INV-01-PINT');
  const extracted = extractSupplierTNumberFromXml(xmlRaw);

  if (!extracted.ok) {
    return {
      status: 'ERROR',
      rule_id: pintRule.rule_id,
      expected_summary: '安全に解析可能な UBL 2.1 Invoice XML（DOCTYPE/ENTITY 禁止）',
      actual_summary: `XML解析エラー（${extracted.error_code}）`,
      reason: extracted.message,
      diffs: [],
      citation: toRuleCitation(pintRule),
      unverified_scope: [...T_NUMBER_UNVERIFIED_SCOPE_LIST],
    };
  }

  if (!extracted.data.found) {
    const detail = extracted.data.has_supplier_party
      ? '<cac:AccountingSupplierParty> 配下の <cac:PartyTaxScheme><cbc:CompanyID>（IBT-031）が見つかりませんでした。'
      : '<cac:AccountingSupplierParty> 要素が見つからなかったため、売り手登録番号（IBT-031）を抽出できませんでした。';
    return {
      status: 'REVIEW',
      rule_id: pintRule.rule_id,
      expected_summary: '適格請求書の場合は IBT-031（売り手登録番号）の記載確認',
      actual_summary: 'IBT-031 未検出',
      reason: `${detail} 免税事業者・区分記載請求書等でない場合は登録番号の記載有無を確認してください。`,
      diffs: [
        {
          field: 'IBT-031',
          label: '売り手登録番号 (Seller tax identifier / T番号)',
          expected: '適格請求書の場合は半角大文字 "T" + 半角数字13桁',
          actual: null,
          reason: detail,
          severity: 'warning',
        },
      ],
      citation: toRuleCitation(pintRule),
      unverified_scope: [...T_NUMBER_UNVERIFIED_SCOPE_LIST],
    };
  }

  if (extracted.data.count > 1) {
    return {
      status: 'FAIL',
      rule_id: pintRule.rule_id,
      expected_summary: '売り手 <cac:PartyTaxScheme><cbc:CompanyID>（IBT-031）の出現数が 1 件であること',
      actual_summary: `IBT-031=${extracted.data.count}件（${extracted.data.values.join(', ')}）`,
      reason: '売り手登録番号（IBT-031）が重複して出力されています（カーディナリティ 0..1 違反）。',
      diffs: [
        {
          field: 'IBT-031',
          label: '売り手登録番号 (Seller tax identifier / T番号)',
          expected: '1件',
          actual: `${extracted.data.count}件`,
          reason: `売り手 PartyTaxScheme/CompanyID が複数出現しています: ${extracted.data.values.join(', ')}`,
          severity: 'critical',
        },
      ],
      citation: toRuleCitation(pintRule),
      unverified_scope: [...T_NUMBER_UNVERIFIED_SCOPE_LIST],
    };
  }

  return evaluateSupplierTNumber(extracted.data.value, options);
}
