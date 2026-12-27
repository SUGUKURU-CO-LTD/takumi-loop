# Verification Log — Takumi Loop（匠）

記録日時: 2026-12-23T18:14Z（対象コミットベース: ローカル作業ツリー / 隔離参照 `.isolated/mcp-houjin-bangou` = `fd5775f77b81e796ca03457aa634472670284bd3` 無変更）

## 1. 静的検証・自動テスト実行ログ

| 検証項目 | コマンド | 区分 | 結果 | 備考 |
|---|---|---|---|---|
| TypeScript 型検査 | `pnpm typecheck` | 静的 | PASS | エラー0件（`core`, `server`, `tests`, `evaluator`） |
| ESLint | `pnpm lint` | 静的 | PASS | エラー0件（`core`, `server`, `tests`, `scripts`, `evaluator`） |
| Build | `pnpm build` | 静的 | PASS | `dist/` 生成成功（`evaluator/` はビルド成果物から除外） |
| Unit / Integration / Contract / Acceptance / Regression | `pnpm test` | 自動実行 | PASS | **`v0.6.2` 時点 17ファイル / 178テスト全件合格**（`takumi_verify_xml` での `JP-INV-05-T-NUMBER` / Schematron 統合・メタモルフィック 3,150反復・再現ビルド・CycloneDX 1.5 SBOM・`npm pack` 契約・CLI `--version`・スコープ制限フック含む） |
| MCP Contract（実stdio） | `tests/contract/mcp-contract.test.ts` | 結合 | PASS | 5ツール公開、`ui://takumi-loop/result.html` MIME/CSP、任意パス/期待値注入拒否、`JP-INV-05-T-NUMBER`・`schematron: true` 検証 |
| MCP Apps UI ランタイム実行 | `tests/contract/ui-runtime.test.ts` | 結合（DOMハーネス） | PASS | `ui/initialize` (`2026-01-26`, `appCapabilities: {}`)、全13必須項目表示、`https://` 以外遮断、XSS非展開、`修正例を比較` FAIL→PASS 遷移、`host-context-changed`、`tool-cancelled`、RPCエラー復帰（※実ブラウザ/Antigravity App描画とは区別） |
| Hooks 異常系・境界 | `tests/integration/hooks.test.ts` | 結合 | PASS | 保護ファイル書込拒否、テスト弱体化拒否、`mv`/`Move-Item`/`Rename-Item`/`Clear-Content`/`truncate`/リダイレクト拒否、`TAKUMI_HOOKS_DISABLED=1` 全3フック、タイムアウト強制終了確認、欠落スクリプト確認 |
| 自社MCP 読み取り専用プローブ | `tests/integration/mcp-houjin-bangou-probe.test.ts` | 静的プローブ | PASS | Section 10 優先6ファイル確認完了、`.isolated/mcp-houjin-bangou` 無変更 |
| `core/` vs `evaluator/` 隔離検査 | `tests/unit/engine-and-rules.test.ts` | 静的 | PASS | `core/`・`server/` に `evaluator/` 参照0件を機械検査 |
| Antigravity プラグイン厳格検証 | `agy plugin validate --strict .` | 実CLI | PASS | `skills 2 · agents 2 · rules 1 · hooks 3 · mcpServers 1 · sidecars 0` |
| 独立ベンチマーク（28×3 + 故障6） | `pnpm benchmark` | 自動実行 | PASS | 84評価完了、再現性差分0件、故障6件で誤合格0件（詳細: [benchmark.md](./benchmark.md)） |
| ドメイン固有変異 | `pnpm mutate:domain` | 自動実行 | PASS | 7/7 killed + 等価1件、survived 0 / error 0 |
| StrykerJS 拡張ミューテーション | `pnpm mutate:stryker` | 自動実行 | PASS | 5ファイル 2,447変異（1,519 killed / 2 timeout / 894 survived / 32 no cov / 0 error、**62.16%**、全5ファイル `logicNoCov = 0`、UBL 2.1 互換拡張後、詳細: [benchmark.md](./benchmark.md)） |
| OpenPeppol 公式 JP PINT サンプル XML ライブ検証 | 一時展開 (`resources.zip`) → `verifyJpPintInvoiceXml` | 実データ一時検証 | PASS | **9 / 9 件 `PASS`（exit `0`、`recognized_pint_jp_profile: true`、誤FAIL/誤ERROR 0件）**。一時展開ディレクトリ即削除・非同梱 |
| 根拠URL鮮度監視（`scripts/check-sources.mjs`） | `pnpm check:sources` | オンライン監視 | PASS | 全14規則（`RULE_SET_VERSION = 1.4.0`）のユニークURL **19 / 19 件 HTTP `200`（`all_ok: true`、`failed_count: 0`）** |
| 導入済みプラグイン v1.2.0 同期・実機検証 | `pnpm build` / `test` / `agy plugin validate --strict` / `node --preserve-symlinks` | 実機・CLI | PASS | `C:\Users\USER\.gemini\config\plugins\takumi-loop` で 62/62 合格・Validation passed・`takumi_list_rules` 12規則応答確認 |
| Antigravity プラグインローカル導入 | `agy plugin install .` / `agy plugin list` | 実CLI | PASS | `takumi-loop (enabled, 0.3.0)` を `C:\Users\USER\.gemini\config\plugins\takumi-loop` に導入・再同期（2 skills / 2 agents / 1 rule / 1 MCP server / 3 hooks） |
| MCP Apps UI 実機検証（Chrome + 実 stdio MCP） | ホストブリッジ `dist/server/index.js` | 実ブラウザ | PASS | 全6項目合格（`FAIL` Light / `修正例を比較`→`FAIL → PASS` / Dark Mode / `JP-ISSUER-03-FUTURE-EXPIRE v1.1.0` 実不具合 `FAIL` / `380x800` 横溢れなし）。JSエラー0件（ホスト側 `favicon.ico` 404のみ）。380px時の微細課題: バッジ2行折返し・`<select>` 省略・iframe高さ未再通知 |
| Antigravity Electron チャットUI 実機実行（S1b 5ケース） | `takumi_verify_case`（MCPツール実呼出） | 実機MCP | PASS | 全5ケースで期待ステータスおよび一意な実行IDを確認：`inv01-gecs-with-geps-fail` (`FAIL`, `run-1798054304907-cfee21eb`, 比較 `FAIL→PASS`) / `inv01-gecs-fixed-pass` (`PASS`, `run-1798054305016-e2987ea6`) / `inv01-destination-unspecified-review` (`REVIEW`, `run-1798054305124-20ab4691`) / `inv01-missing-result-error` (`ERROR`, `run-1798054305231-404a8f0c`) / `issuer-future-expire-confirmed-fail` (`FAIL`, `run-1798054305350-b6006f9e`) |
| `nodeLinker: hoisted` シンボリックリンク耐性検証 | `node --preserve-symlinks dist/server/index.js` / `pnpm test` | 実機・回帰 | PASS | `pnpm-workspace.yaml` に `nodeLinker: hoisted` を追記後、`initialize` JSON-RPC 正常応答および `pnpm test` 54/54 合格を確認 |
| ADR-0004 実装（`RULE_SET_VERSION = 1.2.0`）& 境界テスト補強 | `pnpm typecheck` / `lint` / `build` / `test` / `mutate:domain` / `benchmark` | 静的・結合 | PASS | `JP-INV-03-PINT-120`（`public_spec` / `approved`）・`JP-INV-04-TEMP-1PCT`（`statute` / `pending_review`）を追加し、Stryker 境界補強5テスト＋ADR-0004テスト3件を追加（計62テスト全件合格） |
| PR #1 マージ（`main` = `26b505a`） | `gh pr view 1` | GitHub | **MERGED** | `JP-ISSUER-07-FUTURE-REG` (v1.3.0 / ADR-0005) 反映済 |
| PR #2 / PR #3 / PR #4 / PR #5 マージ（`main` = `ff94cd9`） | `gh pr view 2..5` | GitHub | **MERGED** | クロスホスト Hooks・`v1.3.0` 同期・StrykerJS 境界補強（59.86%）・3-OS CI マトリクス・構造工数比較 |
| GitHub Actions 3-OS CI（PR #5 & `main` push） | Run `51526989771` / `51527326033` | GitHub Actions | **PASS** | `macos-latest`（24s）/ `ubuntu-latest`（41s）/ `windows-latest`（1m38s）全3 OS 合格 |
| 構造工数比較スクリプト | `pnpm benchmark:effort` | 自動実行 | **PASS** | 反映面数 0 vs 4、欠陥 10/12 vs 12/12、`REVIEW` 0/4 vs 4/4（人間実作業時間は `UNVERIFIED`） |
| Cursor GUI 実機 MCP 接続確認（Windows x64 `3.34.8`） | `takumi_verify_case` / `takumi_compare_results` | 実機GUI（Windows） | **PASS** | Cursor `3.34.8`（`c46d33c7`）で `inv01-gecs-with-geps-fail`（`FAIL`, `run-1798132487797-57abb33b`）および `takumi_compare_results`（`FAIL → PASS`, `run-1798132489757-511e0306`）のテキストフォールバック・公式根拠・未検証範囲出力を実測確認（2026-12-25） |
| `mcp-houjin-bangou` Option C PR #189 マージ | `gh pr view 189` | GitHub | **MERGED** | https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/189 （`9aec104`、4/4 CI `SUCCESS`：`test` / `analyze` / `CodeQL` / `dependency-review`） |
| `v0.2.0` JP PINT XML & `takumi init` & Composite Action | `pnpm verify:all` | 自動実行 | **PASS** | ゼロ依存 XXE 安全パーサー（`core/adapters/jp-pint-xml.ts`）、合成 XML 6種、`takumi init` 上書き拒否、`.github/actions/takumi-verify/action.yml`（既定 `advisory`）、S8/D10 判定書・S9 デモ台本整備 |
| Windows プラグイン無効化・再有効化・厳格検証 | `agy plugin disable` → `enable` → `validate --strict` | 実CLI（Windows） | **PASS** | `disabled` → `enabled` 復元確認、`Validation passed`（exit 0） |
| クロスホスト Hooks / サブプロセス検証 | `tests/integration/hooks.test.ts` & `cli-cross-host.test.ts` | 結合 | PASS | `TAKUMI_HOOK_HOST=claude` 3フック応答、`--preserve-symlinks` MCP 起動（5ツール・14規則）、隔離 `bundle/server.mjs` 起動、CLI `verify-all`（22ケース）・`JP-ISSUER-07` NDJSON 終了コード（`2`/`1`/`0`） |
| 隔離リポジトリ無変更確認 | `git -C .isolated/mcp-houjin-bangou status --short` | 静的 | PASS | 差分0件（HEAD = `fd5775f77b81e796ca03457aa634472670284bd3`） |
| 秘密情報スキャン | PowerShell regex scan | 静的 | PASS | 既知シークレット形式一致0件 |

