# Benchmark & Mutation Report — Takumi Loop（匠）

実行日時: 2026-12-23T18:14Z（詳細JSON: `reports/benchmark-report.json`, `reports/domain-mutation-report.json`, `reports/stryker-mutation-report.json`）

## 1. 独立評価ベンチマーク（28件 × 3方式 = 84評価）

`evaluator/run-benchmark.ts`（`core/` および `server/` からの参照ゼロ）で実行。

各方式の実装分離:
- **A (`evaluator/method-a-baseline.ts`)**: `mcp-houjin-bangou` (`fd5775f7`) の既存ユニットテスト（`invoice-repository.test.ts` / `lookup-invoice-issuer.test.ts`）が実際に検証する仕様のみを独立実装。`core/adapters/`・`core/engine/`・`covered_by_method_a` フラグは一切参照しない。
- **B (`evaluator/method-b-tabular.ts`)**: 同一公開仕様（GEPS/GECSマニュアル・税率別端数処理・インボイス境界判定）から独立実装した通常の表形式業務テスト。`core/adapters/`・`core/engine/`・`covered_by_method_b` フラグは一切参照しない。現実的な盲点として、JP PINT 出現回数制約（`0..1`）未検証・ツール間整合性未検証・独立入力欠落時の `REVIEW` 隔離なしを含む。
- **C (`core/adapters/*`)**: `takumi-loop` 決定論的検証エンジン。

評価対象（`evaluator/unseen/cases-v1.ts` — すべて合成データ）:
- 正常ケース: 12件（期待 `PASS`）
- 意図的業務不具合ケース: 12件（期待 `FAIL`）うち重大 `critical` 11件
- 判断材料不足ケース: 4件（期待 `REVIEW`）

| 方式 | 検出/不具合 | 重大不具合検出率 | 正常誤失敗(FP) | 見逃し(FN) | 不具合の誤合格 | 保留正当(REVIEW) | 誤合格(不足時) | 未カバー | 実行時間 | LLM呼出 | API費用 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A: 既存ユニットテスト相当（独立実装） | 6 / 12 | 45.45% (5/11) | 0 | 6 | 0 | 0 / 4 | 0 | 15 | 4.432 ms | 0 | 0円 |
| B: 通常の表形式業務テスト（独立実装） | 10 / 12 | 81.82% (9/11) | 0 | 2 | **1** (`D04`) | 0 / 4 | 0 | 6 | 0.233 ms | 0 | 0円 |
| C: takumi-loop 検証エンジン | **12 / 12** | **100.00% (11/11)** | **0** | **0** | **0** | **4 / 4** | **0** | **0** | 0.774 ms | **0** | **0円** |

- 同一条件での2回再実行判定差: **0件**
- 注目点: スタンドアロン方法Bは `D04-pint-duplicate-ibt010`（`IBT-010="GECS"` だが2回出現）に対して文字列一致のみで判定するため **`PASS`（不具合の誤合格）** を返し、`D11-cross-tool-status-mismatch` を未カバーとして見逃した。
- **重要な留保事項（誠実性）**:
  - 人間の実作業時間（導入工数・規則更新工数・2経路目適用工数の30%削減実証）は本自動セッションでは実測していません（**UNVERIFIED**）。
  - 人工的に設計した不具合と、既存プロダクトの実運用不具合は厳格に分離しています。

## 2. 検証エンジン故障試験（6件）

| 故障ID | 注入内容 | 判定 | exit code | 誤合格 |
|---|---|---|---|---|
| `FAULT-01-ZERO-EXECUTED` | 実行件数0件 | `ERROR` | 3 | なし |
| `FAULT-02-MISSING-RESULT` | 必須検証結果の欠落 | `ERROR` | 3 | なし |
| `FAULT-03-DUPLICATE-RESULT-ID` | 結果IDの重複 | `ERROR` | 3 | なし |
| `FAULT-04-STALE-COMMIT-SHA` | 古いコミットSHA | `ERROR` | 3 | なし |
| `FAULT-05-RULE-VERSION-MISMATCH` | 規則バージョン不一致 | `ERROR` | 3 | なし |
| `FAULT-06-TIMEOUT-INTERRUPTED` | タイムアウト／処理中断 | `ERROR` | 3 | なし |

