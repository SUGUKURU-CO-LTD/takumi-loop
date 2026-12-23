# Discovery Record — takumi-loop

実施日: 2026-12-24（UTC基準: 2026-12-23T17:49Z〜）

## 1. ホスト環境・ツールチェーン実測

| 項目 | 実測値 | 確認方法 |
|---|---|---|
| OS | Windows (PowerShell 5.1) | 環境情報 |
| Node.js | `v26.8.1` | `node -v` |
| pnpm | `12.29.0` | `pnpm -v` |
| npm | `11.19.0` | `npm -v` |
| agy CLI | `1.5.9` | `agy --version` |
| gh CLI | `2.100.0` | `gh --version` |
| 既存ファイル | `2026-12-24_計画書_takumi-loopの開発判断と日本向け実証.md` | `Get-ChildItem` |
| Gitリポジトリ | 初期状態は未初期化（ローカル `git init -b main` 実施、リモートpushなし） | `git status` |

## 2. 同名プロジェクト・既存資産の照合

- `SUGUKURU-CO-LTD` GitHub Organization 配下30件制限で照会し、`takumi-loop` の同名リポジトリは存在せず。
- Web検索で類似名として `sscodeai/takumi`（MEA loop）と `Ralph Loop for Antigravity` が存在することを確認。Google Antigravity公式プラグインとしての `takumi-loop` は未確認。
- 既存プラグイン一覧（`agy plugin list`）に `takumi-loop` は未登録。`sugukuru-assen-plugin` (1.2.0) と `data-agent-kit-plugin` (1.4.0) の構成を実機参照。

## 3. 採用パッケージ安定版（固定）

| パッケージ | バージョン | 備考 |
|---|---|---|
| `@modelcontextprotocol/sdk` | `1.32.3` | v1系安定版（`mcp-houjin-bangou` と整合） |
| `@modelcontextprotocol/ext-apps` | `1.7.5` | SDK v1.x 対応安定版（v2.2.0は `@modelcontextprotocol/server@^2.0.0` が必須のため今回は見送り。ADR-0001参照） |
| `zod` | `4.6.7` | 厳格スキーマ検証 |
| `typescript` | `6.0.3` | 7.1.2も公開済だが StrykerJS / eslint / `mcp-houjin-bangou` 互換のため 6.0.3 固定 |
| `vitest` | `5.1.2` | テストランナー |
| `tsx` | `4.23.16` | TS実行 |
| `eslint` / `typescript-eslint` | `10.17.0` / `8.77.0` | Lint |
| `@stryker-mutator/core` / `vitest-runner` | `10.2.0` / `10.2.0` | ミューテーションテスト |

## 4. 公式仕様との照合結果

1. **Antigravity Plugins (`antigravity.google/docs/build-plugins/`)**
   - `plugin.json`、`mcp_config.json`、`hooks.json`、`rules/`、`agents/`、`skills/` の配置を確認。
   - **重要発見**: `agy plugin validate --strict .` 実行時、`mcp_config.json` の `"type": "stdio"` が `unknown field "type" is ignored` 警告となり strict mode 失敗。`"type"` 削除後に `✔ Validation passed`（エラー0・警告0）を確認。
   - `${PLUGIN_ROOT}` / `${PLUGIN_DATA}` の環境変数展開仕様を確認。
2. **Antigravity Hooks (`antigravity.google/docs/hooks/`)**
   - 同梱フックの作業ディレクトリは plugin-root。エージェント側 `cwd` は stdin JSON の `cwd` から取得する。
   - 方針判定（`allow` / `deny` / `ask` / `block` / `approve`）は **exit code `0` + stdout JSON** で返す。非0終了やタイムアウトは通常フックでは fail-open として無視される。
3. **MCP Apps (`antigravity.google/docs/mcp-apps/`, `modelcontextprotocol.io/extensions/apps/overview`)**
   - `registerAppTool` + `registerAppResource`（MIME: `text/html;profile=mcp-app`）、`_meta.ui.resourceUri = "ui://takumi-loop/result.html"`、`structuredContent` + plain-text `content` フォールバックを確認。
4. **SUGUKURU Brain 決定0025 (`sugukuru-brain/decisions/0025-four-layer-memory.md`)**
   - 会社の正本は `sugukuru-brain/main` のみ。AIによる自動昇格は禁止し、人間承認を必須とする。
5. **INV-01 公式資料**
   - GEPS 事業者用マニュアル第1.11版（2026-11-26）2-1-2（p.8）: `IBT-010 = "GEPS"`, `IBT-011 = 履行番号`。
   - GECS 操作マニュアル 検査・請求業務編（2026-01）第3.3節（p.53）: `IBT-010 = "GECS"`, `IBT-011 = 請求書ID`。
   - JP PINT 1.1.3 Semantic Model: `IBT-010` / `IBT-011` は各 `0..1`。2026-12-14公表の1.2.0（必須適用2027-03-08予定）は自動切替せず版固定。
6. **自社実証対象 `SUGUKURU-CO-LTD/mcp-houjin-bangou` (`fd5775f77b81e796ca03457aa634472670284bd3`)**
   - `.isolated/mcp-houjin-bangou` に読み取り専用コピーを取得（本番コード・テスト無変更）。
   - `src/repository/invoice-repository.ts` の `status` 判定は `hasCancel` / `hasExpire` の有無のみを見ており `data_as_of` との比較を行っていない一方、`was_registered_on_reference_date` は `referenceDate < period.expiration_date` で判定していることをコード上で確認。
   - `src/tools/verify-counterparty.ts` の `hasHardDiscrepancy` は両方を別々に参照していることを確認。
   - PR #85（CSV列対応）、PR #107（空 `kind` 対応）はマージ済みであることを `gh pr view` で確認。
   - **一次資料実測確認（2026-11-30 月末全件CSV / ADR-0003）**: 公式ダウンロードページから取得した2ファイル（一時ディレクトリで集計後に即時削除、個別事業者情報・登録番号は非保持）で、`latest='1'` かつ `expireDate > 2026-11-30` の行が実在することを確認。
     - `j_all_20261130.csv`（人格のない社団等 7,975行）: `expireDate > 2026-11-30` が **32件（全て `latest='1'`）**、`cancelDate > 2026-11-30` が 0件、`registrationDate > 2026-11-30` が 5件。
     - `h_all_20261130_001.csv`（法人 分割1 496,431行）: `expireDate > 2026-11-30` が **998件（全て `latest='1'`）**、`cancelDate > 2026-11-30` が 0件、`registrationDate > 2026-11-30` が 304件。
     - これにより `JP-ISSUER-03-FUTURE-EXPIRE` を `v1.1.0`（`public_spec` / `approved`）へ昇格し、`mcp-houjin-bangou` (`fd5775f7`) の実不具合として独立再現（残り4分割法人CSV・個人CSVの件数集計は未実施）。また副次的に発見した `registrationDate > 2026-11-30`（計309件）は次期規則候補 `JP-ISSUER-07` として記録。
7. **Antigravity App GUI 実機検証**
   - 本セッションから `agy plugin install .` によるローカル登録および実 Chrome + 実 stdio MCP Server ホストブリッジによるインラインカード実機確認を実施予定。Electron チャット UI 上での最終確認状態は `docs/verification-log.md` に記録する。
