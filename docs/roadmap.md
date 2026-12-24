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
- **PR #1〜#3 マージ済（`main` = `096af6f`）**: `JP-ISSUER-07-FUTURE-REG`（v1.3.0 / ADR-0005）、クロスホスト Hooks / CLI 回帰テスト、スキル説明書・チェックリスト同期
- **GitHub Actions CI 実機 PASS**: PR #3（Run `51524152267`, 46s）・`main` push（Run `51524314973`, 43s）で全ステップ合格
- **クロスホスト対応強化**: Hooks 3本の `TAKUMI_HOOK_HOST=claude` / `--host=claude` 変換対応、`tests/integration/cli-cross-host.test.ts`（`--preserve-symlinks` MCP 起動・CLI `verify-all`/NDJSON 検証）、`pnpm verify:all` 追加、Windows `agy plugin disable` → `enable` → `validate --strict` 実機確認
- **28×3独立ベンチマーク・6故障試験・ドメイン変異7種・3ファイル StrykerJS 境界補強**: 1,704変異 / **59.86%**（1,020 killed / 論理生存計-72件 / `logicNoCov = 0`）

## 次フェーズ（人間確認・判断待ち）
1. **ネイティブ Hooks 実発火確認（U3）**: 別エージェントセッションで `PreToolUse` / `PostToolUse` / `Stop` の実発火ログを確認（[verification-log.md](./verification-log.md)）。
2. **人間による工数タイムトライアル（U4）**: 手順書・記録表および構造工数ベースライン（`pnpm benchmark:effort`）は [time-trial-protocol.md](./time-trial-protocol.md) に整備済み。人間実作業時間 `T_B` / `T_C` の実測のみ残置（※選択基準1は `mcp-houjin-bangou#188` で達成済）。
3. **`mcp-houjin-bangou` PR #189 レビュー・マージ**: Option C（非破壊の将来登録・失効・取消予定日注記）PR https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/189 を人間レビュー後にマージ（案A破壊的新ステータスへの移行要否は別途判断）。
4. **他ホスト UI 実機接続試験（U5）**: 3-OS CI マトリクス（`ubuntu-latest` / `macos-latest` / `windows-latest`）に加え、Claude Code / Codex / Cursor（ローカル `3.34.8` 検出済）実機UIでの接続確認（[multi-host-integration.md](./multi-host-integration.md)）。

## 見送り項目（初期範囲外）
Neo4j、Cloud Run隔離採点基盤、Confidential Space、Apigee、DuoDiscover、自動修復、常駐サイドカー、労務・入管・取適法の包括検証、Marketplace申請、課金機能。
