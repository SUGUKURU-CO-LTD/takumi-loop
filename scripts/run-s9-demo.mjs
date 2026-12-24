#!/usr/bin/env node
/**
 * Zero-dependency S9 live demo runner for Takumi Loop.
 *
 * Executes the 5 synthetic JP PINT XML verification steps via `dist/core/cli.js`
 * and verifies each step matches its expected exit code and overall_status.
 *
 * Usage:
 *   node scripts/run-s9-demo.mjs
 *   node scripts/run-s9-demo.mjs --json
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
const CLI_JS = join(ROOT_DIR, 'dist', 'core', 'cli.js');

const NOTICE =
  '※本デモは送信前の値・XML構造のみ検証します（合成データ）。実際のGEPS/GECS配送・受付結果、適法性・税務判断は対象外。人間実作業時間30%削減は UNVERIFIED です。';

const DEMO_STEPS = [
  {
    id: 'step1-gecs-fail',
    title: 'Step 1: GECS指定に対してGEPS出力（流用ミス再現）',
    args: [
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/gecs-with-geps-fail.xml',
      '--destination',
      'GECS',
      '--expected-id',
      '123456789',
      '--format',
      'json',
    ],
    expected_exit: 1,
    expected_status: 'FAIL',
  },
  {
    id: 'step2a-unspecified-review',
    title: 'Step 2a: 送信先未指定は推測せず保留',
    args: [
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/geps-valid.xml',
      '--format',
      'json',
    ],
    expected_exit: 2,
    expected_status: 'REVIEW',
  },
  {
    id: 'step2b-xxe-error',
    title: 'Step 2b: XXE / DOCTYPE 混入は即座に拒否',
    args: [
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/xxe-doctype-error.xml',
      '--destination',
      'GEPS',
      '--format',
      'json',
    ],
    expected_exit: 3,
    expected_status: 'ERROR',
    expected_error_code: 'XML_XXE_FORBIDDEN',
  },
  {
    id: 'step3a-geps-pass',
    title: 'Step 3a: 修正例（GEPS正常・税率別端数処理）を再検証',
    args: [
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/geps-valid.xml',
      '--destination',
      'GEPS',
      '--expected-id',
      '2026-00012345',
      '--rounding',
      'round_half_up',
      '--format',
      'json',
    ],
    expected_exit: 0,
    expected_status: 'PASS',
  },
  {
    id: 'step3b-openpeppol-allowance-pass',
    title: 'Step 3b: OpenPeppol互換（@jp-1・文書レベル値引加算）を再検証',
    args: [
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/doc-allowance-charge-pass.xml',
      '--destination',
      'PRIVATE_COMPANY',
      '--rounding',
      'round_half_up',
      '--format',
      'json',
    ],
    expected_exit: 0,
    expected_status: 'PASS',
  },
];

function main() {
  const asJson = process.argv.slice(2).includes('--json');

  if (!existsSync(CLI_JS)) {
    console.error(`[run-s9-demo] Built CLI not found at ${CLI_JS}. Run "pnpm build" first.`);
    process.exit(1);
  }

  const results = [];
  for (const step of DEMO_STEPS) {
    const proc = spawnSync(process.execPath, [CLI_JS, ...step.args], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      timeout: 15_000,
    });

    let parsed = null;
    try {
      parsed = JSON.parse(proc.stdout);
    } catch {
      parsed = null;
    }

    const actualStatus = parsed?.overall_status ?? 'ERROR';
    const actualErrorCode = parsed?.error_code ?? null;
    const matched =
      proc.status === step.expected_exit &&
      actualStatus === step.expected_status &&
      (step.expected_error_code === undefined || actualErrorCode === step.expected_error_code);

    results.push({
      id: step.id,
      title: step.title,
      expected_exit: step.expected_exit,
      actual_exit: proc.status,
      expected_status: step.expected_status,
      actual_status: actualStatus,
      expected_error_code: step.expected_error_code ?? null,
      actual_error_code: actualErrorCode,
      matched,
      rule_ids: Array.isArray(parsed?.results) ? parsed.results.map((r) => r.rule_id) : [],
    });
  }

  const allMatched = results.length === DEMO_STEPS.length && results.every((r) => r.matched);
  const report = {
    mode: 's9-live-demo',
    data_classification: 'synthetic_only',
    all_matched: allMatched,
    step_count: results.length,
    matched_count: results.filter((r) => r.matched).length,
    notice: NOTICE,
    executed_at: new Date().toISOString(),
    steps: results,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('=== Takumi Loop（匠）S9 ライブデモ実行結果 ===');
    console.log(NOTICE);
    console.log('');
    for (const r of results) {
      const mark = r.matched ? 'OK' : 'NG';
      const errNote = r.actual_error_code ? ` [${r.actual_error_code}]` : '';
      console.log(
        `[${mark}] ${r.title}\n     status=${r.actual_status} (expected ${r.expected_status}), exit=${r.actual_exit} (expected ${r.expected_exit})${errNote}`,
      );
    }
    console.log('');
    console.log(`結果: ${report.matched_count} / ${report.step_count} ステップ一致 (all_matched=${allMatched})`);
  }

  process.exit(allMatched ? 0 : 1);
}

main();
