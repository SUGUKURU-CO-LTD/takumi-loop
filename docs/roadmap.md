# Roadmap — Takumi Loop（匠）

## 完了（本セッション — P0 & P1 & 一次資料実証）
- Antigravity ネイティブプラグイン構成（`agy plugin validate --strict .` エラー0・警告0、`agy plugin install .` ローカル導入）
- ホスト非依存検証エンジン（`core/`）、4状態・Fail-Closed集約、CLI（exit 0/1/2/3）
- INV-01 / INV-02 / INV-03 / JP-INV-04 / JP-ISSUER（01〜07）規則レジストリ（`RULE_SET_VERSION=1.3.0`、全13規則・22対話デモケース、根拠分離・再帰SHA-256固定、[ADR-0005](./adr/0005-future-registration-date-rule.md)）
- ローカル stdio MCP Server + MCP Apps インラインカード（`ui://takumi-loop/result.html`、狭幅380pxレイアウト改善・`ResizeObserver` 自動リサイズ対応）
- GitHub Actions CI ワークフロー（[.github/workflows/ci.yml](../.github/workflows/ci.yml)）およびマルチホスト連携ガイド（[multi-host-integration.md](./multi-host-integration.md)）
- Antigravity Hooks（`PreToolUse` / `PostToolUse` / `Stop`）
- 隔離 `mcp-houjin-bangou` (`fd5775f7`) 読み取り専用6ファイルプローブ
- **国税庁 2026-11-30 月末全件CSV 実測（ADR-0003）**: 将来失効行計1,030件（`j_all`: 32 / `h_all_001`: 998）を一次確認し、`JP-ISSUER-03-FUTURE-EXPIRE` を v1.1.0 `approved` へ昇格、実不具合1原因を独立再現。修正PR [mcp-houjin-bangou#188](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/188) は **4/4 CI 合格の上 `MERGED`**。
- **PR #1 マージ済（`26b505a`）**: `JP-ISSUER-07-FUTURE-REG`（`RULE_SET_VERSION=1.3.0`、全13規則・22対話デモケース、[ADR-0005](./adr/0005-future-registration-date-rule.md)）
- **クロスホスト対応強化**: Hooks 3本の `TAKUMI_HOOK_HOST=claude` / `--host=claude` 変換対応、`tests/integration/cli-cross-host.test.ts`（`--preserve-symlinks` MCP 起動・CLI `verify-all`/NDJSON 検証）、`pnpm verify:all` 追加
- 28×3独立ベンチマーク・6故障試験・ドメイン変異7種・3ファイル StrykerJS（1,704変異 / 54.17% / `logicNoCov = 0`）

## 次フェーズ（承認後）
1. **初回 CI 確認（private リポジトリ反映済）**: https://github.com/SUGUKURU-CO-LTD/takumi-loop（`PRIVATE`）への `main` 初回 push を完了。GitHub Actions（[.github/workflows/ci.yml](../.github/workflows/ci.yml)）の継続緑維持を確認。
2. **ネイティブ Hooks 実発火確認**: 実エージェントセッションでの `PreToolUse` / `PostToolUse` / `Stop` 発火ログを確認（[verification-log.md](./verification-log.md)）。
3. **人間による工数タイムトライアル**: 手順書・記録表は [time-trial-protocol.md](./time-trial-protocol.md) に作成済み。B（通常表形式テスト）とC（`takumi-loop`）で「2経路目適用」と「規則1件更新」の実作業時間を計測し、30%削減基準（選択基準2）を定量確認。
4. **`JP-ISSUER-07`（将来登録日309件）の仕様判断**: 別PR化の要否を判断（[pr-draft-mcp-houjin-bangou.md](./pr-draft-mcp-houjin-bangou.md) §4）。
5. **他ホスト実機試験**: Claude Code / Codex / Cursor 実機接続試験（[multi-host-integration.md](./multi-host-integration.md)）。
6. **StrykerJS 生存変異の仕分け**: 残存論理変異の等価変異トリアージと追加境界テスト。

## 見送り項目（初期範囲外）
Neo4j、Cloud Run隔離採点基盤、Confidential Space、Apigee、DuoDiscover、自動修復、常駐サイドカー、労務・入管・取適法の包括検証、Marketplace申請、課金機能。
