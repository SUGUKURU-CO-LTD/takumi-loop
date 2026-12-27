# Roadmap — Takumi Loop（匠）

## 完了（本セッション — P0 & P1 & 一次資料実証）
- Antigravity ネイティブプラグイン構成（`agy plugin validate --strict .` エラー0・警告0、`agy plugin install .` ローカル導入）
- ホスト非依存検証エンジン（`core/`）、4状態・Fail-Closed集約、CLI（exit 0/1/2/3）
- INV-01 / INV-02 / INV-03 / JP-INV-04 / JP-INV-05 / JP-ISSUER（01〜07）規則レジストリ（`RULE_SET_VERSION=1.4.0`、全14規則・22対話デモケース・17 XMLフィクスチャ・19ユニーク公開根拠URL、根拠分離・再帰SHA-256固定、[ADR-0005](./adr/0005-future-registration-date-rule.md) / ADR-0007）
- ローカル stdio MCP Server + MCP Apps インラインカード（`ui://takumi-loop/result.html`、狭幅380pxレイアウト改善・`ResizeObserver` 自動リサイズ対応）
- GitHub Actions CI ワークフロー（[.github/workflows/ci.yml](../.github/workflows/ci.yml)）およびマルチホスト連携ガイド（[multi-host-integration.md](./multi-host-integration.md)）
- Antigravity Hooks（`PreToolUse` / `PostToolUse` / `Stop`）
- 隔離 `mcp-houjin-bangou` (`fd5775f7`) 読み取り専用6ファイルプローブ
- **国税庁 2026-11-30 月末全件CSV 実測（ADR-0003）**: 将来失効行計1,030件（`j_all`: 32 / `h_all_001`: 998）を一次確認し、`JP-ISSUER-03-FUTURE-EXPIRE` を v1.1.0 `approved` へ昇格、実不具合1原因を独立再現。修正PR [mcp-houjin-bangou#188](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/188) は **4/4 CI 合格の上 `MERGED`**。
- **PR #1〜#5 マージ済（`main` = `ff94cd9`）**: `JP-ISSUER-07-FUTURE-REG`（v1.3.0 / ADR-0005）、クロスホスト Hooks / CLI 回帰テスト、スキル説明書・チェックリスト同期、StrykerJS 境界補強（59.86%）、3-OS CI マトリクス、構造工数比較ベースライン（`pnpm benchmark:effort`）
- **GitHub Actions 3-OS CI 実機 PASS**: PR #5 Run `51526989771`（`macos-latest` 24s / `ubuntu-latest` 41s / `windows-latest` 1m38s）および `main` `51527326033` 全3 OS 合格
- **`mcp-houjin-bangou` 上流反映完了**: PR #188（`214c7e5` 実不具合修正）および Option C PR #189（`9aec104` 非破壊将来日付注記）がともに **4/4 CI 合格の上 `MERGED`**
- **配布パッケージング整備**: Apache-2.0 `LICENSE`、`CHANGELOG.md`、`package.json` `"files"` 許可リスト（`npm pack --dry-run` 隔離確認）
- **ネイティブ Hooks 実発火確認（U3）PASS**: Round-1（CLI 1.5.9）で検出した `toolCall` スキーマ不一致を PR #7 / [ADR-0006](./adr/0006-antigravity-native-hooks-payload-contract.md) で修正し、Round-2 実セッションで `PreToolUse` `deny` ブロック・`PostToolUse` 関連6規則通知・`Stop` 1回正常終了を確認
- **`v0.2.0` Track 1〜3 実装・リリース完了（`972e4a6` / PR #9・#10）**:
  - ゼロ依存・XXE 安全な JP PINT UBL 2.1 XML パーサー（`core/adapters/jp-pint-xml.ts`）＋合成フィクスチャ6種＋CLI `verify --profile jp-invoice --input`
  - S8/D10 技術判定書（[technical-decision.md](./technical-decision.md)）＆ S9 送り先別デモ・面談設計書（[demo-draft.md](./demo-draft.md)）
  - 再利用可能 GitHub Action（`.github/actions/takumi-verify/action.yml`・既定 `mode: advisory`）＋`takumi init` CLI（`cursor` / `claude` / `github-actions`）
  - StrykerJS 4ファイル拡張（**61.03%** / 2,068変異 / 全4ファイル `logicNoCov = 0`）、ネスト `<InvoiceLine><cbc:ID>` 誤取得バグ修正・回帰テスト追加（10ファイル / 94テスト全件合格）、`v0.2.0` Git タグ・Private GitHub Release 発行、導入済みプラグイン `0.2.0` 再同期完了
- **`v0.3.0` 品質強化リリース完了（PR #14・#15）**:
  - macOS BSD `mktemp` 修正＋3-OS 自動 `action.yml` ドッグフーディングテスト（`tests/integration/action-dogfood.test.ts`）
  - ERP XML 耐性強化（UTF-8 BOM / CDATA / 自己終了タグ）＋合成フィクスチャ計9種（10%+8%混在・1.2.0 `S+O`・臨時1% `AAA`）
  - ゼロ依存 SARIF 2.1.0 出力（`--format sarif`）＋`--batch <xml_dir>` 一括検証＋380px UI 微調整＋StrykerJS 5ファイル **62.60%**（2,297変異 / `logicNoCov = 0` / **12ファイル・103テスト**）
- **`v0.4.0` OpenPeppol互換・鮮度監視・Action SARIF/Batch リリース完了（PR #16・#17）**:
  - OpenPeppol 公式 JP PINT UBL 2.1 サンプル **9 / 9 PASS**（`@jp-1` 認識・文書レベル `<cac:AllowanceCharge>`・外貨/会計通貨・負数返品、合成フィクスチャ計12種）
  - ゼロ依存根拠URL鮮度監視（`scripts/check-sources.mjs` / `pnpm check:sources`、**17 / 17 URL HTTP `200`**、`--offline-dry-run` 回帰テスト）
  - Composite Action `batch` / `sarif` / `sarif-path` 対応＋`verify-all --report`＋3-OS SARIF ドッグフーディング8ケース＋StrykerJS 5ファイル **62.16%**（2,447変異 / `logicNoCov = 0` / **12ファイル・106テスト**）
- **`v0.5.0` Google Antigravity Marketplace 技術準備完了（PR #18〜#22）**:
  - S9 デモランナー（`pnpm demo:s9`）・U4 集計（`pnpm trial:calc`）・補助エージェント指示書（`docs/human-handoff-prompts.md`）
  - ワークスペース・スコープ制限フック（`scripts/hook-scope.mjs`）、インライン XML 検証ツール **`takumi_verify_xml`**（計5ツール）
  - ゼロビルド単一ファイル MCP バンドル（`bundle/server.mjs` + `bundle/ui/result.html`）＋macOS `realpathSync` 起動修正（**12ファイル・110テスト**）
  - 128×128 ロゴ・日英 `plugin.json`・`PRIVACY.md`・`SECURITY.md`・`docs/marketplace-submission.md`・英語審査ウォークスルー（公開切替・フォーム送信のみ人間決裁待ち）
- **`v0.5.2` 品質・サプライチェーン・マルチホスト強化（PR #25〜#28 ＆ 本強化）**:
  - `.github/workflows/ci.yml` での `takumi-verify` Composite Action ドッグフーディング（advisory + SARIF、PR #25）
  - Cursor `3.34.8` Windows x64 GUI 実機 MCP 接続確認（`takumi_verify_case` FAIL + `takumi_compare_results` FAIL → PASS、PR #26）
  - `.cursor-plugin/plugin.json` + `.cursor-plugin/mcp.json` 追加（PR #27）および `package.json` `"files"` 同梱漏れ修正、`assets/logo.svg` Hex-Seal ロゴ刷新（PR #28）
  - ゼロ依存 **CycloneDX 1.5** SBOM 生成・検証（`scripts/generate-sbom.mjs`）、2回連続ビルドSHA-256再現検証（`scripts/verify-reproducible-bundle.mjs`）、ゼロ外部通信・`npm pack` 契約テスト（`tests/contract/enterprise-security.test.ts`）、情シス・法務審査向け FAQ（[enterprise-security-faq.md](./enterprise-security-faq.md)）
  - 並列強化: SARIF `0.5.2` 版整合・行/列 `region`・入力 XML `input_sha256`、オフライン `IBT-031` T番号検証＆ADR-0007、900+シード Metamorphic テスト
- **`v0.6.0` 規則昇格・Hooks/証拠連携・CI サプライチェーン組込（2026-12-27）**:
  - `JP-INV-05-T-NUMBER`（`IBT-031` オフライン構文・法人 Mod-9 検証、個人事業者誤排除防止 `REVIEW` 原則）を `core/rules/registry.ts` へ正式昇格（`RULE_SET_VERSION = 1.4.0`・14規則 / 22合成デモケース / 17 XMLフィクスチャ / 19ユニーク公開根拠URL）
  - `takumi_get_evidence` および `PostToolUse` フックとの連携整備（`overwriteResult` ホスト依存挙動は引き続き `UNVERIFIED`）
  - `.github/workflows/ci.yml` へ再現ビルド検証（`scripts/verify-reproducible-bundle.mjs`）と CycloneDX 1.5 SBOM 検証（`scripts/generate-sbom.mjs --check`）を組み込み、製品版を `0.6.0` へ一括同期
- **`v0.6.1` CLI / MCP / Action 統合（2026-12-28）**:
  - `JP-INV-05-T-NUMBER`（`IBT-031` 自動評価・`--issuer-type`・`--check-t-number`・行/列 `location`）および `jp-pint-schematron`（`--schematron` / 独立プロファイル `--profile jp-pint-schematron` / SARIF フォーマッター）を `takumi_verify_xml`・CLI・UI カード・Composite Action へ統合
  - 最小 XML スニペットとの後方互換性を維持し、`docs/release-checklist.md` の旧版表記・テスト件数を最新化
- **`v0.6.2` 公開前最終整備（2026-12-28）**:
  - CLI `--version` / `-v`、`package.json` npm メタデータ・サブパス export（`./adapters/jp-t-number`, `./version`）整備
  - `PRIVACY.md` / `SECURITY.md` / `README*` / `docs/marketplace-submission.md` ほか全主要ドキュメントを `v0.6.2` へ最新化し、公開文書から内部管理番号・社内略語を除去

## 次フェーズ（人間確認・判断待ち）
1. **人間による工数タイムトライアル（U4）**: 手順書・記録表および構造工数ベースライン（`pnpm benchmark:effort`）は [time-trial-protocol.md](./time-trial-protocol.md) に整備済み。人間実作業時間 `T_B` / `T_C` の実測のみ残置（※選択基準1は `mcp-houjin-bangou#188` で達成済）。
2. **他ホスト GUI 実機接続試験（U5）**: 3-OS CLI/CI および Cursor `3.34.8` Windows GUI（PR #26）は合格済。macOS native `agy` GUI および Claude Code / Codex 実機UIでの接続確認は `UNVERIFIED`（[multi-host-integration.md](./multi-host-integration.md)）。
3. **S9 レビュー・S10 事前承認判断**: [demo-draft.md](./demo-draft.md) の別担当照合・代表決裁後にのみ社外打診を実施。

## 見送り項目（初期範囲外）
Neo4j、Cloud Run隔離採点基盤、Confidential Space、Apigee、DuoDiscover、自動修復、常駐サイドカー、労務・入管・取適法の包括検証、Marketplace申請、課金機能。
