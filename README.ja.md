# Takumi Loop（匠）

**Antigravity ネイティブプラグイン / ホスト非依存 日本向け業務ロジック決定論的検証エンジン**

開発主体: **スグクル株式会社（SUGUKURU Co., Ltd.）**

> **保守状況**: 規則は2026年12月時点のもので、今後の更新予定はありません。`PASS` の結果を使う前に、最新の公式仕様を確認してください。

日本の法令・公的仕様（JP PINT・国税庁）・送信先固有条件（GEPS・GECS）・会社固有設定を分離して管理し、決定論的コード（初回LLM呼出0回）で独立検証するプラグインおよび検証エンジンです。

## 主な特徴

- **4状態・決定論的判定**: `PASS (0)` / `FAIL (1)` / `REVIEW (2)` / `ERROR (3)`（混在時は最大終了コード）。
- **偽の合格（False PASS）防止**: 0件実行・必須結果欠落・結果ID重複・旧コミットSHA・規則バージョン不一致・タイムアウト・処理中断では絶対に `PASS` を返しません。
- **独立入力の強制**: INV-01では発注者指定の提出経路を独立入力として受け取り、検査対象出力値（`IBT-010` 等）から期待送信先を推定しません。
- **根拠追跡と分離**: `statute` / `public_spec` / `recipient_condition` / `company_setting` を厳格分離し、全規則に原典URL・公表日・取得日・適用期間・例外・承認状態・SHA-256ハッシュを付与。
- **MCP Apps インラインカード**: `ui://takumi-loop/result.html`（単一HTML・外部スクリプトなし・ダーク/ライトモード・アクセシビリティ対応・CLIテキストフォールバック併記）。
- **ローカル・ゼロ外部支出**: クラウド基盤や有料API不要。初回は公開情報・合成データのみ使用。

## デモと実測の区別

