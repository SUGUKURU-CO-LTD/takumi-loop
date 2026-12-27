# 人間＆補助エージェント向け 残タスク実行指示書（`v0.6.2`）

`takumi-loop` **`v0.6.2`** 時点で、自動実装・検証可能な工程（`.github/workflows/ci.yml` Action ドッグフーディングおよび Cursor `3.34.8` Windows GUI 実機確認を含む）は完了済みです。以下は **別環境 GUI・人間実作業計測・代表決裁** が必要な残項目のコピー用指示文です。

> [!IMPORTANT]
> いずれの指示でも **本番変更・`main` 直接 push・実在 PII / 実請求データ投入・社外無断送信** は禁止です。

---

## 指示 1（完了済メモ）: `.github/workflows/ci.yml` Action ドッグフーディング
- PR #25 にて `.github/workflows/ci.yml` へ `takumi-verify` Composite Action（`advisory` + SARIF）を組み込み、3-OS CI で合格済みです（追加作業不要）。

---

## 指示 2（残: macOS `agy` / Claude Code / Codex GUI）: `U5` 他ホスト GUI 実機接続試験

**背景**: Windows 上の `agy` GUI・CLI 1.5.9 ネイティブ Hooks・3-OS CLI/CI・Cursor `3.34.8` Windows GUI（PR #26）はすべて `PASS` 済みです。未確認ホスト（macOS native `agy` GUI / Claude Code / Codex）での実接続を確認するための手順です。

```text
リポジトリ C:\Users\USER\Desktop\takumi-loop で、未確認ホスト（Claude Code / Codex / macOS native agy GUI）の U5 実機接続試験を補助してください。

安全条件:
- 既存の MCP 設定ファイルは絶対に無断上書きしないこと（必ず --dry-run の出力を見せて人間の確認を得てから追記すること）。
- 実機で確認できなかったホストを PASS 扱いしないこと（未確認は UNVERIFIED のまま残す）。

作業手順:
1. 接続設定スニペットを表示する:
   - node dist/core/cli.js init --host claude --dry-run
   - node dist/core/cli.js init --host cursor --dry-run
2. 対象ホストの MCP 設定へ `takumi-loop`（`bundle/server.mjs` 推奨）を登録し、全 5 ツール（takumi_verify_case / takumi_verify_xml / takumi_list_rules / takumi_get_evidence / takumi_compare_results）が表示されることを確認する。
3. チャットから以下を実行し、返却ステータスとテキストフォールバックを確認する:
   - `takumi_verify_case` (`inv01-gecs-with-geps-fail`) → FAIL
   - `takumi_compare_results` (`inv01-gecs-with-geps-fail` → `inv01-gecs-fixed-pass`) → FAIL → PASS
4. 確認できたホストだけを docs/multi-host-integration.md と docs/verification-log.md に記録する PR 案を作成する。
```

---

## 指示 3: `U4` 人間実作業時間タイムトライアル計測補助

**背景**: 選択基準 1（実不具合発見・修正）は達成済みですが、選択基準 2（保守工数 30% 以上削減）は人間実作業時間 `T_B` / `T_C` が未計測（`UNVERIFIED`）です。

```text
あなたは docs/time-trial-protocol.md に準拠する公平なタイムトライアル進行・記録係です。

厳守ルール:
- 実測していない数値を絶対に捏造しないこと。
- evaluator/unseen/ 配下の未見ケースは絶対に人間へ見せないこと。
- 機械待ち時間（ビルド・テスト実行・DL待ち）と人間実作業時間（分）を必ず分離して記録すること。
- B群（通常テスト）と C群（takumi-loop）には同一の公開仕様のみを渡し、片方の成果を流用しないこと。

作業手順:
1. `node scripts/calc-time-trial.mjs --template` を実行し、計測記録用 JSON（例: scratch/u4-measured.json、Git 管理外）を作成する。
2. docs/time-trial-protocol.md §2 の 2 シナリオを人間に B群 → C群の順で実施してもらい、各フェーズの開始・終了時刻と検出誤り数・誤警告数・初期導入工数を記録する。
3. 完了後に `pnpm trial:calc --input scratch/u4-measured.json --format markdown` で集計する。
4. 出力された Markdown 表と判定結果を人間へ提示し、承認を得てから docs/time-trial-protocol.md に記録する。
```

---

## 指示 4: S9 社内照合リハーサル → S10 代表決裁サマリー作成

**背景**: 社外候補先への打診は代表決裁後のみ実行します。その前の別担当照合と 1 枚決裁シート作成用の指示文です。

```text
リポジトリ C:\Users\USER\Desktop\takumi-loop で、S9 照合リハーサル・代表決裁準備の社内レビューを実施してください。

絶対禁止事項:
- 社外へのメール送信・DM・フォーム投稿・顧客連絡・公開申請は絶対に行わないこと。
- 確認していないURLや未計測の数値を「確認済み」「達成済み」と書かないこと。

作業手順:
1. 次を順番に実行する:
   - `pnpm demo:s9`（5 ステップすべて `all_matched=true` を確認）
   - `pnpm check:sources`（全 14 規則・19 ユニーク URL の到達性を確認）
2. docs/demo-draft.md §4 の 5 項目チェックリストを 1 つずつ独立に照合する:
   - 架空入力のみ・PII ゼロ
   - 出典 URL・版番号・公表日・適用予定日（公1〜公9）の固定
   - 誤認防止表示（「送信前値のみ検証」「人間工数 30% 削減は UNVERIFIED」）の明記
   - 無料テストや好意的な感想を受注扱いしていないこと
   - 制限領域への記録準備
3. 代表向けの 1 枚 Go / No-Go 決裁サマリーを作成し、残リスク・想定質問・社外送付前に人間が決めるべき事項（候補先・文面・送信者）を箇条書きで提示して停止する。
```
