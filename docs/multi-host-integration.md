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

# Takumi Loop（匠）CLI バージョン確認
node dist/core/cli.js --version

# JP PINT UBL 2.1 実XML検証（ゼロ依存・XXE拒否・送信先は独立指定・IBT-031 T番号自動検査・SARIF 2.1.0対応）
node dist/core/cli.js verify --profile jp-invoice \
  --input examples/jp-invoice/xml/geps-valid.xml \
  --destination GEPS \
  --expected-id 2026-00012345 \
  --rounding round_half_up \
  --format sarif

# 売り手 T番号（法人指定で Mod-9 不一致を FAIL 検出、未指定なら REVIEW）& Schematron 併走
node dist/core/cli.js verify --profile jp-invoice \
  --input examples/jp-invoice/xml/t-number-corp-checksum-fail.xml \
  --destination PRIVATE_COMPANY \
  --issuer-type corporation \
  --format json

# OpenPeppol JP PINT Schematron 独立プロファイル（1.1.3 / 1.2.0）
node dist/core/cli.js verify --profile jp-pint-schematron \
  --input examples/jp-invoice/xml/peppol-schematron-full-valid.xml \
  --format sarif

# 複数 XML 一括検証（--batch <xml_dir>・空/不存在は ERROR(3)）
node dist/core/cli.js verify --profile jp-invoice \
  --batch examples/jp-invoice/xml \
  --destination GEPS \
  --format sarif \
  --report reports/batch.json

# 他ホスト・GitHub Actions 設定スニペット生成（既存ファイル無断上書き禁止）
node dist/core/cli.js init --host cursor --dry-run
node dist/core/cli.js init --host claude --dry-run
node dist/core/cli.js init --host github-actions --dry-run

# 全14規則（19ユニークURL）の根拠URL鮮度・到達性チェック（--offline-dry-run はネットワーク0回）
pnpm check:sources
```

### 再利用可能 Composite Action（既定: 参考表示 `mode: advisory`）
同梱アクション: [.github/actions/takumi-verify/action.yml](../.github/actions/takumi-verify/action.yml)

```yaml
- name: Run Takumi Loop (advisory mode — does not block merge)
  id: takumi
  uses: SUGUKURU-CO-LTD/takumi-loop/.github/actions/takumi-verify@v0.6.2
  with:
    profile: jp-invoice
    # profile: jp-pint-schematron も指定可
    # input と batch はどちらか一方のみ指定（両方指定は ERROR / exit 3）
    input: examples/jp-invoice/xml/geps-valid.xml
    # batch: examples/jp-invoice/xml
    destination: GEPS
    expected-id: "2026-00012345"
    rounding: round_half_up
    # issuer-type: corporation # corporation | individual_or_association | unspecified
    # check-t-number: "false"
    # schematron: "false"
    sarif: "true"
    mode: advisory

