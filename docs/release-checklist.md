# 公開前チェックリスト（Release Checklist）

- **対象**: `takumi-loop` v0.6.2（Antigravity ネイティブプラグイン / `RULE_SET_VERSION = 1.4.0`・14規則 / 22デモケース / 17 XMLフィクスチャ / 19ユニーク公開根拠URL / 5 MCPツール / ゼロビルド単一バンドル）
- **作成日**: 2026-12-24（`v0.6.2` 同期更新: 2026-12-28）
- **方針**: 公開情報・合成データのみで検証し、**人間の明示承認なしに `git push`・外部公開申請・本番データ接続は行わない**（`rules/AGENTS.md` §4）。

---

## 1. 技術ゲート（ローカル自動検証）

| # | 確認項目 | コマンド / 確認方法 | 状態 | 備考 |
|---|---|---|---|---|
| T1 | TypeScript 型検査 | `pnpm typecheck` | ☑ PASS | `TYPECHECK_EXIT=0`（2026-12-24 確認済） |
| T2 | ESLint | `pnpm lint` | ☑ PASS | `LINT_EXIT=0`（2026-12-24 確認済） |
| T3 | ビルド生成 | `pnpm build` | ☑ PASS | 2026-12-24 再実行確認済 |
| T4 | 全自動テスト | `pnpm test` | ☑ PASS | `v0.6.2` 時点 **17ファイル / 178テスト全件合格**（`JP-INV-05-T-NUMBER`・Schematron CLI/MCP 統合・CLI `--version`・`package.json` export 整合・`0.6.2` 版整合含む） |
| T5 | プラグイン厳格検証 | `agy plugin validate --strict .` | ☑ PASS | エラー0・警告0（`skills 2 · agents 2 · rules 1 · hooks 3 · mcpServers 1 · sidecars 0`） |
| T6 | シンボリックリンク保持耐性 | `pnpm-workspace.yaml` に `nodeLinker: hoisted` 設定、`bundle/server.mjs`（`realpathSync` 対応）および `dist/server/index.js` で `initialize` 応答 | ☑ PASS | macOS / Ubuntu / Windows シンボリックリンク・`bundle/` 隔離起動とも反映済 |
| T7 | `core/` vs `evaluator/` 隔離 | `tests/unit/engine-and-rules.test.ts`（`evaluator/` 参照0件） | ☑ PASS | `pnpm test` および `tsconfig.build.json` / `bundle/server.mjs` 除外確認済 |
| T8 | MCP 5ケース実機実行（S1b） | `takumi_verify_case` 5ケース（`FAIL` / `PASS` / `REVIEW` / `ERROR` / `FAIL`） | ☑ PASS | 全期待ステータス一致・一意実行ID（`verification-log.md`） |
| T9 | 隔離リポジトリ無変更 | `git -C .isolated/mcp-houjin-bangou status --short` が空 | ☑ PASS | 差分0確認済（2026-12-24） |
| T10 | 統合ゲート一括検証 | `pnpm verify:all`（typecheck / lint / build / test / benchmark / mutate:domain） | ☑ PASS | `benchmark` 84件・再現差0・故障誤合格0 / `mutate:domain` 7/7 killed + 1 equivalent |
| T11 | GitHub Actions CI（3-OS 実ランナー） | `.github/workflows/ci.yml`（`ubuntu-latest` / `macos-latest` / `windows-latest`） | ☑ PASS | 3-OS マトリクス CI 全件合格（`v0.6.0` で再現ビルド検証＆CycloneDX 1.5 SBOM 検証ステップ組込済） |
| T12 | 構造工数比較ベンチマーク | `pnpm benchmark:effort` | ☑ PASS | `evaluator/run-effort-comparison.ts`（反映面 0 vs 4 / 欠陥 10 vs 12 / `REVIEW` 0 vs 4。人間時間 `U4` は `UNVERIFIED`） |
| T13 | 配布パッケージ隔離・ライセンス | `npm pack --dry-run` / `LICENSE` / `CHANGELOG.md` | ☑ PASS | Apache-2.0 原文配置・`"files"` 許可リストで `evaluator/` `.isolated/` `tests/` `reports/` `計画書` `docs/` を除外し、`bundle/` `PRIVACY.md` `SECURITY.md` `assets/logo.svg` `plugin.json` を同梱 |
| T14 | JP PINT UBL 2.1 XML & `--batch` & SARIF & Schematron & StrykerJS 5ファイル | `tests/unit/jp-pint-xml.test.ts` / `sarif.test.ts` / `pnpm mutate:stryker` | ☑ PASS | XXE拒否 `ERROR(3)`、合成 **17フィクスチャ** ＋ **OpenPeppol 公式 9/9 PASS** ＋ **Schematron 公式 18/18 PASS**、`--batch` 一括検証、SARIF 2.1.0（`0.6.2` 版整合・行/列 `region`・`input_sha256`・`formatSchematronReportAsSarif`）、CLI/MCP統合済 `JP-INV-05-T-NUMBER`（`--issuer-type` / `--check-t-number`）＆ `--schematron` / `--profile jp-pint-schematron`、3-OS Action ドッグフーディング、StrykerJS 5ファイル（2,447+変異・`v0.5.0` ベースライン **62.16%**・全5ファイル `logicNoCov = 0`） |
| T15 | ゼロビルド `bundle/server.mjs` 隔離起動 | `node bundle/server.mjs`（`node_modules/` / `dist/` なしの一時ディレクトリ） | ☑ PASS | macOS / Ubuntu / Windows 隔離起動確認済（`minify: false` 可読バンドル・`bundle/ui/result.html` 同梱・`realpathSync` 対応） |
| T16 | `takumi_verify_xml` ＆ 読取専用5 MCPツール | `server/index.ts` / `bundle/server.mjs`（5ツール：`openWorldHint: false`） | ☑ PASS | `takumi_verify_case` / `takumi_verify_xml`（`issuer_entity_type` / `check_t_number` / `schematron` 対応） / `takumi_list_rules` / `takumi_get_evidence` / `takumi_compare_results`。`tool-input` XML再実行・SEP-1865（`ping` / `ui/resource-teardown` / `ui/update-model-context`）・自己終了タグ空白/外貨 `TaxCurrencyCode` ガードを反映 |
| T17 | ワークスペース限定 Hooks | `scripts/hook-scope.mjs` / `tests/integration/hooks.test.ts` | ☑ PASS | 無関係なリポジトリではサイレント no-op。`takumi-loop` 本体またはオプトイン（`.takumi-loop.json` / `takumi.config.json` / `@sugukuru/takumi-loop` / `TAKUMI_HOOKS_SCOPE=all`）のみ有効 |
| T18 | 根拠URL鮮度監視（`check:sources`） | `pnpm check:sources`（`--offline-dry-run` 回帰含む） | ☑ PASS | `v0.6.0`（`RULE_SET_VERSION = 1.4.0` / 14規則）時点で **19 / 19 ユニーク公開URL HTTP `200`** 実測済（手動実行専用・MCP/フックから自動通信なし） |
| T19 | `jp-issuer` SARIF 2.1.0 パリティ | `core/engine/sarif.ts` / `core/cli.ts` / `tests/unit/sarif.test.ts` | ☑ PASS | `formatIssuerReportAsSarif` / `--format text\|json\|sarif`（省略時 `json` 後方互換）/ `action.yml` 対応を反映し `@sentinel` 独立監査 PASS（2026-12-24） |
| T20 | Marketplace 安全文書・ロゴ | `PRIVACY.md` / `SECURITY.md` / `assets/logo.svg`（128×128）/ `docs/marketplace-submission.md` | ☑ PASS | テレメトリゼロ・`info@sugu-kuru.co.jp` 窓口・日英4点免責および責任制限・脆弱性報告手順・透過背景128×128 SVGロゴを同梱 |

