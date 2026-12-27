---
name: takumi-check
description: Takumi Loop（匠）の合成デモを実行し、日本の業務仕様（INV-01〜05 / JP-ISSUER-01〜07・RULE_SET_VERSION 1.4.0 / 14規則 / 22ケース）の検証結果・公式根拠・修正例比較・未検証範囲を日本語で提示するスキル。
---

# Takumi Loop 検証スキル（`/takumi-check`）

日本の法令・公的仕様・商習慣の境界条件を決定論的に検証し、根拠付きで結果を報告する。

## 手順
1. まず `takumi_verify_case` ツールを呼び出す（許可済み22ケース・`RULE_SET_VERSION = 1.4.0`・14規則。`JP-INV-05-T-NUMBER` は `takumi_verify_xml` / `takumi_get_evidence` / `PostToolUse` フック連携で参照可能）。
   - **INV-01（送信先別・8件）**:
     - `inv01-gecs-with-geps-fail`（GECS指定にGEPS誤出力・FAIL） / `inv01-gecs-fixed-pass`（修正例・PASS）
     - `inv01-geps-with-gecs-fail`（GEPS指定にGECS誤出力・FAIL） / `inv01-geps-fixed-pass`（修正例・PASS）
     - `inv01-gecs-missing-project-ref-fail`（GECS指定で請求書ID欠落・FAIL）
     - `inv01-destination-unspecified-review`（送信先未指定・REVIEW）
     - `inv01-private-company-na`（一般企業向け・NOT_APPLICABLE）
     - `inv01-missing-result-error`（必須検証結果欠落・ERROR）
   - **INV-02（税率別端数処理・2件）**:
     - `inv02-rounding-line-vs-rate-fail`（明細別四捨五入・FAIL） / `inv02-rounding-rate-fixed-pass`（税率別1回四捨五入・PASS）
   - **INV-03（JP PINT 1.2.0・3件）**:
     - `inv03-pint120-missing-rate-fail`（1.2.0 課税明細の税率欠落・FAIL） / `inv03-pint120-fixed-pass`（修正例・PASS）
     - `inv03-pint113-missing-rate-review`（1.1.3 規則050不発・併走保留・REVIEW）
   - **JP-INV-04（臨時1%税率・2件）**:
     - `inv04-temp1pct-return-wrong-rate-fail`（返品に返品日税率1%を誤適用・FAIL） / `inv04-temp1pct-return-fixed-pass`（原取引日税率8%を適用・PASS）
   - **JP-ISSUER（国税庁インボイス発行事業者・7件）**:
     - `issuer-future-expiration-review`（方針未確認時の将来失効予定日・REVIEW）
     - `issuer-future-expire-confirmed-fail`（NTA `2026-11-30` 実データ1,030件確認済み・確定実不具合再現・FAIL） / `issuer-future-expire-fixed-pass`（修正例・PASS）
     - `issuer-future-reg-review`（NTA `2026-11-30` 実データ309件確認済み・契約方針未定・REVIEW） / `issuer-future-reg-strict-fail`（`strict_as_of` 違反・FAIL） / `issuer-future-reg-warn-pass`（`warn_compatible` 警告付与・PASS）
     - `issuer-reregistration-gap-pass`（再登録・空白期間の非遡及・PASS）
2. ユーザーが自分の JP PINT UBL 2.1 Invoice XML を貼り付けた場合は `takumi_verify_xml` ツールを使う（ファイルパス・URL・コマンドではなく XML 文字列と発注者指定 `buyer_designated_destination` を渡す。売り手 `IBT-031` T番号が存在する場合は `JP-INV-05-T-NUMBER` を自動検証し、任意で `issuer_entity_type` / `check_t_number` / `schematron: true` も指定可能。XXE は即 `ERROR` 拒否）。
3. 詳細な原典根拠が必要な場合は `takumi_get_evidence`、規則一覧は `takumi_list_rules`、2ケース比較は `takumi_compare_results` を使う。
4. 報告時は以下を必ず明示する：
   - ステータス（`PASS` / `FAIL` / `REVIEW` / `ERROR` / `NOT_APPLICABLE`）を言い換えて合格にしない。
   - 「合成デモ」であることと実測の有無を区別する。
   - 期待値・実際の値・不一致理由・公式根拠・データ基準日・規則バージョン・実行ID・未検証の範囲を省略しない。
   - 実送信・受領は未確認であることを明記する。
