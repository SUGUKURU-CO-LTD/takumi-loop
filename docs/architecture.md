# Architecture — Takumi Loop（匠 / `v0.6.2`）

## 設計原則

1. **ホスト非依存コア**: `core/` は Antigravity SDK に依存せず、CLI・Node.js・Cursor・Claude Code・Codex・GitHub Actions からそのまま再利用可能。
2. **決定論的採点（LLM 0回）**: 合否判定は `core/engine/` と `core/adapters/` の純粋関数で確定し、採点時の外部通信・LLM呼出は 0回。
3. **権限と情報の分離**:
   - Builder（実装者）と Sentinel（読み取り専用独立レビュー）を分離。
   - 未見評価データ（`evaluator/unseen/`）は `core/`・`server/`・`bundle/`・`plugin.json` から一切参照しない。
4. **4状態・Fail-Closed 集約**:
   - `PASS (0)` / `FAIL (1)` / `REVIEW (2)` / `ERROR (3)`（混在時は最大値）。
   - 0件実行・欠落・重複・旧コミットSHA・版不一致・タイムアウト・処理中断・XXE宣言は絶対に `PASS` にしない。

## レイヤ構成（`v0.6.2`）

```text
[Antigravity App / CLI / Cursor / GitHub Actions / CLI]
          │
          ├─ Plugin Manifests (plugin.json, .cursor-plugin/, mcp_config.json, hooks.json)
          ├─ Lifecycle Hooks  (scripts/pre-tool-guard.mjs, post-edit-check.mjs, stop-gate.mjs, hook-scope.mjs)
          ├─ Supply Chain     (scripts/build-bundle.mjs, generate-sbom.mjs, verify-reproducible-bundle.mjs, check-sources.mjs)
          ├─ Skills & Agents  (skills/*, agents/*, rules/AGENTS.md)
          ▼
[MCP Server (server/index.ts → zero-dependency bundle/server.mjs — stdio)]
  ├─ takumi_verify_case      ──▶ _meta.ui.resourceUri = ui://takumi-loop/result.html
  ├─ takumi_verify_xml       ──▶ _meta.ui.resourceUri = ui://takumi-loop/result.html (JP PINT XML + T番号 + optional Schematron)
  ├─ takumi_compare_results  ──▶ _meta.ui.resourceUri = ui://takumi-loop/result.html
  ├─ takumi_list_rules
  ├─ takumi_get_evidence
  └─ Inline Card UI (server/ui/result.html → bundle/ui/result.html — zero external scripts, empty CSP)
          │
          ▼
[Host-Independent Verification Core (core/)]
  ├─ version.ts  単一製品版正本 (TAKUMI_VERSION = '0.6.2')
  ├─ schemas/    Zod .strict() 入力・出力・規則スキーマ（allowlist制約）
  ├─ rules/      SHA-256固定規則レジストリ（RULE_SET_VERSION = 1.4.0・14規則・4分類・19ユニーク公開URL）
  ├─ adapters/
  │   ├─ jp-invoice.ts          INV-01 / INV-02 / INV-03 / JP-INV-04
  │   ├─ jp-pint-xml.ts         ゼロ依存・XXE安全 UBL 2.1 XMLパーサー（行/列追跡・input_sha256）
  │   ├─ jp-pint-schematron.ts  OpenPeppol JP PINT 1.1.3/1.2.0 Schematron（BigInt十進厳密演算）
  │   ├─ jp-t-number.ts         IBT-031 T番号オフライン構文・法人 Mod-9 検証（REVIEW原則）
  │   └─ jp-issuer.ts           JP-ISSUER-01..07（境界・再登録・将来失効/登録・ツール間整合）
  ├─ engine/     cases.ts, status.ts, verifier.ts, sarif.ts（SARIF 2.1.0 5フォーマッター）
  ├─ mutation/   run-domain-mutation.ts (+ StrykerJS)
  └─ cli.ts      終了コード 0/1/2/3 対応CLI（--version / --batch / --issuer-type / --schematron / jp-pint-schematron / init）

[Independent Evaluation Harness (evaluator/ — core/ / bundle/ から参照ゼロ)]
  ├─ run-benchmark.ts       28件×3方式ベンチマーク・故障試験6件ランナー
  ├─ run-effort-comparison.ts 構造工数比較ベースライン
  ├─ method-a-baseline.ts   独立した方法A（既存ユニットテスト相当）評価器
  ├─ method-b-tabular.ts    独立した方法B（通常の表形式業務テスト）評価器
  └─ unseen/cases-v1.ts     未見評価データ28件（合成データ）
```

## 根拠分離モデル

| `source_type` | 意味 | 例 |
|---|---|---|
| `statute` | 法令・施行令 | 消費税法施行令第70条の10（税率別1回の端数処理）、令和8年法律第102号 |
| `public_spec` | 公的仕様・標準 | JP PINT 1.1.3 / 1.2.0、国税庁Web-API仕様、`IBT-031` T番号仕様 |
| `recipient_condition` | 送信先固有条件 | GEPS=`GEPS`/履行番号、GECS=`GECS`/請求書ID |
| `company_setting` | 会社固有設定・運用方針 | 個人情報非開示、契約ポリシー設定 |

## 初期範囲外（将来拡張候補）

Cloud Run 隔離採点基盤、Confidential Space、Apigee、課金・`ubbagent` 連携（S13 有償需要確認後の Stage 2 候補）、自動コード修復、常駐サイドカー、公式 Saxon/XSLT フルコードリスト照合、実送信エンドポイント接続。
