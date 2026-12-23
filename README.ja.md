# Takumi Loop（匠）

**Antigravity ネイティブプラグイン / ホスト非依存 日本向け業務ロジック決定論的検証エンジン**

開発主体: **スグクル株式会社（SUGUKURU Co., Ltd.）**

日本の法令・公的仕様（JP PINT・国税庁）・送信先固有条件（GEPS・GECS）・会社固有設定を分離して管理し、決定論的コード（初回LLM呼出0回）で独立検証するプラグインおよび検証エンジンです。

## 主な特徴

- **4状態・決定論的判定**: `PASS (0)` / `FAIL (1)` / `REVIEW (2)` / `ERROR (3)`（混在時は最大終了コード）。
- **偽の合格（False PASS）防止**: 0件実行・必須結果欠落・結果ID重複・旧コミットSHA・規則バージョン不一致・タイムアウト・処理中断では絶対に `PASS` を返しません。
- **独立入力の強制**: INV-01では発注者指定の提出経路を独立入力として受け取り、検査対象出力値（`IBT-010` 等）から期待送信先を推定しません。
- **根拠追跡と分離**: `statute` / `public_spec` / `recipient_condition` / `company_setting` を厳格分離し、全規則に原典URL・公表日・取得日・適用期間・例外・承認状態・SHA-256ハッシュを付与。
- **MCP Apps インラインカード**: `ui://takumi-loop/result.html`（単一HTML・外部スクリプトなし・ダーク/ライトモード・アクセシビリティ対応・CLIテキストフォールバック併記）。
- **ローカル・ゼロ外部支出**: クラウド基盤や有料API不要。初回は公開情報・合成データのみ使用。

## デモと実測の区別

- **合成デモ（`synthetic_demo`）**: `inv01-*`, `inv02-*`, `issuer-*` の許可済み合成ケース。実際の請求書送信や本番DB照会は行いません。
- **隔離参照プローブ & 一次資料実証**: `.isolated/mcp-houjin-bangou`（`fd5775f77b81e796ca03457aa634472670284bd3`・無変更）に対する静的・合成検証に加え、国税庁 `2026-11-30` 月末全件CSV（`j_all_20261130.csv`: 32/7,975件、`h_all_20261130_001.csv`: 998/496,431件）で将来失効予定日（`latest='1'`, `expireDate > 2026-11-30`）の実在を一次確認し、`JP-ISSUER-03-FUTURE-EXPIRE` v1.1.0 を `approved` へ昇格（ADR-0003）。個別事業者情報・登録番号は一切非保持。

## コマンド一覧

```bash
pnpm install              # 依存インストール
pnpm typecheck            # TypeScript型検査
pnpm lint                 # ESLint
pnpm build                # ビルド（dist/）
pnpm test                 # 全自動テスト（unit/integration/contract/acceptance/regression）
pnpm validate:plugin      # agy plugin validate --strict .
pnpm mutate:domain        # ドメイン固有7変異テスト（+等価変異1件）
pnpm mutate:stryker       # StrykerJS ミューテーションテスト（status.ts / jp-invoice.ts / jp-issuer.ts）
pnpm benchmark            # 28件×3方式（84比較）+ 故障試験6件
```

## インストール・無効化・再検証手順

```bash
# 1. 既存プラグインの重複確認（無断上書き禁止）
agy plugin list

# 2. 厳格検証
agy plugin validate --strict .

# 3. テスト専用プロファイルへのインストール（承認後）
agy plugin install .

# 4. Antigravity App での確認（GUI操作は本CLIセッションでは UNVERIFIED）
#    Plugins → Installed → Takumi Loop（匠）から起動例を実行

# 5. 無効化
agy plugin disable takumi-loop
```

## 実行権限とセキュリティ制約

- MCPツール（`takumi_verify_case`, `takumi_list_rules`, `takumi_get_evidence`, `takumi_compare_results`）は許可リストIDのみ受け付け、任意のコマンド・ファイルパス・URL・期待値注入を拒否します。
- ネイティブフック（`PreToolUse` / `PostToolUse` / `Stop`）は `cwd` を plugin-root、`stdin.cwd` を対象ワークスペースとして扱い、exit code `0` + JSON で応答します。通常フックは異常時に fail-open となり得るため、安全性保証をフック単独に依存させません。
- Antigravity App GUI 上のインラインカード描画・動作は人間目視確認済（2026-12-24）。実エージェントセッションでのネイティブ Hooks 実発火のみ `UNVERIFIED` です。

## ドキュメント

- [docs/discovery.md](./docs/discovery.md) — 環境調査・公式仕様照合・自社MCP調査記録
- [docs/architecture.md](./docs/architecture.md) — アーキテクチャ設計
- [docs/threat-model.md](./docs/threat-model.md) — 脅威モデルとガバナンス
- [docs/benchmark.md](./docs/benchmark.md) — 比較評価・ミューテーション実測結果
- [docs/verification-log.md](./docs/verification-log.md) — 実行ログ・静的/実機検証マトリクス・未確認項目
- [docs/multi-host-integration.md](./docs/multi-host-integration.md) — GitHub Actions / Claude Code / Codex / Cursor 連携ガイド
- [docs/roadmap.md](./docs/roadmap.md) — 次フェーズ計画
- [docs/adr/](./docs/adr/) — 設計判断記録（ADR）