## 2. 本監査修正中に発見・修正した実不具合

- **`--preserve-symlinks` 環境下での `zod-to-json-schema` `ERR_MODULE_NOT_FOUND`（MCPサーバー起動失敗）**:
  - 症状: Antigravity ホスト経由の起動で、シンボリックリンク経由の `@modelcontextprotocol/sdk` が推移的依存 `zod-to-json-schema` をトップレベル `node_modules/` から探索して解決できず、起動直後に `ERR_MODULE_NOT_FOUND`（`connection closed: calling "initialize": EOF`）で終了。
  - 修正: 導入済みプラグインと開発元リポジトリ双方の `pnpm-workspace.yaml` に `nodeLinker: hoisted` を追記し、フラットな `node_modules` 構成に変更。
  - 検証: `node --preserve-symlinks dist/server/index.js` で MCP `initialize` 応答正常、プラグイン側 `pnpm test` 7ファイル・54テスト全件合格。

- **PR #11 リリース後監査の5件是正（`cdc5cc8`）**:
  - `.github/actions/takumi-verify/action.yml` に外部利用時の `dist/core/cli.js` 自動ビルド＆`mktemp` 一意レポートパスを追加、`core/cli.ts` の Claude Hook 雛形をクロスプラットフォームな `--host=claude` へ変更＋`--report` 親ディレクトリ自動作成、`core/adapters/jp-pint-xml.ts` の `<TaxScheme><cbc:ID>VAT</cbc:ID>` 漏洩修正、`roadmap.md`/`README*.md` 整合（10ファイル / 95テスト全件合格）。
