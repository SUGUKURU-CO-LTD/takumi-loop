/**
 * Takumi Loop（匠）ドメイン固有ミューテーションテストランナー
 *
 * 優先7変異:
 * 1. 日付境界の比較演算子変更 (>= ↔ >, < ↔ <=)
 * 2. 登録日と更新日の置換
 * 3. 失効日と取消日の扱いの変更
 * 4. null と false の置換
 * 5. 取得不能 (DATA_UNAVAILABLE) と未登録 (not_found) の混同
 * 6. 税率別集計と明細別集計の置換
 * 7. 切捨て (floor) と四捨五入 (round_half_up) の置換
 *
 * 生き残り / 等価変異 / 未到達 / 時間切れ / 実行エラー を厳密に別集計する。
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { evaluateInvoiceTaxRounding } from '../adapters/jp-invoice.js';
import {
  evaluateIssuerBoundary,
  evaluateNotFoundVsUnavailable,
  type IssuerHistoryInput,
} from '../adapters/jp-issuer.js';

export type MutantOutcome =
  | 'killed'
  | 'survived'
  | 'equivalent'
  | 'uncovered'
  | 'timeout'
  | 'runtime_error';

export interface DomainMutantResult {
  mutant_id: string;
  category: string;
  description: string;
  outcome: MutantOutcome;
  detected_by: string | null;
  detail: string;
}

function runMutants(): DomainMutantResult[] {
  const results: DomainMutantResult[] = [];

  // 1. 日付境界の比較演算子変更 (>= → >)
  {
    const sample: IssuerHistoryInput = {
      registration_number: 'T9990000000101',
      reference_date: '2023-10-01',
      data_as_of: '2026-10-01',
      nta_zenken_future_date_confirmed: false,
      source_rows: [
        {
          sequence_number: 1,
          process: '01',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: null,
          expire_date: null,
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'registered',
        // Mutant: referenceDate > registration_date returns false on registration day
        was_registered_on_reference_date: false,
      },
    };
    const r = evaluateIssuerBoundary(sample);
    results.push({
      mutant_id: 'MUT-01-DATE-BOUNDARY-GT',
      category: '日付境界の比較演算子変更',
      description: '登録日判定を >= から > へ変異（登録日当日がfalseになる）',
      outcome: r.status === 'FAIL' ? 'killed' : 'survived',
      detected_by: r.status === 'FAIL' ? r.rule_id : null,
      detail: r.reason,
    });
  }

  // 2. 登録日と更新日の置換
  {
    const sample: IssuerHistoryInput = {
      registration_number: 'T9990000000102',
      reference_date: '2026-10-20',
      data_as_of: '2027-01-31',
      nta_zenken_future_date_confirmed: false,
      source_rows: [
        {
          sequence_number: 1,
          process: '03',
          kind: '2',
          registration_date: '2023-10-01',
          update_date: '2026-10-15',
          cancel_date: null,
          expire_date: '2027-01-01',
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'expired',
        // Mutant: used update_date (2026-10-15) instead of expire_date (2027-01-01)
        was_registered_on_reference_date: false,
      },
    };
    const r = evaluateIssuerBoundary(sample);
    results.push({
      mutant_id: 'MUT-02-REG-VS-UPDATE-DATE',
      category: '登録日・効力発生日と更新日の置換',
      description: '更新日（2026-10-15）を失効境界として誤適用',
      outcome: r.status === 'FAIL' ? 'killed' : 'survived',
      detected_by: r.status === 'FAIL' ? r.rule_id : null,
      detail: r.reason,
    });
  }

  // 3. 失効日と取消日の扱いの変更（失効日当日を有効と誤認）
  {
    const sample: IssuerHistoryInput = {
      registration_number: 'T9990000000103',
      reference_date: '2027-01-01',
      data_as_of: '2027-01-31',
      nta_zenken_future_date_confirmed: false,
      source_rows: [
        {
          sequence_number: 1,
          process: '03',
          kind: '2',
          registration_date: '2023-10-01',
          cancel_date: null,
          expire_date: '2027-01-01',
          latest: '1',
        },
      ],
      observed_lookup: {
        kind: 'ok',
        status: 'expired',
        // Mutant: ignored expire_date (only checked cancel_date)
        was_registered_on_reference_date: true,
      },
    };
    const r = evaluateIssuerBoundary(sample);
    results.push({
      mutant_id: 'MUT-03-EXPIRE-VS-CANCEL',
      category: '失効日と取消日の扱いの変更',
      description: 'expire_date の境界判定を欠落させ cancel_date のみ参照',
      outcome: r.status === 'FAIL' ? 'killed' : 'survived',
      detected_by: r.status === 'FAIL' ? r.rule_id : null,
      detail: r.reason,
    });
  }

  // 4. null と false の置換
  {
    const sample: IssuerHistoryInput = {
      registration_number: 'T9990000000104',
      reference_date: '2026-09-01',
      data_as_of: '2026-10-01',
      nta_zenken_future_date_confirmed: false,
      source_rows: [],
      observed_lookup: {
        kind: 'ok',
        status: 'not_found',
        periods: [],
        // Mutant: false instead of null
        was_registered_on_reference_date: false,
      },
    };
    const r = evaluateNotFoundVsUnavailable(sample);
    results.push({
      mutant_id: 'MUT-04-NULL-VS-FALSE',
      category: 'nullとfalseの置換',
      description: 'not_found 時に was_registered_on_reference_date を null ではなく false で返却',
      outcome: r.status === 'FAIL' ? 'killed' : 'survived',
      detected_by: r.status === 'FAIL' ? r.rule_id : null,
      detail: r.reason,
    });
  }

  // 5. 取得不能と未登録の混同
  {
    const sample: IssuerHistoryInput = {
      registration_number: 'T9990000000105',
      data_as_of: '2026-10-01',
      nta_zenken_future_date_confirmed: false,
      source_rows: [],
      expect_data_unavailable: true,
      observed_lookup: {
        kind: 'ok',
        // Mutant: disguised DATA_UNAVAILABLE as not_found
        status: 'not_found',
        was_registered_on_reference_date: null,
      },
    };
    const r = evaluateNotFoundVsUnavailable(sample);
    results.push({
      mutant_id: 'MUT-05-UNAVAILABLE-VS-NOTFOUND',
      category: '取得不能と未登録の混同',
      description: 'DATA_UNAVAILABLE を status="not_found" に変換',
      outcome: r.status === 'FAIL' ? 'killed' : 'survived',
      detected_by: r.status === 'FAIL' ? r.rule_id : null,
      detail: r.reason,
    });
  }

  // 6. 税率別集計と明細別集計の置換
  {
    const r = evaluateInvoiceTaxRounding({
      case_id: 'mut-06',
      label: 'MUT-06',
      tax_rate_percent: 10,
      configured_rounding_mode: 'round_half_up',
      line_amounts_excl_tax: [104, 104],
      // Mutant: line-level rounding (10 + 10 = 20) instead of rate-level (21)
      observed_tax_amount_yen: 20,
      data_as_of: '2026-12-24',
    });
    results.push({
      mutant_id: 'MUT-06-RATE-VS-LINE-AGGREGATION',
      category: '税率別集計と明細別集計の置換',
      description: '10% 104円×2行を明細別四捨五入（20円）で算出',
      outcome: r.status === 'FAIL' ? 'killed' : 'survived',
      detected_by: r.status === 'FAIL' ? r.rule_id : null,
      detail: r.reason,
    });
  }

  // 7. 切捨てと四捨五入の置換
  {
    const r = evaluateInvoiceTaxRounding({
      case_id: 'mut-07',
      label: 'MUT-07',
      tax_rate_percent: 10,
      configured_rounding_mode: 'round_half_up',
      line_amounts_excl_tax: [208],
      // Mutant: floor(20.8)=20 instead of round_half_up(20.8)=21
      observed_tax_amount_yen: 20,
      data_as_of: '2026-12-24',
    });
    results.push({
      mutant_id: 'MUT-07-FLOOR-VS-ROUND',
      category: '切捨てと四捨五入の置換',
      description: '四捨五入設定で Math.floor を誤適用（20.8円→20円）',
      outcome: r.status === 'FAIL' ? 'killed' : 'survived',
      detected_by: r.status === 'FAIL' ? r.rule_id : null,
      detail: r.reason,
    });
  }

  // 等価変異の明示記録（単一明細100円×10%では floor と round_half_up が常に同値10円）
  results.push({
    mutant_id: 'MUT-EQ-01-EXACT-TAX-100',
    category: '切捨てと四捨五入の置換（等価変異例）',
    description: '税抜100円×10%=10.0円では floor と round_half_up の結果が一致',
    outcome: 'equivalent',
    detected_by: null,
    detail: '端数が発生しない金額のため、あらゆる検査でも識別不能な等価変異として別集計。',
  });

  return results;
}

const results = runMutants();
const summary = {
  executed_at: new Date().toISOString(),
  total: results.length,
  killed: results.filter((r) => r.outcome === 'killed').length,
  survived: results.filter((r) => r.outcome === 'survived').length,
  equivalent: results.filter((r) => r.outcome === 'equivalent').length,
  uncovered: results.filter((r) => r.outcome === 'uncovered').length,
  timeout: results.filter((r) => r.outcome === 'timeout').length,
  runtime_error: results.filter((r) => r.outcome === 'runtime_error').length,
  note: 'ミューテーションスコア単独では製品の正しさを判断しない。等価変異は分母から分離して記録する。',
  results,
};

mkdirSync('reports', { recursive: true });
writeFileSync('reports/domain-mutation-report.json', JSON.stringify(summary, null, 2), 'utf8');
console.log(JSON.stringify(summary, null, 2));
if (summary.survived > 0 || summary.runtime_error > 0) {
  process.exit(1);
}
