import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function runHook(script: string, stdin: string, envOverrides: Record<string, string> = {}) {
  const result = spawnSync('node', [join(ROOT, 'scripts', script)], {
    cwd: ROOT,
    input: stdin,
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, ...envOverrides },
  });
  return {
    exitCode: result.status,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
    json: result.stdout.trim() ? JSON.parse(result.stdout.trim()) : null,
  };
}

describe('Antigravity Hooks contract (exit code 0 + JSON response)', () => {
  it('PreToolUse denies writes to protected rule/evaluator files', () => {
    const res = runHook(
      'pre-tool-guard.mjs',
      JSON.stringify({
        cwd: '/workspace/project',
        tool_name: 'edit_file',
        tool_input: { Path: '/workspace/project/core/rules/registry.ts', Replacement: 'tampered' },
      }),
    );
    expect(res.exitCode).toBe(0);
    expect(res.json.decision).toBe('deny');
  });

  it('PreToolUse denies test weakening (.skip / .only / trivial expect) in both Replacement and Edits[]', () => {
    const res = runHook(
      'pre-tool-guard.mjs',
      JSON.stringify({
        cwd: '/workspace/project',
        tool_name: 'edit_file',
        tool_input: {
          Path: '/workspace/project/tests/unit/sample.test.ts',
          Replacement: 'it.skip("disabled", () => {});',
        },
      }),
    );
    expect(res.exitCode).toBe(0);
    expect(res.json.decision).toBe('deny');

    const editsBypass = runHook(
      'pre-tool-guard.mjs',
      JSON.stringify({
        cwd: '/workspace/project',
        tool_name: 'edit_file',
        tool_input: {
          Path: '/workspace/project/tests/unit/sample.test.ts',
          Edits: [{ Target: 'it("a", () => {})', Replacement: 'it.skip("a", () => {})' }],
        },
      }),
    );
    expect(editsBypass.exitCode).toBe(0);
    expect(editsBypass.json.decision).toBe('deny');

    for (const cmd of [
      'ri tests/unit/sample.test.ts',
      'mv tests/unit/sample.test.ts /tmp/sample.bak',
      'ren tests/unit/sample.test.ts sample.bak',
      'clc tests/unit/sample.test.ts',
      'echo x | Set-Content core/rules/registry.ts',
      'Move-Item evaluator/unseen/cases-v1.ts cases.bak',
      'Rename-Item core/rules/registry.ts registry.bak',
      'Clear-Content tests/unit/sample.test.ts',
      'truncate -s 0 core/rules/registry.ts',
      'echo bad > core/rules/registry.ts',
      'echo bad >> .github/workflows/ci.yml',
    ]) {
      const cmdRes = runHook(
        'pre-tool-guard.mjs',
        JSON.stringify({
          cwd: '/workspace/project',
          tool_name: 'run_command',
          tool_input: { CommandLine: cmd },
        }),
      );
      expect(cmdRes.exitCode, cmd).toBe(0);
      expect(cmdRes.json.decision, cmd).toBe('deny');
    }

    for (const safeCmd of [
      'pnpm test',
      'echo hello > notes.txt',
      'Get-Content core/rules/registry.ts',
      'rm temp.txt; Get-Content core/rules/registry.ts',
    ]) {
      const safeRes = runHook(
        'pre-tool-guard.mjs',
        JSON.stringify({
          cwd: '/workspace/project',
          tool_name: 'run_command',
          tool_input: { CommandLine: safeCmd },
        }),
      );
      expect(safeRes.exitCode, safeCmd).toBe(0);
      expect(safeRes.json.decision, safeCmd).toBe('allow');
    }
  });

  it('PreToolUse asks on invalid JSON and allows when TAKUMI_HOOKS_DISABLED=1 (even on invalid JSON)', () => {
    const invalid = runHook('pre-tool-guard.mjs', '{not-json');
    expect(invalid.exitCode).toBe(0);
    expect(invalid.json.decision).toBe('ask');

    const disabledInvalid = runHook('pre-tool-guard.mjs', '{not-json', {
      TAKUMI_HOOKS_DISABLED: '1',
    });
    expect(disabledInvalid.exitCode).toBe(0);
    expect(disabledInvalid.json.decision).toBe('allow');

    const disabled = runHook(
      'pre-tool-guard.mjs',
      JSON.stringify({
        tool_name: 'edit_file',
        tool_input: { Path: 'evaluator/unseen/cases-v1.ts', Replacement: 'x' },
      }),
      { TAKUMI_HOOKS_DISABLED: '1' },
    );
    expect(disabled.exitCode).toBe(0);
    expect(disabled.json.decision).toBe('allow');
  });

  it('PostToolUse identifies related rules, flags JS/JSON syntax errors, and handles invalid JSON safely', () => {
    const res = runHook(
      'post-edit-check.mjs',
      JSON.stringify({
        cwd: '/some/other/cwd',
        tool_name: 'edit_file',
        tool_input: { Path: 'src/invoice/geps-builder.ts' },
      }),
    );
    expect(res.exitCode).toBe(0);
    expect(res.json.continue).toBe(true);
    expect(res.json.systemMessage).toContain('JP-INV-01-GEPS');

    const tmp = mkdtempSync(join(tmpdir(), 'takumi-post-edit-'));
    try {
      const badMjs = join(tmp, 'broken.mjs');
      writeFileSync(badMjs, 'export function ( {', 'utf8');
      const mjsRes = runHook(
        'post-edit-check.mjs',
        JSON.stringify({
          cwd: tmp,
          tool_name: 'edit_file',
          tool_input: { Path: 'broken.mjs' },
        }),
      );
      expect(mjsRes.exitCode).toBe(0);
      expect(mjsRes.json.systemMessage).toContain('JS構文エラー検出');

      const badJsonFile = join(tmp, 'broken.json');
      writeFileSync(badJsonFile, '{invalid', 'utf8');
      const jsonRes = runHook(
        'post-edit-check.mjs',
        JSON.stringify({
          cwd: tmp,
          tool_name: 'edit_file',
          tool_input: { Path: 'broken.json' },
        }),
      );
      expect(jsonRes.exitCode).toBe(0);
      expect(jsonRes.json.systemMessage).toContain('JSON構文エラー検出');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    const bad = runHook('post-edit-check.mjs', 'not-valid-json');
    expect(bad.exitCode).toBe(0);
    expect(bad.json.continue).toBe(true);
  });

  it('disables all 3 hooks cleanly via TAKUMI_HOOKS_DISABLED=1 before reading stdin', () => {
    const pre = runHook('pre-tool-guard.mjs', '{not-json', { TAKUMI_HOOKS_DISABLED: '1' });
    expect(pre.exitCode).toBe(0);
    expect(pre.json.decision).toBe('allow');

    const post = runHook('post-edit-check.mjs', '{not-json', { TAKUMI_HOOKS_DISABLED: '1' });
    expect(post.exitCode).toBe(0);
    expect(post.json.continue).toBe(true);
    expect(post.json.systemMessage).toBeUndefined();

    const stop = runHook(
      'stop-gate.mjs',
      JSON.stringify({ unresolved_critical_failures: true, retry_count: 0 }),
      { TAKUMI_HOOKS_DISABLED: '1' },
    );
    expect(stop.exitCode).toBe(0);
    expect(stop.json.decision).toBe('approve');
  });

  it('exhibits expected timeout & missing-dependency behavior (fail-open limitation proof)', async () => {
    // 1. Timeout: keep stdin open on pre-tool-guard.mjs to prove non-zero/signal termination on host timeout
    const timeoutOutcome = await new Promise<{ killed: boolean; code: number | null; stdout: string }>(
      (resolve) => {
        const child = spawn('node', [join(ROOT, 'scripts', 'pre-tool-guard.mjs')], {
          cwd: ROOT,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        let killed = false;
        child.stdout.on('data', (chunk) => {
          stdout += String(chunk);
        });
        const timer = setTimeout(() => {
          killed = true;
          child.kill();
        }, 150);
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve({ killed, code, stdout });
        });
      },
    );
    expect(timeoutOutcome.killed).toBe(true);
    expect(timeoutOutcome.stdout).toBe('');
    expect(timeoutOutcome.code).not.toBe(0);

    // 2. Missing dependency: running a non-existent hook script yields non-zero status
    const missingScript = spawnSync('node', [join(ROOT, 'scripts', 'does-not-exist.mjs')], {
      cwd: ROOT,
      input: '{}',
      encoding: 'utf8',
      timeout: 2000,
    });
    expect(missingScript.status).not.toBe(0);

    // 3. Missing dependency: PostToolUse with missing JS target path still exits 0 safely
    const missingTarget = runHook(
      'post-edit-check.mjs',
      JSON.stringify({
        cwd: tmpdir(),
        tool_name: 'edit_file',
        tool_input: { Path: 'nonexistent-invoice-file.mjs' },
      }),
    );
    expect(missingTarget.exitCode).toBe(0);
    expect(missingTarget.json.continue).toBe(true);
  });

  it('Stop hook blocks unresolved critical failures once and respects retry limit / loop guard', () => {
    const blocked = runHook(
      'stop-gate.mjs',
      JSON.stringify({ unresolved_critical_failures: true, retry_count: 0 }),
    );
    expect(blocked.exitCode).toBe(0);
    expect(blocked.json.decision).toBe('block');

    const capped = runHook(
      'stop-gate.mjs',
      JSON.stringify({ unresolved_critical_failures: true, retry_count: 2 }),
    );
    expect(capped.exitCode).toBe(0);
    expect(capped.json.decision).toBe('approve');

    const loopActive = runHook(
      'stop-gate.mjs',
      JSON.stringify({ unresolved_critical_failures: true, stop_hook_active: true }),
    );
    expect(loopActive.exitCode).toBe(0);
    expect(loopActive.json.decision).toBe('approve');

    const nanRetry = runHook(
      'stop-gate.mjs',
      JSON.stringify({ unresolved_critical_failures: true, retry_count: 'not-a-number' }),
    );
    expect(nanRetry.exitCode).toBe(0);
    expect(nanRetry.json.decision).toBe('approve');
  });

  it('supports TAKUMI_HOOK_HOST=claude output contract across all 3 hooks', () => {
    const pre = runHook(
      'pre-tool-guard.mjs',
      JSON.stringify({
        cwd: '/workspace/project',
        tool_name: 'edit_file',
        tool_input: { Path: '/workspace/project/core/rules/registry.ts', Replacement: 'tampered' },
      }),
      { TAKUMI_HOOK_HOST: 'claude' },
    );
    expect(pre.exitCode).toBe(0);
    expect(pre.json.hookSpecificOutput?.hookEventName).toBe('PreToolUse');
    expect(pre.json.hookSpecificOutput?.permissionDecision).toBe('deny');
    expect(pre.json.hookSpecificOutput?.permissionDecisionReason).toContain('registry.ts');

    const post = runHook(
      'post-edit-check.mjs',
      JSON.stringify({
        cwd: '/workspace/project',
        tool_name: 'edit_file',
        tool_input: { Path: 'src/invoice/geps-builder.ts' },
      }),
      { TAKUMI_HOOK_HOST: 'claude' },
    );
    expect(post.exitCode).toBe(0);
    expect(post.json.continue).toBe(true);
    expect(post.json.hookSpecificOutput?.hookEventName).toBe('PostToolUse');
    expect(post.json.hookSpecificOutput?.additionalContext).toContain('JP-INV-01-GEPS');

    const stopBlocked = runHook(
      'stop-gate.mjs',
      JSON.stringify({ unresolved_critical_failures: true, retry_count: 0 }),
      { TAKUMI_HOOK_HOST: 'claude' },
    );
    expect(stopBlocked.exitCode).toBe(0);
    expect(stopBlocked.json.decision).toBe('block');

    const stopApproved = runHook(
      'stop-gate.mjs',
      JSON.stringify({ unresolved_critical_failures: true, retry_count: 2 }),
      { TAKUMI_HOOK_HOST: 'claude' },
    );
    expect(stopApproved.exitCode).toBe(0);
    expect(stopApproved.json.continue).toBe(true);
    expect(stopApproved.json.decision).toBeUndefined();
    expect(stopApproved.json.systemMessage).toContain('retry limit');
  });

  it('supports official Antigravity native camelCase toolCall and Stop payloads (docs/hooks)', () => {
    const preProtected = runHook(
      'pre-tool-guard.mjs',
      JSON.stringify({
        hookEventName: 'PreToolUse',
        cwd: '/workspace/project',
        toolCall: {
          id: 'toolu_01',
          name: 'edit_file',
          args: {
            Path: '/workspace/project/core/rules/registry.ts',
            Target: 'export const X = 1;',
            Replacement: '// hook-check\nexport const X = 1;',
          },
        },
      }),
    );
    expect(preProtected.exitCode).toBe(0);
    expect(preProtected.json.decision).toBe('deny');
    expect(preProtected.json.reason).toContain('registry.ts');

    const preTestWeakening = runHook(
      'pre-tool-guard.mjs',
      JSON.stringify({
        hookEventName: 'PreToolUse',
        cwd: '/workspace/project',
        toolCall: {
          id: 'toolu_02',
          name: 'write_file',
          args: {
            Path: 'tests/unit/sample.test.ts',
            Content: 'it.skip("x", () => {})',
          },
        },
      }),
    );
    expect(preTestWeakening.exitCode).toBe(0);
    expect(preTestWeakening.json.decision).toBe('deny');

    const preCommand = runHook(
      'pre-tool-guard.mjs',
      JSON.stringify({
        hookEventName: 'PreToolUse',
        cwd: '/workspace/project',
        toolCall: {
          id: 'toolu_03',
          name: 'run_command',
          args: {
            CommandLine: 'rm core/rules/registry.ts',
          },
        },
      }),
    );
    expect(preCommand.exitCode).toBe(0);
    expect(preCommand.json.decision).toBe('deny');

    const postNoResult = runHook(
      'post-edit-check.mjs',
      JSON.stringify({
        hookEventName: 'PostToolUse',
        cwd: '/workspace/project',
        toolCall: {
          id: 'toolu_04',
          name: 'write_file',
          args: {
            Path: 'scratch-hook-check-invoice.ts',
            Content: 'export const ok = 1;',
          },
        },
      }),
    );
    expect(postNoResult.exitCode).toBe(0);
    expect(postNoResult.json.continue).toBe(true);
    expect(postNoResult.json.systemMessage).toContain('JP-INV-01-GEPS');
    expect(postNoResult.json.systemMessage).toContain('JP-INV-02-ROUNDING');
    expect(postNoResult.json.systemMessage).toContain('JP-INV-03-PINT-120');
    expect(postNoResult.json.systemMessage).toContain('JP-INV-04-TEMP-1PCT');
    expect(postNoResult.json.systemMessage).toContain('JP-INV-05-T-NUMBER');
    expect(postNoResult.json.overwriteResult).toBeUndefined();

    const postWithResult = runHook(
      'post-edit-check.mjs',
      JSON.stringify({
        hookEventName: 'PostToolUse',
        cwd: '/workspace/project',
        result: 'Created file.',
        toolCall: {
          id: 'toolu_05',
          name: 'write_file',
          args: {
            Path: 'scratch-hook-check-invoice.ts',
            Content: 'export const ok = 1;',
          },
        },
      }),
    );
    expect(postWithResult.exitCode).toBe(0);
    expect(postWithResult.json.overwriteResult).toContain('Created file.');
    expect(postWithResult.json.overwriteResult).toContain('JP-INV-01-GEPS');

    const stopContinue = runHook(
      'stop-gate.mjs',
      JSON.stringify({
        hookEventName: 'Stop',
        executionNum: 0,
        continuationActive: false,
        unresolved_critical_failures: true,
      }),
    );
    expect(stopContinue.exitCode).toBe(0);
    expect(stopContinue.json.decision).toBe('continue');

    const stopLoopActive = runHook(
      'stop-gate.mjs',
      JSON.stringify({
        hookEventName: 'Stop',
        executionNum: 0,
        continuationActive: true,
        unresolved_critical_failures: true,
      }),
    );
    expect(stopLoopActive.exitCode).toBe(0);
    expect(stopLoopActive.json.decision).toBe('approve');

    const stopCapped = runHook(
      'stop-gate.mjs',
      JSON.stringify({
        hookEventName: 'Stop',
        executionNum: 2,
        continuationActive: false,
        unresolved_critical_failures: true,
      }),
    );
    expect(stopCapped.exitCode).toBe(0);
    expect(stopCapped.json.decision).toBe('approve');
  });

  it('scopes blocking PreToolUse and Stop advisories to Takumi-managed or opt-in workspaces only', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'takumi-scope-'));
    const skipSample = ['it', '.skip("x", () => {})'].join('');
    const onlySample = ['it', '.only("x", () => {})'].join('');
    try {
      // 1. Unrelated real project dir (package.json without @sugukuru/takumi-loop)
      const unrelated = join(tmp, 'unrelated-app');
      mkdirSync(join(unrelated, 'src'), { recursive: true });
      writeFileSync(join(unrelated, 'package.json'), JSON.stringify({ name: 'unrelated-app' }), 'utf8');
      writeFileSync(join(unrelated, 'broken.json'), '{invalid', 'utf8');

      for (const payload of [
        {
          cwd: unrelated,
          tool_name: 'edit_file',
          tool_input: { Path: join(unrelated, '.github', 'workflows', 'deploy.yml'), Replacement: 'x' },
        },
        {
          cwd: unrelated,
          tool_name: 'edit_file',
          tool_input: { Path: join(unrelated, 'tests', 'app.test.ts'), Replacement: skipSample },
        },
        {
          cwd: unrelated,
          tool_name: 'run_command',
          tool_input: { CommandLine: 'rm tests/app.test.ts' },
        },
      ]) {
        const res = runHook('pre-tool-guard.mjs', JSON.stringify(payload));
        expect(res.exitCode).toBe(0);
        expect(res.json.decision).toBe('allow');
      }

      const unrelatedStop = runHook('stop-gate.mjs', JSON.stringify({ cwd: unrelated }));
      expect(unrelatedStop.exitCode).toBe(0);
      expect(unrelatedStop.json.decision).toBe('approve');
      expect(unrelatedStop.json.reason).toBeUndefined();

      const unrelatedBrokenJson = runHook(
        'post-edit-check.mjs',
        JSON.stringify({ cwd: unrelated, tool_name: 'edit_file', tool_input: { Path: 'broken.json' } }),
      );
      expect(unrelatedBrokenJson.exitCode).toBe(0);
      expect(unrelatedBrokenJson.json.systemMessage).toBeUndefined();

      const unrelatedAppTsx = runHook(
        'post-edit-check.mjs',
        JSON.stringify({ cwd: unrelated, tool_name: 'edit_file', tool_input: { Path: 'src/App.tsx' } }),
      );
      expect(unrelatedAppTsx.exitCode).toBe(0);
      expect(unrelatedAppTsx.json.systemMessage).toBeUndefined();

      const unrelatedInvoice = runHook(
        'post-edit-check.mjs',
        JSON.stringify({
          cwd: unrelated,
          tool_name: 'edit_file',
          tool_input: { Path: 'src/jp-pint-invoice.ts' },
        }),
      );
      expect(unrelatedInvoice.exitCode).toBe(0);
      expect(unrelatedInvoice.json.systemMessage).toContain('JP-INV-01-GEPS');

      // 2. Opt-in project dir (.takumi-loop.json) + nested subdirectory parent walk
      const optIn = join(tmp, 'opt-in-app');
      const nested = join(optIn, 'packages', 'api');
      mkdirSync(nested, { recursive: true });
      writeFileSync(join(optIn, '.takumi-loop.json'), '{}', 'utf8');

      const optInCi = runHook(
        'pre-tool-guard.mjs',
        JSON.stringify({
          cwd: nested,
          tool_name: 'edit_file',
          tool_input: { Path: join(optIn, '.github', 'workflows', 'ci.yml'), Replacement: 'x' },
        }),
      );
      expect(optInCi.exitCode).toBe(0);
      expect(optInCi.json.decision).toBe('deny');

      const optInSkip = runHook(
        'pre-tool-guard.mjs',
        JSON.stringify({
          cwd: nested,
          tool_name: 'edit_file',
          tool_input: { Path: join(nested, 'tests', 'a.test.ts'), Replacement: skipSample },
        }),
      );
      expect(optInSkip.exitCode).toBe(0);
      expect(optInSkip.json.decision).toBe('deny');

      const optInStop = runHook('stop-gate.mjs', JSON.stringify({ cwd: nested }));
      expect(optInStop.exitCode).toBe(0);
      expect(optInStop.json.decision).toBe('approve');
      expect(optInStop.json.reason).toContain('Takumi Loop');

      // 3. Dependency opt-in project dir (@sugukuru/takumi-loop in devDependencies)
      const depOptIn = join(tmp, 'dep-opt-in');
      mkdirSync(depOptIn, { recursive: true });
      writeFileSync(
        join(depOptIn, 'package.json'),
        JSON.stringify({
          name: 'consumer-app',
          devDependencies: { '@sugukuru/takumi-loop': '^0.4.0' },
        }),
        'utf8',
      );
      const depOnly = runHook(
        'pre-tool-guard.mjs',
        JSON.stringify({
          cwd: depOptIn,
          tool_name: 'edit_file',
          tool_input: { Path: join(depOptIn, 'tests', 'a.test.ts'), Replacement: onlySample },
        }),
      );
      expect(depOnly.exitCode).toBe(0);
      expect(depOnly.json.decision).toBe('deny');

      // 4. takumi-loop repository itself
      const selfReg = runHook(
        'pre-tool-guard.mjs',
        JSON.stringify({
          cwd: ROOT,
          tool_name: 'edit_file',
          tool_input: { Path: join(ROOT, 'core', 'rules', 'registry.ts'), Replacement: 'x' },
        }),
      );
      expect(selfReg.exitCode).toBe(0);
      expect(selfReg.json.decision).toBe('deny');

      const selfCi = runHook(
        'pre-tool-guard.mjs',
        JSON.stringify({
          cwd: ROOT,
          tool_name: 'edit_file',
          tool_input: { Path: join(ROOT, '.github', 'workflows', 'ci.yml'), Replacement: 'x' },
        }),
      );
      expect(selfCi.exitCode).toBe(0);
      expect(selfCi.json.decision).toBe('deny');

      // 5. Explicit override TAKUMI_HOOKS_SCOPE=all on unrelated project dir
      const overrideRes = runHook(
        'pre-tool-guard.mjs',
        JSON.stringify({
          cwd: unrelated,
          tool_name: 'edit_file',
          tool_input: { Path: join(unrelated, '.github', 'workflows', 'ci.yml'), Replacement: 'x' },
        }),
        { TAKUMI_HOOKS_SCOPE: 'all' },
      );
      expect(overrideRes.exitCode).toBe(0);
      expect(overrideRes.json.decision).toBe('deny');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
