import type { FieldDiff, RuleCitation } from '../schemas/index.js';
import { requireRuleById, toRuleCitation } from '../rules/index.js';
import {
  evaluateSupplierTNumber,
  type IssuerEntityType,
} from './jp-t-number.js';

export {
  MAX_T_NUMBER_XML_BYTES,
  T_NUMBER_UNVERIFIED_SCOPE,
  T_NUMBER_UNVERIFIED_SCOPE_LIST,
  computeCorporateCheckDigit,
  diagnoseTNumberSyntaxIssues,
  evaluateSupplierTNumber,
  evaluateSupplierTNumberFromXml,
  extractSupplierTNumberFromXml,
  isValidCorporateNumberMod9,
  validateTNumber,
  type IssuerEntityType,
  type SupplierTNumberExtraction,
  type SupplierTNumberXmlErrorCode,
  type SupplierTNumberXmlExtractResult,
  type TNumberValidationOptions,
  type TNumberValidationResult,
  type TNumberValidationStatus,
} from './jp-t-number.js';

export type ProcurementDestination = 'GEPS' | 'GECS' | 'PRIVATE_COMPANY' | 'UNSPECIFIED';

export interface InvoiceObservedOutput {
  /** IBT-010 Buyer reference */
  ibt_010_buyer_reference: string | null;
  /** IBT-011 Project reference */
  ibt_011_project_reference: string | null;
  /** 出現回数（JP PINT 0..1制約チェック用） */
  ibt_010_count?: number;
  ibt_011_count?: number;
}

export interface InvoiceVerificationInput {
  case_id: string;
  label: string;
  /**
   * 発注者指定の独立入力（検査対象出力値から推定することを禁止）
   */
  buyer_designated_destination: ProcurementDestination;
  /** 発注側通知の履行番号（GEPS案件時のみ） */
  expected_fulfillment_number: string | null;
  /** GECS発行の請求書ID（GECS案件時のみ） */
  expected_gecs_invoice_id: string | null;
  /** 検査対象システムが実際に出力した値 */
  observed: InvoiceObservedOutput;
  /** 売り手登録番号（IBT-031、任意。既存の送信先判定挙動には影響しない） */
  supplier_t_number?: string | null;
  /** 発注者/呼び出し側指定の発行者種別（登録番号値からの推定禁止） */
  issuer_entity_type?: IssuerEntityType;
  data_as_of: string;
}

/**
 * 既存の InvoiceVerificationInput に含まれる任意項目（IBT-031 / issuer_entity_type）を
 * 非破壊でオフライン検証する補助評価関数。
 */
export function evaluateInvoiceSupplierTNumber(
  input: Pick<InvoiceVerificationInput, 'supplier_t_number' | 'issuer_entity_type'>,
): AdapterEvaluationResult {
  return evaluateSupplierTNumber(input.supplier_t_number, {
    issuer_entity_type: input.issuer_entity_type,
  });
}

export interface InvoiceRoundingInput {
  case_id: string;
  label: string;
  tax_rate_percent: 10 | 8;
  /** 製品設定で明示された端数処理方式 */
  configured_rounding_mode: 'round_half_up' | 'floor' | 'ceil' | 'unspecified';
  /** 税抜明細金額（円） */
  line_amounts_excl_tax: ReadonlyArray<number>;
  /** 検査対象システムが算出した税額（円） */
  observed_tax_amount_yen: number;
  data_as_of: string;
}

export interface AdapterEvaluationResult {
  status: 'PASS' | 'FAIL' | 'REVIEW' | 'ERROR' | 'NOT_APPLICABLE';
  rule_id: string;
  expected_summary: string;
  actual_summary: string;
  reason: string;
  diffs: FieldDiff[];
  citation: RuleCitation;
  unverified_scope: string[];
}

function applyRoundingScaled(
  scaledValue: number,
  mode: 'round_half_up' | 'floor' | 'ceil',
): number {
  if (mode === 'floor') {
    return Math.floor(scaledValue / 100);
  }
  if (mode === 'ceil') {
    return Math.floor((scaledValue + 99) / 100);
  }
  return Math.floor((scaledValue + 50) / 100);
}