- **合成デモ（`synthetic_demo` / `RULE_SET_VERSION = 1.4.0`・14規則 / 22ケース / 17 XMLフィクスチャ / 19ユニークURL）**: `inv01-*`, `inv02-*`, `inv03-*`, `inv04-*`, `issuer-*` の許可済み合成ケースに加え、`JP-INV-05-T-NUMBER`（`IBT-031` 売り手登録番号オフライン構文・法人 Mod-9 検証、個人事業者誤排除防止 `REVIEW` 原則）を `core/rules/registry.ts` へ正式昇格。実際の請求書送信や本番DB照会は行いません。
- **隔離参照プローブ & 一次資料実証**: `.isolated/mcp-houjin-bangou`（`fd5775f77b81e796ca03457aa634472670284bd3`・無変更）に対する静的・合成検証に加え、国税庁 `2026-11-30` 月末全件CSV（`j_all_20261130.csv`: 32/7,975件、`h_all_20261130_001.csv`: 998/496,431件）で将来失効予定日（`latest='1'`, `expireDate > 2026-11-30`）計1,030件および将来登録予定日計309件（`j_all`: 5 / `h_all_001`: 304）の実在を一次確認し、`JP-ISSUER-03-FUTURE-EXPIRE` v1.1.0 を `approved` へ昇格（ADR-0003 / ADR-0005）。個別事業者情報・登録番号は一切非保持。
- **上流反映実績（`SUGUKURU-CO-LTD/mcp-houjin-bangou`）**: [PR #188](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/188)（実不具合修正・`MERGED` `214c7e5`）および [PR #189](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/189)（Option C 非破壊将来日付注記・`MERGED` `9aec104`、ともに 4/4 CI `SUCCESS`）。

## コマンド一覧

```bash
pnpm install              # 依存インストール
pnpm typecheck            # TypeScript型検査
pnpm lint                 # ESLint
pnpm build                # ビルド（dist/ + ゼロ依存単一バンドル bundle/server.mjs）
pnpm build:bundle         # Marketplace 配布用単一バンドルのみ再生成（node_modules 不要）
pnpm test                 # 全自動テスト（unit/integration/contract/acceptance/regression）
pnpm validate:plugin      # agy plugin validate --strict .
pnpm mutate:domain        # ドメイン固有7変異テスト（+等価変異1件）
pnpm mutate:stryker       # StrykerJS ミューテーションテスト（5ファイル: status / sarif / jp-invoice / jp-pint-xml / jp-issuer）
pnpm benchmark            # 28件×3方式（84比較）+ 故障試験6件
pnpm benchmark:effort     # B群 vs C群の構造工数比較ベースライン（人間時間とは分離）
pnpm check:sources        # 全14規則（19ユニークURL）の根拠URL鮮度・到達性監視（--offline-dry-run 対応）
pnpm demo:s9              # S9 ライブデモ5ステップ自動実行（合成データのみ）
pnpm trial:calc --template # U4 人間実作業時間計測の入力テンプレート出力
pnpm verify:all           # typecheck / lint / build / test / benchmark / mutate:domain 一括検証
npm pack --dry-run        # 配布物許可リスト・隔離確認（evaluator/ .isolated/ tests/ reports/ 除外）

# JP PINT UBL 2.1 実XML検証（ゼロ依存・XXE拒否・送信先は独立指定・SARIF 2.1.0 / --batch / IBT-031 T番号 / --schematron 対応・OpenPeppol公式9/9互換・Schematron公式18/18互換・合成17種）
node dist/core/cli.js --version
node dist/core/cli.js verify --profile jp-invoice --input examples/jp-invoice/xml/geps-valid.xml --destination GEPS --expected-id 2026-00012345 --rounding round_half_up
node dist/core/cli.js verify --profile jp-invoice --batch examples/jp-invoice/xml --destination GEPS --format sarif
node dist/core/cli.js verify --profile jp-invoice --input examples/jp-invoice/xml/t-number-corp-checksum-fail.xml --destination PRIVATE_COMPANY --issuer-type corporation --format json
node dist/core/cli.js verify --profile jp-pint-schematron --input examples/jp-invoice/xml/peppol-schematron-full-valid.xml --format sarif

# 他ホスト・GitHub Actions 雛形生成（既存ファイル無断上書き禁止）
node dist/core/cli.js init --host cursor --dry-run
node dist/core/cli.js init --host github-actions --dry-run
```

## インストール・無効化・再検証手順

```bash
# 1. 既存プラグインの重複確認（無断上書き禁止）
agy plugin list

# 2. 厳格検証
agy plugin validate --strict .

# 3. テスト専用プロファイルへのインストール（承認後）
agy plugin install .

# 4. Antigravity App / CLI での確認（GUI インラインカード目視・CLI 1.5.9 ネイティブ Hooks 実発火とも確認済）
#    Plugins → Installed → Takumi Loop（匠）から起動例を実行

# 5. 無効化（Windows 実機で disable → enable → validate --strict 確認済）
agy plugin disable takumi-loop
```

## 実行権限とセキュリティ制約

- MCPツール（`takumi_verify_case`, `takumi_verify_xml`, `takumi_list_rules`, `takumi_get_evidence`, `takumi_compare_results`）は許可リストIDまたはインラインXML文字列（最大1 MiB・XXE拒否・`buyer_designated_destination` 独立入力）のみ受け付け、任意のコマンド・ファイルパス・URL・期待値注入を拒否します。
- ネイティブフック（`PreToolUse` / `PostToolUse` / `Stop`）は `cwd` を plugin-root、`stdin.cwd` を対象ワークスペースとして扱い、exit code `0` + JSON で応答します。Marketplace 安全設計として、**ブロック系フック（`PreToolUse`）と完了時アドバイザリ（`Stop`）は `takumi-loop` 自身またはオプトインしたプロジェクト（`.takumi-loop.json` / `takumi.config.json` / `@sugukuru/takumi-loop` 依存 / `TAKUMI_HOOKS_SCOPE=all`）のみに限定**され、無関係なプロジェクトではサイレントに素通りします。通常フックは異常時に fail-open となり得るため、安全性保証をフック単独に依存させません。
- GitHub Actions 3-OS マトリクス CI（`macos-latest` / `ubuntu-latest` / `windows-latest`、再現ビルド検証および CycloneDX 1.5 SBOM 検証組込済）全件合格。Antigravity App GUI 上のインラインカード描画・動作、および Antigravity CLI 1.5.9 実セッションでのネイティブ Hooks 3種発火（`PreToolUse` `deny` / `PostToolUse` 通知 / `Stop` 1回正常終了、PR #7 / [ADR-0006](./docs/adr/0006-antigravity-native-hooks-payload-contract.md)）を確認済（2026-12-24）。`PostToolUse` の `overwriteResult` ツール出力直接注入はホスト依存のため `UNVERIFIED`（2026-12-27 App セッションでは返却値への注入非発生を確認済）。

## 免責事項・お問い合わせ

- 本プラグインは **送信前のフィールド値および XML / データ構造の決定論的検証のみ** を補助するものであり、税務・法務・会計助言や、GEPS / GECS / Peppol アクセスポイント / 国税庁への到達・受付・全仕様適合を保証するものではありません。
- 本ソフトウェアは Apache License 2.0 に基づき **現状有姿（AS IS）** で提供され、スグクル株式会社は利用に起因するいかなる損害についても責任を負いません。詳細は [PRIVACY.md](./PRIVACY.md) および [SECURITY.md](./SECURITY.md) をご確認ください。
- **お問い合わせ / サポート**: スグクル株式会社（`info@sugu-kuru.co.jp`）
- **脆弱性の非公開報告**: GitHub Private Security Advisories または `info@sugu-kuru.co.jp`（件名: `[SECURITY] takumi-loop`）

## ドキュメント

- [docs/overview.md](./docs/overview.md) — **全体解説ガイド（`v0.6.2`・構成図・実証結果・残作業）**
- [docs/enterprise-security-faq.md](./docs/enterprise-security-faq.md) — **情シス・法務審査向けセキュリティ FAQ（データ主権・SBOM・再現ビルド・免責）**
- [docs/marketplace-submission.md](./docs/marketplace-submission.md) — **Google Marketplace 申請キット（英語審査手順・申告文）**
- [docs/quality-and-gcp-marketplace-proposal.md](./docs/quality-and-gcp-marketplace-proposal.md) — **品質強化・UX改善・2段階マーケットプレイス展開提案（Antigravity → GCP）**
- [PRIVACY.md](./PRIVACY.md) / [SECURITY.md](./SECURITY.md) — プライバシーポリシー・免責事項・セキュリティ方針
- [CHANGELOG.md](./CHANGELOG.md) — 変更履歴
- [LICENSE](./LICENSE) — Apache-2.0 ライセンス
- [docs/discovery.md](./docs/discovery.md) — 環境調査・公式仕様照合・自社MCP調査記録
- [docs/architecture.md](./docs/architecture.md) — アーキテクチャ設計
- [docs/threat-model.md](./docs/threat-model.md) — 脅威モデルとガバナンス
- [docs/benchmark.md](./docs/benchmark.md) — 比較評価・ミューテーション実測結果
- [docs/verification-log.md](./docs/verification-log.md) — 実行ログ・静的/実機検証マトリクス・未確認項目
- [docs/multi-host-integration.md](./docs/multi-host-integration.md) — GitHub Actions / Claude Code / Codex / Cursor 連携ガイド
- [docs/roadmap.md](./docs/roadmap.md) — 次フェーズ計画
- [docs/human-handoff-prompts.md](./docs/human-handoff-prompts.md) — 残タスク向け補助エージェント指示書（人間実測・代表決裁項目）
- [docs/adr/](./docs/adr/) — 設計判断記録（ADR）
