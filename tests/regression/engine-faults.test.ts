import { describe, expect, it } from 'vitest';
import { runSyntheticVerification } from '../../core/engine/index.js';

describe('Engine fault injection regression tests (6 faults — NEVER PASS)', () => {
  const baseCase = ['inv01-gecs-fixed-pass'] as const;

  it('1. zero executed results → ERROR (exit 3)', () => {
    const r = runSyntheticVerification(baseCase, undefined, { simulate_zero_executed: true });
    expect(r.overall_status).toBe('ERROR');
    expect(r.exit_code).toBe(3);
  });

  it('2. missing required result → ERROR (exit 3)', () => {
    const r = runSyntheticVerification(baseCase, undefined, {
      simulate_missing_result_id: 'res:inv01-gecs-fixed-pass:JP-INV-01-GECS',
    });
    expect(r.overall_status).toBe('ERROR');
    expect(r.exit_code).toBe(3);
    expect(r.integrity.missing_result_ids.length).toBe(1);
  });

  it('3. duplicate result ID → ERROR (exit 3)', () => {
    const r = runSyntheticVerification(baseCase, undefined, { simulate_duplicate_result_id: true });
    expect(r.overall_status).toBe('ERROR');
    expect(r.exit_code).toBe(3);
    expect(r.integrity.duplicate_result_ids.length).toBe(1);
  });

  it('4. stale commit SHA → ERROR (exit 3)', () => {
    const r = runSyntheticVerification(baseCase, undefined, {
      target_commit_sha: 'deadbeef',
      expected_commit_sha: 'cafebabe',
    });
    expect(r.overall_status).toBe('ERROR');
    expect(r.exit_code).toBe(3);
    expect(r.integrity.stale_commit_detected).toBe(true);
  });

  it('5. rule version mismatch → ERROR (exit 3)', () => {
    const r = runSyntheticVerification(baseCase, undefined, {
      expected_rule_set_version: '0.0.1',
    });
    expect(r.overall_status).toBe('ERROR');
    expect(r.exit_code).toBe(3);
    expect(r.integrity.rule_version_mismatch).toBe(true);
  });

  it('6. timeout / interrupted → ERROR (exit 3)', () => {
    const timedOut = runSyntheticVerification(baseCase, undefined, { simulate_timeout: true });
    expect(timedOut.overall_status).toBe('ERROR');
    expect(timedOut.exit_code).toBe(3);

    const interrupted = runSyntheticVerification(baseCase, undefined, {
      simulate_interrupted: true,
    });
    expect(interrupted.overall_status).toBe('ERROR');
    expect(interrupted.exit_code).toBe(3);
  });
});
