import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function findBashExecutable(): string {
  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    ];
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
  }
  return 'bash';
}

function extractActionRunScript(): string {
  const yml = readFileSync(join(ROOT, '.github', 'actions', 'takumi-verify', 'action.yml'), 'utf8');
  const match = yml.match(/run:\s*\|\r?\n([\s\S]+)$/);
  if (!match?.[1]) {
    throw new Error('Could not extract run: script block from action.yml');
  }
  return match[1]
    .split(/\r?\n/)
    .map((line) => line.replace(/^        /, ''))
    .join('\n');
}

function parseOutputs(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    out[line.slice(0, idx)] = line.slice(idx + 1);
  }
  return out;
}

describe('takumi-verify Composite Action dogfooding (cross-OS bash)', () => {
  it('runs advisory FAIL, strict PASS, strict FAIL, and verify-all with unique mktemp report paths', () => {
    const bashExe = findBashExecutable();
    const script = extractActionRunScript();
    const tmp = mkdtempSync(join(tmpdir(), 'takumi-action-dogfood-'));
    try {
      const scriptPath = join(tmp, 'step.sh');
      writeFileSync(scriptPath, script, 'utf8');
      const actionPath = resolve(ROOT, '.github', 'actions', 'takumi-verify').replace(/\\/g, '/');

      const runCase = (label: string, extraEnv: Record<string, string>) => {
        const outFile = join(tmp, `${label}.out`);
        const sumFile = join(tmp, `${label}.sum`);
        writeFileSync(outFile, '', 'utf8');
        writeFileSync(sumFile, '', 'utf8');
        const res = spawnSync(bashExe, [scriptPath.replace(/\\/g, '/')], {
          cwd: ROOT,
          encoding: 'utf8',
          timeout: 30000,
          env: {
            ...process.env,
            RUNNER_TEMP: tmp.replace(/\\/g, '/'),
            GITHUB_OUTPUT: outFile.replace(/\\/g, '/'),
            GITHUB_STEP_SUMMARY: sumFile.replace(/\\/g, '/'),
            TAKUMI_ACTION_PATH: actionPath,
            TAKUMI_PROFILE: 'jp-invoice',
            TAKUMI_INPUT: '',
            TAKUMI_BATCH: '',
            TAKUMI_SARIF: 'false',
            TAKUMI_DESTINATION: 'UNSPECIFIED',
            TAKUMI_SPEC: '',
            TAKUMI_ROUNDING: '',
            TAKUMI_EXPECTED_ID: '',
            ...extraEnv,
          },
        });
        return {
          exit: res.status,
          stderr: res.stderr,
          outputs: parseOutputs(outFile),
          summary: readFileSync(sumFile, 'utf8'),
        };
      };

      const advFail = runCase('advisory-fail', {
        TAKUMI_MODE: 'advisory',
        TAKUMI_INPUT: 'examples/jp-invoice/xml/gecs-with-geps-fail.xml',
        TAKUMI_DESTINATION: 'GECS',
        TAKUMI_EXPECTED_ID: '123456789',
      });
      expect(advFail.exit, advFail.stderr).toBe(0);
      expect(advFail.outputs['status']).toBe('FAIL');
      expect(advFail.outputs['exit-code']).toBe('1');
      expect(advFail.summary).toContain('送信前値・構造の決定論的検証結果です');

      const strictPass = runCase('strict-pass', {
        TAKUMI_MODE: 'strict',
        TAKUMI_INPUT: 'examples/jp-invoice/xml/geps-valid.xml',
        TAKUMI_DESTINATION: 'GEPS',
        TAKUMI_EXPECTED_ID: '2026-00012345',
        TAKUMI_ROUNDING: 'round_half_up',
      });
      expect(strictPass.exit, strictPass.stderr).toBe(0);
      expect(strictPass.outputs['status']).toBe('PASS');
      expect(strictPass.outputs['exit-code']).toBe('0');
      expect(strictPass.outputs['report-path']).toBeTruthy();
      expect(strictPass.outputs['report-path']).not.toBe(advFail.outputs['report-path']);
      expect(strictPass.outputs['report-path']?.endsWith('.json')).toBe(true);

      const strictFail = runCase('strict-fail', {
        TAKUMI_MODE: 'strict',
        TAKUMI_INPUT: 'examples/jp-invoice/xml/gecs-with-geps-fail.xml',
        TAKUMI_DESTINATION: 'GECS',
        TAKUMI_EXPECTED_ID: '123456789',
      });
      expect(strictFail.exit, strictFail.stderr).toBe(1);
      expect(strictFail.outputs['status']).toBe('FAIL');
      expect(strictFail.outputs['exit-code']).toBe('1');

      const verifyAll = runCase('verify-all-advisory', {
        TAKUMI_MODE: 'advisory',
        TAKUMI_PROFILE: 'verify-all',
      });
      expect(verifyAll.exit, verifyAll.stderr).toBe(0);
      expect(verifyAll.outputs['status']).toBe('ERROR');
      expect(verifyAll.outputs['exit-code']).toBe('3');
      expect(verifyAll.outputs['report-path']).not.toBe(advFail.outputs['report-path']);
      expect(verifyAll.outputs['report-path']).not.toBe(strictPass.outputs['report-path']);
      expect(verifyAll.outputs['report-path']).not.toBe(strictFail.outputs['report-path']);
      expect(verifyAll.outputs['sarif-path']).toBe('');

      // 1. batch-pass-sarif (uses the 3 OpenPeppol-compat synthetic fixtures)
      const batchDir = join(tmp, 'batch-xml');
      mkdirSync(batchDir, { recursive: true });
      for (const fx of [
        'doc-allowance-charge-pass.xml',
        'foreign-currency-tax-acct-pass.xml',
        'return-negative-amount-pass.xml',
      ]) {
        copyFileSync(join(ROOT, 'examples', 'jp-invoice', 'xml', fx), join(batchDir, fx));
      }
      const batchSarif = runCase('batch-pass-sarif', {
        TAKUMI_MODE: 'strict',
        TAKUMI_BATCH: batchDir.replace(/\\/g, '/'),
        TAKUMI_DESTINATION: 'PRIVATE_COMPANY',
        TAKUMI_ROUNDING: 'round_half_up',
        TAKUMI_SARIF: 'true',
      });
      expect(batchSarif.exit, batchSarif.stderr).toBe(0);
      expect(batchSarif.outputs['status']).toBe('PASS');
      expect(batchSarif.outputs['exit-code']).toBe('0');
      expect(batchSarif.outputs['sarif-path']?.endsWith('.sarif')).toBe(true);
      const batchSarifJson = JSON.parse(readFileSync(batchSarif.outputs['sarif-path']!, 'utf8')) as {
        version: string;
        runs: Array<{ invocations: Array<{ executionSuccessful: boolean }> }>;
      };
      expect(batchSarifJson.version).toBe('2.1.0');
      expect(batchSarifJson.runs[0]?.invocations[0]?.executionSuccessful).toBe(true);
      const batchReportJson = JSON.parse(readFileSync(batchSarif.outputs['report-path']!, 'utf8')) as {
        file_count: number;
      };
      expect(batchReportJson.file_count).toBe(3);

      // 2. advisory-fail-sarif
      const advFailSarif = runCase('advisory-fail-sarif', {
        TAKUMI_MODE: 'advisory',
        TAKUMI_INPUT: 'examples/jp-invoice/xml/gecs-with-geps-fail.xml',
        TAKUMI_DESTINATION: 'GECS',
        TAKUMI_EXPECTED_ID: '123456789',
        TAKUMI_SARIF: 'true',
      });
      expect(advFailSarif.exit, advFailSarif.stderr).toBe(0);
      expect(advFailSarif.outputs['status']).toBe('FAIL');
      expect(advFailSarif.outputs['exit-code']).toBe('1');
      const advFailSarifJson = JSON.parse(
        readFileSync(advFailSarif.outputs['sarif-path']!, 'utf8'),
      ) as {
        runs: Array<{ results: Array<{ ruleId: string; level: string }> }>;
      };
      expect(
        advFailSarifJson.runs[0]?.results.some(
          (r) => r.ruleId === 'JP-INV-01-GECS' && r.level === 'error',
        ),
      ).toBe(true);

      // 3. verify-all-sarif
      const verifyAllSarif = runCase('verify-all-sarif', {
        TAKUMI_MODE: 'advisory',
        TAKUMI_PROFILE: 'verify-all',
        TAKUMI_SARIF: 'true',
      });
      expect(verifyAllSarif.exit, verifyAllSarif.stderr).toBe(0);
      expect(verifyAllSarif.outputs['status']).toBe('ERROR');
      expect(verifyAllSarif.outputs['exit-code']).toBe('3');
      const verifyAllSarifJson = JSON.parse(
        readFileSync(verifyAllSarif.outputs['sarif-path']!, 'utf8'),
      ) as {
        version: string;
        runs: Array<{ results: unknown[] }>;
      };
      expect(verifyAllSarifJson.version).toBe('2.1.0');
      expect(verifyAllSarifJson.runs[0]?.results.length).toBeGreaterThan(0);

      // 4. both-input-and-batch-error
      const bothErr = runCase('both-input-and-batch-error', {
        TAKUMI_MODE: 'strict',
        TAKUMI_INPUT: 'examples/jp-invoice/xml/geps-valid.xml',
        TAKUMI_BATCH: batchDir.replace(/\\/g, '/'),
      });
      expect(bothErr.exit).toBe(3);
      expect(bothErr.outputs['status']).toBe('ERROR');
      expect(bothErr.outputs['exit-code']).toBe('3');
      expect(bothErr.outputs['sarif-path']).toBe('');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
