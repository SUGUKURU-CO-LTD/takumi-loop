# Privacy Policy — Takumi Loop（匠）

**Effective Date**: 2026-12-24  
**Developer**: SUGUKURU Co., Ltd. (`https://github.com/SUGUKURU-CO-LTD/takumi-loop`)

## English Summary

**Takumi Loop does NOT collect, store, transmit, or sell any user data, invoice payloads, credentials, or telemetry.**

- **Local, In-Memory Execution Only**: The bundled MCP server (`bundle/server.mjs`) runs exclusively over local `stdio` inside your machine. When you invoke `takumi_verify_xml`, XML strings are parsed strictly in memory and discarded immediately after returning the result.
- **Zero External Network Calls**: All 5 MCP tools (`takumi_verify_case`, `takumi_verify_xml`, `takumi_list_rules`, `takumi_get_evidence`, `takumi_compare_results`) operate 100% offline with `openWorldHint: false` and zero outbound HTTP requests. The MCP Apps inline UI (`ui://takumi-loop/result.html`) enforces empty CSP `connectDomains: []`, `resourceDomains: []`, and `frameDomains: []`.
- **Zero LLM API Calls During Verification**: Deterministic scoring code performs zero calls to external LLM APIs (`llm_calls: 0`).
- **No Personal Information (PII)**: Bundled rules, demos, and XML fixtures contain only public specifications and synthetic data. Users should avoid pasting real personal data or live credentials into any chat interface.
- **Optional Manual Source-Freshness Script**: Maintainers may voluntarily run `pnpm check:sources` from the CLI to check HTTP reachability (`HEAD` / `GET` + cancel) of the 17 public government/specification citation URLs. This script is never invoked automatically by the MCP server, plugin, or hooks.

### Disclaimer (Important)

Takumi Loop performs **deterministic verification of pre-submission field values and XML/data structure only**. It does **not** constitute legal, tax, or accounting advice, and it does **not** transmit invoices to or guarantee acceptance by GEPS, GECS, Peppol Access Points, or the National Tax Agency (NTA).

---

## 日本語（プライバシーポリシー・免責事項）

**Takumi Loop（匠）は、利用者のデータ・請求書内容・認証情報・利用統計（テレメトリ）を一切収集・保存・外部送信・販売しません。**

- **ローカル・メモリ内完結**: 同梱 MCP サーバー（`bundle/server.mjs`）はローカル `stdio` 上でのみ動作し、`takumi_verify_xml` に渡された XML 文字列はメモリ上でのみ解析され、応答返却後に即座に破棄されます。
- **検証時の外部通信ゼロ**: 5 つの MCP ツールはすべて完全オフライン（`openWorldHint: false`）で動作し、外部 HTTP 通信を行いません。インライン UI（`ui://takumi-loop/result.html`）の CSP も `connectDomains: []` / `resourceDomains: []` / `frameDomains: []` で遮断されています。
- **採点時の LLM API 呼出ゼロ**: 決定論的コードのみで判定します（`llm_calls: 0`）。
- **個人情報（PII）非保持**: 同梱の規則・デモ・XML フィクスチャは公開仕様と合成データのみを含みます。
- **任意の手動スクリプト**: `pnpm check:sources` はメンテナーが手動実行した場合にのみ、公開根拠 URL 17 件の到達性を確認します（プラグインやフックから自動実行されません）。

### 免責事項

本プラグインは **送信前のフィールド値および XML / データ構造の決定論的検証のみ** を対象とします。税務・法務・会計助言ではなく、GEPS / GECS / Peppol アクセスポイント / 国税庁システムへの実送信・受付を保証するものではありません。
