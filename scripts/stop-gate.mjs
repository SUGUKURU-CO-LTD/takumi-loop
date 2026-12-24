#!/usr/bin/env node
/**
 * Antigravity Stop Hook — Takumi Loop Gate (Loop-bounded Advisory)
 *
 * 注意:
 * - ワークスペース内の自己申告ファイル（例: current_run.json）を最終合格証拠として信頼しない。
 * - Stop フックは必須検証の未実施通知と上限付きの再検証案内に限定する。
 * - 無限ループ防止のため stop_hook_active / 再試行上限を必ず尊重する。
 */
import { readFileSync } from 'node:fs';
import { isTakumiManagedWorkspace } from './hook-scope.mjs';

const MAX_STOP_RETRIES = 2;

const isClaudeHost =
  process.env.TAKUMI_HOOK_HOST === 'claude' ||
  process.argv.includes('--host=claude') ||
  (process.argv.includes('--host') &&
    process.argv[process.argv.indexOf('--host') + 1] === 'claude');

function respond(payload) {
  let out = payload;
  if (isClaudeHost) {
    if (payload.decision === 'block') {
      out = { decision: 'block', reason: payload.reason };
    } else if (payload.decision === 'approve') {
      out = {
        continue: true,
        ...(payload.reason ? { systemMessage: payload.reason } : {}),
      };
    }
  }
  process.stdout.write(JSON.stringify(out) + '\n');
  process.exit(0);
}

try {
  if (process.env.TAKUMI_HOOKS_DISABLED === '1') {
    respond({ decision: 'approve' });
  }

  const raw = readFileSync(0, 'utf8').trim();
  if (!raw) {
    respond({ decision: 'approve' });
  }

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    respond({
      decision: 'approve',
      reason: '[Takumi Loop] Stop hook received invalid JSON; skipping advisory to avoid blocking.',
    });
  }

  const agentCwd = String(event?.cwd ?? '');
  const hasIndependentFailures = Boolean(event?.unresolved_critical_failures);
  if (!isTakumiManagedWorkspace(agentCwd) && !hasIndependentFailures) {
    respond({ decision: 'approve' });
  }

  const retryCount = Number(
    event?.executionNum ?? event?.retry_count ?? event?.stop_retry_count ?? 0,
  );
  const stopHookActive = Boolean(event?.continuationActive ?? event?.stop_hook_active);

  // 無限ループ禁止（不正な retry_count / NaN も上限到達扱いで停止）
  if (stopHookActive || !Number.isFinite(retryCount) || retryCount >= MAX_STOP_RETRIES) {
    respond({
      decision: 'approve',
      reason: '[Takumi Loop] Stop hook retry limit reached; stopping advisory loop.',
    });
  }

  // 独立実行証拠が渡されていない場合は「未検証の自己申告を合格扱いしない」旨を案内
  if (hasIndependentFailures) {
    const decision = !isClaudeHost && event?.hookEventName === 'Stop' ? 'continue' : 'block';
    respond({
      decision,
      reason:
        '[Takumi Loop] 未解決の重大な検証失敗が報告されています。takumi_verify_case または CLI (`pnpm cli verify-all`) で独立再検証を実施してください（自己申告ファイルは合格証拠になりません）。',
    });
  }

  respond({
    decision: 'approve',
    reason:
      '[Takumi Loop] 完了前に必要に応じて `pnpm test` / `pnpm cli verify-all` / `agy plugin validate --strict .` で独立検証を実施してください。ワークスペース内の自己申告ファイルは最終合格証拠として扱いません。',
  });
} catch {
  respond({ decision: 'approve' });
}
