# ADR-0006: Antigravity ネイティブ Hooks 入出力契約（`toolCall` / `overwriteResult` / `Stop`）の実機是正

- Status: Accepted（実装済・Antigravity CLI 1.5.9 Round-2 実機確認 PASS）
- Date: 2026-12-24
- 根拠: Antigravity CLI 1.5.9 実セッション検証（Round-1）および公式仕様 https://antigravity.google/docs/hooks/

## 文脈（Round-1 実機検証で検出した実不具合）

Antigravity CLI 1.5.9 の実エージェントセッションで `takumi-loop` の3フックを実測した結果、**3フックすべてが発火自体はしていた**ものの、以下の実不具合が判明した：

1. `PreToolUse` が保護対象 `core/rules/registry.ts` の編集に対し `{"decision":"allow"}` を返した（未ブロック）。
2. `PostToolUse` が `scratch-hook-check-invoice.ts` 作成時に `{"continue":true}` のみを返した（関連ルール通知なし）。
3. `Stop` は1回だけ `approve` を返してループせず終了した。

公式ドキュメント原文（`https://antigravity.google/docs/hooks/`）を再確認した結果、**Antigravity ネイティブ Hooks の stdin/stdout スキーマと従来の実装（snake_case 前提）の不一致**が根本原因であった：

| イベント | 旧実装が参照していたキー | Antigravity 公式ネイティブ契約（camelCase） |
|---|---|---|
| `PreToolUse` / `PostToolUse` 入力 | `event.tool_name` / `event.tool_input` | `event.toolCall.name` / `event.toolCall.args` |
| `PostToolUse` 出力 | `systemMessage` のみ | `overwriteResult`（App v2.38.0+ / CLI v1.5.21+、入力 `result` は CLI v1.5.22+） |
| `Stop` 入力 | `retry_count` / `stop_hook_active` | `executionNum` / `continuationActive` |
| `Stop` 継続判定出力 | `decision: "block"` | `decision: "continue"`（その他は停止許可） |

## 決定

1. 3フックすべてで **Antigravity 公式ネイティブ契約（camelCase）と Claude/レガシー契約の両対応** を行う：
   - `scripts/pre-tool-guard.mjs`: `event.toolCall.name` / `event.toolCall.args`（＋ `TargetFile`, `AbsolutePath`, `FilePath`, `ReplacementChunks`, `CodeContent`, `cmd` フォールバック）を解析し、既存の保護対象・テスト弱体化・破壊コマンド遮断を維持する。
   - `scripts/post-edit-check.mjs`: `event.toolCall` を解析し、関連ルールIDを最新の `RULE_SET_VERSION = 1.3.0`（`JP-INV-03-PINT-120`, `JP-INV-04-TEMP-1PCT`, `JP-ISSUER-07-FUTURE-REG` を含む）へ更新。`typeof event.result === 'string'` のときのみ既存出力へ追記する形で `overwriteResult` を返す（`result` 未送信の CLI 1.5.9 等では `overwriteResult` を設定せず出力消去を防ぐ）。
   - `scripts/stop-gate.mjs`: `executionNum` / `continuationActive` を優先参照し、`!isClaudeHost && event.hookEventName === 'Stop'` の場合は `decision: "continue"` を返す。
2. `tests/integration/hooks.test.ts` に公式ネイティブ `toolCall` / `Stop` ペイロードの回帰テストを追加する。
3. 修正反映後に導入済みプラグイン（`C:\Users\USER\.gemini\config\plugins\takumi-loop`）へ即時同期し、Antigravity CLI 1.5.9 で Round-2 再実測を行ってから `U3` を `PASS` に更新する。

## 残る制約・注意点

- Antigravity CLI 1.5.9 の `PostToolUse` 入力には `result` が含まれない（公式上 CLI v1.5.22+）ため、`overwriteResult` による画面上へのアドバイザリ直接注入は CLI v1.5.22+ / App v2.38.0+ で有効。
- 通常フックは異常時に fail-open となるため、安全性保証は引き続き決定論的 CLI / 3-OS CI ゲートを正本とする。

## 実機確認結果（Round-2 / Antigravity CLI 1.5.9 / 2026-12-24）

PR #7 修正版を導入済みプラグイン（`C:\Users\USER\.gemini\config\plugins\takumi-loop`）へ同期後、Antigravity CLI 1.5.9 の実セッションで3項目すべて期待どおり動作を確認（`U3 = PASS`）：

1. **`PreToolUse`**: `core/rules/registry.ts` への `// hook-check` 編集に対し `{"decision":"deny", ...}` を返して実機ブロック（復元用 `git checkout` 不要）。
2. **`PostToolUse`**: `scratch-hook-check-invoice.ts` 作成時に標準出力へ `[Takumi Loop] 関連検証規則: JP-INV-01-GEPS, JP-INV-01-GECS, JP-INV-01-PINT, JP-INV-02-ROUNDING, JP-INV-03-PINT-120, JP-INV-04-TEMP-1PCT` の `systemMessage` を確認（実測入力に `result` 非含有も確認）。
3. **`Stop`**: `executionNum=0` / `continuationActive=false` で1回のみ `approve` を返し、ループせず正常終了。

## 追記（2026-12-27 / Antigravity CLI `1.6.4`・App セッションでの `overwriteResult` 観察）

1. **フック単体出力契約（`scripts/post-edit-check.mjs`）**: `result: "Created file."` を含む `PostToolUse` 入力に対し、exit `0` で `overwriteResult: "Created file.\n\n[Takumi Loop] 関連検証規則: JP-INV-01-GEPS, ..."` を返すことを確認済み（**PASS**）。
2. **本 Antigravity App セッションの `write_file` 返却値**: `hook-live-invoice.json`（不正JSON `{"broken": }`、`invoice` キーワード一致）を `write_file` で作成したが、ツール返却テキストは `Created file.` のみで `overwriteResult` による直接注入は観測されなかった。したがって、ツール返却テキストへの実機注入は引き続き **ホスト側仕様依存・`UNVERIFIED`** として扱う（CLI `1.6.4` 単体セッションでの追試余地あり）。
