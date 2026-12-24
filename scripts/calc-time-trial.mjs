#!/usr/bin/env node
/**
 * Zero-dependency U4 human time-trial calculator for Takumi Loop (`docs/time-trial-protocol.md`).
 *
 * Never fabricates measurements or writes directly to docs; prints verified
 * JSON or Markdown tables from user-supplied measurement JSON.
 *
 * Usage:
 *   node scripts/calc-time-trial.mjs --template
 *   node scripts/calc-time-trial.mjs --input measured.json [--format json|markdown]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const TEMPLATE = {
  operator: '（計測担当者名を記入）',
  b_scenario1_min: 0,
  b_scenario2_min: 0,
  c_scenario1_min: 0,
  c_scenario2_min: 0,
  i_c_engine_min: 0,
  i_c_plugin_min: 0,
  i_b_init_min: 0,
  machine_wait_b_min: 0,
  machine_wait_c_min: 0,
  defects_b: 0,
  defects_c: 0,
  false_warnings_b: 0,
  false_warnings_c: 0,
};

const NUMERIC_FIELDS = [
  'b_scenario1_min',
  'b_scenario2_min',
  'c_scenario1_min',
  'c_scenario2_min',
  'i_c_engine_min',
  'i_c_plugin_min',
  'i_b_init_min',
  'machine_wait_b_min',
  'machine_wait_c_min',
  'defects_b',
  'defects_c',
  'false_warnings_b',
  'false_warnings_c',
];

function parseArgs(argv) {
  let template = false;
  let inputPath = null;
  let format = 'json';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--template') {
      template = true;
    } else if (arg === '--input' && i + 1 < argv.length) {
      inputPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--input=')) {
      inputPath = arg.slice('--input='.length);
    } else if (arg === '--format' && i + 1 < argv.length) {
      format = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--format=')) {
      format = arg.slice('--format='.length);
    }
  }

  return { template, inputPath, format };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function validateInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Input JSON must be an object.');
  }
  const clean = {
    operator: typeof raw.operator === 'string' && raw.operator.trim() ? raw.operator.trim() : '（未記入）',
  };
  for (const field of NUMERIC_FIELDS) {
    const val = raw[field];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      throw new Error(`Field "${field}" must be a finite non-negative number.`);
    }
    clean[field] = val;
  }
  return clean;
}

function calculate(m) {
  const tB = round2(m.b_scenario1_min + m.b_scenario2_min);
  const tC = round2(m.c_scenario1_min + m.c_scenario2_min);
  const deltaT = round2(tB - tC);
  const reductionPercent = tB === 0 ? null : round2(((tB - tC) / tB) * 100);
  const iCTotal = round2(m.i_c_engine_min + m.i_c_plugin_min - m.i_b_init_min);
  const breakEvenChanges = deltaT > 0 ? round2(iCTotal / deltaT) : null;
  const prerequisitePassed = m.defects_c >= m.defects_b;
  const meets30PctTarget =
    prerequisitePassed && reductionPercent !== null && reductionPercent >= 30;

  return {
    operator: m.operator,
    inputs: m,
    t_b_min: tB,
    t_c_min: tC,
    delta_t_min: deltaT,
    reduction_percent: reductionPercent,
    i_c_total_min: iCTotal,
    break_even_changes: breakEvenChanges,
    prerequisite_passed: prerequisitePassed,
    meets_30pct_target: meets30PctTarget,
    interpretation: !prerequisitePassed
      ? '前提条件未達（Cの検出誤り数がBを下回っています）'
      : reductionPercent === null
        ? '算出不可（T_B = 0）'
        : deltaT <= 0
          ? '時間では回収不可（ΔT <= 0）'
          : meets30PctTarget
            ? `保守基準30%以上削減を達成（${reductionPercent}% 削減、回収に必要な変更回数: ${breakEvenChanges}回）`
            : `30%削減目標未達（${reductionPercent}% 削減）`,
  };
}

function formatMarkdown(res) {
  const m = res.inputs;
  const pct = res.reduction_percent === null ? '算出不可' : `${res.reduction_percent}%`;
  const be = res.break_even_changes === null ? '算出不可 / 回収不可' : `${res.break_even_changes} 回`;
  return [
    '### U4 人間実作業時間 集計結果',
    '',
    `- **計測担当**: ${res.operator}`,
    `- **判定メモ**: ${res.interpretation}`,
    '',
    '| 群 | シナリオ1: 2経路目適用(分) | シナリオ2: 規則1件更新(分) | 人間作業 合計(分) | 機械待ち(分) | 検出誤り数 | 誤警告数 |',
    '|---|---:|---:|---:|---:|---:|---:|',
    `| B（通常テスト） | ${m.b_scenario1_min} | ${m.b_scenario2_min} | **${res.t_b_min}** | ${m.machine_wait_b_min} | ${m.defects_b} | ${m.false_warnings_b} |`,
    `| C（\`takumi-loop\`） | ${m.c_scenario1_min} | ${m.c_scenario2_min} | **${res.t_c_min}** | ${m.machine_wait_c_min} | ${m.defects_c} | ${m.false_warnings_c} |`,
    '',
    '| 指標 | 値 |',
    '|---|---:|',
    `| 1回あたり純削減時間 \`ΔT = T_B - T_C\` | ${res.delta_t_min} 分 |`,
    `| 保守工数削減率 | **${pct}** |`,
    `| C追加初期費用合計 \`I_C_total\` | ${res.i_c_total_min} 分 |`,
    `| 回収に必要な変更回数 | **${be}** |`,
    `| 前提条件（\`defects_c >= defects_b\`） | ${res.prerequisite_passed ? 'PASS' : 'FAIL'} |`,
    `| 目標（30%以上削減） | ${res.meets_30pct_target ? '達成' : '未達 / 算出不可'} |`,
  ].join('\n');
}

function main() {
  const { template, inputPath, format } = parseArgs(process.argv.slice(2));

  if (template) {
    console.log(JSON.stringify(TEMPLATE, null, 2));
    process.exit(0);
  }

  if (!inputPath) {
    console.error('Usage: node scripts/calc-time-trial.mjs --template | --input <file.json> [--format json|markdown]');
    process.exit(3);
  }
  if (format !== 'json' && format !== 'markdown') {
    console.error(`Invalid --format: ${format} (allowed: json, markdown)`);
    process.exit(3);
  }

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(resolve(inputPath), 'utf8'));
  } catch (err) {
    console.error(`[calc-time-trial] Failed to read/parse JSON: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(3);
  }

  let metrics;
  try {
    metrics = validateInput(parsed);
  } catch (err) {
    console.error(`[calc-time-trial] Validation error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(3);
  }

  const result = calculate(metrics);
  console.log(format === 'markdown' ? formatMarkdown(result) : JSON.stringify(result, null, 2));
  process.exit(0);
}

main();
