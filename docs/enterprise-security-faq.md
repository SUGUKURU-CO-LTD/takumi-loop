# エンタープライズ・セキュリティ FAQ（情シス・法務審査向け）

**対象バージョン**: `v0.6.2` / **開発・提供**: スグクル株式会社（SUGUKURU Co., Ltd.） / **窓口**: `info@sugu-kuru.co.jp`

本書は、日本企業の情報システム部門・セキュリティ審査部門・法務部門のチェックシートで頻出する確認事項に対する回答を、検証可能な技術証跡とともにまとめたものです。

---

## 1. データ主権・外部送信ゼロ（100% ローカル完結）

**Q. 請求書 XML や社内データが外部サーバー・LLM API へ送信されることはありますか？**

- **ありません。** 同梱 MCP サーバー（`bundle/server.mjs`）はローカル `stdio` 上でのみ動作し、テレメトリ・ログ送信・外部 HTTP 通信を一切行いません。
- **インメモリ処理のみ**: `takumi_verify_xml` に渡された XML はメモリ上で解析され、応答返却後に即座に破棄されます。ファイルシステムへの永続化は行いません（ユーザーが CLI で `--report` を明示指定した場合を除く）。
- **決定論的判定（LLM 呼出 0 回）**: 検証判定は純粋な TypeScript / Node.js コードのみで実行されます（`llm_calls: 0`）。
- **機械的証跡**:
  - 全 5 MCP ツール（`takumi_verify_case`, `takumi_verify_xml`, `takumi_list_rules`, `takumi_get_evidence`, `takumi_compare_results`）は `readOnlyHint: true`、`destructiveHint: false`、`idempotentHint: true`、`openWorldHint: false` を宣言しています。
  - インライン UI（`ui://takumi-loop/result.html`）の CSP は `connectDomains: []` / `resourceDomains: []` / `frameDomains: []` / `baseUriDomains: []` に固定されており、外部 `<script src=...>` や外部 HTTP スタイルシートを含みません。
  - `tests/contract/enterprise-security.test.ts` にて、`bundle/server.mjs` が `http` / `https` / `net` / `tls` / `dns` / `dgram` / `child_process` の import/require や `fetch(` 呼び出し、`evaluator/` 参照を一切含まないこと（許可済み標準モジュール `node:crypto` / `node:fs` / `node:module` / `node:path` / `node:process` / `node:url` のみ）を自動検証しています。
- **例外（手動実行のみ）**: 根拠 URL の到達性確認スクリプト `pnpm check:sources`（`scripts/check-sources.mjs`）のみ、メンテナーが明示的に手動実行した場合に公開官公庁・仕様 URL 19 件（`RULE_SET_VERSION = 1.4.0`・全 14 規則）へ `HEAD` / `GET` を発行します。プラグイン・MCP サーバー・Hooks から自動実行されることはありません。

---

## 2. 入力境界防御（XXE・巨大 XML・任意パス/コマンド拒否）

**Q. 細工された XML（XXE / Billion Laughs 等）や任意ファイル読み取り・コマンド実行のリスクへの対策は？**

- **XXE 即時拒否**: `core/adapters/jp-pint-xml.ts` はゼロ依存の独自パーサーであり、`<!DOCTYPE` または `<!ENTITY` 宣言を検出した時点で解析を打ち切り、`ERROR`（終了コード `3` / `XML_XXE_FORBIDDEN`）で fail-closed 停止します。
- **サイズ上限**: 入力 XML は最大 **1 MiB**（`MAX_JP_PINT_XML_BYTES`）に制限し、超過入力を拒否します。
- **エンコーディング耐性**: 先頭 UTF-8 BOM の安全な除去および `<![CDATA[...]]>` の二重デコード抑止を備えています。
- **任意パス・URL・期待値・コマンド注入の遮断**: 全 MCP ツールは Zod `.strict()` 許可リストスキーマで入力を厳密検証し、任意のシェルコマンド・ファイルパス・URL・検証期待値の注入を受け付けません。送信先区分（`buyer_designated_destination`）は検査対象出力から推定せず、独立入力を必須とします。

---

## 3. サプライチェーン完全性（非難読化バンドル・再現ビルド・SBOM）

**Q. 配布物の中身監査、ビルド再現性、SBOM（ソフトウェア部品表）の提出は可能ですか？**

- **ゼロビルド・非難読化単一ファイル**: `bundle/server.mjs` は `scripts/build-bundle.mjs` により `minify: false` で生成されるため、外部依存ダウンロードなしでセキュリティ担当者が全行を直接監査できます。
- **再現ビルド検証（SHA-256 完全一致・CI 組込済）**: 以下のコマンド（および `.github/workflows/ci.yml` の検証ステップ）で `scripts/build-bundle.mjs` を 2 回連続実行し、`bundle/server.mjs` と `bundle/ui/result.html` の SHA-256 がバイト単位で一致し、かつ `evaluator/` への参照が 0 件であることを決定論的に検証できます。
  ```bash
  node scripts/verify-reproducible-bundle.mjs
  ```
