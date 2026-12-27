---
name: jp-invoice
description: 日本のデジタルインボイス（JP PINT 1.1.3/1.2.0 / GEPS / GECS / 税率別端数処理 / 臨時1%税率 / IBT-031 T番号構文・法人Mod-9検証）に関する送信先別・仕様別の検証観点と公式根拠を確認するスキル。
---

# 日本向けデジタルインボイス検証スキル（`/jp-invoice`）

## 対象範囲
- **INV-01**（`JP-INV-01-GEPS` / `JP-INV-01-GECS` / `JP-INV-01-PINT`）: 政府電子調達システム（GEPS）および国土交通省電子契約システム（GECS）向け `IBT-010` / `IBT-011` の送信先別整合性
- **INV-02**（`JP-INV-02-ROUNDING`）: 適格請求書の税率別1回の端数処理整合（参考規則）
- **INV-03**（`JP-INV-03-PINT-120`）: JP PINT 1.2.0 課税明細の税率必須化（1.1.3 / 1.2.0 版固定・必須適用日 2027-03-08 予定）
- **JP-INV-04**（`JP-INV-04-TEMP-1PCT`）: 臨時1%税率適用時の返品・値引き等における原取引日税率適用
- **JP-INV-05**（`JP-INV-05-T-NUMBER`）: `IBT-031` 売り手登録番号（T番号）のオフライン構文・法人 Mod-9 チェックデジット検証（個人事業者等の誤排除防止 `REVIEW` 原則・オンライン国税庁照会非実施）

## 重要ルール
1. 期待する送信先は必ず発注者指定の独立入力から取得する。出力された `IBT-010` から期待値を推定してはならない。
2. 一般企業向け取引に政府固有固定値（`GEPS` / `GECS`）を強制しない。
3. 送信先が未指定の場合は `REVIEW` とし、推測で `PASS` / `FAIL` を返さない。
4. JP PINT 1.1.3 と 1.2.0 の仕様変更を混同しない（適用版を固定する）。
5. 実際の請求書送信は行わない。
6. `JP-INV-04` の返品・値引き等は返品日ではなく原取引日の税率で判定する（`pending_review` / 将来施行条件を明示する）。
7. `JP-INV-05` の `IBT-031` T番号検証はオフライン構文・法人 Mod-9 計算のみを行い、個人事業者番号（法人番号チェックデジット規則が適用されない）や実在確認が必要なケースは誤排除を避けて `REVIEW` とする（`takumi_verify_xml` および `takumi verify --profile jp-invoice` では `PartyTaxScheme/CompanyID` 存在時に自動実行、`--issuer-type` / `--check-t-number` / `--schematron` 指定にも対応）。

詳細は [inv-01-sources.md](./references/inv-01-sources.md) を参照。
