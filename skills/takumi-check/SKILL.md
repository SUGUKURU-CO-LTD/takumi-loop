---
name: takumi-check
description: Takumi Loop（匠）の合成デモを実行し、日本の業務仕様（INV-01 / INV-02 / JP-ISSUER）の検証結果・公式根拠・修正例比較・未検証範囲を日本語で提示するスキル。
---

# Takumi Loop 検証スキル（`/takumi-check`）

日本の法令・公的仕様・商習慣の境界条件を決定論的に検証し、根拠付きで結果を報告する。

## 手順
1. まず `takumi_verify_case` ツールを呼び出す。
   - 初期デモ（失敗再現）: `case_id: "inv01-gecs-with-geps-fail"`
   - 修正済み例: `case_id: "inv01-gecs-fixed-pass"`（`compare_with_case_id: "inv01-gecs-with-geps-fail"`）
   - GEPS指定にGECS出力: `case_id: "inv01-geps-with-gecs-fail"`
   - 送信先未指定（REVIEW）: `case_id: "inv01-destination-unspecified-review"`
   - 一般企業向け（対象外）: `case_id: "inv01-private-company-na"`
   - 必須結果欠落（ERROR）: `case_id: "inv01-missing-result-error"`
   - 将来失効予定（REVIEW・未確認仮説）: `case_id: "issuer-future-expiration-review"`
2. 詳細な原典根拠が必要な場合は `takumi_get_evidence`、規則一覧は `takumi_list_rules`、2ケース比較は `takumi_compare_results` を使う。
3. 報告時は以下を必ず明示する：
   - ステータス（`PASS` / `FAIL` / `REVIEW` / `ERROR` / `NOT_APPLICABLE`）を言い換えて合格にしない。
   - 「合成デモ」であることと実測の有無を区別する。
   - 期待値・実際の値・不一致理由・公式根拠・データ基準日・規則バージョン・実行ID・未検証の範囲を省略しない。
   - 実送信・受領は未確認であることを明記する。
