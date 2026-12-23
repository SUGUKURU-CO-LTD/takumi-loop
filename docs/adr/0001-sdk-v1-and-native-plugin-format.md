# ADR-0001: MCP SDK v1.32.3 + ext-apps v1.7.5 および Antigravity ネイティブプラグイン形式の採用

- Status: Accepted
- Date: 2026-12-24

## 文脈
- npm最新として `@modelcontextprotocol/server@2.6.0` + `@modelcontextprotocol/ext-apps@2.2.0` が公開されているが、`mcp-houjin-bangou` 等の既存SUGUKURU資産は `@modelcontextprotocol/sdk@^1.32.2` + `@modelcontextprotocol/ext-apps@^1.7.5` + `typescript@^6.0.3` を利用している。
- `agy plugin validate --strict .` 実行時、`mcp_config.json` に `"type": "stdio"` を含めると `unknown field "type" is ignored` 警告で strict 失敗した。

## 決定
1. `@modelcontextprotocol/sdk@1.32.3` + `@modelcontextprotocol/ext-apps@1.7.5` + `zod@4.6.7` + `typescript@6.0.3` を固定採用し、推測APIを排除する。
2. プラグイン形式は Antigravity ネイティブ形式（`plugin.json`, `mcp_config.json`, `hooks.json`）を採用する。
3. `mcp_config.json` から `"type": "stdio"` を削除し、`agy plugin validate --strict .` を警告0で通過させる。

## 影響
- `mcp-houjin-bangou` との知見・スキーマ整合性を維持できる。
- 将来の MCP SDK v2 / Agent Plugins 1.1.0 移行時は別ADRと契約テストで切り替える。
