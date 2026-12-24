import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const CLI_JS = join(ROOT, 'dist', 'core', 'cli.js');

function runCli(args: string[]) {
  const res = spawnSync(process.execPath, [CLI_JS, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 10000,
  });
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
  };
}

describe('CLI JP PINT XML verification & takumi init', () => {
  it('enforces exit codes 0 / 1 / 2 / 3 across synthetic UBL 2.1 XML fixtures', () => {
    const pass = runCli([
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
    ]);
    expect(pass.status).toBe(0);
    expect(JSON.parse(pass.stdout).overall_status).toBe('PASS');

    const failDest = runCli([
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
    ]);
    expect(failDest.status).toBe(1);
    expect(JSON.parse(failDest.stdout).overall_status).toBe('FAIL');

    const reviewNoDest = runCli([
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/geps-valid.xml',
      '--format',
      'json',
    ]);
    expect(reviewNoDest.status).toBe(2);
    expect(JSON.parse(reviewNoDest.stdout).overall_status).toBe('REVIEW');

    const errXxe = runCli([
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/xxe-doctype-error.xml',
      '--destination',
      'GEPS',
      '--format',
      'json',
    ]);
    expect(errXxe.status).toBe(3);
    expect(JSON.parse(errXxe.stdout).error_code).toBe('XML_XXE_FORBIDDEN');

    const failPint120 = runCli([
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/pint120-missing-tax-rate-fail.xml',
      '--destination',
      'PRIVATE_COMPANY',
      '--spec',
      '1.2.0',
      '--format',
      'json',
    ]);
    expect(failPint120.status).toBe(1);
    expect(JSON.parse(failPint120.stdout).overall_status).toBe('FAIL');

    const failRound = runCli([
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/rounding-line-vs-rate-fail.xml',
      '--destination',
      'PRIVATE_COMPANY',
      '--rounding',
      'round_half_up',
      '--format',
      'json',
    ]);
    expect(failRound.status).toBe(1);
    expect(JSON.parse(failRound.stdout).overall_status).toBe('FAIL');

    const sarifFail = runCli([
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
      'sarif',
    ]);
    expect(sarifFail.status).toBe(1);
    const sarifJson = JSON.parse(sarifFail.stdout) as {
      version: string;
      runs: Array<{ results: Array<{ ruleId: string; level: string }> }>;
    };
    expect(sarifJson.version).toBe('2.1.0');
    expect(sarifJson.runs[0]?.results[0]?.ruleId).toBe('JP-INV-01-GECS');
    expect(sarifJson.runs[0]?.results[0]?.level).toBe('error');
  });

  it('generates safe dry-run configs for cursor / claude / github-actions and refuses overwriting', () => {
    const cursorRes = runCli(['init', '--host', 'cursor', '--dry-run']);
    expect(cursorRes.status).toBe(0);
    const cursorJson = JSON.parse(cursorRes.stdout) as {
      mcpServers?: { 'takumi-loop'?: { command: string; args: string[] } };
    };
    expect(cursorJson.mcpServers?.['takumi-loop']?.command).toBe('node');
    expect(cursorJson.mcpServers?.['takumi-loop']?.args[0]).toContain('index.js');

    const claudeRes = runCli(['init', '--host', 'claude', '--dry-run']);
    expect(claudeRes.status).toBe(0);
    expect(claudeRes.stdout).toContain('--host=claude');
    expect(claudeRes.stdout).not.toContain('TAKUMI_HOOK_HOST=claude');
    expect(() => JSON.parse(claudeRes.stdout)).not.toThrow();

    const ghaRes = runCli(['init', '--host', 'github-actions', '--dry-run']);
    expect(ghaRes.status).toBe(0);
    expect(ghaRes.stdout).toContain('mode: advisory');
    expect(ghaRes.stdout).toContain('takumi-verify');

    const actionYml = readFileSync(join(ROOT, '.github', 'actions', 'takumi-verify', 'action.yml'), 'utf8');
    expect(actionYml).toContain('mktemp');
    expect(actionYml).toContain('dist/core/cli.js');
    expect(actionYml).toContain('build');

    const tmp = mkdtempSync(join(tmpdir(), 'takumi-init-'));
    try {
      const existing = join(tmp, 'existing.json');
      writeFileSync(existing, '{"keep":true}\n', 'utf8');
      const blocked = runCli(['init', '--host', 'cursor', '--out', existing]);
      expect(blocked.status).toBe(3);
      expect(blocked.stderr).toContain('Refusing to overwrite');
      expect(readFileSync(existing, 'utf8')).toBe('{"keep":true}\n');

      const nestedReport = join(tmp, 'nested', 'dir', 'report.json');
      const reportRes = runCli([
        'verify',
        '--profile',
        'jp-invoice',
        '--input',
        'examples/jp-invoice/xml/geps-valid.xml',
        '--destination',
        'GEPS',
        '--expected-id',
        '2026-00012345',
        '--report',
        nestedReport,
        '--format',
        'json',
      ]);
      expect(reportRes.status).toBe(0);
      expect(JSON.parse(readFileSync(nestedReport, 'utf8')).overall_status).toBe('PASS');

      // Batch XML verification: PASS dir, FAIL dir (+SARIF +report), empty dir (ERROR), missing dir (ERROR)
      const passDir = join(tmp, 'batch-pass');
      const failDir = join(tmp, 'batch-fail');
      const emptyDir = join(tmp, 'batch-empty');
      mkdirSync(passDir, { recursive: true });
      mkdirSync(failDir, { recursive: true });
      mkdirSync(emptyDir, { recursive: true });
      copyFileSync(join(ROOT, 'examples/jp-invoice/xml/geps-valid.xml'), join(passDir, '01-geps.xml'));
      copyFileSync(join(ROOT, 'examples/jp-invoice/xml/geps-valid.xml'), join(passDir, '02-geps-copy.xml'));

      const batchPass = runCli([
        'verify',
        '--profile',
        'jp-invoice',
        '--batch',
        passDir,
        '--destination',
        'GEPS',
        '--expected-id',
        '2026-00012345',
        '--rounding',
        'round_half_up',
        '--format',
        'json',
      ]);
      expect(batchPass.status).toBe(0);
      const batchPassJson = JSON.parse(batchPass.stdout);
      expect(batchPassJson.overall_status).toBe('PASS');
      expect(batchPassJson.file_count).toBe(2);

      // Missing --expected-id under GEPS must fail-closed to REVIEW (exit 2)
      const batchReview = runCli([
        'verify',
        '--profile',
        'jp-invoice',
        '--batch',
        passDir,
        '--destination',
        'GEPS',
        '--format',
        'json',
      ]);
      expect(batchReview.status).toBe(2);
      expect(JSON.parse(batchReview.stdout).overall_status).toBe('REVIEW');

      copyFileSync(join(ROOT, 'examples/jp-invoice/xml/geps-valid.xml'), join(failDir, '01-pass.xml'));
      copyFileSync(join(ROOT, 'examples/jp-invoice/xml/gecs-with-geps-fail.xml'), join(failDir, '02-fail.xml'));
      const batchReportPath = join(tmp, 'reports', 'batch.json');
      const batchFailSarif = runCli([
        'verify',
        '--profile',
        'jp-invoice',
        '--batch',
        failDir,
        '--destination',
        'GECS',
        '--expected-id',
        '123456789',
        '--report',
        batchReportPath,
        '--format',
        'sarif',
      ]);
      expect(batchFailSarif.status).toBe(1);
      const batchSarifJson = JSON.parse(batchFailSarif.stdout);
      expect(batchSarifJson.version).toBe('2.1.0');
      expect(batchSarifJson.runs[0]?.results.length).toBeGreaterThanOrEqual(2);
      expect(JSON.parse(readFileSync(batchReportPath, 'utf8')).overall_status).toBe('FAIL');

      const batchEmpty = runCli(['verify', '--profile', 'jp-invoice', '--batch', emptyDir]);
      expect(batchEmpty.status).toBe(3);

      const batchMissing = runCli(['verify', '--profile', 'jp-invoice', '--batch', join(tmp, 'nope')]);
      expect(batchMissing.status).toBe(3);

      // Source freshness monitor offline dry-run
      const sourceCheck = spawnSync(
        process.execPath,
        [join(ROOT, 'scripts', 'check-sources.mjs'), '--offline-dry-run'],
        { cwd: ROOT, encoding: 'utf8', timeout: 10000 },
      );
      expect(sourceCheck.status).toBe(0);
      const sourceSummary = JSON.parse(sourceCheck.stdout) as {
        mode: string;
        unique_url_count: number;
        network_requests: number;
      };
      expect(sourceSummary.mode).toBe('offline-dry-run');
      expect(sourceSummary.network_requests).toBe(0);
      expect(sourceSummary.unique_url_count).toBeGreaterThanOrEqual(7);

      // S9 live demo runner
      const demoRun = spawnSync(
        process.execPath,
        [join(ROOT, 'scripts', 'run-s9-demo.mjs'), '--json'],
        { cwd: ROOT, encoding: 'utf8', timeout: 30000 },
      );
      expect(demoRun.status, demoRun.stderr).toBe(0);
      const demoJson = JSON.parse(demoRun.stdout) as {
        all_matched: boolean;
        notice: string;
        steps: Array<{ actual_status: string }>;
      };
      expect(demoJson.all_matched).toBe(true);
      expect(demoJson.steps).toHaveLength(5);
      expect(demoJson.steps.map((s) => s.actual_status)).toEqual([
        'FAIL',
        'REVIEW',
        'ERROR',
        'PASS',
        'PASS',
      ]);
      expect(demoJson.notice).toContain('UNVERIFIED');

      // U4 time-trial calculator: template, valid 50% reduction, zero T_B, and defect regression guard
      const tplRun = spawnSync(
        process.execPath,
        [join(ROOT, 'scripts', 'calc-time-trial.mjs'), '--template'],
        { cwd: ROOT, encoding: 'utf8', timeout: 10000 },
      );
      expect(tplRun.status).toBe(0);
      expect(JSON.parse(tplRun.stdout)).toHaveProperty('b_scenario1_min');

      const validTrialPath = join(tmp, 'u4-valid.json');
      writeFileSync(
        validTrialPath,
        JSON.stringify({
          operator: 'TEST-SYN',
          b_scenario1_min: 60,
          b_scenario2_min: 40,
          c_scenario1_min: 30,
          c_scenario2_min: 20,
          i_c_engine_min: 120,
          i_c_plugin_min: 60,
          i_b_init_min: 30,
          machine_wait_b_min: 2,
          machine_wait_c_min: 2,
          defects_b: 10,
          defects_c: 12,
          false_warnings_b: 0,
          false_warnings_c: 0,
        }),
        'utf8',
      );
      const calcValid = spawnSync(
        process.execPath,
        [join(ROOT, 'scripts', 'calc-time-trial.mjs'), '--input', validTrialPath, '--format', 'json'],
        { cwd: ROOT, encoding: 'utf8', timeout: 10000 },
      );
      expect(calcValid.status).toBe(0);
      const calcValidJson = JSON.parse(calcValid.stdout) as {
        t_b_min: number;
        t_c_min: number;
        delta_t_min: number;
        reduction_percent: number;
        i_c_total_min: number;
        break_even_changes: number;
        prerequisite_passed: boolean;
        meets_30pct_target: boolean;
      };
      expect(calcValidJson.t_b_min).toBe(100);
      expect(calcValidJson.t_c_min).toBe(50);
      expect(calcValidJson.delta_t_min).toBe(50);
      expect(calcValidJson.reduction_percent).toBe(50);
      expect(calcValidJson.i_c_total_min).toBe(150);
      expect(calcValidJson.break_even_changes).toBe(3);
      expect(calcValidJson.prerequisite_passed).toBe(true);
      expect(calcValidJson.meets_30pct_target).toBe(true);

      const zeroTbPath = join(tmp, 'u4-zero-tb.json');
      writeFileSync(
        zeroTbPath,
        JSON.stringify({
          operator: 'TEST-ZERO',
          b_scenario1_min: 0,
          b_scenario2_min: 0,
          c_scenario1_min: 10,
          c_scenario2_min: 5,
          i_c_engine_min: 10,
          i_c_plugin_min: 0,
          i_b_init_min: 0,
          machine_wait_b_min: 0,
          machine_wait_c_min: 0,
          defects_b: 0,
          defects_c: 0,
          false_warnings_b: 0,
          false_warnings_c: 0,
        }),
        'utf8',
      );
      const calcZero = spawnSync(
        process.execPath,
        [join(ROOT, 'scripts', 'calc-time-trial.mjs'), '--input', zeroTbPath],
        { cwd: ROOT, encoding: 'utf8', timeout: 10000 },
      );
      expect(calcZero.status).toBe(0);
      const calcZeroJson = JSON.parse(calcZero.stdout) as {
        reduction_percent: number | null;
        break_even_changes: number | null;
      };
      expect(calcZeroJson.reduction_percent).toBeNull();
      expect(calcZeroJson.break_even_changes).toBeNull();

      const regPath = join(tmp, 'u4-reg.json');
      writeFileSync(
        regPath,
        JSON.stringify({
          operator: 'TEST-REG',
          b_scenario1_min: 60,
          b_scenario2_min: 40,
          c_scenario1_min: 20,
          c_scenario2_min: 10,
          i_c_engine_min: 60,
          i_c_plugin_min: 0,
          i_b_init_min: 0,
          machine_wait_b_min: 0,
          machine_wait_c_min: 0,
          defects_b: 12,
          defects_c: 10,
          false_warnings_b: 0,
          false_warnings_c: 0,
        }),
        'utf8',
      );
      const calcReg = spawnSync(
        process.execPath,
        [join(ROOT, 'scripts', 'calc-time-trial.mjs'), '--input', regPath],
        { cwd: ROOT, encoding: 'utf8', timeout: 10000 },
      );
      expect(calcReg.status).toBe(0);
      const calcRegJson = JSON.parse(calcReg.stdout) as {
        prerequisite_passed: boolean;
        meets_30pct_target: boolean;
      };
      expect(calcRegJson.prerequisite_passed).toBe(false);
      expect(calcRegJson.meets_30pct_target).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