- **`core/adapters/jp-pint-xml.ts` の `<InvoiceLine><cbc:ID>` 欠落時ネスト誤取得バグ（StrykerJS 4ファイル拡張で検出）**:
  - 症状: `<cac:InvoiceLine>` が自身の `<cbc:ID>` を省略した場合、`extractFirstText(block, 'ID')` が子要素 `<cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID>` を誤取得し、フォールバック `line-1`/`line-2` が到達不能となっていた。
  - 修正: 明細 `ID` 抽出前に `<Item>` / `<ClassifiedTaxCategory>` / `<TaxScheme>` を除外し、数値文字参照（境界値含む）・フォールバック `line-1`/`line-2`・軽減税率8%丸めの回帰テストを追加（10ファイル / 94テスト全件合格、全4ファイル `logicNoCov = 0`）。
- **`server/ui/result.html` の比較方向反転バグ（UIランタイムテストで検出）**:
  - 症状: `inv01-gecs-with-geps-fail`（FAIL）表示中に「修正例を比較」ボタンを押下すると、`takumi_verify_case({ case_id: 'inv01-gecs-fixed-pass', compare_with_case_id: 'inv01-gecs-with-geps-fail' })` を呼び出していたため、比較カードが `PASS → FAIL` と逆方向で表示され、さらに壊れた失敗ケースを「修正例として実行」と案内するボタンが描画されていた。
  - 修正: `btn-fix` および比較カード内の修正例実行ボタンから `takumi_verify_case({ case_id: fixCase })` を呼び出し、比較元→比較先の順方向（`FAIL → PASS`）を維持したまま新しい結果ステータスを反映するよう修正。完了後の比較カード内ボタンも「元の比較元（...）を再検証」へ切り替わるよう修正。
  - 回帰防止: `tests/contract/ui-runtime.test.ts` に `FAIL → PASS`・`解消` 表示および `PASS → FAIL` 非表示のアサーションを追加。