---

## 2. ガバナンス・セキュリティゲート（必須確認）

| # | 確認項目 | 基準 | 状態 |
|---|---|---|---|
| G1 | **実データ・PII 非混入** | 実在の登録番号・個人情報・給与・実請求データ・秘密鍵・APIトークンがリポジトリ・プラグイン・ログ・ドキュメントに含まれていないこと | ☑ PASS（2026-12-24 最終スキャン `SECRET_SCAN=CLEAN`） |
| G2 | **本番DB・外部送信非接続** | 検証サーバーが本番 PostgreSQL・GEPS/GECS 実送信エンドポイント・freee/ASSEN 等に接続しないこと | ☑ 設計上非接続 |
| G3 | **合成デモと実測の明示区別** | README / スキル / カードUI上で「合成デモ（`synthetic_demo`）」と「一次資料実測（ADR-0003）」を区別し、実送信・受領は未確認と明記していること | ☑ 実装済 |
| G4 | **`git push` / main 反映の人間承認** | 差分レビュー完了後、人間の明示指示を得てから実行すること（エージェントによる無断実行禁止） | ☑ PASS（`PUBLIC` リポジトリ https://github.com/SUGUKURU-CO-LTD/takumi-loop ・Ruleset により `main` 直接 push 禁止＆別アカウント承認必須） |
| G5 | **外部公開・Marketplace 申請の人間承認** | リポジトリ可視性（`PUBLIC` 公開済）・連絡先 `info@sugu-kuru.co.jp` & 日英免責確定済・`rules/AGENTS.md` スコープ限定（`fdc5ee7`）反映済。残作業は `v0.6.2` PR マージ・`npm publish`・人間による公式フォーム（`https://forms.gle/2EX5RFYPoJe1UgxR9`）送信のみ | ⏳ フォーム送信待ち（`PUBLIC` 公開済） |
| G6 | **`mcp-houjin-bangou` 修正PRの別リポジトリ起票判断** | [pr-draft-mcp-houjin-bangou.md](./pr-draft-mcp-houjin-bangou.md) を人間がレビューし、別リポジトリでPR起票・CI確認を行うこと | ☑ PR #188 **`MERGED`**（`214c7e5`）& PR #189 **`MERGED`**（`9aec104`、Option C 非破壊注記・4/4 CI `SUCCESS`） |

