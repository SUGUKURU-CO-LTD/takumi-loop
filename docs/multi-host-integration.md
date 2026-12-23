# Multi-Host Integration Guide — Takumi Loop（匠）

Takumi Loop（匠）の検証エンジン（`core/`）はホスト非依存の純粋 TypeScript / Node.js 設計です。Antigravity ネイティブプラグイン以外の環境から利用する際の接続構成と未検証範囲を示します。

## 1. GitHub Actions（CI ゲート）

同梱ワークフロー: [.github/workflows/ci.yml](../.github/workflows/ci.yml)

### CLI 終了コード契約
| 終了コード | ステータス | 意味 |
|---|---|---|
| `0` | `PASS` | 確認済み条件をすべて満たす |
| `1` | `FAIL` | 再現可能な仕様違反あり |
| `2` | `REVIEW` | 根拠・適用条件・判断材料不足（または全件対象外） |
| `3` | `ERROR` | 検証処理不成立（0件・欠落・重複・旧コミット・版不一致・タイムアウト・不正JSON等） |

### 利用例
```bash
# 合成デモ一括検証
node dist/core/cli.js verify-all --format json

# 単一ケース検証（比較付き）
node dist/core/cli.js verify --case inv01-gecs-with-geps-fail --compare inv01-gecs-fixed-pass

# 自社インボイスMCPの合成/匿名NDJSON検証
node dist/core/cli.js verify --profile jp-issuer --input observed.ndjson --report report.json
```

- 採点時の LLM API 呼び出しは **0回**、外部ネットワーク接続なし。
- 欠落・重複・タイムアウト・不正入力では絶対に `0`（`PASS`）を返さない fail-closed 設計。

## 2. Claude Code / Codex / Cursor（ローカル stdio MCP）

MCP Server エントリポイントは標準の stdio トランスポートを使用します。

```json
{
  "mcpServers": {
    "takumi-loop": {
      "command": "node",
      "args": ["/path/to/takumi-loop/dist/server/index.js"]
    }
  }
}
```

### UI 非対応クライアントでのフォールバック
- 全4ツール（`takumi_verify_case`, `takumi_list_rules`, `takumi_get_evidence`, `takumi_compare_results`）は MCP Apps の `_meta.ui.resourceUri` と同時に **プレーンテキスト `content`** および **`structuredContent`** を返却します。
- UI レンダリング非対応の CLI / ホストでも同じ検証結果・根拠・未検証範囲を確認できます。
- 許可リストID以外の引数（任意コマンド・ファイルパス・URL・期待値注入）は Zod `.strict()` スキーマで拒否されます。

### Hooks の互換注意点（ADR-0002）
- 同梱の `scripts/pre-tool-guard.mjs` は Antigravity ネイティブ契約（exit code `0` + `{ decision: 'allow' | 'deny' | 'ask' }`）で応答します。
- Claude Code 等へそのまま接続する場合は、`hookSpecificOutput.permissionDecision` 形式へ変換する薄いホスト別アダプターを挟んでください。
- いずれのホストでも通常フックは実行異常時に fail-open となり得るため、**フック単独を安全性の保証にせず**、CI の決定論的 CLI 検証を最終ゲートとして併用してください。

## 3. 検証済み範囲と未検証範囲

| ホスト | 状態 | 備考 |
|---|---|---|
| Google Antigravity（CLI + Electron チャットUI） | **PASS**（Hooks実発火のみ `UNVERIFIED`） | `agy plugin validate --strict .` / `install .` / `takumi_verify_case` 5ケース実実行 / カード目視OK |
| Node.js CLI / GitHub Actions ワークフロー定義 | CLI **PASS** / Actions実ランナー実行 **`UNVERIFIED`** | リモートリポジトリ作成後に初回CI実行を確認 |
| Claude Code / Codex / Cursor | **`UNVERIFIED`** | stdio MCP・テキストフォールバックは標準契約準拠だが、各ホスト実機での接続試験は未実施 |
