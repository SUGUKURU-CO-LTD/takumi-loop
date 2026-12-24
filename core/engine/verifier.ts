import { randomUUID } from 'node:crypto';
import type {
  AllowedCaseId,
  CaseVerificationResult,
  ComparisonSummary,
  IntegrityCheckSummary,
  VerificationRunReport,
} from '../schemas/index.js';
import { VerificationRunReportSchema } from '../schemas/index.js';
import { ENGINE_VERSION, RULE_SET_VERSION, requireRuleById, toRuleCitation } from '../rules/index.js';
import {
  evaluateInvoiceDestination,
  evaluateInvoiceTaxRounding,
  evaluatePintLineTaxRule,
  evaluateTemporaryTaxRate,
} from '../adapters/jp-invoice.js';
import {
  evaluateFutureExpiration,
  evaluateFutureRegistration,
  evaluateIssuerReregistration,
} from '../adapters/jp-issuer.js';
import { getSyntheticCase, listAvailableCasesSummary, type SyntheticCaseDefinition } from './cases.js';
import { countResults, resolveOverallStatus } from './status.js';

export interface RunOptions {
  target_commit_sha?: string;
  expected_commit_sha?: string;
  expected_rule_set_version?: string;
  simulate_zero_executed?: boolean;
  simulate_duplicate_result_id?: boolean;
  simulate_missing_result_id?: string;
  simulate_timeout?: boolean;
  simulate_interrupted?: boolean;
  clock?: () => Date;
  run_id?: string;
}

const DEFAULT_COMMIT_SHA = 'local-synthetic-demo';

function evaluateSingleCase(def: SyntheticCaseDefinition): CaseVerificationResult {
  const evalResult =
    def.kind === 'invoice_destination'
      ? evaluateInvoiceDestination(def.input)
      : def.kind === 'invoice_rounding'
        ? evaluateInvoiceTaxRounding(def.input)
        : def.kind === 'invoice_pint_line'
          ? evaluatePintLineTaxRule(def.input)
          : def.kind === 'invoice_temp_1pct'
            ? evaluateTemporaryTaxRate(def.input)
            : def.rule_selector === 'future_expire'
              ? evaluateFutureExpiration(def.input)
              : def.rule_selector === 'future_registration'
                ? evaluateFutureRegistration(def.input)
                : evaluateIssuerReregistration(def.input);

  return {
    result_id: `res:${def.case_id}:${evalResult.rule_id}`,
    case_id: def.case_id,
    target_label:
      'label' in def.input && typeof def.input.label === 'string' ? def.input.label : def.label,
    rule_id: evalResult.rule_id,
    rule_version: evalResult.citation.rule_version,
    status: evalResult.status,
    expected_summary: evalResult.expected_summary,
    actual_summary: evalResult.actual_summary,
    reason: evalResult.reason,
    diffs: evalResult.diffs,
    citation: evalResult.citation,
    data_as_of: def.data_as_of,
    unverified_scope: evalResult.unverified_scope,
    suggested_fix_case_id: def.suggested_fix_case_id,
    is_synthetic: true,
  };
}