# 任意: GitHub Code Scanning への SARIF アップロード
# - name: Upload Takumi SARIF
#   if: always() && steps.takumi.outputs.sarif-path != ''
#   uses: github/codeql-action/upload-sarif@v3
#   with:
#     sarif_file: ${{ steps.takumi.outputs.sarif-path }}
```

- `mode: advisory`（既定）はマージを止めず、`$GITHUB_STEP_SUMMARY` に判定・根拠・未検証範囲を出力します。`mode: strict` 指定時のみ終了コード `0/1/2/3` を伝播させます。
- `sarif: "true"` を指定すると（`jp-invoice` 単一/batch、`jp-issuer`、および `verify-all`）、`report-path`（JSON）に加えて `sarif-path`（SARIF 2.1.0）を出力します。

- 採点時の LLM API 呼び出しは **0回**、外部ネットワーク接続なし。
- 欠落・重複・タイムアウト・不正入力では絶対に `0`（`PASS`）を返さない fail-closed 設計。

## 2. Claude Code / Codex / Cursor（ローカル stdio MCP）

MCP Server エントリポイントは標準の stdio トランスポートを使用します。

```json
{
  "mcpServers": {
    "takumi-loop": {
      "command": "node",
      "args": ["/path/to/takumi-loop/bundle/server.mjs"]
    }
  }
}
```
（※`bundle/server.mjs` は `node_modules/` 不要のゼロ依存単一バンドルです。開発時は `dist/server/index.js` も利用できます。）

### UI 非対応クライアントでのフォールバック
- 全5ツール（`takumi_verify_case`, `takumi_verify_xml`, `takumi_list_rules`, `takumi_get_evidence`, `takumi_compare_results`）は MCP Apps の `_meta.ui.resourceUri` と同時に **プレーンテキスト `content`** および **`structuredContent`** を返却します。
- UI レンダリング非対応の CLI / ホストでも同じ検証結果・根拠・未検証範囲を確認できます。
- 許可リストID以外の引数（任意コマンド・ファイルパス・URL・期待値注入）は Zod `.strict()` スキーマで拒否されます。

### Hooks の互換注意点（ADR-0002 / Marketplace スコープ制御）
- 同梱の3スクリプト（`scripts/pre-tool-guard.mjs`, `scripts/post-edit-check.mjs`, `scripts/stop-gate.mjs` + 共通ヘルパー `scripts/hook-scope.mjs`）は既定で Antigravity ネイティブ契約（exit code `0` + `{ decision: 'allow' | 'deny' | 'ask' }` 等）で応答します。
- **ワークスペース・スコープ制限（他プロジェクト干渉防止）**: グローバル導入時に無関係なユーザーリポジトリをブロックしないよう、`PreToolUse` の保護・弱体化拒否と `Stop` のアドバイザリは以下でのみ有効になります（無関係なリポジトリではサイレント no-op）。
  1. `takumi-loop` リポジトリ自身（`core/rules/registry.ts` または `plugin.json` `name: "takumi-loop"`）
  2. オプトイン設定ファイル（`.takumi-loop.json` または `takumi.config.json`）を配置したプロジェクト
  3. `package.json` の `dependencies` / `devDependencies` に `@sugukuru/takumi-loop` を含むプロジェクト
  4. 環境変数 `TAKUMI_HOOKS_SCOPE=all` を明示指定したセッション
- 無関係なプロジェクトでの `PostToolUse` は汎用 JS/JSON 構文チェックをスキップし、請求書・インボイス関連ファイル名編集時の読み取り専用ルール通知のみ行います。
- Claude Code 等へ接続する場合は環境変数 `TAKUMI_HOOK_HOST=claude` または引数 `--host=claude` を指定すると、`hookSpecificOutput.permissionDecision` / `hookSpecificOutput.additionalContext` / `Stop` 用 `{ continue: true, systemMessage }` 形式へ自動変換されます（`tests/integration/hooks.test.ts` で契約検証済）。
- いずれのホストでも通常フックは実行異常時に fail-open となり得るため、**フック単独を安全性の保証にせず**、CI の決定論的 CLI 検証を最終ゲートとして併用してください。

### クロスホスト自動回帰テスト
- `tests/integration/cli-cross-host.test.ts` にて、`node --preserve-symlinks dist/server/index.js` での MCP `initialize`（5ツール・14規則）、隔離一時ディレクトリでの `bundle/server.mjs` 起動（`node_modules/` / `dist/` なし）、CLI `verify-all`（22ケース・`v1.4.0`）、`list-rules`（14規則・SHA-256検証）、`get-evidence`（`JP-ISSUER-07-FUTURE-REG` / `JP-INV-05-T-NUMBER`）、および `JP-ISSUER-07` NDJSON 終了コード（`2`/`1`/`0`）をサブプロセス検証済みです。

## 3. 検証済み範囲と未検証範囲

| ホスト | 状態 | 備考 |
|---|---|---|
| Google Antigravity（CLI + Electron チャットUI） | **PASS**（GUI・CLI 1.5.9 ネイティブ Hooks Round-2 確認済 / [ADR-0006](./adr/0006-antigravity-native-hooks-payload-contract.md)） | `agy plugin validate --strict .` / `install .` / `takumi_verify_case` 5ケース実実行 / カード目視OK / Hooks 3種実発火（※`PostToolUse` `overwriteResult` 直接注入はホスト依存 **`UNVERIFIED`**） |
| Node.js CLI / GitHub Actions 3-OS マトリクス | **PASS**（PR #31 Run `52137872311` ほか全リリース） | `macos-latest` / `ubuntu-latest` / `windows-latest` 全3 OS 合格（再現ビルド＆CycloneDX 1.5 SBOM 検証組込済） |
| Cursor（Windows x64 GUI `3.34.8`） | **PASS**（2026-12-25 実機チャット確認済） | ローカル stdio MCP 経由で `takumi_verify_case`（`inv01-gecs-with-geps-fail` → `FAIL`）および `takumi_compare_results`（`FAIL → PASS`）のテキストフォールバック・公式根拠・未検証範囲出力を確認 |
| Claude Code / Codex / macOS native `agy` GUI | **`UNVERIFIED`** | stdio MCP・テキストフォールバックは標準契約準拠。各ホスト実機UIでの接続試験は未実施 |
