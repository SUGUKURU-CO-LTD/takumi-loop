# Roadmap — Takumi Loop（匠）

## 完了（本セッション — P0 & P1 & 一次資料実証）
- Antigravity ネイティブプラグイン構成（`agy plugin validate --strict .` エラー0・警告0、`agy plugin install .` ローカル導入）
- ホスト非依存検証エンジン（`core/`）、4状態・Fail-Closed集約、CLI（exit 0/1/2/3）
- INV-01 / INV-02 / JP-ISSUER 規則レジストリ（`RULE_SET_VERSION=1.1.0`、根拠分離・再帰SHA-256固定）
- ローカル stdio MCP Server + MCP Apps インラインカード（`ui://takumi-loop/result.html`）
- Antigravity Hooks（`PreToolUse` / `PostToolUse` / `Stop`）
- 隔離 `mcp-houjin-bangou` (`fd5775f7`) 読み取り専用6ファイルプローブ
- **国税庁 2026-11-30 月末全件CSV 実測（ADR-0003）**: 将来失効行計1,030件（`j_all`: 32 / `h_all_001`: 998）を一次確認し、`JP-ISSUER-03-FUTURE-EXPIRE` を v1.1.0 `approved` へ昇格、実不具合1原因を独立再現
- 28×3独立ベンチマーク・6故障試験・ドメイン変異7種・3ファイル StrykerJS（`logicNoCov = 0`）

## 次フェーズ（承認後）
1. **Antigravity Electron チャットUI上での最終目視確認（目視OK / Hooks実発火のみ残）**: `nodeLinker: hoisted` 反映・S1b 5ケース実実行・人間によるインラインカード目視確認まで完了（[verification-log.md](./verification-log.md)）。残るは実エージェントセッションでのネイティブ Hooks 実発火確認。
2. **`mcp-houjin-bangou` 修正PR起票（人間判断）**: 設計案・差分イメージ・`JP-ISSUER-07`（将来登録日309件）の論点は [pr-draft-mcp-houjin-bangou.md](./pr-draft-mcp-houjin-bangou.md) に整理済み。別リポジトリでのPR起票と反映は人間判断。
3. **人間による工数タイムトライアル**: 手順書・記録表は [time-trial-protocol.md](./time-trial-protocol.md) に作成済み。B（通常表形式テスト）とC（`takumi-loop`）で「2経路目適用」と「規則1件更新」の実作業時間を計測し、30%削減基準（選択基準2）を定量確認。
4. **公開前ゲート確認**: 技術ゲートおよびガバナンスゲート（実データ非接続・`git push`/公開申請の人間承認）は [release-checklist.md](./release-checklist.md) に整理済み。
5. **StrykerJS 生存変異の仕分け**: `jp-invoice.ts`（論理114件）・`jp-issuer.ts`（論理175件）の等価変異トリアージと追加境界テスト。
6. **JP PINT 1.2.0 併走検証（実装済 / `RULE_SET_VERSION = 1.2.0`）**: [ADR-0004](./adr/0004-jp-pint-120-parallel-evaluation.md)（Accepted）に基づき、`JP-INV-03-PINT-120` および `JP-INV-04-TEMP-1PCT` を `core/rules/registry.ts` / `core/adapters/jp-invoice.ts` へ実装・テスト済み。
7. **他ホスト移植検証**: Claude Code / Codex / Cursor / GitHub Actions 向けアダプター検証。

## 見送り項目（初期範囲外）
Neo4j、Cloud Run隔離採点基盤、Confidential Space、Apigee、DuoDiscover、自動修復、常駐サイドカー、労務・入管・取適法の包括検証、Marketplace申請、課金機能。