結果: **6 / 6 件で誤合格 0件**（全件 `ERROR` / exit 3）。

## 3. ミューテーションテスト

### 3-1. ドメイン固有変異（`pnpm mutate:domain`）
- 対象7カテゴリ: すべて `killed`（7/7）
  1. 日付境界の比較演算子変更 (`>=` → `>`) — killed (`JP-ISSUER-01-BOUNDARY`)
  2. 登録日・効力発生日と更新日の置換 — killed (`JP-ISSUER-01-BOUNDARY`)
  3. 失効日と取消日の扱いの変更 — killed (`JP-ISSUER-01-BOUNDARY`)
  4. `null` と `false` の置換 — killed (`JP-ISSUER-04-NOTFOUND-UNAVAILABLE`)
  5. 取得不能と未登録の混同 — killed (`JP-ISSUER-04-NOTFOUND-UNAVAILABLE`)
  6. 税率別集計と明細別集計の置換 — killed (`JP-INV-02-ROUNDING`)
  7. 切捨てと四捨五入の置換 — killed (`JP-INV-02-ROUNDING`)
- 等価変異: 1件（`MUT-EQ-01-EXACT-TAX-100`: 税抜100円×10%=10.0円は `floor` と `round_half_up` が常に同値）→ 分母から分離集計
- `survived`: 0 / `uncovered`: 0 / `timeout`: 0 / `runtime_error`: 0

### 3-2. StrykerJS 実測（`pnpm mutate:stryker` / v10.2.0）

対象4ファイル（合計 **2,106 mutants**、実行時間 3分17秒、runtime errors 0、全4ファイル `logicNoCov = 0` — `v0.2.1` HEAD `0f6715d`、PR #11 `<TaxScheme>` 除外修正後）:

| ファイル | total score | covered score | killed | timeout | survived | no cov | errors | 備考 |
|---|---|---|---|---|---|---|---|---|
| `core/engine/status.ts` | **96.84%** | 96.84% | 92 | 0 | 3 | 0 | 0 | 生存3件は構造上の等価変異（`logicNoCov` = 0） |
| `core/adapters/jp-invoice.ts` | **61.36%** | 62.31% | 405 | 0 | 245 | 10 | 0 | `logicNoCov` = 0（表示文字列/構造体185件 + 論理60件） |
| `core/adapters/jp-pint-xml.ts` | **66.67%** | 67.68% | 266 | 2 | 128 | 6 | 0 | `logicNoCov` = 0（表示文字列/構造体42件 + 論理86件、`timeout` 2件は `extractAllBlocks` の正規表現空文字化による無害ループで検出扱い） |
| `core/adapters/jp-issuer.ts` | **55.43%** | 56.26% | 526 | 0 | 409 | 14 | 0 | `logicNoCov` = 0（表示文字列/構造体293件 + 論理116件） |
| **All files** | **61.30%** | **62.19%** | **1,289** | **2** | **785** | **30** | **0** | 前回3ファイル基準（59.86% / 1,020 of 1,704 killed）に XML パーサー＋PR #11 修正を追加しつつ **+1.44pt**（`logicNoCov = 0` 維持） |