/**
 * INV-01 政府調達デジタルインボイス送信先別検証アダプター
 *
 * 重要原則:
 * 期待する送信先は buyer_designated_destination（発注者指定の独立入力）からのみ取得する。
 * observed.ibt_010_buyer_reference の値から期待送信先を推定してはならない。
 */
export function evaluateInvoiceDestination(
  input: InvoiceVerificationInput,
): AdapterEvaluationResult {
  const pintRule = requireRuleById('JP-INV-01-PINT');
  const unverifiedScope = [
    '実際のGEPS / GECSへのネットワーク送信および受付結果',
    '送信製品側での自動補完・変換後の最終XMLペイロード',
    'JP PINT 1.2.0（必須適用2027-03-08予定）の追加ルール全件',
    '全件CSV・その他必須請求項目（金額・登録番号・口座等）の妥当性',
  ];

  // JP PINT 出現数チェック（0..1制約・非整数/負数・値との矛盾も拒否）
  const c010 = input.observed.ibt_010_count ?? (input.observed.ibt_010_buyer_reference !== null ? 1 : 0);
  const c011 = input.observed.ibt_011_count ?? (input.observed.ibt_011_project_reference !== null ? 1 : 0);
  const hasVal010 =
    input.observed.ibt_010_buyer_reference !== null && input.observed.ibt_010_buyer_reference !== '';
  const hasVal011 =
    input.observed.ibt_011_project_reference !== null && input.observed.ibt_011_project_reference !== '';
  const invalid010 = !Number.isInteger(c010) || c010 < 0 || c010 > 1 || (c010 === 0 && hasVal010);
  const invalid011 = !Number.isInteger(c011) || c011 < 0 || c011 > 1 || (c011 === 0 && hasVal011);

  if (invalid010 || invalid011) {
    const diffs: FieldDiff[] = [];
    if (invalid010) {
      diffs.push({
        field: 'IBT-010',
        label: '買い手参照 (Buyer reference) 出現数',
        expected: c010 === 0 && hasVal010 ? '出現数と値の整合（値ありなら1）' : '0 または 1',
        actual: c010 === 0 && hasVal010 ? `count=0, value="${input.observed.ibt_010_buyer_reference}"` : String(c010),
        reason:
          c010 === 0 && hasVal010
            ? 'IBT-010の出現数が0件と報告されていますが、値が存在しており矛盾しています。'
            : 'JP PINT 1.1.3 のカーディナリティ制約（0..1）に違反しています。',
        severity: 'critical',
      });
    }
    if (invalid011) {
      diffs.push({
        field: 'IBT-011',
        label: 'プロジェクト参照 (Project reference) 出現数',
        expected: c011 === 0 && hasVal011 ? '出現数と値の整合（値ありなら1）' : '0 または 1',
        actual: c011 === 0 && hasVal011 ? `count=0, value="${input.observed.ibt_011_project_reference}"` : String(c011),
        reason:
          c011 === 0 && hasVal011
            ? 'IBT-011の出現数が0件と報告されていますが、値が存在しており矛盾しています。'
            : 'JP PINT 1.1.3 のカーディナリティ制約（0..1）に違反しています。',
        severity: 'critical',
      });
    }
    return {
      status: 'FAIL',
      rule_id: pintRule.rule_id,
      expected_summary: 'IBT-010 / IBT-011 の出現数がそれぞれ 0..1 であること',
      actual_summary: `IBT-010=${c010}件, IBT-011=${c011}件`,
      reason: 'JP PINT 出現数制約違反を検出しました。',
      diffs,
      citation: toRuleCitation(pintRule),
      unverified_scope: unverifiedScope,
    };
  }

  // 独立入力が未指定 → 推測禁止、REVIEWを返す
  if (input.buyer_designated_destination === 'UNSPECIFIED') {
    return {
      status: 'REVIEW',
      rule_id: pintRule.rule_id,
      expected_summary: '発注者指定の提出経路（GEPS / GECS / 一般企業）の明示',
      actual_summary: `送信先未指定（出力 IBT-010=${input.observed.ibt_010_buyer_reference ?? '(空)'}, IBT-011=${input.observed.ibt_011_project_reference ?? '(空)'}）`,
      reason:
        '発注者が指定した提出経路が未確定のため、検査対象の出力値から期待値を推定せず判定を保留（REVIEW）しました。',
      diffs: [
        {
          field: 'buyer_designated_destination',
          label: '発注者指定の提出経路',
          expected: 'GEPS / GECS / PRIVATE_COMPANY のいずれか',
          actual: 'UNSPECIFIED',
          reason: '独立入力が欠落しているため政府固有ルール適用の要否を判定できません。',
          severity: 'warning',
        },
      ],
      citation: toRuleCitation(pintRule),
      unverified_scope: unverifiedScope,
    };
  }

  // 一般企業向け → 政府固有ルールを強制しない
  if (input.buyer_designated_destination === 'PRIVATE_COMPANY') {
    return {
      status: 'NOT_APPLICABLE',
      rule_id: pintRule.rule_id,
      expected_summary: '一般企業向け取引のため政府調達固有ルール（GEPS/GECS固定値）を強制しない',
      actual_summary: `IBT-010=${input.observed.ibt_010_buyer_reference ?? '(省略)'}, IBT-011=${input.observed.ibt_011_project_reference ?? '(省略)'}`,
      reason: '対象外（一般企業向け）。JP PINTの0..1制約のみ満たしており、GEPS/GECS固有ルールは適用しません。',
      diffs: [],
      citation: toRuleCitation(pintRule),
      unverified_scope: [
        ...unverifiedScope,
        '取引先固有の個別 EDI / 参照コード指定条件',
      ],
    };
  }

  // GECS 指定
  if (input.buyer_designated_destination === 'GECS') {
    const rule = requireRuleById('JP-INV-01-GECS');
    const expected010 = 'GECS';
    const expected011 = input.expected_gecs_invoice_id;
    const actual010 = input.observed.ibt_010_buyer_reference;
    const actual011 = input.observed.ibt_011_project_reference;

    const diffs: FieldDiff[] = [];
    if (actual010 !== expected010) {
      diffs.push({
        field: 'IBT-010',
        label: '買い手参照 (Buyer reference)',
        expected: expected010,
        actual: actual010,
        reason:
          actual010 === null || actual010 === ''
            ? 'GECS指定案件でIBT-010が未入力です。国交省マニュアル上、未入力時は到達せずエラーメールも送信できないと説明されています。'
            : actual010 === 'GEPS'
              ? '送信先は国土交通省電子契約システム（GECS）ですが、政府電子調達システム（GEPS）向けの値が設定されています。'
              : `GECS指定案件のIBT-010は半角大文字 "GECS" が必要ですが、"${actual010}" が設定されています。`,
        severity: 'critical',
      });
    }

    if (expected011 === null || expected011.trim() === '') {
      return {
        status: 'REVIEW',
        rule_id: rule.rule_id,
        expected_summary: `IBT-010="GECS", IBT-011=GECS請求書ID（未指定）`,
        actual_summary: `IBT-010=${actual010 ?? '(空)'}, IBT-011=${actual011 ?? '(空)'}`,
        reason: 'GECS発行の期待「請求書ID」が未入力のため、IBT-011の完全一致検証を保留（REVIEW）しました。',
        diffs: [
          ...diffs,
          {
            field: 'IBT-011',
            label: 'プロジェクト参照 (Project reference)',
            expected: 'GECS発行の請求書ID',
            actual: actual011,
            reason: '比較対象となる期待の請求書IDが指定されていません。',
            severity: 'warning',
          },
        ],
        citation: toRuleCitation(rule),
        unverified_scope: unverifiedScope,
      };
    }

    if (actual011 !== expected011) {
      diffs.push({
        field: 'IBT-011',
        label: 'プロジェクト参照 (Project reference)',
        expected: `${expected011}（請求書ID）`,
        actual: actual011,
        reason:
          actual011 === null || actual011 === ''
            ? 'GECS指定案件でIBT-011（請求書ID）が欠落しています。'
            : `GECS指定案件のIBT-011には「請求書ID（${expected011}）」が必要ですが、"${actual011}" が設定されています。`,
        severity: 'critical',
      });
    }

    if (diffs.length > 0) {
      return {
        status: 'FAIL',
        rule_id: rule.rule_id,
        expected_summary: `IBT-010="GECS", IBT-011="${expected011}"（請求書ID）`,
        actual_summary: `IBT-010=${actual010 === null ? '(空)' : `"${actual010}"`}, IBT-011=${actual011 === null ? '(空)' : `"${actual011}"`}`,
        reason: diffs.map((d) => d.reason).join(' / '),
        diffs,
        citation: toRuleCitation(rule),
        unverified_scope: unverifiedScope,
      };
    }

    return {
      status: 'PASS',
      rule_id: rule.rule_id,
      expected_summary: `IBT-010="GECS", IBT-011="${expected011}"（請求書ID）`,
      actual_summary: `IBT-010="${actual010}", IBT-011="${actual011}"`,
      reason: '発注者指定（GECS）に対し、IBT-010およびIBT-011の送信前フィールド値が一致しました。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  // GEPS 指定
  const rule = requireRuleById('JP-INV-01-GEPS');
  const expected010 = 'GEPS';
  const expected011 = input.expected_fulfillment_number;
  const actual010 = input.observed.ibt_010_buyer_reference;
  const actual011 = input.observed.ibt_011_project_reference;

  const diffs: FieldDiff[] = [];
  if (actual010 !== expected010) {
    diffs.push({
      field: 'IBT-010',
      label: '買い手参照 (Buyer reference)',
      expected: expected010,
      actual: actual010,
      reason:
        actual010 === null || actual010 === ''
          ? 'GEPS指定案件でIBT-010が未入力です。'
          : actual010 === 'GECS'
            ? '送信先は政府電子調達システム（GEPS）ですが、国土交通省電子契約システム（GECS）向けの値が設定されています。'
            : `GEPS指定案件のIBT-010は半角大文字 "GEPS" が必要ですが、"${actual010}" が設定されています。`,
      severity: 'critical',
    });
  }

  if (expected011 === null || expected011.trim() === '') {
    return {
      status: 'REVIEW',
      rule_id: rule.rule_id,
      expected_summary: `IBT-010="GEPS", IBT-011=履行番号（未指定）`,
      actual_summary: `IBT-010=${actual010 ?? '(空)'}, IBT-011=${actual011 ?? '(空)'}`,
      reason: 'GEPS検査結果通知等の期待「履行番号」が未入力のため、IBT-011の完全一致検証を保留（REVIEW）しました。',
      diffs: [
        ...diffs,
        {
          field: 'IBT-011',
          label: 'プロジェクト参照 (Project reference)',
          expected: 'GEPS履行番号',
          actual: actual011,
          reason: '比較対象となる期待の履行番号が指定されていません。',
          severity: 'warning',
        },
      ],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  if (actual011 !== expected011) {
    diffs.push({
      field: 'IBT-011',
      label: 'プロジェクト参照 (Project reference)',
      expected: `${expected011}（履行番号）`,
      actual: actual011,
      reason:
        actual011 === null || actual011 === ''
          ? 'GEPS指定案件でIBT-011（履行番号）が欠落しています。'
          : `GEPS指定案件のIBT-011には「履行番号（${expected011}）」が必要ですが、"${actual011}" が設定されています。`,
      severity: 'critical',
    });
  }

  if (diffs.length > 0) {
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: `IBT-010="GEPS", IBT-011="${expected011}"（履行番号）`,
      actual_summary: `IBT-010=${actual010 === null ? '(空)' : `"${actual010}"`}, IBT-011=${actual011 === null ? '(空)' : `"${actual011}"`}`,
      reason: diffs.map((d) => d.reason).join(' / '),
      diffs,
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  return {
    status: 'PASS',
    rule_id: rule.rule_id,
    expected_summary: `IBT-010="GEPS", IBT-011="${expected011}"（履行番号）`,
    actual_summary: `IBT-010="${actual010}", IBT-011="${actual011}"`,
    reason: '発注者指定（GEPS）に対し、IBT-010およびIBT-011の送信前フィールド値が一致しました。',
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}

/**
 * INV-02 適格請求書 税率別1回の端数処理検証（参考規則）
 */
export function evaluateInvoiceTaxRounding(input: InvoiceRoundingInput): AdapterEvaluationResult {
  const rule = requireRuleById('JP-INV-02-ROUNDING');
  const unverifiedScope = [
    '複数税率混在・値引き明細・返品返還時の経過措置',
    '2027年4月施行予定の臨時1%税率適用判定',
    'JP PINT ALIGNED-IBRP-051-JP 単独チェックとのXML結合検証',
  ];

  if (input.configured_rounding_mode === 'unspecified') {
    return {
      status: 'REVIEW',
      rule_id: rule.rule_id,
      expected_summary: '事業者が選択した端数処理方式（四捨五入・切捨て・切上げ）の明示',
      actual_summary: `端数処理方式未設定（算出税額=${input.observed_tax_amount_yen}円）`,
      reason: '法令上は3方式のいずれも許容されるため、製品設定が未指定のままでは合否を確定できません。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const hasInvalidAmount =
    input.line_amounts_excl_tax.some((n) => !Number.isFinite(n) || !Number.isInteger(n) || n < 0) ||
    !Number.isFinite(input.observed_tax_amount_yen) ||
    !Number.isInteger(input.observed_tax_amount_yen);
  if (hasInvalidAmount) {
    return {
      status: 'ERROR',
      rule_id: rule.rule_id,
      expected_summary: '非負整数円の明細金額および整数円の算出税額',
      actual_summary: `不正な金額入力（lines=${JSON.stringify(input.line_amounts_excl_tax)}, observed=${String(input.observed_tax_amount_yen)}）`,
      reason: '金額または税額が非負整数円ではないため検証不成立（ERROR）としました。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const subtotal = input.line_amounts_excl_tax.reduce((acc, n) => acc + n, 0);
  // 浮動小数誤差を避けるため整数演算 (amount * rate / 100)
  const mode = input.configured_rounding_mode;
  const expectedTax = applyRoundingScaled(subtotal * input.tax_rate_percent, mode);

  const lineLevelSum = input.line_amounts_excl_tax.reduce((acc, amount) => {
    return acc + applyRoundingScaled(amount * input.tax_rate_percent, mode);
  }, 0);

  if (input.observed_tax_amount_yen !== expectedTax) {
    const matchesLineLevel = input.observed_tax_amount_yen === lineLevelSum && lineLevelSum !== expectedTax;
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: `税率別合計 ${subtotal}円 × ${input.tax_rate_percent}%（${input.configured_rounding_mode}）= ${expectedTax}円`,
      actual_summary: `${input.observed_tax_amount_yen}円`,
      reason: matchesLineLevel
        ? `明細別端数処理（${lineLevelSum}円）になっており、税率ごと1回の端数処理（${expectedTax}円）と不一致です。`
        : `税率別合計に対する1回の端数処理結果（${expectedTax}円）と実測値（${input.observed_tax_amount_yen}円）が一致しません。`,
      diffs: [
        {
          field: 'tax_amount_yen',
          label: `税率${input.tax_rate_percent}% 消費税額`,
          expected: `${expectedTax}円`,
          actual: `${input.observed_tax_amount_yen}円`,
          reason: matchesLineLevel
            ? '明細行ごとに端数処理してから合算した値が返されています。'
            : '税率別合計からの計算結果と不一致です。',
          severity: 'critical',
        },
      ],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  return {
    status: 'PASS',
    rule_id: rule.rule_id,
    expected_summary: `税率別合計 ${subtotal}円 × ${input.tax_rate_percent}%（${input.configured_rounding_mode}）= ${expectedTax}円`,
    actual_summary: `${input.observed_tax_amount_yen}円`,
    reason: '税率別合計に対する1回の端数処理結果と一致しました。',
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}

export type JpPintSpecVersion = '1.1.3' | '1.2.0';

export interface InvoiceTaxLineInput {
  case_id: string;
  label: string;
  spec_version: JpPintSpecVersion;
  /** 税区分コード（例: 'S'=標準, 'AA'=軽減, 'O'=対象外, 'AAA'=臨時1%等） */
  tax_category_code: string;
  /** 明細の税率（%）。欠落テスト時は null */
  tax_rate_percent: number | null;
  data_as_of: string;
}

/**
 * INV-03: JP PINT 1.1.3 / 1.2.0 併走検証（ALIGNED-IBRP-050-JP 明細税率整合）
 */
export function evaluatePintLineTaxRule(input: InvoiceTaxLineInput): AdapterEvaluationResult {
  const rule = requireRuleById('JP-INV-03-PINT-120');
  const unverifiedScope = [
    'OpenPeppol 1.2.0 必須適用時（2027-03-08予定）の実運用トランザクション',
    '商用検証API側の 1.2.0 対応状況および他規則エラー全般',
  ];

  if (
    input.tax_rate_percent !== null &&
    (!Number.isFinite(input.tax_rate_percent) || input.tax_rate_percent < 0)
  ) {
    return {
      status: 'ERROR',
      rule_id: rule.rule_id,
      expected_summary: '非負の有限数値または null の明細税率',
      actual_summary: `不正な税率入力（tax_rate_percent=${String(input.tax_rate_percent)}）`,
      reason: '明細税率が非負の有限数値ではないため検証不成立（ERROR）としました。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const category = input.tax_category_code.trim().toUpperCase();
  if (category === 'O') {
    if (input.tax_rate_percent === null) {
      return {
        status: 'PASS',
        rule_id: rule.rule_id,
        expected_summary: '対象外区分 "O" は明細税率なし（null）を許容',
        actual_summary: `spec=${input.spec_version}, category="O", tax_rate=null`,
        reason: `JP PINT ${input.spec_version} において対象外区分 "O" の税率なしは正常です。`,
        diffs: [],
        citation: toRuleCitation(rule),
        unverified_scope: unverifiedScope,
      };
    }
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: '対象外区分 "O" は明細税率なし（null）',
      actual_summary: `spec=${input.spec_version}, category="O", tax_rate=${input.tax_rate_percent}%`,
      reason: '対象外区分 "O" の明細に税率が設定されています。',
      diffs: [
        {
          field: 'tax_rate_percent',
          label: '明細税率 (%)',
          expected: 'null（対象外区分 "O"）',
          actual: String(input.tax_rate_percent),
          reason: '対象外区分 "O" には税率を指定しない必要があります。',
          severity: 'critical',
        },
      ],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  if (input.tax_rate_percent === null) {
    if (input.spec_version === '1.2.0') {
      return {
        status: 'FAIL',
        rule_id: rule.rule_id,
        expected_summary: 'JP PINT 1.2.0 課税明細には税率の明示が必要（ALIGNED-IBRP-050-JP）',
        actual_summary: `spec="1.2.0", category="${category}", tax_rate=null`,
        reason:
          'JP PINT 1.2.0 の明細検査（ALIGNED-IBRP-050-JP）により、課税明細の税率欠落を検出しました。',
        diffs: [
          {
            field: 'tax_rate_percent',
            label: '明細税率 (%)',
            expected: '課税区分に対応する税率（数値）',
            actual: 'null',
            reason: 'ALIGNED-IBRP-050-JP 違反: 課税明細に税率が設定されていません。',
            severity: 'critical',
          },
        ],
        citation: toRuleCitation(rule),
        unverified_scope: unverifiedScope,
      };
    }

    return {
      status: 'REVIEW',
      rule_id: rule.rule_id,
      expected_summary: 'JP PINT 1.1.3 / 1.2.0 併走確認（旧版 1.1.3 の規則050不発に注意）',
      actual_summary: `spec="1.1.3", category="${category}", tax_rate=null`,
      reason:
        'JP PINT 1.1.3 では ALIGNED-IBRP-050-JP が対象要素に一致せず機能しないため、旧版単体で合格とせず 1.2.0 併走確認を要する保留（REVIEW）としました。',
      diffs: [
        {
          field: 'tax_rate_percent',
          label: '明細税率 (%)',
          expected: '1.2.0 併走での税率欠落確認',
          actual: 'null',
          reason: '旧版 1.1.3 規則050不発のため、他規則エラーは別記の上で 1.2.0 検証を推奨します。',
          severity: 'warning',
        },
      ],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  return {
    status: 'PASS',
    rule_id: rule.rule_id,
    expected_summary: '課税明細に有効な明細税率が設定されていること',
    actual_summary: `spec=${input.spec_version}, category="${category}", tax_rate=${input.tax_rate_percent}%`,
    reason: `JP PINT ${input.spec_version} において課税明細の税率設定が確認されました。`,
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}

export interface TemporaryTaxRateInput {
  case_id: string;
  transaction_type: 'sale' | 'return';
  /** 対象取引日（返品時は返品日） */
  transaction_date: string;
  /** 返品時の原取引日（新規販売時は null） */
  original_sale_date: string | null;
  /** 対象飲食料品該当フラグ */
  is_eligible_food_beverage: boolean;
  /** 経過措置・認識基準・返品処理基準が確認済みか */
  transitional_policy_confirmed: boolean;
  observed_tax_rate_percent: 1 | 8 | 10;
}

/**
 * JP-INV-04: 2027-04-01〜2029-03-31 対象飲食料品 臨時1%税率および返品原取引日分離検証
 */
export function evaluateTemporaryTaxRate(input: TemporaryTaxRateInput): AdapterEvaluationResult {
  const rule = requireRuleById('JP-INV-04-TEMP-1PCT');
  const unverifiedScope = [
    '個別企業の経過措置適用可否および税務判断（本検証は適法性保証を行わない）',
    '引渡し認識基準・継続適用している返品処理基準の妥当性そのもの',
  ];

  if (!input.is_eligible_food_beverage) {
    return {
      status: 'NOT_APPLICABLE',
      rule_id: rule.rule_id,
      expected_summary: '対象飲食料品のみが臨時1%税率検証の対象',
      actual_summary: `対象外品目（observed=${input.observed_tax_rate_percent}%）`,
      reason: '対象飲食料品に該当しないため対象外（NOT_APPLICABLE）です。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  if (!input.transitional_policy_confirmed) {
    return {
      status: 'REVIEW',
      rule_id: rule.rule_id,
      expected_summary: '経過措置・引渡し認識基準・返品処理基準の確認済み前提',
      actual_summary: `方針未確認（type=${input.transaction_type}, date=${input.transaction_date}, observed=${input.observed_tax_rate_percent}%）`,
      reason:
        '経過措置・引渡し認識基準・継続適用する返品処理基準が未確認のため、適用税率を断定せず保留（REVIEW）としました。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  if (
    input.transaction_type === 'return' &&
    (!input.original_sale_date || input.original_sale_date.trim() === '')
  ) {
    return {
      status: 'REVIEW',
      rule_id: rule.rule_id,
      expected_summary: '返品時の原取引日（original_sale_date）の明示',
      actual_summary: `原取引日未指定（return_date=${input.transaction_date}, observed=${input.observed_tax_rate_percent}%）`,
      reason:
        '返品（対価の返還等）の原取引日が未指定のため、適用税率（1% / 8%）を断定せず保留（REVIEW）としました。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const effectiveDate =
    input.transaction_type === 'return'
      ? input.original_sale_date!.trim()
      : input.transaction_date.trim();
  const isTemp1PctPeriod = effectiveDate >= '2027-04-01' && effectiveDate <= '2029-03-31';
  const expectedRate: 1 | 8 = isTemp1PctPeriod ? 1 : 8;

  if (input.observed_tax_rate_percent !== expectedRate) {
    const basisNote =
      input.transaction_type === 'return'
        ? `返品は原取引日（${effectiveDate}）を基準に原則 ${expectedRate}% を適用します（返品日 ${input.transaction_date} ではない）。`
        : `取引日（${effectiveDate}）は臨時1%期間${isTemp1PctPeriod ? '内' : '外'}のため原則 ${expectedRate}% を適用します。`;
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: `適用税率 ${expectedRate}%（基準日 ${effectiveDate} / ${input.transaction_type}）`,
      actual_summary: `${input.observed_tax_rate_percent}%`,
      reason: `${basisNote} 実測税率 ${input.observed_tax_rate_percent}% と不一致です。`,
      diffs: [
        {
          field: 'tax_rate_percent',
          label: '適用税率 (%)',
          expected: `${expectedRate}%`,
          actual: `${input.observed_tax_rate_percent}%`,
          reason: basisNote,
          severity: 'critical',
        },
      ],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  return {
    status: 'PASS',
    rule_id: rule.rule_id,
    expected_summary: `適用税率 ${expectedRate}%（基準日 ${effectiveDate} / ${input.transaction_type}）`,
    actual_summary: `${input.observed_tax_rate_percent}%`,
    reason:
      input.transaction_type === 'return'
        ? `返品の原取引日（${effectiveDate}）基準の原則税率 ${expectedRate}% と一致しました。`
        : `取引日（${effectiveDate}）基準の原則税率 ${expectedRate}% と一致しました。`,
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}