- **`server/ui/result.html` の `tool-cancelled` 後遅延応答・順方向比較ドリフト・単一選択肢未更新**:
  - `ui/notifications/tool-cancelled` 受信時に `pendingToolCallIds` / `pendingForwardComparisons` を破棄し、キャンセル後に遅延到着した応答が画面を上書きしないよう修正。
  - 順方向比較マージ時にサーバー側最新ステータスが事前計算値と異なった場合、`resolved: false` と最新 `summary` に更新するよう修正。
  - `case-select` のオプション更新判定を件数比較だけでなく `value` / `textContent` 一致確認に改善。
- **`core/adapters/jp-invoice.ts` および `core/engine/verifier.ts` の出現数矛盾すり抜け**:
  - `ibt_010_count: 0`（または `ibt_011_count: 0`）と非空値の矛盾入力が `PASS` になる不具合を `JP-INV-01-PINT` `FAIL` で拒否するよう修正。
- **`core/adapters/jp-issuer.ts` のツール間 `periods` 比較のキー順序依存**:
  - `JSON.stringify` 比較から `registration_date` / `cancellation_date` / `expiration_date` のフィールド比較へ変更。
- **`scripts/pre-tool-guard.mjs` のコマンド連結誤検知および不足エイリアス**:
  - `.*` を `[^;|&\\r\\n]*` に限定して `rm temp.txt; Get-Content core/rules/registry.ts` 等の無害コマンド誤拒否を解消し、`ren` / `rni` / `mi` / `clc` および `move|rename` ツール名を追加。
- **`scripts/stop-gate.mjs` の `retry_count` `NaN` 回避**:
  - `!Number.isFinite(retryCount)` も上限到達扱いにし、非数値 `retry_count` でのループガードすり抜けを防止。
- **`evaluator/unseen/cases-v1.ts` の未使用フラグ削除**:
  - 参照されていなかった旧メタデータ `covered_by_method_a` / `covered_by_method_b`（`N11` の不整合含む）を削除。

## 3. 静的検証と実機検証の区別 / `UNVERIFIED` 項目

以下はヘッドレス環境・未取得データ・未実施タイムトライアルのため **`UNVERIFIED`** とする（PASS 扱いしない）。