- 注意: ミューテーションスコア単独で製品の正しさを判断しない。生存変異の内訳（表示用日本語メッセージ等の `StringLiteral` / `ObjectLiteral` / `ArrayDeclaration`）は `reports/stryker-mutation-report.json` に全件保存済み。
  - 今回の拡張で `jp-pint-xml.ts` 初回計測時に `logicNoCov = 27`（数値文字参照 `&#x...;`/`&#...;`、`<InvoiceLine><cbc:ID>` 欠落時の `line-${idx+1}` フォールバック、軽減税率8%集計）を検出し、追加ユニットテストにより **`<InvoiceLine><cbc:ID>` 欠落時にネストされた `<ClassifiedTaxCategory><cbc:ID>S</cbc:ID>` を誤取得する実バグ**（PR #10）と、監査で発見した **`<TaxScheme><cbc:ID>VAT</cbc:ID>` 漏洩バグ**（PR #11）を修正・回帰テスト化した（全4ファイルで `logicNoCov = 0` を達成）。
  - `jp-invoice.ts` 生存245件 = 論理系60件 + 表示文字列/構造体185件（`no cov` 10件はすべて表示文字列/構造体、`logicNoCov = 0`）
  - `jp-pint-xml.ts` 生存128件 = 論理系86件 + 表示文字列/構造体42件（`no cov` 6件はすべて表示文字列/構造体、`logicNoCov = 0`、`timeout` 2件は 142–143行の正規表現空文字変異）
  - `jp-issuer.ts` 生存409件 = 論理系116件 + 表示文字列/構造体293件（`no cov` 14件はすべて表示文字列/構造体、`logicNoCov = 0`）
  - `status.ts` 生存3件 = すべて構造上の等価変異（`counts.error` 符号反転、および `counts.not_applicable > 0` 簡約）

## 4. 自社プロダクト実不具合の一次資料確定（人工不具合との厳格分離）

- `SUGUKURU-CO-LTD/mcp-houjin-bangou` (`fd5775f7`) の優先6ファイル（`invoice-repository.ts`, `lookup-invoice-issuer.ts`, `verify-counterparty.ts`, `tests/unit/invoice-repository.test.ts`, `tests/unit/lookup-invoice-issuer.test.ts`, `.github/workflows/ci.yml`）を読み取り専用でプローブ（`tests/integration/mcp-houjin-bangou-probe.test.ts`）。
- **国税庁 2026-11-30 月末全件CSV 実測（ADR-0003）**:
  - `j_all_20261130.csv`（7,975行）: `latest='1'` かつ `expireDate > 2026-11-30` が **32件**（`cancelDate > 2026-11-30`: 0件、`registrationDate > 2026-11-30`: 5件）
  - `h_all_20261130_001.csv`（496,431行）: `latest='1'` かつ `expireDate > 2026-11-30` が **998件**（`cancelDate > 2026-11-30`: 0件、`registrationDate > 2026-11-30`: 304件）
  - 例（日付のみ匿名記録）: `2026-12-01`, `2027-01-01`, `2027-04-01`（個別事業者情報・登録番号は一切非保持）。
- **結論**: `invoice-repository.ts` の `status` 算出が `expireDate`/`cancelDate` の有無のみを参照し `data_as_of` と比較しない実装は、国税庁全件CSVに実在する **計1,030件以上**（2ファイル確認分）の将来失効行で `status="expired"` と `was_registered_on_reference_date=true` の矛盾を起こす **実不具合（1原因）** として独立再現・確定した（`JP-ISSUER-03-FUTURE-EXPIRE` v1.1.0 `approved`、デモケース `issuer-future-expire-confirmed-fail` / `issuer-future-expire-fixed-pass`）。
  - これにより **Section 15 選択基準1（通常の業務テストでは発見できなかった実不具合1原因以上の発見・独立再現）を達成**。
  - なお、上記 28×3 ベンチマークの人工不具合12件とは厳格に分離計上している。
  - 残る選択基準2（2経路目適用・規則更新工数30%削減）の構造面では、規則変更時の修正対象が `core/rules/registry.ts`（+SHA固定）とアダプター純粋関数に局所化され MCP / CLI / UI に自動反映される一方、**人間の実測作業時間は未計測（`UNVERIFIED`）** のまま維持する。
