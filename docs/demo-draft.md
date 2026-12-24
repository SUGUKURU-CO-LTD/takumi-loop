# S9 送り先別デモ進行台本 & 面談設計書（社内ドラフト）

- **ステータス**: 社内ドラフト（**顧客情報ゼロ・社外送信なし・S10 壁承認前**）
- **作成日**: 2026-12-24
- **対象**: 複数送信先の請求連携を保守する SIer 開発責任者・請求/販売管理 SaaS QA 責任者
- **使用データ**: 合成データのみ（`examples/jp-invoice/xml/*.xml`・実請求書不使用）

> [!WARNING]
> **誤認防止表示（デモ時に必ず口頭・画面の両方で明示すること）**
> - 本デモは **送信前のフィールド値・XML 構造のみ** を検証します。
> - 実際の GEPS / GECS ネットワーク配送・受付結果・適法性・税務判断は **未確認／対象外** です。
> - 効果数値のうち **人間実作業時間30%削減は未計測（`UNVERIFIED`）** として提示し、確定値として述べません。

---

## 1. 3ステップ・ライブデモ進行台本（約5分）

### Step 1 — 失敗を再現する（送信先設定の流用ミス）
```bash
node dist/core/cli.js verify --profile jp-invoice \
  --input examples/jp-invoice/xml/gecs-with-geps-fail.xml \
  --destination GECS \
  --expected-id 123456789 \
  --format text
```
- **見せるポイント**:
  - 発注者指定の提出経路（`--destination GECS`）は **独立入力**。XML 内の `IBT-010=GEPS` から期待値を推定しない。
  - `FAIL`（exit `1`）、不一致項目 `IBT-010`（期待値 `GECS` / 実測 `GEPS`）と該当マニュアル根拠が1画面で表示される。
  - 同様に `ibt010-duplicate-fail.xml`（`IBT-010` 2回出現）や `pint120-missing-tax-rate-fail.xml`（1.2.0 課税明細税率欠落）、`rounding-line-vs-rate-fail.xml`（104円×2行の明細別四捨五入20円 vs 税率別21円）も再現可能。

### Step 2 — 公式根拠・保留（REVIEW）・拒否（ERROR）を確認する
```bash
# 送信先未指定は推測せず REVIEW（exit 2）
node dist/core/cli.js verify --profile jp-invoice \
  --input examples/jp-invoice/xml/geps-valid.xml

# XXE / DOCTYPE 混入は即座に ERROR（exit 3）
node dist/core/cli.js verify --profile jp-invoice \
  --input examples/jp-invoice/xml/xxe-doctype-error.xml \
  --destination GEPS
```
- **見せるポイント**: 根拠・指定不足を推測で `PASS` にしない（Fail-Closed）。

### Step 3 — 修正例を再検証する（Antigravity インラインカード併用可）
```bash
node dist/core/cli.js verify --profile jp-invoice \
  --input examples/jp-invoice/xml/geps-valid.xml \
  --destination GEPS \
  --expected-id 2026-00012345 \
  --rounding round_half_up \
  --format json
```
- **見せるポイント**: 同じ検査コマンドで `PASS`（exit `0`）を確認。元のコードや実請求書は一切変更しない。

---

## 2. 引用する公式根拠一覧（固定参照）

| 記号 | 区分 | 公式資料・該当箇所 | URL |
|---|---|---|---|
| 公1 | `public_spec` | OpenPeppol JP PINT 1.1.3 / 1.2.0 Semantic Model（`IBT-010` / `IBT-011` 各 `0..1`） | https://docs.peppol.eu/poac/jp/pint-jp/trn-invoice/semantic-model/ |
| 公2 | `recipient_condition` | 調達ポータル GEPS 事業者用マニュアル第1.11版（2-1-2、p.8 / 2026-11-26） | https://www.p-portal.go.jp/pps-web-biz/geps-common/resources/app/pdf/digital_invoice_manual.pdf#page=8 |
| 公3 | `recipient_condition` | 国土交通省 GECS 操作マニュアル 検査・請求業務編（第3.3節、紙面p.53 / 2026-01） | https://www.gecs.mlit.go.jp/b_kensaseikyu.pdf#page=54 |
| 公4–5 | `public_spec` | デジタル庁 JP PINT 更新情報 / OpenPeppol 1.2.0 変更履歴（`ALIGNED-IBRP-050-JP`、必須適用 2027-03-08 予定） | https://www.digital.go.jp/policies/electronic_invoice |
| 公6 | `statute` | 令和8年法律第102号・国税庁 臨時1%税率Q&A（返品は原取引日税率、2027-04-01 予定） | https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/pdf/0026011-135-03.pdf#page=10 |
| 公7–8 | `public_spec` | 国税庁 インボイス公表 Web-API 手続・FAQ・月末全件データ（ADR-0003 / 0005） | https://www.invoice-kohyo.nta.go.jp/download/zenken/ |
| 公9 | `statute` | 国税庁 インボイスQ&A 問57（税率ごと1回の端数処理） | https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/pdf/qa/01-01.pdf#page=107 |

---

## 3. 顧客面談質問（4項目・S9〜S13 準拠）

1. **直近の差し戻し事例**: テストを通った後に差し戻された請求・連携は何か。どこで気づき、再発防止に何人時かかったか。
2. **既存手段との差分**: その事例は既存の試験表や OpenPeppol 公式検証規則で再現できるか。顧客案件ごとに違う設定はどこか。
3. **隔離導入の条件**: 公開仕様に基づく合成出力を貴社環境内で検証できるか。導入を拒むセキュリティ条件と承認者は誰か。
4. **有償診断・継続理由**: 同じ範囲の移行診断を有償で行う場合、支出元・許容額・開始日を具体化できるか。次回の制度改定でも費用を出す理由は何か。

### 回答記録テンプレート（社内管理用・社外秘）

| 案件ID | 区分（SIer / SaaS） | 差し戻し事例の要約（匿名） | 既存検査との差 | 導入障壁 / 承認者 | 有償試行の意思（対価・期限明記） | 備考 |
|---|---|---|---|---|---|---|
| （未記入） | | | | | | |

---

## 4. 別担当照合チェックリスト（S10 壁承認前）

- [ ] すべて架空入力（合成 XML・`T999...` 仮ID）であり、実在の顧客情報・請求書・個人情報を一切含まない
- [ ] 全出典URL・版番号・公表日・適用予定日が固定されている
- [ ] 「送信前値のみ検証・実送信未確認」「人間工数30%削減は `UNVERIFIED`」の誤認防止表示が含まれている
- [ ] 好意的な感想・無料テスト許可を受注扱いにしていない
- [ ] 宛先・文面・送信記録を制限領域へ登録する準備が整い、代表（壁承認）の決裁後にのみ送付する
