# 人間＆補助エージェント向け 残タスク実行指示書（`DRP-330`〜`DRP-333`）

`takumi-loop` **`v0.4.0`** 時点で、自動実装・検証可能な工程はすべて完了済みです。以下は **人間判断・別環境 GUI・実作業計測・保護ファイル変更** が必要な残り 4 件（Linear `DRP-333` / `DRP-332` / `DRP-331` / `DRP-330`）を、**別エージェントにそのまま渡せるコピー用指示文** にまとめた手順書です。

> [!IMPORTANT]
> **推奨順（短時間・低リスク順）**: `DRP-333`（約 3 分）→ `DRP-332`（約 10 分）→ `DRP-331`（約 30〜60 分）→ `DRP-330`（約 10 分）。
> いずれの指示でも **本番変更・`main` 直接 push・実在 PII / 実請求データ投入・社外無断送信** は禁止です。

---

## 指示 1 — `DRP-333`（約 3 分・任意）: `.github/workflows/ci.yml` Action ドッグフーディング追記 PR

**背景**: 導入済み `takumi-loop` の `PreToolUse` フックが `.github/workflows/` への自動編集を安全側でブロックするため、人間承認のもとで適用する必要があります。

### 補助エージェントへそのまま渡す指示文
```text
リポジトリ C:\Users\USER\Desktop\takumi-loop で、Linear DRP-333（.github/workflows/ci.yml への Composite Action ドッグフーディング追記）を実施してください。

前提・安全条件:
- main への直接 push は禁止。新ブランチ chore/ci-action-dogfood から PR を作成し、3-OS CI 全通過後に停止して人間にマージ確認を求めること。
- PreToolUse フックを無効化する場合は、今回の .github/workflows/ci.yml 編集のみに対する人間の明示承認を得てから行うこと（または人間に手動編集してもらうこと）。
- 2026-12-24_計画書_*.md は絶対にステージしないこと。

作業内容:
1. .github/workflows/ci.yml の `verify` ジョブ末尾（`Run domain-specific mutation tests` の直後）に次のステップを追記する。
   ```yaml
      - name: Dogfood takumi-verify Composite Action (advisory + SARIF)
        id: takumi_dogfood
        uses: ./.github/actions/takumi-verify
        with:
          profile: jp-invoice
          input: examples/jp-invoice/xml/geps-valid.xml
          destination: GEPS
          expected-id: "2026-00012345"
          rounding: round_half_up
          sarif: "true"
          mode: advisory
   ```
   ※`examples/jp-invoice/xml` ディレクトリには意図的な `xxe-doctype-error.xml` が含まれるため、CI ジョブサマリーをクリーンな `PASS` に保つために `geps-valid.xml` を指定する。
2. YAML 構文と差分を確認し、PR を作成する。
3. GitHub Actions の 3-OS（macos-latest / ubuntu-latest / windows-latest）すべて PASS を確認し、ステップサマリーと `sarif-path` 出力が正常であることを報告する。
4. Linear の DRP-333 に PR URL と 3-OS CI 結果をコメントする（PR 番号は `PR #N` のようにバッククォートで囲む）。
```

---

## 指示 2 — `DRP-332`（約 10 分）: `U5` 他ホスト GUI 実機接続試験（Cursor `3.34.8` / Claude Code / Codex / macOS `agy`）

**背景**: Windows 上の `agy` GUI・CLI 1.5.9 ネイティブ Hooks・3-OS CLI/CI はすべて `PASS` 済みです。Cursor（ローカル CLI `3.34.8` 検出済）などの別ホスト GUI で実接続を確認します。

### 補助エージェントへそのまま渡す指示文
```text
リポジトリ C:\Users\USER\Desktop\takumi-loop で、Linear DRP-332（U5: 他ホスト GUI 実機接続試験）を補助してください。

安全条件:
- 既存の MCP 設定ファイルは絶対に無断上書きしないこと（必ず --dry-run の出力を見せて人間の確認を得てから追記すること）。
- 実機で確認できなかったホストを PASS 扱いしないこと（未確認は UNVERIFIED のまま残す）。

作業手順:
1. まず次を実行して接続設定スニペットを表示する:
   - node dist/core/cli.js init --host cursor --dry-run
   - node dist/core/cli.js init --host claude --dry-run
