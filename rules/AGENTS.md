# Takumi Loop（匠）運用ルール

> **適用スコープ（Scope）**: §1 および §3 の検証原則は **`takumi_*` MCP ツール／Takumi Loop 検証機能の利用時** に適用します。§2 および §4 のリポジトリ編集・データ制限は **`takumi-loop` リポジトリ本体、または `.takumi-loop.json` / `takumi.config.json` / `@sugukuru/takumi-loop` 依存により明示オプトインされたワークスペースでのみ** 適用してください（無関係なリポジトリの認証・給与・個人情報処理・Git 運用を制限しないでください）。
> **Scope**: Apply §1 and §3 when invoking `takumi_*` MCP tools / Takumi Loop verification. Apply §2 and §4 only inside the `takumi-loop` repository or workspaces explicitly opted in via `.takumi-loop.json`, `takumi.config.json`, or a `@sugukuru/takumi-loop` dependency; do not restrict unrelated repositories.

## 1. 決定論的検証の原則（Takumi Loop 利用時）
- 検証の合否判定は決定論的なコード（`core/engine/` および `core/adapters/`）で確定する。LLMの出力だけで合格（PASS）にしてはならない。
- 期待する送信先（GEPS / GECS / 一般企業）は発注者指定の独立入力からのみ取得する。検査対象の出力値から期待値を推定してはならない。
- 以下の場合は絶対に `PASS` を返さない：実行件数0件、必須結果欠落、結果ID重複、旧コミットSHA、規則バージョン不一致、タイムアウト、処理中断。
- 適用条件・原典・データ供給条件が未確認の場合は `REVIEW`（保留）を返し、実不具合と断定しない。

## 2. 実装者と検証者の分離（`takumi-loop` / オプトイン対象のみ）
- Builder（実装者）は `evaluator/` 配下の未見評価期待値および `core/rules/registry.ts` を無断変更してはならない。
- テストの `skip` / `only` / 削除 / 恒真アサーションによる合格（テスト弱体化）を禁止する。
- ワークスペース内の自己申告ファイルを最終合格証拠として扱わない。

## 3. 根拠種別の厳格分離（Takumi Loop 利用時）
- `statute`（法令）、`public_spec`（公的仕様）、`recipient_condition`（送信先固有条件）、`company_setting`（会社固有設定）を明確に分離して保持する。
- 未確認のAPI・仕様・CSV収録条件を推測で断定しない。

## 4. セキュリティとデータ区分（`takumi-loop` / オプトイン対象のみ）
- 認証情報、秘密鍵、給与、個人情報、実請求データを Takumi Loop プラグイン／MCP ツールへ渡さない。`takumi-loop` リポジトリ内では公開情報と合成データのみ使用する。
- 任意のコマンド・ファイルパス・URL・利用者指定の期待値をMCP検証ツールに渡す構造を禁止する。
- `takumi-loop` リポジトリでは `main` への直接push、本番環境変更、外部連絡、既存テスト弱体化は禁止。