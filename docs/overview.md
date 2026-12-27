# Takumi Loop（匠）解説ガイド（`v0.6.2`）

**最終更新**: 2026-12-28 / **現行版**: `v0.6.2`（`RULE_SET_VERSION = 1.4.0`・14規則 / 22合成デモケース / 17 XMLフィクスチャ / 19ユニーク公開根拠URL / 5 MCPツール / ゼロビルド単一バンドル） / **リポジトリ**: `PUBLIC`（`SUGUKURU-CO-LTD/takumi-loop`）

---

## 1. エグゼクティブサマリー

**Takumi Loop（匠 / `takumi-loop`）** は、日本の法令・公的仕様（JP PINT・国税庁）・送信先固有条件（GEPS・GECS）・会社設定を根拠種別ごとに分離し、AI生成コードや連携出力を **決定論的コード（採点時の LLM 呼出 0回）** で独立検証する Antigravity ネイティブプラグイン兼ホスト非依存検証エンジンです。

### ここまでで証明できたこと
1. **Antigravity 実機での一気通貫体験**: プラグイン発見 → インラインカード表示（Light / Dark / 380px狭幅） → 根拠確認 → 修正例再検証（`FAIL → PASS`） → ネイティブ Hooks 3種（`PreToolUse` `deny` / `PostToolUse` 6規則通知 / `Stop` 1回終了）まで実機確認済み。
2. **自社プロダクトでの実不具合発見と上流反映**: 国税庁 `2026-11-30` 月末全件CSV（匿名集計のみ）で将来失効予定 **1,030件**・将来登録予定 **309件** を一次確認し、`SUGUKURU-CO-LTD/mcp-houjin-bangou` の実不具合を再現・修正（[PR #188](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/188) / [PR #189](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/189)、ともに `MERGED` / 4/4 CI `SUCCESS`）。
3. **検証エンジン自体の信頼性**: 28ケース×3方式（84評価）で **重大不具合見逃し 0・正常誤失敗 0・不足時誤合格 0・再現性差分 0**、故障試験 **6/6 で誤合格 0**、StrykerJS 5ファイル **2,447変異で全5ファイル `logicNoCov = 0`**（かつパーサー実バグ2件を発見・修正）、OpenPeppol公式 JP PINT サンプル **9/9 PASS**・Schematron公式サンプル **18/18 PASS**、根拠URL鮮度監視 **19ユニークURL**（`v0.4.0` 時点 17/17、`v0.6.0` で `JP-INV-05-T-NUMBER` 昇格に伴い19URLへ拡張）。
4. **マルチホスト対応とゼロ外部支出**: Node.js CLI（実 XML 検証・`takumi init`）、再利用可能 GitHub Action（既定 `mode: advisory`）、3-OS GitHub Actions CI（`macos` / `ubuntu` / `windows`）まで動作済み。初回外部支出 **0円**。

> [!WARNING]
> **まだ証明していないこと（誠実な境界）**
> - **人間の実作業時間30%削減（`U4`: `T_B` / `T_C`）** は未計測（`UNVERIFIED`）であり、営業資料等で達成済みと主張しません。
> - 実際の GEPS / GECS ネットワーク配送・受付結果、適法性・税務判断は **対象外（送信前の値・構造のみ検証）** です。
> - **社外連絡（S10）・有償実証契約（S13）・Marketplace 公開** は未実施です。

---

## 2. 解決する課題と全体アーキテクチャ

同じ請求書出力コードでも、**送信先（GEPS / GECS）・仕様版（JP PINT 1.1.3 / 1.2.0）・税率や端数設定・データ基準日** が変わるだけで数円〜受付不可の差し戻しが発生します。Takumi Loop は「コードを書いた AI / 実装者」と「決定論的に採点する検証器」を分離し、**根拠の追跡可能性** と **偽の合格（False PASS）防止** を両立します。

```mermaid
flowchart LR
  subgraph Entry["利用入口（ホスト層）"]
    AGY["Antigravity App / CLI\n(Plugin + MCP Apps UI)"]
    CLI["Node.js CLI\n(takumi verify / init)"]
    GHA["GitHub Action\n(mode: advisory / strict)"]
  end

  subgraph Server["MCP / Hooks 層"]
    MCP["stdio MCP Server\n(5ツール・ゼロ依存 bundle/server.mjs)"]
    HOOK["Native Hooks\n(PreToolUse / PostToolUse / Stop)"]
  end

  subgraph Core["ホスト非依存エンジン（core/・LLM呼出0回）"]
    RULES["規則レジストリ\n(14規則・SHA-256固定・4分類)"]
    INV["jp-invoice.ts &\njp-pint-xml.ts"]
    ISS["jp-issuer.ts"]
    STAT["status.ts\n(4状態 Fail-Closed)"]
  end

  subgraph Eval["独立評価層（dist除外・参照ゼロ）"]
    BEN["evaluator/\n(28×3=84比較・故障6件)"]
  end

  AGY --> MCP
  AGY --> HOOK
  CLI --> INV
  CLI --> ISS
  GHA --> CLI
  MCP --> RULES
  MCP --> INV
  MCP --> ISS
  INV --> STAT
  ISS --> STAT
  STAT --> OUT["PASS(0) / FAIL(1) /\nREVIEW(2) / ERROR(3)\n＋期待/実測差分＋公式根拠＋未検証範囲"]
  Eval -.独立採点.-> Core
```

### 4状態・Fail-Closed 判定契約
| 終了コード | 状態 | 意味 |
|---:|---|---|
| `0` | `PASS` | 確認済み条件をすべて満たす（0件実行・欠落・重複・旧SHA・版不一致・タイムアウト・中断時は絶対に返さない） |
| `1` | `FAIL` | 再現可能な仕様違反が存在する |
| `2` | `REVIEW` | 根拠・適用条件・判断材料が不足している（または全件対象外） |
| `3` | `ERROR` | 検証処理自体が成立していない（XXE拒否・XML破損・不正JSON含む） |

---

## 3. 実装済みの機能一覧（`v0.6.2`）

| 機能 | 主なファイル | 内容 |
|---|---|---|
| **Antigravity / Cursor プラグイン** | `plugin.json`, `.cursor-plugin/`, `mcp_config.json`, `hooks.json`, `assets/logo.svg` | `takumi-loop (0.6.2)`。Hex-Seal 刷新ロゴ・日英 `description`・`homepage`・`author.url` (`https://sugu-kuru.co.jp`)・`validate --strict` PASS・`npm pack` `.cursor-plugin` 同梱済 |
| **ゼロビルド MCP バンドル** | `bundle/server.mjs`, `bundle/ui/result.html`, `scripts/build-bundle.mjs` | `esbuild` 非難読化単一ファイル（`node_modules/` / `dist/` 不要、macOS `realpathSync` 済） |
| **サプライチェーン完全性・情シスFAQ** | `scripts/generate-sbom.mjs`, `scripts/verify-reproducible-bundle.mjs`, `.github/workflows/ci.yml`, `tests/contract/enterprise-security.test.ts`, `docs/enterprise-security-faq.md` | ゼロ依存 CycloneDX 1.5 SBOM・2回連続ビルド SHA-256 再現検証（`v0.6.0` で CI 組込済）・ゼロ外部通信＆`npm pack` 契約テスト・日本企業情シス/法務審査向け FAQ |
| **MCP Server + インラインUI** | `server/index.ts`, `server/ui/result.html` | 読取専用5ツール（`takumi_verify_xml` での `IBT-031` T番号・オプション Schematron 検証、`takumi_get_evidence` 含む）、単一HTMLカード（`ui://takumi-loop/result.html`）、テキスト＋`structuredContent` 併記、`tool-input` XML再実行（`issuer_entity_type` / `check_t_number` / `schematron` 保持）・`ping`・`ui/resource-teardown`・機能検出付き `ui/update-model-context` |
| **Marketplace 安全文書** | `PRIVACY.md`, `SECURITY.md`, `docs/marketplace-submission.md` | テレメトリゼロ・外部通信ゼロ・免責・脆弱性報告手順・3分審査ウォークスルー |
| **規則レジストリ（14規則 / 22デモ）** | `core/rules/registry.ts` | `RULE_SET_VERSION = 1.4.0`。`INV-01`（GEPS / GECS / PINT 0..1）、`INV-02`（税率別端数処理）、`INV-03`（JP PINT 1.1.3 / 1.2.0）、`JP-INV-04`（臨時1%返品）、`JP-INV-05-T-NUMBER`（`IBT-031` オフライン構文・法人 Mod-9 検証、個人事業者誤排除防止 `REVIEW` 原則）、`JP-ISSUER-01..07` |
| **JP PINT UBL 2.1 実 XML 検証** | `core/adapters/jp-pint-xml.ts`, `core/adapters/jp-pint-schematron.ts`, `examples/jp-invoice/xml/` | ゼロ依存・オフライン・XXE安全（BOM・CDATA・自己終了タグ空白耐性・文書レベル値引加算・外貨/会計通貨 `TaxCurrencyCode` ガード・負数返品・`IBT-031` T番号自動検証・オプション Schematron 対応）。**OpenPeppol公式9/9 PASS**・**Schematron公式18/18 PASS**、合成フィクスチャ17種 |
| **CLI & SARIF 2.1.0 & 一括検証** | `core/cli.ts`, `core/engine/sarif.ts` | `--version` / `-v`、`verify`（合成・単一XML・`--batch <dir>`・`--issuer-type`・`--check-t-number`・`--schematron`・独立 `--profile jp-pint-schematron`・NDJSON）、`verify-all --report`、`--format text\|json\|sarif`（`0.6.2` 版整合・行/列 `region`・入力XML `input_sha256`・Schematron SARIF）、`init --host cursor\|claude\|github-actions`（`@v0.6.2`） |
| **再利用可能 GitHub Action** | `.github/actions/takumi-verify/action.yml` | 既定 `mode: advisory`、`batch` / `issuer-type` / `check-t-number` / `schematron` / `jp-pint-schematron` / `sarif` 入力・`sarif-path` 出力・`input`+`batch` 排他拒否、BSD/GNU 両対応 `mktemp`、3-OS 自動ドッグフーディング8ケース |
| **根拠URL鮮度監視** | `scripts/check-sources.mjs` | `pnpm check:sources`（`--offline-dry-run` 対応、User-Agent `0.6.2`）。全14規則のユニーク公開URL **19件**をゼロ依存で監視 |
| **マルチホスト Hooks** | `scripts/pre-tool-guard.mjs`, `post-edit-check.mjs`, `stop-gate.mjs`, `hook-scope.mjs` | ワークスペース・スコープ制限付き。Antigravity ネイティブ camelCase（ADR-0006）および Claude Code モード（`--host=claude` / `TAKUMI_HOOK_HOST=claude`）両対応 |
| **S8/D10 判定・S9 台本** | `docs/technical-decision.md`, `docs/demo-draft.md` | 「限定継続」技術判定書、5分ライブデモ台本、公式根拠 公1〜公9、顧客面談質問4項目（PIIゼロ） |

---

## 4. 実証された定量結果

### 4-1. 独立評価ベンチマーク（28ケース × 3方式 = 84評価 / 故障試験6件）
| 方式 | 欠陥検出 | 重大検出率 | 正常誤失敗 | 見逃し | 不具合誤合格 | 保留正当 | 不足時誤合格 | LLM呼出 / 費用 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A: 既存ユニットテスト相当 | 6 / 12 | 45.45% | 0 | 6 | 0 | 0 / 4 | 0 | 0回 / 0円 |
| B: 通常の表形式業務テスト | 10 / 12 | 81.82% | 0 | 2 | **1** (`D04`) | 0 / 4 | 0 | 0回 / 0円 |
| C: **`takumi-loop`** | **12 / 12** | **100.00%** | **0** | **0** | **0** | **4 / 4** | **0** | **0回 / 0円** |

- 再現性差分: **0件** / 検証エンジン故障試験（6件）誤合格: **0件**（全件 `ERROR` / exit `3`）
- ドメイン固有変異（`pnpm mutate:domain`）: **7/7 killed** ＋ 等価変異 **1件** 分離記録

### 4-2. StrykerJS 5ファイル実測ベースライン（PR #16 計測値 / `v0.5.0` 継承）
| ファイル | total | covered | killed | timeout | survived | no cov | `logicNoCov` | errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `core/engine/status.ts` | **96.84%** | 96.84% | 92 | 0 | 3 | 0 | **0** | 0 |
| `core/engine/sarif.ts` | **59.51%** | 60.62% | 97 | 0 | 63 | 3 | **0** | 0 |
| `core/adapters/jp-invoice.ts` | **65.15%** | 65.95% | 430 | 0 | 222 | 8 | **0** | 0 |
| `core/adapters/jp-pint-xml.ts` | **64.83%** | 65.62% | 374 | 2 | 197 | 7 | **0** | 0 |
| `core/adapters/jp-issuer.ts` | **55.43%** | 56.26% | 526 | 0 | 409 | 14 | **0** | 0 |
| **All files** | **62.16%** | **62.98%** | **1,519** | **2** | **894** | **32** | **0** | **0** |

※`timeout` 2件は `extractAllBlocks`（142–143行）の正規表現空文字化による無害ループ（検出扱い）。拡張・監査の過程で **XML パーサーのネスト `<ID>` 誤取得バグ2件**（`<InvoiceLine>` の `S` 誤取得、`<TaxCategory>` の `VAT` 漏洩）を実発見・修正・回帰テスト済み。

### 4-3. 自社プロダクト一次資料実証（人工不具合とは厳格分離）
- 国税庁 `2026-11-30` 全件CSV（2ファイル）: `latest='1'` かつ `expireDate > 2026-11-30` **1,030件**、`registrationDate > 2026-11-30` **309件**（PII非保持・[ADR-0003](./adr/0003-nta-zenken-future-expiration-evidence.md) / [ADR-0005](./adr/0005-future-registration-date-rule.md)）。
- `mcp-houjin-bangou` [PR #188](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/188)（実不具合修正）および [PR #189](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/189)（Option C 非破壊将来日付注記）ともに **4/4 CI `SUCCESS` で `MERGED`**。

---

## 5. ガバナンス・セキュリティ設計と非目標

- **根拠の4分類**: `statute`（法令）/ `public_spec`（公的仕様）/ `recipient_condition`（送信先固有）/ `company_setting`（会社設定）を分離。
- **独立入力の強制**: 発注者指定の送信先を検査対象出力値から推定しない。
- **厳格隔離**: `core/`・`server/` は `evaluator/` を参照せず、`npm pack` 許可リストで `evaluator/`, `.isolated/`, `tests/`, `reports/` を配布物から除外（`forbidden_count: 0`）。
- **Hooks の限界認識**: `PreToolUse` は `core/rules/registry.ts` / `rules/AGENTS.md` / `evaluator/` / `.github/workflows/` を保護するが、通常フックは異常時 fail-open となり得るため CI の決定論的 CLI を併用する。
- **非目標（初期範囲外）**: Neo4j、Cloud Run隔離採点基盤、Confidential Space、Apigee、DuoDiscover、自動修復、常駐サイドカー、労務・入管・取適法の包括検証、Marketplace公開申請、外販課金機能。

---

## 6. 開発の歩み（PR #1〜`v0.6.2`）

| 節目 | 内容 |
|---|---|
| `v0.1.0`（PR #1〜#8） | `JP-ISSUER-07`（v1.3.0 / 13規則）、クロスホスト Hooks、StrykerJS 3ファイル 59.86%、3-OS CI、Apache-2.0 `LICENSE`、CLI 1.5.9 Round-1 バグ発見→ADR-0006 修正→Round-2 Hooks 実発火 `PASS`、`v0.1.0` Release |
| `v0.2.0`（PR #9〜#10） | JP PINT UBL 2.1 XML パーサー＋合成6種、`takumi init` CLI、再利用可能 `advisory` Action、S8/D10 判定書・S9 台本、StrykerJS 4ファイル化＋ネスト `<InvoiceLine><cbc:ID>` バグ修正、`v0.2.0` Release |
| `v0.2.1`（PR #11〜#13） | リリース後監査5件是正（Action 自動ビルド＆`mktemp`、`--host=claude`、`--report` 親ディレクトリ自動作成、`<TaxScheme>` 漏洩修正、ドキュメント整合）、古いリモートブランチ4本削除、`docs/overview.md` 整備、`v0.2.1` Release |
| `v0.3.0`（PR #14〜#15） | macOS BSD `mktemp` 修正＋3-OS 自動 Action ドッグフーディング、ERP XML（BOM / CDATA / 自己終了タグ / 10%+8%混在 / 1.2.0 `S+O` / 臨時1% `AAA` 計9種）、ゼロ依存 SARIF 2.1.0 出力、`--batch <dir>` 一括検証、380px UI 微調整、StrykerJS 5ファイル **62.60%**（`logicNoCov = 0`）、12ファイル / 103テスト全件合格 |
| `v0.4.0`（PR #16〜#17） | OpenPeppol 公式 JP PINT UBL 2.1 サンプル **9/9 PASS**（`@jp-1`・文書レベル `AllowanceCharge`・外貨/会計通貨・負数返品、合成フィクスチャ計12種）、ゼロ依存根拠URL鮮度監視 `scripts/check-sources.mjs`（**17/17 HTTP 200**）、Composite Action `batch` + `sarif-path` 対応、`verify-all --report`、3-OS SARIF ドッグフーディング、StrykerJS 5ファイル **2,447変異 / 62.16%（`logicNoCov = 0`）**、12ファイル / 106テスト全件合格 |
| `v0.5.0`（PR #18〜#22） | S9 デモランナー＆U4 集計＆補助エージェント指示書（PR #18）、Marketplace 安全ワークスペース制限フック（PR #19）、`takumi_verify_xml` MCP ツール追加（PR #20）、ゼロビルド単一ファイル `bundle/server.mjs`（PR #21）、macOS `realpathSync` 修正・128×128 ロゴ・`PRIVACY.md` / `SECURITY.md` / `docs/marketplace-submission.md`・日英 `plugin.json`/`README.md`（PR #22）、12ファイル / 110テスト全件合格 |
| `v0.5.1`（PR #23〜#24） | 申請前最終レビュー（XML 自己終了タグ空白＆外貨 `TaxCurrencyCode` 修正、`jp-issuer` SARIF 2.1.0 / `text` 出力、`takumi_verify_xml` 再検証修正＆SEP-1865 `ping`/`teardown`/`update-model-context`、`author.url` を `https://sugu-kuru.co.jp` へ変更、`info@sugu-kuru.co.jp` 窓口・日英4点免責・`rules/AGENTS.md` スコープ限定、MCP サーバー版整合、`docs/quality-and-gcp-marketplace-proposal.md` 追加）、**12ファイル / 117テスト全件合格** |
| `v0.5.2`（PR #25〜#28 ＆ 本強化） | CI Action ドッグフーディング（PR #25）、Cursor `3.34.8` Windows GUI 実機確認（PR #26）、`.cursor-plugin` マニフェスト（PR #27）＆ `npm pack` 同梱修正、Hex-Seal ロゴ刷新（PR #28）、CycloneDX 1.5 SBOM 生成・再現ビルド検証・ゼロ外部通信契約テスト（`[DEP0190]` 解消）・情シス/法務 FAQ（`docs/enterprise-security-faq.md`）、SARIF `0.5.2` 版整合/行・列 `region`/入力 `input_sha256`、オフライン `IBT-031` T番号検証＆ADR-0007、900+シード Metamorphic テスト、**OpenPeppol JP PINT Schematron オフライン整合検証器（`1.1.3` / `1.2.0` 公式サンプル 18/18 PASS）** |
| `v0.6.0`（2026-12-27） | **`JP-INV-05-T-NUMBER` を `core/rules/registry.ts` へ正式昇格（`RULE_SET_VERSION = 1.4.0`・14規則 / 22合成デモケース / 17 XMLフィクスチャ / 19ユニーク公開根拠URL）**、`takumi_get_evidence` / `PostToolUse` フック連携、`.github/workflows/ci.yml` への再現ビルド検証＆CycloneDX 1.5 SBOM 検証ステップ組込、製品版 `0.6.0` 一括同期（`U4`・macOS/Claude/Codex GUI・`overwriteResult` ホスト依存は引き続き `UNVERIFIED`） |
| `v0.6.1`（2026-12-28） | **`JP-INV-05-T-NUMBER`（`IBT-031` 自動評価・`--issuer-type`・`--check-t-number`・行/列 `location`）および `jp-pint-schematron`（`--schematron`・独立プロファイル `--profile jp-pint-schematron`・`formatSchematronReportAsSarif`）を `takumi_verify_xml`・CLI・UI カード・Composite Action へ統合**（最小 XML 後方互換維持・**17ファイル / 176テスト全件合格**）、`docs/release-checklist.md` 最新化 |
| `v0.6.2`（2026-12-28） | **公開前最終整備**: CLI `--version` / `-v`、`package.json` の npm メタデータ＆`./adapters/jp-t-number`・`./version` サブパス export 追加、`PRIVACY.md` / `SECURITY.md` / `README*` / `docs/marketplace-submission.md` ほか全主要ドキュメントを `v0.6.2`（**17ファイル / 178テスト**・19 URL・CycloneDX 1.5 SBOM）へ最新化 |

---

## 7. 残作業（人間確認・代表決裁が必要な項目のみ）

> **補助エージェントへそのまま渡せる実行指示書**: [docs/human-handoff-prompts.md](./human-handoff-prompts.md)

| 区分 | 項目 | 参照 | 必要な対応 |
|---|---|---|---|
| **S9 → S10（代表決裁・事前承認）** | 社外デモ照合・候補先打診 | [demo-draft.md](./demo-draft.md) | 別担当照合・代表決裁後に人間が打診（`S11`〜`S13` は面談後判断） |
| **`U4`（人間計測）** | 保守工数30%削減タイムトライアル | [time-trial-protocol.md](./time-trial-protocol.md) | `T_B` / `T_C` / `I_C_total` の実作業分数を人間が計測 |
| **`U5`（他ホスト実機）** | macOS `agy` GUI・Claude Code / Codex GUI 接続 | [multi-host-integration.md](./multi-host-integration.md) | Cursor `3.34.8` Windows GUI は PR #26 で確認済。macOS native `agy` / Claude Code / Codex 実機 GUI での接続確認のみ未実施（`UNVERIFIED`） |
| **任意機能** | `PostToolUse` `overwriteResult` 注入確認 | [ADR-0006](./adr/0006-antigravity-native-hooks-payload-contract.md) | 単体出力契約は PASS。2026-12-27 の本 Antigravity App セッション（`write_file`）では返却値への注入非発生を確認（`UNVERIFIED` / CLI `1.6.4` 単体セッションでの追試待ち） |