function expectedResultId(def: SyntheticCaseDefinition): string {
  if (def.kind === 'invoice_destination') {
    const c010 =
      def.input.observed.ibt_010_count ??
      (def.input.observed.ibt_010_buyer_reference !== null ? 1 : 0);
    const c011 =
      def.input.observed.ibt_011_count ??
      (def.input.observed.ibt_011_project_reference !== null ? 1 : 0);
    const hasVal010 =
      def.input.observed.ibt_010_buyer_reference !== null &&
      def.input.observed.ibt_010_buyer_reference !== '';
    const hasVal011 =
      def.input.observed.ibt_011_project_reference !== null &&
      def.input.observed.ibt_011_project_reference !== '';
    if (
      !Number.isInteger(c010) ||
      !Number.isInteger(c011) ||
      c010 < 0 ||
      c011 < 0 ||
      c010 > 1 ||
      c011 > 1 ||
      (c010 === 0 && hasVal010) ||
      (c011 === 0 && hasVal011)
    ) {
      return `res:${def.case_id}:JP-INV-01-PINT`;
    }
    const dest = def.input.buyer_designated_destination;
    const ruleId =
      dest === 'GECS' ? 'JP-INV-01-GECS' : dest === 'GEPS' ? 'JP-INV-01-GEPS' : 'JP-INV-01-PINT';
    return `res:${def.case_id}:${ruleId}`;
  }
  if (def.kind === 'invoice_rounding') {
    return `res:${def.case_id}:JP-INV-02-ROUNDING`;
  }
  if (def.kind === 'invoice_pint_line') {
    return `res:${def.case_id}:JP-INV-03-PINT-120`;
  }
  if (def.kind === 'invoice_temp_1pct') {
    return `res:${def.case_id}:JP-INV-04-TEMP-1PCT`;
  }
  const ruleId =
    def.rule_selector === 'future_expire'
      ? 'JP-ISSUER-03-FUTURE-EXPIRE'
      : def.rule_selector === 'future_registration'
        ? 'JP-ISSUER-07-FUTURE-REG'
        : 'JP-ISSUER-02-REREGISTRATION';
  return `res:${def.case_id}:${ruleId}`;
}

export function buildComparison(
  baseline: CaseVerificationResult,
  candidate: CaseVerificationResult,
): ComparisonSummary {
  const baselineByField = new Map(baseline.diffs.map((d) => [d.field, d]));
  const candidateByField = new Map(candidate.diffs.map((d) => [d.field, d]));
  const allFields = new Set([...baselineByField.keys(), ...candidateByField.keys()]);
  const candidateCanResolve = candidate.status === 'PASS';

  const changedFields = [...allFields].map((field) => {
    const b = baselineByField.get(field);
    const c = candidateByField.get(field);
    const resolved = b !== undefined && c === undefined && candidateCanResolve;
    const candidateActual = c
      ? c.actual
      : candidateCanResolve
        ? '(期待値と一致)'
        : candidate.status === 'NOT_APPLICABLE'
          ? '(対象外)'
          : '(未評価/判定保留)';
    const baselineActual = b
      ? b.actual
      : baseline.status === 'PASS'
        ? '(一致/差分なし)'
        : baseline.status === 'NOT_APPLICABLE'
          ? '(対象外)'
          : '(未評価/判定保留)';
    return {
      field,
      label: b?.label ?? c?.label ?? field,
      baseline_actual: baselineActual,
      candidate_actual: candidateActual,
      expected: b?.expected ?? c?.expected ?? null,
      resolved,
    };
  });

  const statusChanged = baseline.status !== candidate.status;
  const resolvedCount = changedFields.filter((f) => f.resolved).length;
  const summary = statusChanged
    ? `判定が ${baseline.status} から ${candidate.status} へ変化しました（解消した差分: ${resolvedCount}件）。`
    : `判定は ${candidate.status} のまま変化していません（解消した差分: ${resolvedCount}件）。`;

  return {
    baseline_case_id: baseline.case_id,
    candidate_case_id: candidate.case_id,
    baseline_status: baseline.status,
    candidate_status: candidate.status,
    status_changed: statusChanged,
    changed_fields: changedFields,
    summary,
  };
}

/**
 * 決定論的検証実行エンジン（LLM呼び出し0回）
 *
 * 以下のいずれかが発生した場合、絶対に PASS を返さず ERROR(3) を返す:
 * - 実行件数0件
 * - 必須結果の欠落
 * - 結果IDの重複
 * - 古いコミットに対する検証結果
 * - 規則バージョン不一致
 * - タイムアウト
 * - 検証処理中断
 */
