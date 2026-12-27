#!/usr/bin/env node
/**
 * Antigravity PostToolUse Hook — Takumi Loop Lightweight Check
 *
 * 編集後の軽量な構文・JSON整合性チェックと、関連する検証規則IDの通知のみを行う。
 * exit code 0 で JSON を返す。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { hasUnrelatedProjectMarker } from './hook-scope.mjs';

const isClaudeHost =
  process.env.TAKUMI_HOOK_HOST === 'claude' ||
  process.argv.includes('--host=claude') ||
  (process.argv.includes('--host') &&
    process.argv[process.argv.indexOf('--host') + 1] === 'claude');

function respond(payload) {
  const out =
    isClaudeHost && payload.systemMessage
      ? {
          continue: true,
          hookSpecificOutput: {
            hookEventName: 'PostToolUse',
            additionalContext: payload.systemMessage,
          },
        }
      : payload;
  process.stdout.write(JSON.stringify(out) + '\n');
  process.exit(0);
}

function detectRelatedRules(filePath) {
  const p = filePath.replace(/\\/g, '/').toLowerCase();
  const rules = [];
  if (p.includes('invoice') || p.includes('pint') || p.includes('geps') || p.includes('gecs')) {
    rules.push(
      'JP-INV-01-GEPS',
      'JP-INV-01-GECS',
      'JP-INV-01-PINT',
      'JP-INV-02-ROUNDING',
      'JP-INV-03-PINT-120',
      'JP-INV-04-TEMP-1PCT',
      'JP-INV-05-T-NUMBER',
    );
  }
  if (p.includes('issuer') || p.includes('counterparty') || p.includes('houjin')) {
    rules.push(
      'JP-ISSUER-01-BOUNDARY',
      'JP-ISSUER-02-REREGISTRATION',
      'JP-ISSUER-03-FUTURE-EXPIRE',
      'JP-ISSUER-04-NOTFOUND-UNAVAILABLE',
      'JP-ISSUER-05-CROSS-TOOL',
      'JP-ISSUER-06-PRIVACY',
      'JP-ISSUER-07-FUTURE-REG',
    );
  }
  return rules;
}

try {
  if (process.env.TAKUMI_HOOKS_DISABLED === '1') {
    respond({ continue: true });
  }

  const raw = readFileSync(0, 'utf8').trim();
  if (!raw) {
    respond({ continue: true });
  }

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    respond({
      continue: true,
      systemMessage: '[Takumi Loop] PostToolUse hook received invalid JSON.',
    });
  }

  const toolCall = event?.toolCall ?? event?.tool_call ?? null;
  const toolName = String(toolCall?.name ?? event?.tool_name ?? event?.toolName ?? '');
  if (!/write|edit|replace|patch/i.test(toolName)) {
    respond({ continue: true });
  }

  const toolInput =
    toolCall?.args ?? toolCall?.arguments ?? event?.tool_input ?? event?.toolInput ?? {};
  const targetRaw = String(
    toolInput?.Path ??
      toolInput?.path ??
      toolInput?.file_path ??
      toolInput?.TargetFile ??
      toolInput?.AbsolutePath ??
      toolInput?.FilePath ??
      '',
  );
  const agentCwd = String(event?.cwd ?? '');

  if (!targetRaw) {
    respond({ continue: true });
  }

  const resolvedTarget = isAbsolute(targetRaw)
    ? targetRaw
    : agentCwd
      ? resolve(agentCwd, targetRaw)
      : targetRaw;

  const messages = [];
  const skipGenericSyntaxChecks = hasUnrelatedProjectMarker(agentCwd);

  if (!skipGenericSyntaxChecks && resolvedTarget.endsWith('.json') && existsSync(resolvedTarget)) {
    try {
      JSON.parse(readFileSync(resolvedTarget, 'utf8'));
    } catch (err) {
      messages.push(
        `JSON構文エラー検出 (${targetRaw}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (!skipGenericSyntaxChecks && /\.(m|c)?js$/i.test(resolvedTarget) && existsSync(resolvedTarget)) {
    const check = spawnSync(process.execPath, ['--check', resolvedTarget], {
      encoding: 'utf8',
      timeout: 3000,
    });
    if (check.status !== 0) {
      const firstErr = String(check.stderr ?? '').trim().split(/\r?\n/)[0] || 'syntax error';
      messages.push(`JS構文エラー検出 (${targetRaw}): ${firstErr}`);
    }
  }

  const related = detectRelatedRules(targetRaw);
  if (related.length > 0) {
    messages.push(`関連検証規則: ${related.join(', ')}`);
  }

  if (messages.length > 0) {
    const advisory = `[Takumi Loop] ${messages.join(' | ')}`;
    if (!isClaudeHost && typeof event?.result === 'string') {
      respond({
        continue: true,
        systemMessage: advisory,
        overwriteResult: event.result ? `${event.result}\n\n${advisory}` : advisory,
      });
    }
    respond({
      continue: true,
      systemMessage: advisory,
    });
  }

  respond({ continue: true });
} catch {
  respond({ continue: true });
}
