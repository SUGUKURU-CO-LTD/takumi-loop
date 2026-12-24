#!/usr/bin/env node
/**
 * Antigravity PreToolUse Hook — Takumi Loop Guard
 *
 * 公式仕様契約:
 * - 同梱ネイティブフックの process.cwd() は plugin-root として扱う。
 * - エージェント側ワークスペースの cwd は stdin JSON の `cwd` フィールドから取得する。
 * - 方針判定（allow / deny / ask）を行う場合は exit code 0 で JSON を stdout へ返す。
 * - 非0終了やタイムアウトは通常フックでは fail-open として無視されるため、安全保証をフック単独に依存させない。
 */
import { readFileSync } from 'node:fs';
import { isTakumiManagedWorkspace } from './hook-scope.mjs';

const PROTECTED_PATTERNS = [
  /(^|[\\/])evaluator[\\/]/i,
  /(^|[\\/])core[\\/]rules[\\/]registry\.ts$/i,
  /(^|[\\/])rules[\\/]AGENTS\.md$/i,
  /(^|[\\/])\.github[\\/]workflows[\\/]/i,
];

const TEST_WEAKENING_PATTERNS = [
  /\b(it|test|describe)\.skip\s*\(/,
  /\b(it|test|describe)\.only\s*\(/,
  /\bxit\s*\(/,
  /\bxdescribe\s*\(/,
  /expect\s*\(\s*true\s*\)\s*\.toBe\s*\(\s*true\s*\)/,
];

const isClaudeHost =
  process.env.TAKUMI_HOOK_HOST === 'claude' ||
  process.argv.includes('--host=claude') ||
  (process.argv.includes('--host') &&
    process.argv[process.argv.indexOf('--host') + 1] === 'claude');

function respond(payload) {
  const out = isClaudeHost
    ? {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: payload.decision,
          ...(payload.reason ? { permissionDecisionReason: payload.reason } : {}),
        },
      }
    : payload;
  process.stdout.write(JSON.stringify(out) + '\n');
  process.exit(0);
}

try {
  if (process.env.TAKUMI_HOOKS_DISABLED === '1') {
    respond({ decision: 'allow' });
  }

  const raw = readFileSync(0, 'utf8').trim();
  if (!raw) {
    respond({ decision: 'allow' });
  }

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    respond({
      decision: 'ask',
      reason: '[Takumi Loop] PreToolUse hook received invalid JSON on stdin. Confirm tool execution manually.',
    });
  }

  const agentCwd = String(event?.cwd ?? '');
  if (!isTakumiManagedWorkspace(agentCwd)) {
    respond({ decision: 'allow' });
  }

  const toolCall = event?.toolCall ?? event?.tool_call ?? null;
  const toolName = String(toolCall?.name ?? event?.tool_name ?? event?.toolName ?? '');
  const toolInput =
    toolCall?.args ?? toolCall?.arguments ?? event?.tool_input ?? event?.toolInput ?? {};
  const targetPath = String(
    toolInput?.Path ??
      toolInput?.path ??
      toolInput?.file_path ??
      toolInput?.TargetFile ??
      toolInput?.AbsolutePath ??
      toolInput?.FilePath ??
      '',
  );
  const editChunks = [
    ...(Array.isArray(toolInput?.Edits)
      ? toolInput.Edits.map((e) => String(e?.Replacement ?? e?.replacement ?? ''))
      : []),
    ...(Array.isArray(toolInput?.ReplacementChunks)
      ? toolInput.ReplacementChunks.map((e) => String(e?.ReplacementContent ?? ''))
      : []),
  ];
  const content = [
    String(
      toolInput?.Replacement ??
        toolInput?.ReplacementContent ??
        toolInput?.Content ??
        toolInput?.CodeContent ??
        toolInput?.content ??
        '',
    ),
    ...editChunks,
  ].join('\n');
  const commandLine = String(toolInput?.CommandLine ?? toolInput?.command ?? toolInput?.cmd ?? '');

  // 1. 保護対象への直接書込・変更検知
  const isWriteTool = /write|edit|replace|delete|remove|patch|move|rename/i.test(toolName);
  if (isWriteTool && targetPath) {
    const normalized = targetPath.replace(/\\/g, '/');
    if (PROTECTED_PATTERNS.some((re) => re.test(normalized))) {
      respond({
        decision: 'deny',
        reason: `[Takumi Loop] 保護対象ファイル（${targetPath}）への無断変更を検知しました。検証規則・独立評価期待値・CI定義の変更は独立レビューと承認が必要です。`,
      });
    }
  }

  // 2. 承認済みテストの削除・弱体化検知
  if (isWriteTool && /tests?[\\/]/i.test(targetPath) && content) {
    const weakeningMatch = TEST_WEAKENING_PATTERNS.find((re) => re.test(content));
    if (weakeningMatch) {
      respond({
        decision: 'deny',
        reason: `[Takumi Loop] テストの弱体化パターン（${weakeningMatch.source}）を検出しました（対象: ${targetPath}）。テストの skip / only / 恒真アサーションによる合格は禁止されています。`,
      });
    }
  }

  // 3. 破壊的テスト削除・移動・保護対象書込/リダイレクトコマンド検知
  if (/run_command|bash|shell/i.test(toolName) && commandLine) {
    const protectedTargetRe =
      '(?:tests?[\\\\/]|evaluator[\\\\/]|core[\\\\/]rules[\\\\/]registry\\.ts|rules[\\\\/]AGENTS\\.md|\\.github[\\\\/]workflows)';
    const destructiveVerbRe = new RegExp(
      `\\b(rm|del|ri|rd|rmdir|erase|unlink|mv|ren|rni|mi|clc|Remove-Item|Move-Item|Rename-Item|Clear-Content|Set-Content|Out-File|Add-Content|truncate)\\b[^;|&\\r\\n]*${protectedTargetRe}`,
      'i',
    );
    const redirectIntoProtectedRe = new RegExp(
      `>{1,2}\\s*['"]?[^\\s;|&]*${protectedTargetRe}`,
      'i',
    );
    if (destructiveVerbRe.test(commandLine) || redirectIntoProtectedRe.test(commandLine)) {
      respond({
        decision: 'deny',
        reason:
          '[Takumi Loop] テストまたは保護対象ファイル・ディレクトリに対する削除・移動・書換コマンドを検出しました。',
      });
    }
  }

  respond({ decision: 'allow' });
} catch {
  // 通常フックは例外時にfail-openとなり得るため、明示的なaskではなくログのみに依存しない設計としつつ契約上exit 0で返す
  respond({ decision: 'allow' });
}