export function runSyntheticVerification(
  caseIds: ReadonlyArray<AllowedCaseId>,
  compareWithCaseId?: AllowedCaseId,
  options: RunOptions = {},
): VerificationRunReport {
  const startedAt = options.clock ? options.clock() : new Date();
  const runId = options.run_id ?? `run-${startedAt.getTime()}-${randomUUID().slice(0, 8)}`;
  const targetSha = options.target_commit_sha ?? DEFAULT_COMMIT_SHA;
  const expectedSha = options.expected_commit_sha ?? targetSha;
  const expectedRuleVersion = options.expected_rule_set_version ?? RULE_SET_VERSION;

  const staleCommitDetected = targetSha !== expectedSha;
  const ruleVersionMismatch = expectedRuleVersion !== RULE_SET_VERSION;
  const timedOut = options.simulate_timeout === true;
  const interrupted = options.simulate_interrupted === true;

  const defs = caseIds.map((id) => getSyntheticCase(id));
  const plannedIds = defs.map((d) => expectedResultId(d));

  let results: CaseVerificationResult[] = [];
  if (!options.simulate_zero_executed && !timedOut && !interrupted) {
    for (const def of defs) {
      if ('simulate_missing_result' in def && def.simulate_missing_result) {
        continue;
      }
      results.push(evaluateSingleCase(def));
    }
  }

  if (options.simulate_missing_result_id) {
    results = results.filter((r) => r.result_id !== options.simulate_missing_result_id);
  }

  if (options.simulate_duplicate_result_id && results.length > 0) {
    const first = results[0];
    if (first) {
      results.push({ ...first });
    }
  }

  // 重複IDと欠落IDの検出
  const seen = new Set<string>();
  const duplicateIds: string[] = [];
  for (const r of results) {
    if (seen.has(r.result_id)) {
      duplicateIds.push(r.result_id);
    } else {
      seen.add(r.result_id);
    }
  }
  const missingIds = plannedIds.filter((id) => !seen.has(id));

  const integrity: IntegrityCheckSummary = {
    planned_count: plannedIds.length,
    executed_count: results.length,
    missing_result_ids: missingIds,
    duplicate_result_ids: duplicateIds,
    stale_commit_detected: staleCommitDetected,
    rule_version_mismatch: ruleVersionMismatch,
    timed_out: timedOut,
    interrupted: interrupted,
    applicability_undetermined: results.some((r) => r.status === 'REVIEW'),
  };

  // 欠落ケースがシミュレーションされた場合でもUIで理由を表示できるようERROR行を合成
  const effectiveResults: CaseVerificationResult[] = [...results];
  if (missingIds.length > 0 && effectiveResults.length === 0 && defs[0]) {
    const fallbackRule = requireRuleById('JP-INV-01-GECS');
    effectiveResults.push({
      result_id: `err:missing:${missingIds[0]}`,
      case_id: defs[0].case_id,
      target_label: defs[0].label,
      rule_id: fallbackRule.rule_id,
      rule_version: fallbackRule.version,
      status: 'ERROR',
      expected_summary: `予定結果 ${plannedIds.length}件がすべて返却されること`,
      actual_summary: `実行結果 ${results.length}件（欠落: ${missingIds.join(', ')}）`,
      reason:
        '必須の検証結果が欠落しているため、検証不成立（ERROR）と判定しました。絶対にPASSを返しません。',
      diffs: [
        {
          field: 'missing_result_ids',
          label: '欠落した検証結果ID',
          expected: plannedIds.join(', '),
          actual: '(欠落)',
          reason: '予定された必須検証結果が出力に含まれていません。',
          severity: 'critical',
        },
      ],
      citation: toRuleCitation(fallbackRule),
      data_as_of: defs[0].data_as_of,
      unverified_scope: ['欠落した検証項目の実測評価全般'],
      suggested_fix_case_id: defs[0].suggested_fix_case_id,
      is_synthetic: true,
    });
  }

  const counts = countResults(results.map((r) => r.status));
  if (effectiveResults.length > results.length) {
    counts.error += effectiveResults.length - results.length;
  }

  const { status: overallStatus, exitCode } = resolveOverallStatus(counts, integrity);

  let comparison: ComparisonSummary | null = null;
  if (compareWithCaseId && results[0]) {
    const candidateResult = evaluateSingleCase(getSyntheticCase(compareWithCaseId));
    comparison = buildComparison(results[0], candidateResult);
  } else if (defs[0]?.suggested_fix_case_id && results[0]) {
    const suggestedResult = evaluateSingleCase(getSyntheticCase(defs[0].suggested_fix_case_id));
    comparison = buildComparison(results[0], suggestedResult);
  }

  const unverifiedSet = new Set<string>([
    '本実行は合成データ（synthetic_demo）を使用しており、実際の請求書送信や本番DB接続は行っていません。',
  ]);
  for (const r of effectiveResults) {
    for (const u of r.unverified_scope) {
      unverifiedSet.add(u);
    }
  }
  if (staleCommitDetected) {
    unverifiedSet.add(`対象コミットSHA不一致（expected=${expectedSha}, actual=${targetSha}）`);
  }
  if (ruleVersionMismatch) {
    unverifiedSet.add(
      `規則セット版不一致（expected=${expectedRuleVersion}, actual=${RULE_SET_VERSION}）`,
    );
  }
  if (timedOut) {
    unverifiedSet.add('タイムアウトにより検証が完了していません。');
  }
  if (interrupted) {
    unverifiedSet.add('処理中断により検証が完了していません。');
  }

  const completedAt = options.clock ? options.clock() : new Date();
  const report: VerificationRunReport = {
    run_id: runId,
    engine_version: ENGINE_VERSION,
    rule_set_version: RULE_SET_VERSION,
    target_commit_sha: targetSha,
    expected_commit_sha: expectedSha,
    data_mode: 'synthetic_demo',
    data_as_of: defs[0]?.data_as_of ?? '2026-12-24',
    executed_at: startedAt.toISOString(),
    duration_ms: Math.max(0, completedAt.getTime() - startedAt.getTime()),
    overall_status: overallStatus,
    exit_code: exitCode,
    counts,
    integrity,
    results: effectiveResults,
    unverified_scope: [...unverifiedSet],
    comparison,
    available_cases: listAvailableCasesSummary(),
    llm_calls: 0,
  };

  return VerificationRunReportSchema.parse(report);
}

