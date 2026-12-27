# Threat Model — Takumi Loop（匠）

## 1. 想定脅威と対策

| 脅威 | 影響 | 対策 | 残余リスク |
|---|---|---|---|
| MCPツール経由の任意コマンド/ファイル読取/SSRF | 情報漏洩・コード実行 | `VerifyCaseInputSchema` 等を `strict()` + allowlist enum（`ALLOWED_CASE_IDS`, `ALLOWED_RULE_IDS`）に限定 | なし（契約テストで拒否確認済） |
| 利用者・実装者による期待値注入 | 偽の合格（False PASS） | 期待値はツール引数で一切受け付けず、`core/rules/`（凍結・SHA-256付）と `evaluator/` に分離 | 同一端末上の管理者権限による直接ファイル改変は防止不可 |
| 出力値からの期待送信先推定（循環検証） | GEPS/GECS誤設定の見逃し | `buyer_designated_destination` を独立必須入力とし、`UNSPECIFIED` は `REVIEW` | 発注者入力そのものが誤っている場合は検出不可 |
| 細工された XML（XXE / Billion Laughs / 巨大入力） | 情報漏洩・DoS | `jp-pint-xml.ts` / `jp-t-number.ts` / `jp-pint-schematron.ts` はゼロ依存・1 MiB上限、`<!DOCTYPE` / `<!ENTITY` 宣言を即 `ERROR (3)`（`XML_XXE_FORBIDDEN`）拒否、CDATA 二重デコード防止 | なし（単体・契約・CLIテスト確認済） |
| 他リポジトリ編集への意図しないフック干渉 | 開発阻害 | `scripts/hook-scope.mjs` でブロック系 `PreToolUse` / `Stop` を `takumi-loop` 本体または明示オプトインワークスペースのみに限定 | なし（`hooks.test.ts` 確認済） |
| サプライチェーン改ざん・不要ファイル混入 | 外部通信・機密漏洩 | `minify: false` 単一バンドル・2回連続ビルド SHA-256 再現検証・CycloneDX 1.5 SBOM `--check`（3-OS CI 組込済）・`enterprise-security.test.ts` による外向き通信API非混入＆`npm pack` 許可リスト検証 | 公開 npm レジストリでの配布時署名（SLSA provenance）は未導入 |
| フックの異常時 fail-open | テスト弱体化・規則改変の見逃し | `PreToolUse` / `PostToolUse` / `Stop` を exit 0 + JSON で実装するが、**フック単独を安全保証に使わない** | 通常ユーザーフックはタイムアウト・無効化時に素通りし得る |
| ワークスペース自己申告ファイルの悪用 | 未検証のまま合格扱い | `Stop` フックおよびEngineは自己申告ファイルを合格証拠とせず、整合性フラグ違反時は必ず `ERROR (3)` | 将来CI必須チェック化時は信頼発行元・SHA固定を別設計 |
| MCP Apps UI XSS | スクリプト実行 | `server/ui/result.html` で外部スクリプト禁止、`CSP` 定義、`textContent` 生成のみ使用、リンクは `https://` 限定 | ホスト側iframeサンドボックス強度はクライアント依存 |
| 秘密情報・PII混入 | 情報漏洩 | 公開仕様と合成データのみ使用。`kind='1'` 個人事業者非開示ルールを実装 | なし（初回デモ範囲） |
| 停止ループ / 無限再試行 | リソース浪費 | `Stop` フックは `stop_hook_active` および `MAX_STOP_RETRIES=2` で上限打ち切り | なし |

## 2. ガバナンス原則

- 本番環境・既存リポジトリ・社内の正本リポジトリ `main` ブランチを無断変更しない。
- `git push` を人間承認なしで実行しない。
- 未確認の仕様・CSV供給条件を実障害と断定せず `REVIEW` / `UNVERIFIED` と記録する。