- **ゼロ依存 CycloneDX 1.5 SBOM 生成（CI 検証組込済）**: 以下のコマンド（および `.github/workflows/ci.yml` の `--check` ステップ）で、`package.json` のランタイム依存（`@modelcontextprotocol/ext-apps`, `@modelcontextprotocol/sdk`, `zod` および推移的ランタイム依存）と配布バンドル 2 ファイルの SHA-256 を含む **CycloneDX 1.5 JSON** を生成・整合検証できます（既定出力先: `.gitignore` 対象の `reports/sbom.cdx.json`）。
  ```bash
  node scripts/generate-sbom.mjs          # reports/sbom.cdx.json へ出力
  node scripts/generate-sbom.mjs --check  # 追跡ファイルを汚さず整合検証のみ実行
  ```
- **配布物最小化（allowlist）**: `package.json` の `"files"` 許可リストにより、`npm pack` 配布物には必要なランタイム・マニフェスト（`.cursor-plugin/plugin.json` / `.cursor-plugin/mcp.json` を含む）のみを同梱し、`evaluator/`, `tests/`, `.isolated/`, `reports/` を確実に除外します（`enterprise-security.test.ts` で自動検証）。

---

## 4. Hooks のワークスペース限定と fail-open 前提の CI 併用設計

**Q. プラグイン導入で関係ないリポジトリの開発や編集がブロックされませんか？また、Hooks だけで統制は十分ですか？**

- **ワークスペース限定**: `scripts/hook-scope.mjs` により、ブロックを伴う `PreToolUse` ガードおよび `Stop` 助言は `takumi-loop` リポジトリ自身、または明示的にオプトインされたプロジェクト（`.takumi-loop.json`、`takumi.config.json`、`@sugukuru/takumi-loop` 依存、または `TAKUMI_HOOKS_SCOPE=all`）のみで有効化されます。無関係なリポジトリでは無影響（サイレント no-op）です。
- **通常フック fail-open 前提の多層防御**: エディタの通常フックはランタイム障害やタイムアウト時に fail-open となり得る前提で設計しています。確実なゲートが必要な場合は、決定論的 CLI または再利用可能 GitHub Action（`.github/actions/takumi-verify/action.yml`）を CI に併用してください（既定は非ブロック `mode: advisory`、厳格ゲート時は `mode: strict`）。

---

## 5. 免責事項・責任制限・未検証範囲（誠実な開示）

- **非助言（税務・法務・会計助言の非提供）**: 本ソフトウェアは送信前のフィールド値および XML / データ構造の決定論的検証を補助するものであり、税理士法・弁護士法・公認会計士法その他の法令に基づく助言・代理・証明を提供するものではありません。最終判断は税理士等の専門家および官公庁一次資料にご確認ください。
- **到達・受付・全仕様網羅の非保証**: GEPS / GECS / Peppol アクセスポイント / 国税庁システムへの実送信・配送・受付結果は対象外であり、UBL 2.1 / JP PINT Schematron の全規則網羅を保証しません（全レポートの `unverified_scope` をご参照ください）。
- **基準日と現状有姿（AS IS）**: 検証規則は各規則の `retrieved_at` / `version` / `data_as_of` 時点の公開資料に基づきます。ライセンスは Apache License 2.0 であり、適用法令上許容される最大限の範囲でスグクル株式会社は利用・利用不能に伴う損害について責任を負いません（詳細は [PRIVACY.md](../PRIVACY.md) / [LICENSE](../LICENSE) をご参照ください）。
- **未検証範囲（`UNVERIFIED`）**:
  - 人間の実作業時間 30% 削減効果（`U4`: `T_B` / `T_C`）は未計測であり、達成済みとは主張しません。
  - Cursor `3.34.8` Windows GUI（2026-12-25 確認済）および Antigravity Windows GUI/CLI 以外のホスト GUI（macOS native `agy` GUI・Claude Code GUI・Codex GUI）での実機接続試験は未実施です。
  - `PostToolUse` フックの `overwriteResult` によるツール出力直接注入はホストランタイム依存であり `UNVERIFIED` です（2026-12-27 の Antigravity App セッションでは返却値への注入非発生を確認済）。

---

## 6. お問い合わせ・脆弱性報告窓口

- **開発・提供**: スグクル株式会社（SUGUKURU Co., Ltd.）
- **メール**: `info@sugu-kuru.co.jp`（脆弱性報告時は件名 `[SECURITY] takumi-loop`）
- **GitHub Private Security Advisories（推奨）**: `https://github.com/SUGUKURU-CO-LTD/takumi-loop/security/advisories/new`
- **関連文書**: [PRIVACY.md](../PRIVACY.md) / [SECURITY.md](../SECURITY.md) / [README.ja.md](../README.ja.md)

※お問い合わせ・脆弱性報告の際は、実在の請求書データ・個人情報（PII）・認証情報を絶対に添付せず、最小限の合成再現手順のみをご送付ください。
