/**
 * Deterministic Structural Effort Comparison (Method B vs Method C)
 *
 * Strictly separates objective structural/code metrics from human working-time
 * measurements (which remain UNVERIFIED until recorded by a human per
 * `docs/time-trial-protocol.md`).
 *
 * Zero LLM calls, zero external spend, zero fabricated human durations.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { UNSEEN_BENCHMARK_CASES } from './unseen/cases-v1.js';
import { evaluateWithMethodB } from './method-b-tabular.js';
import { RULES, RULE_SET_VERSION } from '../core/rules/registry.js';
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

function countNonEmptyCodeLines(relPath: string): number {
  const raw = readFileSync(join(process.cwd(), relPath), 'utf8');
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('//') && !l.startsWith('*') && !l.startsWith('/*'))
    .length;
}

function measureCoverageAndLatency() {
  let bDefects = 0;
  let bInsufficientReview = 0;
  let bUncovered = 0;
  const bStart = performance.now();
  for (const bc of UNSEEN_BENCHMARK_CASES) {
    const status = evaluateWithMethodB(bc);
    if (bc.category === 'defect' && status === 'FAIL') bDefects += 1;
    if (bc.category === 'insufficient_evidence' && status === 'REVIEW') bInsufficientReview += 1;
    if (status === 'UNCOVERED') bUncovered += 1;
  }
  const bMs = Number((performance.now() - bStart).toFixed(3));

  let cDefects = 0;
  let cInsufficientReview = 0;
  let cUncovered = 0;
  const cStart = performance.now();
  for (const bc of UNSEEN_BENCHMARK_CASES) {
    let status: string;
    switch (bc.rule_kind) {
      case 'inv_destination':
        status = evaluateInvoiceDestination(bc.payload as InvoiceVerificationInput).status;
        break;
      case 'inv_rounding':
        status = evaluateInvoiceTaxRounding(bc.payload as InvoiceRoundingInput).status;
        break;
      case 'issuer_boundary':
        status = evaluateIssuerBoundary(bc.payload as IssuerHistoryInput).status;
        break;
      case 'issuer_reregistration':
        status = evaluateIssuerReregistration(bc.payload as IssuerHistoryInput).status;
        break;
      case 'issuer_future_expire':
        status = evaluateFutureExpiration(bc.payload as IssuerHistoryInput).status;
        break;
      case 'issuer_notfound_unavailable':
        status = evaluateNotFoundVsUnavailable(bc.payload as IssuerHistoryInput).status;
        break;
      case 'issuer_cross_tool':
        status = evaluateCrossToolConsistency(bc.payload as IssuerHistoryInput).status;
        break;
      case 'issuer_privacy':
        status = evaluatePrivacyGate(bc.payload as IssuerHistoryInput).status;
        break;
    }
    if (bc.category === 'defect' && status === 'FAIL') cDefects += 1;
    if (bc.category === 'insufficient_evidence' && status === 'REVIEW') cInsufficientReview += 1;
    if (status === 'UNCOVERED') cUncovered += 1;
  }
  const cMs = Number((performance.now() - cStart).toFixed(3));

  return {
    method_b: {
      defects_detected: bDefects,
      total_defects: 12,
      insufficient_review_count: bInsufficientReview,
      total_insufficient: 4,
      uncovered_count: bUncovered,
      execution_ms: bMs,
    },
    method_c: {
      defects_detected: cDefects,
      total_defects: 12,
      insufficient_review_count: cInsufficientReview,
      total_insufficient: 4,
      uncovered_count: cUncovered,
      execution_ms: cMs,
    },
  };
}

function main() {
  const methodBLoc = countNonEmptyCodeLines('evaluator/method-b-tabular.ts');
  const methodCLocRegistry = countNonEmptyCodeLines('core/rules/registry.ts');
  const methodCLocInvoiceAdapter = countNonEmptyCodeLines('core/adapters/jp-invoice.ts');
  const methodCLocIssuerAdapter = countNonEmptyCodeLines('core/adapters/jp-issuer.ts');
  const methodCLocStatus = countNonEmptyCodeLines('core/engine/status.ts');

  const issuerRuleIds = RULES.filter((r) => r.profile === 'jp-issuer').map((r) => r.rule_id);
  const coverage = measureCoverageAndLatency();

  const report = {
    generated_at: new Date().toISOString(),
    rule_set_version: RULE_SET_VERSION,
    total_rules: RULES.length,
    jp_issuer_rule_count: issuerRuleIds.length,
    human_time_measured: false,
    human_time_status: 'UNVERIFIED (record manually per docs/time-trial-protocol.md §3)',
    llm_calls: 0,
    api_cost_jpy: 0,
    source_surface_loc: {
      method_b_tabular_ts: methodBLoc,
      method_c_registry_ts: methodCLocRegistry,
      method_c_jp_invoice_adapter_ts: methodCLocInvoiceAdapter,
      method_c_jp_issuer_adapter_ts: methodCLocIssuerAdapter,
      method_c_engine_status_ts: methodCLocStatus,
    },
    scenarios: {
      scenario_1_second_path_propagation: {
        description: '同一境界条件を lookup_invoice_issuer から verify_counterparty（2経路目）へ適用',
        method_b: {
          edit_units_estimate: 2,
          automatic_sync_surfaces: [],
          automatic_sync_count: 0,
          cross_tool_parity_checked: false,
          note: '経路ごとに表形式テストを手動複製する必要があり、MCP / CLI / UI への自動反映なし。',
        },
        method_c: {
          edit_units_estimate: 1,
          automatic_sync_surfaces: [
            'mcp_tools (takumi_verify_case / list_rules / get_evidence / compare_results)',
            'cli (takumi verify / verify-all / list-rules)',
            'mcp_apps_ui (ui://takumi-loop/result.html)',
            'cross_tool_parity (JP-ISSUER-05-CROSS-TOOL)',
          ],
          automatic_sync_count: 4,
          cross_tool_parity_checked: true,
          note: '単一正本（core/rules/registry.ts + core/adapters/jp-issuer.ts）の判定ロジックを複数経路・複数インタフェースで共有。',
        },
      },
      scenario_2_single_rule_update: {
        description: 'JP-ISSUER-03-FUTURE-EXPIRE または JP-ISSUER-07 の根拠・版番号・期待判定1件更新',
        method_b: {
          canonical_files_to_edit: ['tests/table-path-1', 'tests/table-path-2'],
          canonical_file_count: 2,
          sha256_provenance_enforced: false,
          automatic_ui_evidence_sync: false,
        },
        method_c: {
          canonical_files_to_edit: ['core/rules/registry.ts', 'core/adapters/jp-issuer.ts'],
          canonical_file_count: 2,
          sha256_provenance_enforced: true,
          automatic_ui_evidence_sync: true,
        },
      },
    },
    coverage_and_latency: coverage,
    section_15_note:
      'Section 15 選択基準1は mcp-houjin-bangou#188 で達成済み。選択基準2（人間工数30%削減）は本レポートの構造指標だけでは確定しないため UNVERIFIED を維持する。',
  };

  mkdirSync('reports', { recursive: true });
  writeFileSync('reports/effort-comparison-report.json', JSON.stringify(report, null, 2) + '\n', 'utf8');
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

main();
