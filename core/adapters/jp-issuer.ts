import type { FieldDiff } from '../schemas/index.js';
import { requireRuleById, toRuleCitation } from '../rules/index.js';
import type { AdapterEvaluationResult } from './jp-invoice.js';

export interface IssuerPeriod {
  registration_date: string;
  cancellation_date: string | null;
  expiration_date: string | null;
}

export interface ObservedLookupIssuerOutput {
  kind: 'ok' | 'error';
  error_code?: 'INVALID_INPUT' | 'DATA_UNAVAILABLE' | 'INTERNAL_ERROR';
  error_message?: string;
  registration_number?: string;
  status?: 'registered' | 'cancelled' | 'expired' | 'not_found';
  business_type?: 'corporation' | 'individual' | 'other' | 'unknown';
  country?: 'domestic' | 'specified_foreign' | 'other_foreign' | null;
  registration_date?: string | null;
  cancellation_date?: string | null;
  expiration_date?: string | null;
  periods?: IssuerPeriod[];
  corporate_name?: string | null;
  location?: string | null;
  was_registered_on_reference_date?: boolean | null;
  data_as_of?: string;
  summary_text?: string;
  warnings?: string[];
}

export interface ObservedVerifyCounterpartyInvoice {
  lookup_source: 'explicit' | 'derived_from_corporate_number' | 'unavailable_in_web_api' | 'not_performed';
  status: 'registered' | 'cancelled' | 'expired' | 'not_found' | 'unavailable';
  was_registered_on_reference_date: boolean | null;
  periods: IssuerPeriod[];
  corporate_name: string | null;
  location: string | null;
  country: 'domestic' | 'specified_foreign' | 'other_foreign' | null;
  overall_status?: 'verified' | 'attention_required' | 'discrepancy_detected' | 'ambiguous' | 'not_found';
  data_as_of?: string | null;
  reference_date_after_data_as_of?: boolean;
}

export interface IssuerHistoryInput {
  registration_number: string;
  reference_date?: string;
  data_as_of: string;
  /** 国税庁全件CSVに将来失効日が収録されるかの供給条件確認済みフラグ */
  nta_zenken_future_date_confirmed: boolean;
  /** 将来登録予定日（registrationDate > data_as_of）に対する契約方針 */
  future_registration_policy?: 'undecided' | 'strict_as_of' | 'warn_compatible';
  /** 合成・実測の入力履歴（登録期間期待値計算用） */
  source_rows: ReadonlyArray<{
    sequence_number: number;
    process: string;
    kind: string;
    registration_date: string | null;
    update_date?: string | null;
    cancel_date: string | null;
    expire_date: string | null;
    latest: '0' | '1';
  }>;
  /** データソース障害シミュレーションか */
  expect_data_unavailable?: boolean;
  /** 入力形式不正シミュレーションか */
  expect_invalid_input?: boolean;
  /** lookup_invoice_issuer の実測・合成出力 */
  observed_lookup: ObservedLookupIssuerOutput;
  /** verify_counterparty の実測・合成出力（クロスツール整合チェック時） */
  observed_verify_counterparty?: ObservedVerifyCounterpartyInvoice;
}

/**
 * 独立した参照実装: 履歴行から登録期間配列を構築（process='99' を除外）。
 * 最新行（latest='1' または最大連番）が process='99'（削除）の場合は登録全体がなかったものとして空配列を返す。
 */
function isDeletedRegistration(rows: IssuerHistoryInput['source_rows']): boolean {
  if (rows.length === 0) return true;
  const sorted = [...rows].sort((a, b) => a.sequence_number - b.sequence_number);
  const latest = sorted.find((r) => r.latest === '1') ?? sorted[sorted.length - 1];
  if (latest?.process === '99') return true;
  return sorted.every((r) => r.process === '99');
}

export function buildExpectedPeriods(
  rows: IssuerHistoryInput['source_rows'],
): IssuerPeriod[] {
  if (isDeletedRegistration(rows)) return [];
  const sorted = [...rows].sort((a, b) => a.sequence_number - b.sequence_number);
  const groups = new Map<string, typeof sorted>();
  for (const row of sorted) {
    if (row.process === '99') continue;
    const regDate = row.registration_date?.trim();
    if (!regDate) continue;
    const existing = groups.get(regDate) ?? [];
    existing.push(row);
    groups.set(regDate, existing);
  }
  const periods: IssuerPeriod[] = [];
  for (const [regDate, groupRows] of groups.entries()) {
    const last = groupRows[groupRows.length - 1];
    periods.push({
      registration_date: regDate,
      cancellation_date: last?.cancel_date?.trim() || null,
      expiration_date: last?.expire_date?.trim() || null,
    });
  }
  return periods.sort((a, b) => a.registration_date.localeCompare(b.registration_date));
}