| 項目 | 状態 | 理由 | 再開・確認条件 |
|---|---|---|---|
| Antigravity App GUI 上のプラグイン発見・カード実描画・クリック操作 | **PASS（2026-12-24 人間目視確認済）** | `agy plugin install .` 登録、実 Chrome + 実 stdio MCP ホストブリッジ全6項目操作、Antigravity Electron チャットUIでの `takumi_verify_case` 5ケース実実行（全期待ステータス一致・一意実行ID）、およびチャットUI上のインラインカード描画・動作の人間目視OKまで完了（ネイティブ Hooks 実発火は下段で別管理） | 完了（Hooks 実発火は別行で確認） |
| Antigravity App / CLI によるネイティブ Hooks 実発火（タイムアウト時 fail-open 挙動含む） | **PASS（2026-12-24 CLI 1.5.9 Round-2 実測確認済）** | Round-1 で検出した stdin スキーマ不一致（`toolCall` vs `tool_name`）を PR #7 / [ADR-0006](./adr/0006-antigravity-native-hooks-payload-contract.md) で是正後、Round-2（CLI 1.5.9）で3項目すべて確認：`PreToolUse` で `core/rules/registry.ts` 編集を `deny` ブロック、`PostToolUse` で関連6規則 `systemMessage` 出力（CLI 1.5.9 入力に `result` 非含有）、`Stop` は `executionNum=0`/`continuationActive=false` で1回のみ `approve` 終了 | 2026-12-27 追記: `post-edit-check.mjs` 単体での `overwriteResult` 出力は PASS。本 App セッションの `write_file` 返却値上では注入非発生を確認（ホスト依存・`UNVERIFIED`） |
| OpenPeppol 公式 JP PINT Schematron オフライン整合検証（`1.1.3` / `1.2.0`） | **PASS（2026-12-27 公式18サンプル 18/18 PASS）** | `core/adapters/jp-pint-schematron.ts`（ゼロ依存・`BigInt` 10進厳密演算）を一時展開した OpenPeppol 公式 `1.1.3`（9件・52チェック）および `1.2.0`（9件・53チェック）サンプル XML 計18件へ実行し、全件違反0件・即時削除を確認 | 完了（実 Saxon/XSLT 全 UN/ECE コードリスト網羅照合・Peppol AP 実送信は引き続き対象外） |
| 国税庁月末全件CSVにおける将来失効日／取消日の実収録有無 | **PASS（一次確認済）** | 2026-11-30時点2ファイル実測（ADR-0003）: `j_all_20261130.csv` 32/7,975件・`h_all_20261130_001.csv` 998/496,431件が `latest='1'` かつ `expireDate > 2026-11-30`（`cancelDate > 2026-11-30` は両ファイル0件、副次発見として `registrationDate > 2026-11-30` 計309件）。一時展開後即削除・個別PII非保持 | 残り4分割法人CSV・個人CSVの件数集計は未実施（任意） |
| 実際の GEPS / GECS への請求書送信・受付挙動 | `UNVERIFIED` | 指示により実送信は禁止（合成検証のみ） | 対象外（本プロジェクトは送信前検証に限定） |
| 人間の実作業時間（導入工数・規則更新工数・2経路目適用30%削減実証） | `UNVERIFIED` | 自動ベンチマークでは人間工数を計測不可 | 同一公開仕様・同等担当条件での手動タイムトライアル実施 |
| `mcp-houjin-bangou` 本番 PostgreSQL 数百万行および Web-API ライブ通信 | `UNVERIFIED` | 本番変更・外部通信禁止方針のため未接続 | 隔離検証DB構築時のみ実施 |
| `git push` / main 反映 | **PASS（`PUBLIC`）** | https://github.com/SUGUKURU-CO-LTD/takumi-loop （`PUBLIC` 公開済・PR #1〜#31 マージ済、`v0.6.1` Release 公開済、3-OS CI で再現ビルド＆CycloneDX 1.5 SBOM＆Action ドッグフーディング全件合格） | 完了（`v0.6.2` 整合 PR マージ後に `npm publish`・Marketplace 申請） |
| `mcp-houjin-bangou` PR #188 反映 | **PASS（`MERGED`）** | 全4チェック（`test` / `CodeQL` / `analyze (javascript-typescript)` / `dependency-review`）SUCCESS でマージ済 | 完了（`JP-ISSUER-07` は別件） |

## 4. 未解決事項・次ステップ

1. 2経路目適用・規則更新工数の手動タイムトライアル計測（[time-trial-protocol.md](./time-trial-protocol.md)）。
2. `JP-ISSUER-07`（将来登録日309件）の `mcp-houjin-bangou` 側契約改訂判断（Option C 非破壊注記は PR #189 でマージ済、破壊的新ステータス案Aの要否のみ任意判断）。
3. macOS native `agy` GUI および Claude Code / Codex 実機GUI接続試験（Cursor `3.34.8` Windows GUI は 2026-12-25 確認済、[multi-host-integration.md](./multi-host-integration.md)）。
4. ~~`.github/workflows/ci.yml` での `./.github/actions/takumi-verify` Action ドッグフーディング追記~~ → **完了済（PR #25 で導入、3-OS CI 合格）**。
