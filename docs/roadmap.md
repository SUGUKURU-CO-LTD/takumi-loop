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
1. **Antigravity Electron チャットUI上での最終目視確認**: 新規チャットで `Takumi Loop（匠）` のプロンプトを実行し、インラインカードとネイティブ Hooks の発火を確認（Chrome ホストブリッジ検証とは別枠管理）。
2. **`mcp-houjin-bangou` 修正PR起票（人間判断）**: 将来失効日（1,030件+）に対する `status` 判定修正と、副次発見した将来登録日（`registrationDate > 2026-11-30` 計309件 → 次期候補 `JP-ISSUER-07`）の仕様確認。
3. **人間による工数タイムトライアル**: B（通常表形式テスト）とC（`takumi-loop`）で「2経路目適用」と「規則1件更新」の実作業時間を計測し、30%削減基準（選択基準2）を定量確認。
4. **StrykerJS 生存変異の仕分け**: `jp-invoice.ts`（論理114件）・`jp-issuer.ts`（論理175件）の等価変異トリアージと追加境界テスト。
5. **JP PINT 1.2.0 併走検証**: 2027-03-08必須適用予定に向け、1.1.3 と 1.2.0 の規則セット並列実行を追加。
6. **他ホスト移植検証**: Claude Code / Codex / Cursor / GitHub Actions 向けアダプター検証。

## 見送り項目（初期範囲外）
Neo4j、Cloud Run隔離採点基盤、Confidential Space、Apigee、DuoDiscover、自動修復、常駐サイドカー、労務・入管・取適法の包括検証、Marketplace申請、課金機能。