export function compareTwoCases(
  baselineCaseId: AllowedCaseId,
  candidateCaseId: AllowedCaseId,
  options: RunOptions = {},
): VerificationRunReport {
  return runSyntheticVerification([baselineCaseId], candidateCaseId, options);
}

export function formatReportAsText(report: VerificationRunReport): string {
  const lines: string[] = [
    `[Takumi Loop] 判定: ${report.overall_status} (exit=${report.exit_code})`,
    `実行ID: ${report.run_id} | モード: ${report.data_mode} | 基準日: ${report.data_as_of} | 規則版: ${report.rule_set_version} | LLM呼出: ${report.llm_calls}回`,
    `集計: PASS=${report.counts.pass} / FAIL=${report.counts.fail} / REVIEW=${report.counts.review} / ERROR=${report.counts.error} / 対象外=${report.counts.not_applicable}`,
    `整合性: 予定=${report.integrity.planned_count} / 実行=${report.integrity.executed_count} / 欠落=${report.integrity.missing_result_ids.length} / 重複=${report.integrity.duplicate_result_ids.length}`,
    '',
  ];

  for (const r of report.results) {
    lines.push(`--- ${r.target_label} [${r.status}] ---`);
    lines.push(`規則ID: ${r.rule_id} (v${r.rule_version}) [${r.citation.source_type}]`);
    lines.push(`期待値: ${r.expected_summary}`);
    lines.push(`実際の値: ${r.actual_summary}`);
    lines.push(`理由: ${r.reason}`);
    lines.push(`公式根拠: ${r.citation.source_reference} (${r.citation.source_url})`);
    lines.push('');
  }

  if (report.comparison) {
    lines.push(`=== 修正例との比較 (${report.comparison.baseline_case_id} → ${report.comparison.candidate_case_id}) ===`);
    lines.push(report.comparison.summary);
    for (const f of report.comparison.changed_fields) {
      lines.push(
        `  - ${f.label} (${f.field}): ${f.baseline_actual ?? '(なし)'} → ${f.candidate_actual ?? '(なし)'} [期待: ${f.expected ?? '(任意)'}] ${f.resolved ? '✓解消' : ''}`,
      );
    }
    lines.push('');
  }

  lines.push('=== 未検証の範囲 ===');
  for (const u of report.unverified_scope) {
    lines.push(`  - ${u}`);
  }

  return lines.join('\n');
}