2. 人間に Cursor GUI（Settings → MCP）へ `takumi-loop` を登録してもらい、利用可能な 4 ツール（takumi_verify_case / takumi_list_rules / takumi_get_evidence / takumi_compare_results）が表示されることを確認する。
3. Cursor チャットから以下を実行し、返却ステータスとテキストフォールバックを確認する:
   - `takumi_verify_case` (`inv01-gecs-with-geps-fail`) → FAIL
   - `takumi_compare_results` (`inv01-gecs-with-geps-fail` → `inv01-gecs-fixed-pass`) → FAIL → PASS
4. 可能であれば Claude Code / Codex / macOS `agy` GUI でも同様に確認する。
5. 確認できたホストだけを docs/multi-host-integration.md と docs/verification-log.md に記録する PR 案を作成し、Linear DRP-332 に結果（日時・ホスト版・証跡）をコメントする。
```

---

## 指示 3 — `DRP-331`（約 30〜60 分）: `U4` 人間実作業時間タイムトライアル計測補助

**背景**: 選択基準 1（実不具合発見・修正）は達成済みですが、選択基準 2（保守工数 30% 以上削減）は人間実作業時間 `T_B` / `T_C` が未計測（`UNVERIFIED`）です。

### 補助エージェントへそのまま渡す指示文
```text
あなたは docs/time-trial-protocol.md に準拠する公平なタイムトライアル進行・記録係です。Linear DRP-331（U4: 人間実作業時間計測）を補助してください。

厳守ルール:
- 実測していない数値を絶対に捏造しないこと。
- evaluator/unseen/ 配下の未見ケースは絶対に人間へ見せないこと。
- 機械待ち時間（ビルド・テスト実行・DL待ち）と人間実作業時間（分）を必ず分離して記録すること。
- B群（通常テスト）と C群（takumi-loop）には同一の公開仕様のみを渡し、片方の成果を流用しないこと。

作業手順:
1. `node scripts/calc-time-trial.mjs --template` を実行し、計測記録用 JSON（例: scratch/u4-measured.json、Git 管理外）を作成する。
2. docs/time-trial-protocol.md §2 の 2 シナリオ（① 2経路目 `verify_counterparty` への適用、② `JP-ISSUER-03-FUTURE-EXPIRE` 規則 1 件更新）を、人間に B群 → C群の順で実施してもらい、各フェーズの開始・終了時刻と検出誤り数・誤警告数・初期導入工数（I_C_engine / I_C_plugin / I_B_init）を記録する。
3. 完了後に次を実行して集計する:
   `pnpm trial:calc --input scratch/u4-measured.json --format markdown`
4. 出力された Markdown 表と判定結果（30%以上削減達成 or 未達 or 算出不可）をそのまま人間へ提示し、承認を得てから docs/time-trial-protocol.md と Linear DRP-331 に記録する。
```

---

## 指示 4 — `DRP-330`（約 10 分）: S9 社内照合リハーサル → S10 壁承認 決裁サマリー作成

**背景**: 社外候補先への打診（S10）は代表決裁（壁承認）後のみ実行します。その前の別担当照合と 1 枚決裁シート作成をエージェントに任せるための指示文です。

### 補助エージェントへそのまま渡す指示文
```text
リポジトリ C:\Users\USER\Desktop\takumi-loop で、Linear DRP-330（S9 照合リハーサル・S10 壁承認準備）の社内レビューを実施してください。

絶対禁止事項:
- 社外へのメール送信・DM・フォーム投稿・顧客連絡・公開申請は絶対に行わないこと。
- 確認していないURLや未計測の数値を「確認済み」「達成済み」と書かないこと。

作業手順:
1. 次を順番に実行する:
   - `pnpm demo:s9`（5 ステップすべて `all_matched=true` を確認）
   - `pnpm check:sources`（全 13 規則のユニーク URL 到達性を確認）
2. docs/demo-draft.md §4 の 5 項目チェックリストを 1 つずつ独立に照合する:
   - 架空入力のみ・PII ゼロ
   - 出典 URL・版番号・公表日・適用予定日（公1〜公9）の固定
   - 誤認防止表示（「送信前値のみ検証」「人間工数 30% 削減は UNVERIFIED」）の明記
   - 無料テストや好意的な感想を受注扱いしていないこと
   - 制限領域への記録準備
3. 代表（壁承認）向けの 1 枚 Go / No-Go 決裁サマリーを作成し、残リスク・想定質問・社外送付前に人間が決めるべき事項（候補先・文面・送信者）を箇条書きで提示する。
4. 照合結果を Linear DRP-330 にコメントし（PR 番号はバッククォートで囲む）、最終判断は人間に委ねて停止する。
```
