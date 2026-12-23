# INV-01 公式根拠リファレンス（確認日: 2026-12-24）

| 項目 | 政府電子調達システム（GEPS） | 国土交通省電子契約システム（GECS） |
|---|---|---|
| `IBT-010`（買い手参照） | 半角大文字 `GEPS` | 半角大文字 `GECS` |
| `IBT-011`（プロジェクト参照） | 履行番号（検査結果通知等に記載） | 請求書ID（請求書ID発行通知メールに記載） |
| 根拠種別 | `recipient_condition` | `recipient_condition` |
| 公式資料 | [GEPS 事業者用マニュアル 第1.11版](https://www.p-portal.go.jp/pps-web-biz/geps-common/resources/app/pdf/digital_invoice_manual.pdf#page=8) | [GECS 操作マニュアル 検査・請求業務編](https://www.gecs.mlit.go.jp/b_kensaseikyu.pdf#page=54) |
| 該当箇所 | 2-1-2 適格請求書（p.8 / 2026-11-26） | 第3.3節（紙面 p.53 / 2026-01） |

## 共通公的仕様（`public_spec`）
- [デジタル庁 デジタルインボイス（JP PINT）](https://www.digital.go.jp/policies/electronic_invoice)
- [OpenPeppol JP PINT 1.1.3 Semantic Model](https://docs.peppol.eu/poac/jp/pint-jp/trn-invoice/semantic-model/)（`IBT-010` / `IBT-011` は各 0..1）
- 2026-12-14 公表の JP PINT 1.2.0 は必須適用日 2027-03-08 予定。公表日のみで既存1.1.3の合否基準を切替えない。

## 未検証事項
- 誤った送信先コード（例: GECS案件に `GEPS`）を送出した際の実際の配送・受付エラー挙動は未検証。
- 本プラグインは送信前フィールド値のみを検査し、実請求書送信は行わない。
