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

  it('supports jp-issuer --format sarif, --format text, and default json backwards compatibility', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'takumi-issuer-fmt-'));
    try {
      const ndjsonPath = join(tmp, 'issuer.ndjson');
      const record = {
        registration_number: 'T9990000000004',
        reference_date: '2026-11-30',
        data_as_of: '2026-11-30',
        nta_zenken_future_date_confirmed: true,
        future_registration_policy: 'strict_as_of',
        source_rows: [
          {
            sequence_number: 1,
            process: '01',
            kind: '2',
            registration_date: '2027-04-01',
            update_date: '2026-11-20',
            cancel_date: null,
            expire_date: null,
            latest: '1',
          },
        ],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          was_registered_on_reference_date: false,
        },
      };
      writeFileSync(ndjsonPath, JSON.stringify(record) + '\n', 'utf8');

      // Default (omitted --format) remains JSON for backwards compatibility
      const defaultRes = runCli(['verify', '--profile', 'jp-issuer', '--input', ndjsonPath]);
      expect(defaultRes.status).toBe(1);
      const defaultJson = JSON.parse(defaultRes.stdout) as {
        profile: string;
        overall_status: string;
        exit_code: number;
      };
      expect(defaultJson.profile).toBe('jp-issuer');
      expect(defaultJson.overall_status).toBe('FAIL');
      expect(defaultJson.exit_code).toBe(1);

      // --format sarif emits valid SARIF 2.1.0 with registration_number and normalized path
      const sarifRes = runCli([
        'verify',
        '--profile',
        'jp-issuer',
        '--input',
        ndjsonPath,
        '--format',
        'sarif',
      ]);
      expect(sarifRes.status).toBe(1);
      const sarifJson = JSON.parse(sarifRes.stdout) as {
        version: string;
        runs: Array<{
          properties: { overall_status: string; llm_calls: number };
          results: Array<{
            ruleId: string;
            level: string;
            properties: { registration_number: string };
            locations?: Array<{ physicalLocation: { artifactLocation: { uri: string } } }>;
          }>;
        }>;
      };
      expect(sarifJson.version).toBe('2.1.0');
      expect(sarifJson.runs[0]?.properties.overall_status).toBe('FAIL');
      expect(sarifJson.runs[0]?.properties.llm_calls).toBe(0);
      expect(
        sarifJson.runs[0]?.results.some(
          (r) =>
            r.ruleId === 'JP-ISSUER-07-FUTURE-REG' &&
            r.level === 'error' &&
            r.properties.registration_number === 'T9990000000004' &&
            r.locations?.[0]?.physicalLocation.artifactLocation.uri === ndjsonPath.replace(/\\/g, '/'),
        ),
      ).toBe(true);

      // --format text emits concise summary with status, counts, non-PASS rule finding, and 未検証の範囲
      const textRes = runCli([
        'verify',
        '--profile',
        'jp-issuer',
        '--input',
        ndjsonPath,
        '--format',
        'text',
      ]);
      expect(textRes.status).toBe(1);
      expect(textRes.stdout).toContain('Verification Status: FAIL (exit=1)');
      expect(textRes.stdout).toContain('Counts: PASS=');
      expect(textRes.stdout).toContain('[FAIL] T9990000000004 JP-ISSUER-07-FUTURE-REG:');
      expect(textRes.stdout).toContain('未検証の範囲');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('supports v0.6.1 --issuer-type, --check-t-number, --schematron, and --profile jp-pint-schematron', () => {
    const corpFail = runCli([
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/t-number-corp-checksum-fail.xml',
      '--destination',
      'PRIVATE_COMPANY',
      '--issuer-type',
      'corporation',
      '--format',
      'json',
    ]);
    expect(corpFail.status).toBe(1);
    const corpFailJson = JSON.parse(corpFail.stdout) as {
      overall_status: string;
      results: Array<{ rule_id: string; status: string }>;
    };
    expect(corpFailJson.overall_status).toBe('FAIL');
    expect(
      corpFailJson.results.some((r) => r.rule_id === 'JP-INV-05-T-NUMBER' && r.status === 'FAIL'),
    ).toBe(true);

    const unspecReview = runCli([
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/t-number-non-mod9-unspecified-review.xml',
      '--destination',
      'PRIVATE_COMPANY',
      '--format',
      'json',
    ]);
    expect(unspecReview.status).toBe(2);
    expect(JSON.parse(unspecReview.stdout).overall_status).toBe('REVIEW');

    const forceMissingT = runCli([
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/geps-valid.xml',
      '--destination',
      'GEPS',
      '--expected-id',
      '2026-00012345',
      '--check-t-number',
      '--format',
      'json',
    ]);
    expect(forceMissingT.status).toBe(2);
    expect(JSON.parse(forceMissingT.stdout).overall_status).toBe('REVIEW');

    const schCombinedPass = runCli([
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/peppol-schematron-full-valid.xml',
      '--destination',
      'PRIVATE_COMPANY',
      '--schematron',
      '--format',
      'json',
    ]);
    expect(schCombinedPass.status).toBe(0);
    expect(JSON.parse(schCombinedPass.stdout).overall_status).toBe('PASS');

    const schStandaloneSarif = runCli([
      'verify',
      '--profile',
      'jp-pint-schematron',
      '--input',
      'examples/jp-invoice/xml/peppol-schematron-full-valid.xml',
      '--format',
      'sarif',
    ]);
    expect(schStandaloneSarif.status).toBe(0);
    const schSarifJson = JSON.parse(schStandaloneSarif.stdout) as {
      version: string;
      runs: Array<{ properties: { profile: string; overall_status: string } }>;
    };
    expect(schSarifJson.version).toBe('2.1.0');
    expect(schSarifJson.runs[0]?.properties.profile).toBe('jp-pint-schematron');
    expect(schSarifJson.runs[0]?.properties.overall_status).toBe('PASS');

    const invalidIssuerType = runCli([
      'verify',
      '--profile',
      'jp-invoice',
      '--input',
      'examples/jp-invoice/xml/geps-valid.xml',
      '--issuer-type',
      'bogus',
    ]);
    expect(invalidIssuerType.status).toBe(3);
  });

  it('prints current package version for --version, -v, and version', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
    for (const flag of ['--version', '-v', 'version']) {
      const res = runCli([flag]);
      expect(res.status).toBe(0);
      expect(res.stdout.trim()).toBe(pkg.version);
    }
  });
});