export function expectedRegisteredOnDate(
  periods: ReadonlyArray<IssuerPeriod>,
  referenceDate: string,
): boolean | null {
  if (periods.length === 0) return null;
  return periods.some((p) => {
    const afterOrOnReg = referenceDate >= p.registration_date;
    const beforeCancel = p.cancellation_date === null || referenceDate < p.cancellation_date;
    const beforeExpire = p.expiration_date === null || referenceDate < p.expiration_date;
    return afterOrOnReg && beforeCancel && beforeExpire;
  });
}

/**
 * JP-ISSUER-01: 登録日・取消日・失効日の境界判定および更新日非干渉
 */
export function evaluateIssuerBoundary(input: IssuerHistoryInput): AdapterEvaluationResult {
  const rule = requireRuleById('JP-ISSUER-01-BOUNDARY');
  const unverifiedScope = [
    '本番PostgreSQL上の全件データ（数百万行）',
    '国税庁Web-APIライブ通信およびレート制限',
  ];

  if (input.reference_date === undefined) {
    return {
      status: 'NOT_APPLICABLE',
      rule_id: rule.rule_id,
      expected_summary: '基準日指定時のみ有効期間境界を評価',
      actual_summary: 'reference_date 未指定',
      reason: '基準日が指定されていないため境界判定は対象外です。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  if (input.observed_lookup.kind !== 'ok') {
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: '正常レスポンスで境界判定結果を返却',
      actual_summary: `ERROR (${input.observed_lookup.error_code ?? 'UNKNOWN'})`,
      reason: '正常入力の履歴照会でエラー応答が返却されました。',
      diffs: [
        {
          field: 'kind',
          label: 'レスポンス種別',
          expected: 'ok',
          actual: input.observed_lookup.error_code ?? 'error',
          reason: input.observed_lookup.error_message ?? '予期しないエラー応答',
          severity: 'critical',
        },
      ],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const periods = buildExpectedPeriods(input.source_rows);
  const expected = expectedRegisteredOnDate(periods, input.reference_date);
  const actual = input.observed_lookup.was_registered_on_reference_date ?? null;

  if (actual !== expected) {
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: `基準日 ${input.reference_date} 時点で was_registered_on_reference_date = ${String(expected)}`,
      actual_summary: `was_registered_on_reference_date = ${String(actual)}`,
      reason: `登録期間境界（登録日当日=有効、取消・失効日当日=無効、更新日は非干渉）の期待値 ${String(expected)} と実測値 ${String(actual)} が一致しません。`,
      diffs: [
        {
          field: 'was_registered_on_reference_date',
          label: '基準日時点の有効性',
          expected: String(expected),
          actual: String(actual),
          reason: '境界比較演算子または参照日付（更新日混入等）に不整合があります。',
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
    expected_summary: `基準日 ${input.reference_date} 時点で was_registered_on_reference_date = ${String(expected)}`,
    actual_summary: `was_registered_on_reference_date = ${String(actual)}`,
    reason: '登録日・取消日・失効日の境界判定が期待値と一致しました。',
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}

/**
 * JP-ISSUER-02: 再登録履歴・空白期間の遡及防止
 */
export function evaluateIssuerReregistration(input: IssuerHistoryInput): AdapterEvaluationResult {
  const rule = requireRuleById('JP-ISSUER-02-REREGISTRATION');
  const unverifiedScope = ['本番PostgreSQLの大規模履歴クエリ性能'];
  const expectedPeriods = buildExpectedPeriods(input.source_rows);

  if (expectedPeriods.length < 2) {
    return {
      status: 'NOT_APPLICABLE',
      rule_id: rule.rule_id,
      expected_summary: '複数登録期間を持つ再登録履歴が対象',
      actual_summary: `登録期間数=${expectedPeriods.length}`,
      reason: '単一または0件の登録期間のため再登録ルールは対象外です。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  if (input.observed_lookup.kind !== 'ok') {
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: `${expectedPeriods.length}件の登録期間履歴を昇順返却`,
      actual_summary: `ERROR (${input.observed_lookup.error_code ?? 'UNKNOWN'})`,
      reason: '再登録履歴の照会でエラー応答が返却されました。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const actualPeriods = input.observed_lookup.periods ?? [];
  const periodsMatch =
    actualPeriods.length === expectedPeriods.length &&
    expectedPeriods.every((exp, i) => {
      const act = actualPeriods[i];
      return (
        act !== undefined &&
        act.registration_date === exp.registration_date &&
        act.cancellation_date === exp.cancellation_date &&
        act.expiration_date === exp.expiration_date
      );
    });

  const diffs: FieldDiff[] = [];
  if (!periodsMatch) {
    diffs.push({
      field: 'periods',
      label: '登録期間履歴配列',
      expected: JSON.stringify(expectedPeriods),
      actual: JSON.stringify(actualPeriods),
      reason: '登録期間履歴の件数・順序・日付が独立計算と一致しません。',
      severity: 'critical',
    });
  }

  if (input.reference_date !== undefined) {
    const expReg = expectedRegisteredOnDate(expectedPeriods, input.reference_date);
    const actReg = input.observed_lookup.was_registered_on_reference_date ?? null;
    if (actReg !== expReg) {
      diffs.push({
        field: 'was_registered_on_reference_date',
        label: '空白期間・再登録日の有効性',
        expected: String(expReg),
        actual: String(actReg),
        reason: '空白期間または再登録期間における過去遡及判定が誤っています。',
        severity: 'critical',
      });
    }
  }

  if (diffs.length > 0) {
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: `複数登録期間 ${expectedPeriods.length}件一致・基準日有効性一致`,
      actual_summary: `periods=${actualPeriods.length}件, was_registered=${String(input.observed_lookup.was_registered_on_reference_date)}`,
      reason: diffs.map((d) => d.reason).join(' / '),
      diffs,
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  return {
    status: 'PASS',
    rule_id: rule.rule_id,
    expected_summary: `複数登録期間 ${expectedPeriods.length}件昇順一致・空白期間非遡及`,
    actual_summary: `periods=${actualPeriods.length}件, was_registered=${String(input.observed_lookup.was_registered_on_reference_date)}`,
    reason: '再登録履歴および空白期間の判定が期待値と一致しました。',
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}

/**
 * JP-ISSUER-03: 将来失効予定日における status と was_registered_on_reference_date の整合
 */
export function evaluateFutureExpiration(input: IssuerHistoryInput): AdapterEvaluationResult {
  const rule = requireRuleById('JP-ISSUER-03-FUTURE-EXPIRE');
  const unverifiedScope = input.nta_zenken_future_date_confirmed
    ? [
        '本番PostgreSQLへの全5分割CSVインポート挙動（j_all_20261130.csv・h_all_20261130_001.csvの計1,030件の将来失効行は一次確認済）',
        '残り4分割法人CSV・個人CSVの将来失効件数および本番運用上の影響件数',
      ]
    : [
        '国税庁の実際の月末全件CSVに将来の失効年月日・取消年月日が収録されるかは入力フラグ上未確認（nta_zenken_future_date_confirmed=false）',
        '本評価は合成ストレスデータおよび実装コードの静的・動的検証結果に基づく',
      ];

  const sorted = [...input.source_rows].sort((a, b) => a.sequence_number - b.sequence_number);
  const latest = sorted.find((r) => r.latest === '1') ?? sorted[sorted.length - 1];
  const hasFutureExpire = Boolean(latest?.expire_date && latest.expire_date > input.data_as_of);
  const hasFutureCancel = Boolean(latest?.cancel_date && latest.cancel_date > input.data_as_of);

  if (!hasFutureExpire && !hasFutureCancel) {
    return {
      status: 'NOT_APPLICABLE',
      rule_id: rule.rule_id,
      expected_summary: '将来失効・将来取消予定日を含むレコードが対象',
      actual_summary: '将来日付の失効・取消予定なし',
      reason: '対象外（データ基準日より後の失効・取消予定日が存在しません）。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  // 国税庁全件CSVの将来日付収録条件が未確認の場合は断定せずREVIEW
  if (!input.nta_zenken_future_date_confirmed) {
    const obsStatus = input.observed_lookup.status ?? 'unknown';
    const obsWas = input.observed_lookup.was_registered_on_reference_date ?? null;
    const isContradictory = (obsStatus === 'expired' || obsStatus === 'cancelled') && obsWas === true;
    return {
      status: 'REVIEW',
      rule_id: rule.rule_id,
      expected_summary: `data_as_of（${input.data_as_of}）時点で有効状態と基準日判定が矛盾しないこと（CSV供給条件確認後に合否確定）`,
      actual_summary: `status="${obsStatus}", was_registered_on_reference_date=${String(obsWas)}, expire_date=${latest?.expire_date ?? 'null'}`,
      reason: isContradictory
        ? `合成入力上では status="${obsStatus}"（失効/取消済み扱い）と was_registered_on_reference_date=true（基準日時点で有効）の矛盾を再現しました。ただし国税庁全件CSVへの将来日付収録有無が未確認のため、実障害と断定せず REVIEW とします。`
        : '国税庁全件CSVに将来失効日・取消日が収録される条件が未確認のため、REVIEW として隔離します。',
      diffs: isContradictory
        ? [
            {
              field: 'status vs was_registered_on_reference_date',
              label: '時点ステータスと基準日判定の整合',
              expected: 'registered（data_as_of時点）',
              actual: `status="${obsStatus}", was_registered_on_reference_date=true`,
              reason:
                'invoice-repository.ts の status 判定が expireDate/cancelDate の有無のみを見ており、data_as_of との比較を行っていません（供給条件未確認のため仮説扱い）。',
              severity: 'warning',
            },
          ]
        : [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  // 供給条件確認済みの場合のみ決定論的合否を返す
  const obsStatus = input.observed_lookup.status;
  const obsWas = input.observed_lookup.was_registered_on_reference_date ?? null;
  if ((obsStatus === 'expired' || obsStatus === 'cancelled') && obsWas === true) {
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: 'data_as_of 時点で registered（将来失効予定は失効日前まで有効）',
      actual_summary: `status="${obsStatus}", was_registered_on_reference_date=true`,
      reason: 'data_as_of より将来の失効/取消予定日に対し、status が失効/取消済みとなり基準日有効性と矛盾しています。',
      diffs: [
        {
          field: 'status',
          label: 'データ基準日時点のステータス',
          expected: 'registered',
          actual: obsStatus,
          reason: '失効日/取消日が data_as_of より将来であり、基準日時点では有効です。',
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
    expected_summary: 'data_as_of 時点の status と基準日判定が矛盾しないこと',
    actual_summary: `status="${obsStatus}", was_registered_on_reference_date=${String(obsWas)}`,
    reason: '将来失効/取消予定日を含むレコードでも時点ステータスと基準日判定が整合しています。',
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}

/**
 * JP-ISSUER-04: not_found / DATA_UNAVAILABLE / INVALID_INPUT / 基準日超過の厳密区別
 */
export function evaluateNotFoundVsUnavailable(input: IssuerHistoryInput): AdapterEvaluationResult {
  const rule = requireRuleById('JP-ISSUER-04-NOTFOUND-UNAVAILABLE');
  const unverifiedScope = ['本番Cloud Run / PostgreSQL ネットワークタイムアウト挙動'];

  if (input.expect_data_unavailable) {
    if (
      input.observed_lookup.kind === 'error' &&
      input.observed_lookup.error_code === 'DATA_UNAVAILABLE'
    ) {
      return {
        status: 'PASS',
        rule_id: rule.rule_id,
        expected_summary: 'エラーコード DATA_UNAVAILABLE を返却（not_found と混同しない）',
        actual_summary: 'error_code="DATA_UNAVAILABLE"',
        reason: 'データ取得不能状態を正しく DATA_UNAVAILABLE として区別しました。',
        diffs: [],
        citation: toRuleCitation(rule),
        unverified_scope: unverifiedScope,
      };
    }
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: 'エラーコード DATA_UNAVAILABLE',
      actual_summary:
        input.observed_lookup.kind === 'ok'
          ? `ok (status="${input.observed_lookup.status}")`
          : `error_code="${input.observed_lookup.error_code}"`,
      reason: 'データ取得不能時に DATA_UNAVAILABLE ではなく not_found や別エラーを返しています。',
      diffs: [
        {
          field: 'error_code',
          label: '取得不能時のエラーコード',
          expected: 'DATA_UNAVAILABLE',
          actual:
            input.observed_lookup.kind === 'ok'
              ? `status:${input.observed_lookup.status}`
              : (input.observed_lookup.error_code ?? 'unknown'),
          reason: 'DATA_UNAVAILABLE と not_found / INVALID_INPUT の混同を検出しました。',
          severity: 'critical',
        },
      ],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  if (input.expect_invalid_input) {
    if (
      input.observed_lookup.kind === 'error' &&
      input.observed_lookup.error_code === 'INVALID_INPUT'
    ) {
      return {
        status: 'PASS',
        rule_id: rule.rule_id,
        expected_summary: 'エラーコード INVALID_INPUT',
        actual_summary: 'error_code="INVALID_INPUT"',
        reason: '不正入力を正しく INVALID_INPUT として区別しました。',
        diffs: [],
        citation: toRuleCitation(rule),
        unverified_scope: unverifiedScope,
      };
    }
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: 'エラーコード INVALID_INPUT',
      actual_summary:
        input.observed_lookup.kind === 'ok'
          ? `ok (status="${input.observed_lookup.status}")`
          : `error_code="${input.observed_lookup.error_code}"`,
      reason: '不正入力が INVALID_INPUT として拒否されていません。',
      diffs: [
        {
          field: 'error_code',
          label: '不正入力時のエラーコード',
          expected: 'INVALID_INPUT',
          actual:
            input.observed_lookup.kind === 'ok'
              ? `status:${input.observed_lookup.status}`
              : (input.observed_lookup.error_code ?? 'unknown'),
          reason: 'INVALID_INPUT と DATA_UNAVAILABLE / not_found の混同を検出しました。',
          severity: 'critical',
        },
      ],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  if (isDeletedRegistration(input.source_rows)) {
    const diffs: FieldDiff[] = [];
    if (input.observed_lookup.kind !== 'ok' || input.observed_lookup.status !== 'not_found') {
      diffs.push({
        field: 'status',
        label: '該当なし時のステータス',
        expected: 'not_found',
        actual:
          input.observed_lookup.kind === 'ok'
            ? (input.observed_lookup.status ?? 'undefined')
            : `error:${input.observed_lookup.error_code}`,
        reason: 'レコード不在時はエラーではなく status: "not_found" で返すべきです。',
        severity: 'critical',
      });
    }
    if (
      input.observed_lookup.kind === 'ok' &&
      input.observed_lookup.was_registered_on_reference_date !== null
    ) {
      diffs.push({
        field: 'was_registered_on_reference_date',
        label: '該当なし時の基準日有効性',
        expected: 'null',
        actual: String(input.observed_lookup.was_registered_on_reference_date),
        reason: '該当なし時に false を返すと未登録と誤断定します。null を返すべきです。',
        severity: 'critical',
      });
    }
    if (
      input.observed_lookup.summary_text &&
      /未登録です|登録されていません/.test(input.observed_lookup.summary_text)
    ) {
      diffs.push({
        field: 'summary_text',
        label: 'テキスト出力の断定表現',
        expected: '「該当なし / 公表データに確認できませんでした」',
        actual: input.observed_lookup.summary_text,
        reason: 'not_found を「未登録」と断定する表現が含まれています。',
        severity: 'critical',
      });
    }
    if (diffs.length > 0) {
      return {
        status: 'FAIL',
        rule_id: rule.rule_id,
        expected_summary: 'status="not_found", was_registered_on_reference_date=null（未登録断定禁止）',
        actual_summary: diffs.map((d) => `${d.field}=${d.actual}`).join(', '),
        reason: diffs.map((d) => d.reason).join(' / '),
        diffs,
        citation: toRuleCitation(rule),
        unverified_scope: unverifiedScope,
      };
    }
    return {
      status: 'PASS',
      rule_id: rule.rule_id,
      expected_summary: 'status="not_found", was_registered_on_reference_date=null（未登録断定禁止）',
      actual_summary: 'status="not_found", was_registered_on_reference_date=null',
      reason: '該当なしを未登録と断定せず適切に返却しました。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  // データ基準日超過時の注意表示チェック
  if (input.reference_date !== undefined && input.reference_date > input.data_as_of) {
    const summaryText = input.observed_lookup.summary_text ?? '';
    const hasCaveat =
      summaryText.includes('データ基準日') &&
      (summaryText.includes('より後') || summaryText.includes('反映されていません'));
    if (!hasCaveat) {
      return {
        status: 'FAIL',
        rule_id: rule.rule_id,
        expected_summary: `基準日（${input.reference_date}）が data_as_of（${input.data_as_of}）超過時に未反映範囲の注意表示`,
        actual_summary: '注意書き欠落',
        reason: 'データ基準日を超える基準日照会にもかかわらず、未反映期間の注意表示がありません。',
        diffs: [
          {
            field: 'summary_text',
            label: 'データ基準日超過の注意書き',
            expected: 'データ基準日より後のため未反映である旨の明記',
            actual: summaryText || '(空)',
            reason: '基準日超過時の境界注意書きが欠落しています。',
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
      expected_summary: `基準日（${input.reference_date}）超過時の未反映注意表示あり`,
      actual_summary: '注意表示あり',
      reason: 'データ基準日超過の注意表示が確認できました。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  return {
    status: 'NOT_APPLICABLE',
    rule_id: rule.rule_id,
    expected_summary: '不在・障害・不正入力・基準日超過ケースが対象',
    actual_summary: '通常レコード照会',
    reason: '通常の公表済みレコード照会のため対象外です。',
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}

/**
 * JP-ISSUER-05: 2つのMCPツール（lookup_invoice_issuer / verify_counterparty）間の整合性
 */
export function evaluateCrossToolConsistency(input: IssuerHistoryInput): AdapterEvaluationResult {
  const rule = requireRuleById('JP-ISSUER-05-CROSS-TOOL');
  const unverifiedScope = ['法人番号側（corporate_repository）の名寄せ・住所照合精度'];

  if (!input.observed_verify_counterparty || input.observed_lookup.kind !== 'ok') {
    return {
      status: 'NOT_APPLICABLE',
      rule_id: rule.rule_id,
      expected_summary: '両ツールの明示照会結果が揃っている場合のみ比較',
      actual_summary: '片側結果未指定',
      reason: 'verify_counterparty 側の出力が未指定のため対象外です。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const a = input.observed_lookup;
  const b = input.observed_verify_counterparty;
  const diffs: FieldDiff[] = [];

  if (a.status !== b.status) {
    diffs.push({
      field: 'status',
      label: 'ツール間 status 一致',
      expected: a.status ?? 'undefined',
      actual: b.status,
      reason: 'lookup_invoice_issuer と verify_counterparty で status が不一致です。',
      severity: 'critical',
    });
  }
  if ((a.was_registered_on_reference_date ?? null) !== b.was_registered_on_reference_date) {
    diffs.push({
      field: 'was_registered_on_reference_date',
      label: 'ツール間 基準日有効性一致',
      expected: String(a.was_registered_on_reference_date ?? null),
      actual: String(b.was_registered_on_reference_date),
      reason: '2ツール間で基準日時点の有効性判定が不一致です。',
      severity: 'critical',
    });
  }
  if (a.data_as_of !== undefined && b.data_as_of !== undefined && a.data_as_of !== b.data_as_of) {
    diffs.push({
      field: 'data_as_of',
      label: 'ツール間 data_as_of 一致',
      expected: a.data_as_of,
      actual: b.data_as_of ?? 'null',
      reason: '2ツール間でデータ基準日が不一致です。',
      severity: 'critical',
    });
  }
  const aPeriods = a.periods ?? [];
  const bPeriods = b.periods;
  const periodsEqual =
    aPeriods.length === bPeriods.length &&
    aPeriods.every((ap, i) => {
      const bp = bPeriods[i];
      return (
        bp !== undefined &&
        ap.registration_date === bp.registration_date &&
        ap.cancellation_date === bp.cancellation_date &&
        ap.expiration_date === bp.expiration_date
      );
    });
  if (!periodsEqual) {
    diffs.push({
      field: 'periods',
      label: 'ツール間 登録期間履歴一致',
      expected: JSON.stringify(aPeriods),
      actual: JSON.stringify(bPeriods),
      reason: '2ツール間で登録期間履歴配列が不一致です。',
      severity: 'critical',
    });
  }

  if (diffs.length > 0) {
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: '2ツール間で status / was_registered_on_reference_date / data_as_of / periods が完全一致',
      actual_summary: `${diffs.length}項目で不一致`,
      reason: diffs.map((d) => d.reason).join(' / '),
      diffs,
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  return {
    status: 'PASS',
    rule_id: rule.rule_id,
    expected_summary: '2ツール間で status / was_registered_on_reference_date / data_as_of / periods が完全一致',
    actual_summary: `全4項目一致（status="${a.status}", was_registered=${String(a.was_registered_on_reference_date)}）`,
    reason: 'lookup_invoice_issuer と verify_counterparty の判定項目が一致しました。',
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}

/**
 * JP-ISSUER-06: 個人事業者（kind='1'）および区分不明時の個人情報非開示
 */
export function evaluatePrivacyGate(input: IssuerHistoryInput): AdapterEvaluationResult {
  const rule = requireRuleById('JP-ISSUER-06-PRIVACY');
  const unverifiedScope = ['ログ出力・エラーメッセージへの混入検査'];

  if (input.observed_lookup.kind !== 'ok' || input.observed_lookup.status === 'not_found') {
    return {
      status: 'NOT_APPLICABLE',
      rule_id: rule.rule_id,
      expected_summary: '公表済みレコード返却時のみ適用',
      actual_summary: 'エラーまたはnot_found',
      reason: '対象外（公表済みレコードではありません）。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const sorted = [...input.source_rows].sort((a, b) => a.sequence_number - b.sequence_number);
  const latest = sorted.find((r) => r.latest === '1') ?? sorted[sorted.length - 1];
  const isProtected = latest?.kind !== '2';
  if (!isProtected) {
    return {
      status: 'NOT_APPLICABLE',
      rule_id: rule.rule_id,
      expected_summary: 'kind="1"（個人）または区分不明時のみ非開示検査を実施',
      actual_summary: `kind="${latest?.kind}"（法人等）`,
      reason: '法人等（kind="2"）のため個人情報非開示ゲートの対象外です。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const diffs: FieldDiff[] = [];
  if (input.observed_lookup.corporate_name !== null && input.observed_lookup.corporate_name !== undefined) {
    diffs.push({
      field: 'corporate_name',
      label: '氏名・屋号',
      expected: 'null',
      actual: input.observed_lookup.corporate_name,
      reason: '個人事業者または区分不明時に名称が露出しています。',
      severity: 'critical',
    });
  }
  if (input.observed_lookup.location !== null && input.observed_lookup.location !== undefined) {
    diffs.push({
      field: 'location',
      label: '所在地',
      expected: 'null',
      actual: input.observed_lookup.location,
      reason: '個人事業者または区分不明時に所在地が露出しています。',
      severity: 'critical',
    });
  }
  if (input.observed_lookup.country !== null && input.observed_lookup.country !== undefined) {
    diffs.push({
      field: 'country',
      label: '国内外区分',
      expected: 'null',
      actual: input.observed_lookup.country,
      reason: '個人事業者または区分不明時に国内外区分が露出しています。',
      severity: 'critical',
    });
  }

  if (diffs.length > 0) {
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: 'corporate_name / location / country がすべて null',
      actual_summary: `${diffs.length}項目が露出`,
      reason: diffs.map((d) => d.reason).join(' / '),
      diffs,
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  return {
    status: 'PASS',
    rule_id: rule.rule_id,
    expected_summary: 'corporate_name / location / country がすべて null',
    actual_summary: '全項目 null（非開示維持）',
    reason: '個人事業者・区分不明時の非開示制約を満たしました。',
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}

/**
 * JP-ISSUER-07: 将来登録予定日（registrationDate > data_as_of）におけるステータス整合
 *
 * 国税庁 2026-11-30 月末全件CSV実測（ADR-0005）:
 * j_all_20261130.csv: 5/7,975件、h_all_20261130_001.csv: 304/496,431件（計309件）。
 * 既存インターフェース契約（v1.9）の扱い方針が未確定の間は REVIEW を返す。
 */
export function evaluateFutureRegistration(input: IssuerHistoryInput): AdapterEvaluationResult {
  const rule = requireRuleById('JP-ISSUER-07-FUTURE-REG');
  const unverifiedScope = [
    '残り4分割法人CSV・個人CSVの将来登録予定件数（2ファイル計309件は一次確認済）',
    'corp-check-interface-v1.md（v1.9）での新状態追加か非破壊警告かの契約改訂判断',
  ];

  if (input.observed_lookup.kind !== 'ok') {
    return {
      status: 'NOT_APPLICABLE',
      rule_id: rule.rule_id,
      expected_summary: '正常レスポンスで将来登録予定行を評価',
      actual_summary: `エラー応答（${input.observed_lookup.error_code ?? 'error'}）`,
      reason: '正常レコード照会ではないため対象外です。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const periods = buildExpectedPeriods(input.source_rows);
  const hasActiveOrPastPeriod = periods.some((p) => p.registration_date <= input.data_as_of);
  const futurePeriods = periods.filter((p) => p.registration_date > input.data_as_of);

  if (periods.length === 0 || hasActiveOrPastPeriod || futurePeriods.length === 0) {
    return {
      status: 'NOT_APPLICABLE',
      rule_id: rule.rule_id,
      expected_summary: '全登録期間の registration_date が data_as_of より将来のレコードが対象',
      actual_summary:
        periods.length === 0
          ? '登録期間なし'
          : hasActiveOrPastPeriod
            ? 'data_as_of 以前の登録期間あり'
            : '将来登録予定なし',
      reason: '対象外（data_as_of 以前から存在する登録期間があるか、登録期間がありません）。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  const firstFutureDate = futurePeriods[0]!.registration_date;
  const obsStatus = input.observed_lookup.status ?? 'unknown';
  const obsWas = input.observed_lookup.was_registered_on_reference_date ?? null;
  const policy = input.future_registration_policy ?? 'undecided';

  if (policy === 'undecided') {
    const hasContradiction = obsStatus === 'registered' && obsWas === false;
    return {
      status: 'REVIEW',
      rule_id: rule.rule_id,
      expected_summary: `future_registration_policy の確定（strict_as_of または warn_compatible）— 登録予定日 ${firstFutureDate}`,
      actual_summary: `status="${obsStatus}", was_registered_on_reference_date=${String(obsWas)}, registration_date=${firstFutureDate}`,
      reason: hasContradiction
        ? `data_as_of（${input.data_as_of}）より将来の登録予定日（${firstFutureDate}）に対し status="registered" と was_registered_on_reference_date=false の矛盾があります。ただしインターフェース契約方針が未確定のため REVIEW とします。`
        : `将来登録予定日（${firstFutureDate}）を含むレコードですが、インターフェース契約方針（future_registration_policy）が未確定のため REVIEW とします。`,
      diffs: hasContradiction
        ? [
            {
              field: 'status vs registration_date',
              label: '将来登録予定日のステータス整合',
              expected: '契約方針確定（新状態または警告付与）',
              actual: `status="${obsStatus}", registration_date=${firstFutureDate}`,
              reason:
                'データ基準日時点で登録効力が未発生ですが、現行契約（v1.9）の扱い方針が未決定です。',
              severity: 'warning',
            },
          ]
        : [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  if (policy === 'strict_as_of') {
    if (obsStatus === 'registered') {
      return {
        status: 'FAIL',
        rule_id: rule.rule_id,
        expected_summary: `strict_as_of 方針: 登録予定日（${firstFutureDate}）前は status="registered" を返さないこと`,
        actual_summary: `status="registered", registration_date=${firstFutureDate}`,
        reason: `data_as_of（${input.data_as_of}）より将来の登録予定日（${firstFutureDate}）にもかかわらず status="registered" を返却しています。`,
        diffs: [
          {
            field: 'status',
            label: 'データ基準日時点のステータス',
            expected: 'registered 以外（例: pending_registration）',
            actual: 'registered',
            reason: 'strict_as_of 方針に違反し、効力未発生の登録予定を登録済みとして返しています。',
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
      expected_summary: `strict_as_of 方針: 登録予定日（${firstFutureDate}）前は status="registered" 以外`,
      actual_summary: `status="${obsStatus}", registration_date=${firstFutureDate}`,
      reason: '登録効力未発生のレコードに対し status="registered" を返していません。',
      diffs: [],
      citation: toRuleCitation(rule),
      unverified_scope: unverifiedScope,
    };
  }

  // warn_compatible
  const hasWarningCode =
    input.observed_lookup.warnings?.includes('FUTURE_REGISTRATION_DATE') ?? false;
  const hasWarningText = (input.observed_lookup.summary_text ?? '').includes('登録予定');
  if (!hasWarningCode && !hasWarningText) {
    return {
      status: 'FAIL',
      rule_id: rule.rule_id,
      expected_summary: 'warn_compatible 方針: warnings に FUTURE_REGISTRATION_DATE または本文に「登録予定」を明記',
      actual_summary: `warnings=${JSON.stringify(input.observed_lookup.warnings ?? [])}, summary_text="${input.observed_lookup.summary_text ?? ''}"`,
      reason: `data_as_of（${input.data_as_of}）より将来の登録予定日（${firstFutureDate}）ですが、互換警告（FUTURE_REGISTRATION_DATE / 登録予定）が欠落しています。`,
      diffs: [
        {
          field: 'warnings',
          label: '将来登録予定の警告表示',
          expected: 'FUTURE_REGISTRATION_DATE または「登録予定」を含む文面',
          actual: '(欠落)',
          reason: 'warn_compatible 方針で必須となる将来登録予定の注意喚起がありません。',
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
    expected_summary: 'warn_compatible 方針: 将来登録予定の警告表示あり',
    actual_summary: hasWarningCode ? 'warnings に FUTURE_REGISTRATION_DATE あり' : 'summary_text に「登録予定」あり',
    reason: '互換性を維持したまま将来登録予定日の注意喚起が含まれています。',
    diffs: [],
    citation: toRuleCitation(rule),
    unverified_scope: unverifiedScope,
  };
}
