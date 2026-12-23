import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runSyntheticVerification } from '../../core/engine/index.js';

const CLI_ENTRY = join(process.cwd(), 'dist', 'core', 'cli.js');

function runCli(args: string[]) {
  return spawnSync('node', [CLI_ENTRY, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 10000,
  });
}

describe('P0 acceptance flow & CLI exit codes (0/1/2/3)', () => {
  it('reproduces FAIL → PASS comparison, GEPS fail, REVIEW, NOT_APPLICABLE, and ERROR', () => {
    const gecsFail = runSyntheticVerification(['inv01-gecs-with-geps-fail']);
    expect(gecsFail.overall_status).toBe('FAIL');
    expect(gecsFail.exit_code).toBe(1);
    expect(gecsFail.comparison?.candidate_status).toBe('PASS');

    const gecsPass = runSyntheticVerification(
      ['inv01-gecs-fixed-pass'],
      'inv01-gecs-with-geps-fail',
    );
    expect(gecsPass.overall_status).toBe('PASS');
    expect(gecsPass.exit_code).toBe(0);

    const gepsFail = runSyntheticVerification(['inv01-geps-with-gecs-fail']);
    expect(gepsFail.overall_status).toBe('FAIL');

    const review = runSyntheticVerification(['inv01-destination-unspecified-review']);
    expect(review.overall_status).toBe('REVIEW');
    expect(review.exit_code).toBe(2);

    const na = runSyntheticVerification(['inv01-private-company-na']);
    expect(na.results[0]?.status).toBe('NOT_APPLICABLE');
    expect(na.overall_status).toBe('REVIEW');
    expect(na.exit_code).toBe(2);

    const err = runSyntheticVerification(['inv01-missing-result-error']);
    expect(err.overall_status).toBe('ERROR');
    expect(err.exit_code).toBe(3);
  });

  it('enforces CLI exit codes 0 (PASS), 1 (FAIL), 2 (REVIEW), 3 (ERROR)', () => {
    expect(runCli(['verify', '--case', 'inv01-gecs-fixed-pass', '--format', 'json']).status).toBe(0);
    expect(
      runCli(['verify', '--case', 'inv01-gecs-with-geps-fail', '--format', 'json']).status,
    ).toBe(1);
    expect(
      runCli(['verify', '--case', 'inv01-destination-unspecified-review', '--format', 'json'])
        .status,
    ).toBe(2);
    expect(
      runCli(['verify', '--case', 'inv01-missing-result-error', '--format', 'json']).status,
    ).toBe(3);
    expect(
      runCli(['verify', '--case', 'inv01-gecs-fixed-pass', '--format', 'invalid']).status,
    ).toBe(3);
  });

  it('validates jp-issuer NDJSON input and exits 3 (ERROR) on malformed/incomplete lines instead of 1 (FAIL)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'takumi-cli-ndjson-'));
    try {
      const badJson = join(tmp, 'bad.ndjson');
      writeFileSync(badJson, '{not-json\n', 'utf8');
      expect(
        runCli(['verify', '--profile', 'jp-issuer', '--input', badJson]).status,
      ).toBe(3);

      const incomplete = join(tmp, 'incomplete.ndjson');
      writeFileSync(incomplete, '{"registration_number":"T9990000000001"}\n', 'utf8');
      expect(
        runCli(['verify', '--profile', 'jp-issuer', '--input', incomplete]).status,
      ).toBe(3);

      const missing = join(tmp, 'does-not-exist.ndjson');
      expect(
        runCli(['verify', '--profile', 'jp-issuer', '--input', missing]).status,
      ).toBe(3);

      const valid = join(tmp, 'valid.ndjson');
      writeFileSync(
        valid,
        JSON.stringify({
          registration_number: 'T9990000000001',
          reference_date: '2026-10-01',
          data_as_of: '2026-10-01',
          nta_zenken_future_date_confirmed: false,
          source_rows: [
            {
              sequence_number: 1,
              process: '01',
              kind: '2',
              registration_date: '2023-10-01',
              cancel_date: null,
              expire_date: null,
              latest: '1',
            },
          ],
          observed_lookup: {
            kind: 'ok',
            status: 'registered',
            was_registered_on_reference_date: true,
          },
        }) + '\n',
        'utf8',
      );
      expect(
        runCli(['verify', '--profile', 'jp-issuer', '--input', valid]).status,
      ).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
