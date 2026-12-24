import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