---

## 3. UI・運用確認（人間目視）

| # | 確認項目 | 状態 |
|---|---|---|
| U1 | Antigravity Electron チャットUI上のインラインカード描画（Light / Dark 視認性、バッジ折返し） | ☑ PASS（2026-12-24 人間目視確認済） |
| U2 | カード上の「修正例を比較」ボタン操作による `FAIL → PASS` 遷移確認 | ☑ PASS（2026-12-24 人間目視確認済） |
| U3 | 実エージェントセッションでのネイティブ Hooks（`PreToolUse` / `PostToolUse` / `Stop`）発火確認 | ☑ PASS（2026-12-24 Antigravity CLI 1.5.9 Round-2 実機確認済：`PreToolUse` `deny` ブロック / `PostToolUse` 関連規則通知 / `Stop` 1回正常終了。PR #7・[ADR-0006](./adr/0006-antigravity-native-hooks-payload-contract.md)）。※`PostToolUse` `overwriteResult` 注入はホスト依存 `UNVERIFIED`（2026-12-27 App セッションで非発生を確認） |
| U4 | 人間による工数タイムトライアル（[time-trial-protocol.md](./time-trial-protocol.md)）実施と D10 判定記録 | ⏳ 未実施 |
| U5 | 公開先 OS（Windows / macOS）での導入・無効化・CI検証 | 3-OS CI（`macos` / `ubuntu` / `windows`）PASS、Windows `disable` → `enable` → `validate --strict` PASS（macOS native `agy` GUI・他ホスト GUI は `UNVERIFIED`） |

---

## 4. 本番データ投入に関する方針（重要）

現在の `takumi-loop` 規程（`rules/AGENTS.md` §4）および計画書では、**本プラグイン／検証環境への実請求データ・個人情報・本番DBの接続は禁止**されている。
本番データの検証が必要になった場合は、直接本プラグインに流し込むのではなく、以下のいずれかで **別決裁・環境分離** を経ること：
1. **匿名化・最小構造化出力の利用**: 個人情報・登録番号を除去または仮ID化した最小JSON/NDJSONのみをオフライン検証器へ渡す。
2. **専用隔離環境の別審査**: アクセス制御・保持期間・削除手順・外向き通信遮断を明文化した別計画を承認した上で実施する。
