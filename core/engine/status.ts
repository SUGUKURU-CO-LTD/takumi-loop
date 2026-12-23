import {
  STATUS_EXIT_CODE,
  type CaseOutcomeStatus,
  type IntegrityCheckSummary,
  type ResultCounts,
  type VerificationStatus,
} from '../schemas/index.js';

export function countResults(statuses: ReadonlyArray<CaseOutcomeStatus>): ResultCounts {
  const counts: ResultCounts = {
    pass: 0,
    fail: 0,
    review: 0,
    error: 0,
    not_applicable: 0,
  };
  for (const s of statuses) {
    switch (s) {
      case 'PASS':
        counts.pass += 1;
        break;
      case 'FAIL':
        counts.fail += 1;
        break;
      case 'REVIEW':
        counts.review += 1;
        break;
      case 'ERROR':
        counts.error += 1;
        break;
      case 'NOT_APPLICABLE':
        counts.not_applicable += 1;
        break;
    }
  }
  return counts;
}

/**
 * 整合性違反（0件・欠落・重複・旧コミット・版不一致・タイムアウト・中断）があれば
 * 絶対に PASS を返さず ERROR(3) を返す。
 * 適用条件未確定は REVIEW(2) へ倒す。
 * 複数状態が混在する場合は終了コード最大値（ERROR=3 > REVIEW=2 > FAIL=1 > PASS=0）を返す。
 * 全件 NOT_APPLICABLE のみの場合も PASS にせず REVIEW(2) を返す。
 */
export function resolveOverallStatus(
  counts: ResultCounts,
  integrity: IntegrityCheckSummary,
): { status: VerificationStatus; exitCode: 0 | 1 | 2 | 3 } {
  const totalCounted =
    counts.pass + counts.fail + counts.review + counts.error + counts.not_applicable;

  const hasHardIntegrityFailure =
    totalCounted === 0 ||
    integrity.executed_count === 0 ||
    integrity.planned_count === 0 ||
    integrity.missing_result_ids.length > 0 ||
    integrity.duplicate_result_ids.length > 0 ||
    integrity.stale_commit_detected ||
    integrity.rule_version_mismatch ||
    integrity.timed_out ||
    integrity.interrupted ||
    counts.error > 0;

  if (hasHardIntegrityFailure) {
    return { status: 'ERROR', exitCode: STATUS_EXIT_CODE.ERROR };
  }

  if (counts.review > 0 || integrity.applicability_undetermined) {
    return { status: 'REVIEW', exitCode: STATUS_EXIT_CODE.REVIEW };
  }

  if (counts.pass === 0 && counts.fail === 0 && counts.not_applicable > 0) {
    return { status: 'REVIEW', exitCode: STATUS_EXIT_CODE.REVIEW };
  }

  if (counts.fail > 0) {
    return { status: 'FAIL', exitCode: STATUS_EXIT_CODE.FAIL };
  }

  return { status: 'PASS', exitCode: STATUS_EXIT_CODE.PASS };
}
