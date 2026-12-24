# S8 / D10 技術判定書（Technical Decision）

- **対象版**: `takumi-loop` `v0.1.0`（`173d885`）→ `v0.2.0` 移行判断
- **作成日**: 2026-12-24
- **根拠計画書**: `2026-12-24_計画書_takumi-loopの開発判断と日本向け実証.md`（S8 / D10 判定表）
- **判定結論**: **「限定継続（次段階: 実 XML 検証・再利用可能 CI・S9 デモ整備）」**

---

## 1. 必須安全性条件の充足状況

| 条件 | 基準 | 実測結果 | 判定 |
|---|---|---|---|
| Antigravity 実機操作（`U1` / `U2`） | インラインカード描画・修正例比較・`FAIL→PASS` | Electron GUI 目視確認済（2026-12-24） | ☑ **PASS** |
| ネイティブ Hooks 実発火（`U3`） | `PreToolUse` / `PostToolUse` / `Stop` | CLI 1.5.9 Round-2 確認済（PR #7 / #8・ADR-0006） | ☑ **PASS** |
| 正常ケース誤失敗 | 正常 12 件で `0` 件 | `0` 件（`pnpm benchmark`） | ☑ **PASS** |
| 判断材料不足ケース誤合格 | 不足 4 件で `0` 件 | `0` 件（4/4 `REVIEW` 隔離） | ☑ **PASS** |
| 重大不具合見逃し | `0` 件 | `0` 件（12/12 検出） | ☑ **PASS** |
| 再現性差分 | 同一条件で `0` 件 | `0` 件（84評価） | ☑ **PASS** |
| 欠落・重複 | `0` 件 | `0` 件 | ☑ **PASS** |
| 検証エンジン故障試験 | 6 件で誤合格 `0` 件 | `0` 件（6/6 `ERROR` / exit 3） | ☑ **PASS** |
| 3-OS CI マトリクス | `macos` / `ubuntu` / `windows` | 全3 OS `SUCCESS`（Run `51539684948`） | ☑ **PASS** |

---

## 2. 追加価値条件（いずれか1つ以上）の充足状況

| 選択基準 | 基準 | 実測・証拠 | 判定 |
|---|---|---|---|
| **基準1: 検出** | A・Bが見逃した実不具合を1原因以上発見・独立再現 | 国税庁 `2026-11-30` 月末全件CSV（ADR-0003）で将来失効予定日 **1,030件** を一次確認し、`mcp-houjin-bangou` (`fd5775f7`) の実不具合を再現。修正 PR [#188](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/188)（`214c7e5`）および副次発見309件に対する Option C PR [#189](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/189)（`9aec104`）がともに 4/4 CI `SUCCESS` で `MERGED` | ☑ **達成** |
| **基準2: 保守** | 2経路目適用＋規則更新の人間工数を30%以上削減・回収見通し | 構造指標（`pnpm benchmark:effort`）では自動反映面 `0` vs `4`、欠陥 `10/12` vs `12/12` を記録。ただし **人間実作業時間 `T_B` / `T_C` は未計測** | ⏳ **`UNVERIFIED`** |

> 基準1を達成し、全安全性条件を満たしているため、D10 判定表に基づき **「限定継続」** とする。基準2（人間工数30%削減）は営業資料等で達成済みと主張しない。

---

## 3. `v0.2.0` スコープと非目標（境界維持）

### 進める範囲（承認済 `implementation_plan_v020.md`）
- **Track 1**: ゼロ依存・XXE 安全な JP PINT UBL 2.1 実 XML 決定論的パーサー（`core/adapters/jp-pint-xml.ts`）＋合成 XML 6種＋CLI `verify --profile jp-invoice --input`。
- **Track 2**: 本判定書（S8 / D10）および S9 送り先別デモ・面談設計パッケージ（`docs/demo-draft.md`）。
- **Track 3**: 再利用可能 GitHub Action（既定 `mode: advisory`・参考表示のみ）＋`takumi init` CLI（`cursor` / `claude` / `github-actions`）。

### 含めない範囲（別決裁・別審査）
- 労務・在留資格・取適法（`assen` / `hyper-hr` 等）の規則統合。
- S10（社外連絡・候補先への打診）、S13（有償実証契約・請求）、Marketplace 公開申請。
- 実在の顧客請求書 XML・個人情報・本番DBの接続（リポジトリは引き続き `PRIVATE`）。
