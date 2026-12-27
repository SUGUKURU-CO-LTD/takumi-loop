# Privacy Policy — Takumi Loop（匠）

**Effective Date**: 2026-12-24  
**Last Updated**: 2026-12-28 (`v0.6.2`)  
**Developer**: SUGUKURU Co., Ltd. (`https://github.com/SUGUKURU-CO-LTD/takumi-loop`)  
**Contact**: `info@sugu-kuru.co.jp`

## English Summary

**Takumi Loop does NOT collect, store, transmit, or sell any user data, invoice payloads, credentials, or telemetry.**

- **Local, In-Memory Execution Only**: The bundled MCP server (`bundle/server.mjs`) runs exclusively over local `stdio` inside your machine. When you invoke `takumi_verify_xml`, XML strings are parsed strictly in memory and discarded immediately after returning the result.
- **Zero External Network Calls**: All 5 MCP tools (`takumi_verify_case`, `takumi_verify_xml`, `takumi_list_rules`, `takumi_get_evidence`, `takumi_compare_results`) operate 100% offline with `openWorldHint: false` and zero outbound HTTP requests. The MCP Apps inline UI (`ui://takumi-loop/result.html`) enforces empty CSP `connectDomains: []`, `resourceDomains: []`, and `frameDomains: []`.
- **Zero LLM API Calls During Verification**: Deterministic scoring code performs zero calls to external LLM APIs (`llm_calls: 0`).
- **No Personal Information (PII)**: Bundled rules, demos, and XML fixtures contain only public specifications and synthetic data. Users should avoid pasting real personal data or live credentials into any chat interface.
- **Optional Manual Source-Freshness Script**: Maintainers may voluntarily run `pnpm check:sources` from the CLI to check HTTP reachability (`HEAD` / `GET` + cancel) of the 19 public government/specification citation URLs (`RULE_SET_VERSION = 1.4.0`, 14 rules). This script is never invoked automatically by the MCP server, plugin, or hooks.

### Disclaimer & Limitation of Liability (Important)

1. **No Legal, Tax, or Accounting Advice**: Takumi Loop performs deterministic verification of pre-submission field values and XML/data structure only. It does **not** constitute legal, tax, accounting, or regulatory advice, representation, or certification under the Certified Public Tax Accountant Act (税理士法), Attorney Act (弁護士法), Certified Public Accountants Act (公認会計士法), or any other applicable law. Always consult qualified professionals or primary government sources regarding tax applicability, transitional measures, and statutory compliance.
2. **No Guarantee of Transmission, Acceptance, or Exhaustive Compliance**: Takumi Loop does **not** transmit invoices to, or guarantee delivery, receipt, or acceptance by, GEPS, GECS, Peppol Access Points, or the National Tax Agency (NTA). It does **not** guarantee exhaustive coverage of all UBL 2.1 or JP PINT Schematron rules; check the `unverified_scope` field included in every report.
3. **Point-in-Time Public Sources**: Bundled rules reflect public specifications and materials as of each rule's `retrieved_at`, `version`, and `data_as_of` metadata. Immediate reflection of statutory revisions, agency manuals, or specification updates is not guaranteed.
4. **"AS IS" Provision & Limitation of Liability**: This software is provided **"AS IS"**, without warranty of any kind, express or implied, under the Apache License 2.0. To the maximum extent permitted by applicable law, SUGUKURU Co., Ltd. shall not be liable for any direct, indirect, incidental, special, exemplary, or consequential damages arising from the use of or inability to use this software (including invoice rejection, payment delays, tax discrepancies, or business interruption).

### Contact

- **Developer**: SUGUKURU Co., Ltd.（スグクル株式会社）
- **Email**: `info@sugu-kuru.co.jp`
- **Repository**: `https://github.com/SUGUKURU-CO-LTD/takumi-loop`

---

## 日本語（プライバシーポリシー・免責事項）

**Takumi Loop（匠）は、利用者のデータ・請求書内容・認証情報・利用統計（テレメトリ）を一切収集・保存・外部送信・販売しません。**

- **ローカル・メモリ内完結**: 同梱 MCP サーバー（`bundle/server.mjs`）はローカル `stdio` 上でのみ動作し、`takumi_verify_xml` に渡された XML 文字列はメモリ上でのみ解析され、応答返却後に即座に破棄されます。
- **検証時の外部通信ゼロ**: 5 つの MCP ツールはすべて完全オフライン（`openWorldHint: false`）で動作し、外部 HTTP 通信を行いません。インライン UI（`ui://takumi-loop/result.html`）の CSP も `connectDomains: []` / `resourceDomains: []` / `frameDomains: []` で遮断されています。
- **採点時の LLM API 呼出ゼロ**: 決定論的コードのみで判定します（`llm_calls: 0`）。
- **個人情報（PII）非保持**: 同梱の規則・デモ・XML フィクスチャは公開仕様と合成データのみを含みます。
- **任意の手動スクリプト**: `pnpm check:sources` はメンテナーが手動実行した場合にのみ、公開根拠 URL 19 件（`RULE_SET_VERSION = 1.4.0`・全 14 規則）の到達性を確認します（プラグインやフックから自動実行されません）。

### 免責事項および責任制限

1. **非助言（税務・法務・会計助言の非提供）**: 本プラグインは送信前のフィールド値および XML / データ構造の決定論的検証を補助するものであり、税理士法・弁護士法・公認会計士法その他の法令に基づく税務・法務・会計の助言・代理・証明を提供するものではありません。税率適用・経過措置・法的適合性の判断は、必ず税理士等の専門家および一次資料（官公庁公表情報）にご確認ください。
2. **到達・受付・全仕様適合の非保証**: 本プラグインは GEPS / GECS / Peppol アクセスポイント / 国税庁システムへの実送信を行わず、配送・到達・受付結果を保証しません。また、UBL 2.1 / JP PINT Schematron の全規則を網羅するものではありません（各レポートの `unverified_scope` をご確認ください）。
3. **公開資料の基準日・改定タイムラグ**: 同梱の検証規則は各規則の `retrieved_at` / `version` / `data_as_of` 時点の公開仕様に基づいており、法令・マニュアル・仕様改定の即時反映は保証されません。
4. **現状有姿（AS IS）提供および損害賠償責任の制限**: 本ソフトウェアは Apache License 2.0 に基づき**現状有姿（AS IS）**で提供され、明示・黙示を問わず一切の保証を行いません。適用法令で許容される最大限の範囲において、スグクル株式会社は本ソフトウェアの利用または利用不能から生じるいかなる損害（請求書の差し戻し・支払遅延・税額差異・業務中断等を含みますが、これらに限りません）についても責任を負いません。

### お問い合わせ窓口

- **開発・提供**: スグクル株式会社（SUGUKURU Co., Ltd.）
- **メール**: `info@sugu-kuru.co.jp`
- **リポジトリ**: `https://github.com/SUGUKURU-CO-LTD/takumi-loop`
