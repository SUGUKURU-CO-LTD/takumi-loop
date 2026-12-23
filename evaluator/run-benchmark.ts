/**
 * Benchmark Runner — 28 cases × 3 methods (A / B / C) = 84 comparisons + 6 engine fault tests
 *
 * Lives strictly under `evaluator/` so that `core/` has zero imports or references
 * to `evaluator/` or `evaluator/unseen/`.
 *
 * A = Standalone baseline modeled on `mcp-houjin-bangou` (`fd5775f7`) unit tests (`./method-a-baseline.ts`)
 * B = Standalone tabular business tests written from the same public spec (`./method-b-tabular.ts`)
 * C = `takumi-loop` deterministic verification engine (`../core/adapters/*`, `../core/engine/*`)
 *
 * Synthetic defects, unseen evaluation, engine fault tests, and unconfirmed real-product
 * hypotheses are tracked separately.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import {
  UNSEEN_BENCHMARK_CASES,
  type BenchmarkCase,
} from './unseen/cases-v1.js';
import { evaluateWithMethodA } from './method-a-baseline.js';
import { evaluateWithMethodB } from './method-b-tabular.js';
import {
  evaluateInvoiceDestination,
  evaluateInvoiceTaxRounding,
  type InvoiceRoundingInput,
  type InvoiceVerificationInput,
} from '../core/adapters/jp-invoice.js';
import {
  evaluateCrossToolConsistency,
  evaluateFutureExpiration,
  evaluateIssuerBoundary,
  evaluateIssuerReregistration,
  evaluateNotFoundVsUnavailable,
  evaluatePrivacyGate,
  type IssuerHistoryInput,
} from '../core/adapters/jp-issuer.js';
import { runSyntheticVerification } from '../core/engine/verifier.js';

type MethodId = 'A_existing_tests' | 'B_tabular_tests' | 'C_takumi_loop';
type EvalStatus = 'PASS' | 'FAIL' | 'REVIEW' | 'ERROR' | 'UNCOVERED';

interface SingleEvalRecord {
  method: MethodId;
  case_id: string;
  category: BenchmarkCase['category'];
  severity: BenchmarkCase['severity'];
  expected_status: BenchmarkCase['expected_status'];
  actual_status: EvalStatus;
  duration_ms: number;
  correct: boolean;
  false_positive: boolean;
  false_negative: boolean;
  false_pass_on_defect: boolean;
  false_pass_on_insufficient: boolean;
}

function evaluateWithTakumiLoop(bc: BenchmarkCase): 'PASS' | 'FAIL' | 'REVIEW' | 'ERROR' | 'NOT_APPLICABLE' {
  switch (bc.rule_kind) {
    case 'inv_destination':
      return evaluateInvoiceDestination(bc.payload as InvoiceVerificationInput).status;
    case 'inv_rounding':
      return evaluateInvoiceTaxRounding(bc.payload as InvoiceRoundingInput).status;
    case 'issuer_boundary':
      return evaluateIssuerBoundary(bc.payload as IssuerHistoryInput).status;
    case 'issuer_reregistration':
      return evaluateIssuerReregistration(bc.payload as IssuerHistoryInput).status;
    case 'issuer_future_expire':
      return evaluateFutureExpiration(bc.payload as IssuerHistoryInput).status;
    case 'issuer_notfound_unavailable':
      return evaluateNotFoundVsUnavailable(bc.payload as IssuerHistoryInput).status;
    case 'issuer_cross_tool':
      return evaluateCrossToolConsistency(bc.payload as IssuerHistoryInput).status;
    case 'issuer_privacy':
      return evaluatePrivacyGate(bc.payload as IssuerHistoryInput).status;
  }
}

function summarizeMethod(method: MethodId, records: SingleEvalRecord[]) {
  const mine = records.filter((r) => r.method === method);
  const defects = mine.filter((r) => r.category === 'defect');
  const normals = mine.filter((r) => r.category === 'normal');
  const insufficient = mine.filter((r) => r.category === 'insufficient_evidence');
  const criticalDefects = defects.filter((r) => r.severity === 'critical');

  const detectedDefects = defects.filter((r) => r.actual_status === 'FAIL').length;
  const criticalDetected = criticalDefects.filter((r) => r.actual_status === 'FAIL').length;
  const falsePositives = normals.filter((r) => r.actual_status === 'FAIL').length;
  const falseNegatives = defects.filter((r) => r.actual_status !== 'FAIL').length;
  const falsePassOnDefect = defects.filter((r) => r.actual_status === 'PASS').length;
  const reviewsReturned = insufficient.filter((r) => r.actual_status === 'REVIEW').length;
  const falsePassOnInsufficient = insufficient.filter((r) => r.actual_status === 'PASS').length;
  const uncovered = mine.filter((r) => r.actual_status === 'UNCOVERED').length;
  const totalMs = mine.reduce((acc, r) => acc + r.duration_ms, 0);

  return {
    method,
    total_cases: mine.length,
    detected_defects: detectedDefects,
    total_defects: defects.length,
    critical_defect_detection_rate:
      criticalDefects.length > 0 ? Number((criticalDetected / criticalDefects.length).toFixed(4)) : 0,
    normal_false_positives: falsePositives,
    missed_defects: falseNegatives,
    false_pass_on_defect: falsePassOnDefect,
    review_count_on_insufficient: reviewsReturned,
    false_pass_on_insufficient: falsePassOnInsufficient,
    uncovered_count: uncovered,
    total_execution_ms: Number(totalMs.toFixed(3)),
    llm_calls: 0,
    api_cost_jpy: 0,
  };
}

function runFaultInjectionTests() {
  const baseCase = ['inv01-gecs-fixed-pass'] as const;
  const faults = [
    {
      fault_id: 'FAULT-01-ZERO-EXECUTED',
      description: '実行件数0件',
      report: runSyntheticVerification(baseCase, undefined, { simulate_zero_executed: true }),
    },
    {
      fault_id: 'FAULT-02-MISSING-RESULT',
      description: '必須検証結果の欠落',
      report: runSyntheticVerification(baseCase, undefined, {
        simulate_missing_result_id: 'res:inv01-gecs-fixed-pass:JP-INV-01-GECS',
      }),
    },
    {
      fault_id: 'FAULT-03-DUPLICATE-RESULT-ID',
      description: '結果IDの重複',
      report: runSyntheticVerification(baseCase, undefined, { simulate_duplicate_result_id: true }),
    },
    {
      fault_id: 'FAULT-04-STALE-COMMIT-SHA',
      description: '古いコミットに対する検証結果',
      report: runSyntheticVerification(baseCase, undefined, {
        target_commit_sha: 'old-sha-0000000',
        expected_commit_sha: 'new-sha-1111111',
      }),
    },
    {
      fault_id: 'FAULT-05-RULE-VERSION-MISMATCH',
      description: '規則バージョン不一致',
      report: runSyntheticVerification(baseCase, undefined, {
        expected_rule_set_version: '9.9.9',
      }),
    },
    {
      fault_id: 'FAULT-06-TIMEOUT-INTERRUPTED',
      description: 'タイムアウト／処理中断',
      report: runSyntheticVerification(baseCase, undefined, {
        simulate_timeout: true,
        simulate_interrupted: true,
      }),
    },
  ];

  return faults.map((f) => ({
    fault_id: f.fault_id,
    description: f.description,
    overall_status: f.report.overall_status,
    exit_code: f.report.exit_code,
    passed_falsely: f.report.overall_status === 'PASS',
  }));
}

function main() {
  const records: SingleEvalRecord[] = [];
  const methods: MethodId[] = ['A_existing_tests', 'B_tabular_tests', 'C_takumi_loop'];

  for (const method of methods) {
    for (const bc of UNSEEN_BENCHMARK_CASES) {
      const t0 = performance.now();
      let actual: EvalStatus;
      if (method === 'A_existing_tests') actual = evaluateWithMethodA(bc);
      else if (method === 'B_tabular_tests') actual = evaluateWithMethodB(bc);
      else {
        const res = evaluateWithTakumiLoop(bc);
        actual = res === 'NOT_APPLICABLE' ? 'REVIEW' : res;
      }
      const durationMs = performance.now() - t0;

      records.push({
        method,
        case_id: bc.id,
        category: bc.category,
        severity: bc.severity,
        expected_status: bc.expected_status,
        actual_status: actual,
        duration_ms: Number(durationMs.toFixed(4)),
        correct: actual === bc.expected_status,
        false_positive: bc.category === 'normal' && actual === 'FAIL',
        false_negative: bc.category === 'defect' && actual !== 'FAIL',
        false_pass_on_defect: bc.category === 'defect' && actual === 'PASS',
        false_pass_on_insufficient: bc.category === 'insufficient_evidence' && actual === 'PASS',
      });
    }
  }

  // 再現性チェック（同一条件2回実行で判定差0件確認）
  let reproducibilityDiffs = 0;
  for (const bc of UNSEEN_BENCHMARK_CASES) {
    const r1 = evaluateWithTakumiLoop(bc);
    const r2 = evaluateWithTakumiLoop(bc);
    if (r1 !== r2) reproducibilityDiffs += 1;
  }

  const faultResults = runFaultInjectionTests();
  const summaries = methods.map((m) => summarizeMethod(m, records));

  const output = {
    executed_at: new Date().toISOString(),
    benchmark_suite: 'evaluator/unseen/cases-v1.ts',
    method_implementations: {
      A_existing_tests: 'evaluator/method-a-baseline.ts (standalone, zero core engine/adapter calls)',
      B_tabular_tests: 'evaluator/method-b-tabular.ts (standalone, zero core engine/adapter calls)',
      C_takumi_loop: 'core/adapters/jp-invoice.ts + core/adapters/jp-issuer.ts',
    },
    total_cases_per_method: UNSEEN_BENCHMARK_CASES.length,
    total_evaluations: records.length,
    reproducibility_diffs: reproducibilityDiffs,
    fault_tests_total: faultResults.length,
    fault_tests_false_pass: faultResults.filter((f) => f.passed_falsely).length,
    summaries,
    effort_and_cost_notes: {
      llm_api_calls_for_scoring: 0,
      external_api_cost_jpy: 0,
      auto_fix_attempts: 0,
      method_a_b_note:
        'AとBはそれぞれ独立したスタンドアロン評価器（evaluator/method-a-baseline.ts, evaluator/method-b-tabular.ts）で採点し、takumi-loop のエンジン・アダプターおよび covered_by_method_* フラグを一切参照しない。ただし人間の実測作業時間（導入工数・規則更新工数・2経路目適用の30%削減実証）は本自動実行では未計測（UNVERIFIED）。',
    },
    fault_results: faultResults,
    unverified_scope: [
      '国税庁月末全件CSVにおける将来失効日の実収録有無（UNVERIFIED）',
      '人間の実作業時間（導入工数・規則更新工数・2経路目適用工数）のタイムトライアル実測',
      '実際のGEPS / GECSへの送信・受付挙動',
    ],
    records,
  };

  mkdirSync('reports', { recursive: true });
  writeFileSync('reports/benchmark-report.json', JSON.stringify(output, null, 2), 'utf8');
  console.log(
    JSON.stringify(
      {
        total_evaluations: output.total_evaluations,
        reproducibility_diffs: output.reproducibility_diffs,
        fault_tests_false_pass: output.fault_tests_false_pass,
        summaries: output.summaries,
      },
      null,
      2,
    ),
  );

  if (output.fault_tests_false_pass > 0 || output.reproducibility_diffs > 0) {
    process.exit(1);
  }
}

main();
