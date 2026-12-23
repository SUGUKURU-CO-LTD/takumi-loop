# Architecture — Takumi Loop（匠）

## 設計原則

1. **ホスト非依存コア**: `core/` は Antigravity SDK に依存せず、CLI・Node.js・将来の Claude Code / Codex / Cursor / GitHub Actions からそのまま再利用可能。
2. **決定論的採点**: 合否判定は `core/engine/` と `core/adapters/` の純粋関数で確定し、採点時のLLM呼出は 0回。
3. **権限と情報の分離**:
   - Builder（実装者）と Sentinel（読み取り専用独立レビュー）を分離。
   - 未見評価データ（`evaluator/unseen/`）は `core/`・`server/`・`plugin.json` から一切参照しない。
4. **4状態・Fail-Closed 集約**:
   - `PASS (0)` / `FAIL (1)` / `REVIEW (2)` / `ERROR (3)`（混在時は最大値）。
   - 0件実行・欠落・重複・旧コミットSHA・版不一致・タイムアウト・処理中断は絶対に `PASS` にしない。

## レイヤ構成

```
[Antigravity App / CLI / Future Hosts]
          │
          ├─ Plugin Manifest (plugin.json, mcp_config.json, hooks.json)
          ├─ Lifecycle Hooks (scripts/*.mjs — exit 0 + JSON)
          ├─ Skills & Agents (skills/*, agents/*, rules/AGENTS.md)
          ▼
[MCP Server (server/index.ts — stdio)]
  ├─ takumi_verify_case      ──▶ _meta.ui.resourceUri = ui://takumi-loop/result.html
  ├─ takumi_compare_results  ──▶ _meta.ui.resourceUri = ui://takumi-loop/result.html
  ├─ takumi_list_rules
  ├─ takumi_get_evidence
  └─ Inline Card UI (server/ui/result.html — zero external scripts)
          │
          ▼
[Host-Independent Verification Core (core/)]
  ├─ schemas/    Zod入力・出力・規則スキーマ（allowlist制約）
  ├─ rules/      SHA-256固定規則レジストリ（statute/public_spec/recipient_condition/company_setting）
  ├─ adapters/   jp-invoice.ts (INV-01/INV-02), jp-issuer.ts (I1〜I5/R5)
  ├─ engine/     cases.ts, status.ts, verifier.ts
  ├─ mutation/   run-domain-mutation.ts (+ StrykerJS)
  └─ cli.ts      終了コード 0/1/2/3 対応CLI

[Independent Evaluation Harness (evaluator/ — core/ から一切参照されない)]
  ├─ run-benchmark.ts      28件×3方式ベンチマーク・故障試験6件ランナー
  ├─ method-a-baseline.ts  独立した方法A（既存ユニットテスト相当）評価器
  ├─ method-b-tabular.ts   独立した方法B（通常の表形式業務テスト）評価器
  └─ unseen/cases-v1.ts    未見評価データ28件（合成データ）
```

## 根拠分離モデル

| `source_type` | 意味 | 例 |
|---|---|---|
| `statute` | 法令・施行令 | 消費税法施行令第70条の10（税率別1回の端数処理） |
| `public_spec` | 公的仕様・標準 | JP PINT 1.1.3 IBT-010/011 (0..1)、国税庁Web-API仕様 |
| `recipient_condition` | 送信先固有条件 | GEPS=`GEPS`/履行番号、GECS=`GECS`/請求書ID |
| `company_setting` | 会社固有設定・仮説規則 | R5個人情報非開示、将来失効日仮説（`pending_review`） |

## 初期開発で見送った機能（将来拡張点）

Neo4j、Cloud Run隔離採点基盤、Confidential Space、Apigee、DuoDiscover、自動的な暗黙知昇格、常駐サイドカー、複雑なダッシュボード、自動コード修復、労務・入管・取適法の包括検証、Marketplace公開申請、課金機能。
