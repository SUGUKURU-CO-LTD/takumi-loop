# Security Policy — Takumi Loop（匠）

**Developer**: SUGUKURU Co., Ltd.

## Security Architecture & Guarantees

1. **Read-Only, Local, Zero-Network MCP Server**
   - All 5 MCP tools (`takumi_verify_case`, `takumi_verify_xml`, `takumi_list_rules`, `takumi_get_evidence`, `takumi_compare_results`) declare `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false`.
   - Zero arbitrary command execution, zero filesystem path reads from tool arguments, and zero arbitrary URL fetches.
2. **Strict Input Validation & XXE Prevention**
   - All MCP tool schemas use Zod `.strict()` allowlists.
   - `takumi_verify_xml` enforces a **1 MiB** payload limit (`MAX_JP_PINT_XML_BYTES`), strips UTF-8 BOM safely, does not double-decode `<![CDATA[...]]>`, and immediately rejects any `<!DOCTYPE` or `<!ENTITY` declaration with `ERROR` (exit `3`, `XML_XXE_FORBIDDEN`).
3. **Fail-Closed Deterministic Engine**
   - Verdict codes: `PASS (0)`, `FAIL (1)`, `REVIEW (2)`, `ERROR (3)`.
   - Never returns `PASS` on 0 executed checks, missing required results, duplicate result IDs, stale commit SHA, rule version mismatch, timeout, interruption, or undetermined applicability.
4. **Zero-Build, Human-Auditable Bundle**
   - `bundle/server.mjs` is built with `minify: false` by `scripts/build-bundle.mjs` so reviewers can inspect every line directly.
   - Automated guards verify zero references to `evaluator/` and zero secrets in packaged output.
5. **Marketplace-Safe Workspace-Scoped Hooks**
   - Blocking `PreToolUse` guards and `Stop` advisories only activate in the `takumi-loop` repository itself or opted-in workspaces (`.takumi-loop.json`, `takumi.config.json`, `@sugukuru/takumi-loop` dependency, or explicit `TAKUMI_HOOKS_SCOPE=all`).
   - Unrelated user repositories remain unaffected (silent no-op; `PostToolUse` skips generic JS/JSON syntax checks and only emits read-only invoice/issuer rule advisories on matching filenames).
   - Standard hooks may fail open on runtime errors or timeouts; safety guarantees never rely on hooks alone.
6. **Sandboxed Inline UI**
   - `ui://takumi-loop/result.html` is a single self-contained HTML file with no external scripts, strict empty CSP domains, XSS-safe DOM text insertion, and `https://`-only link checks.
7. **Supply-Chain Integrity (Reproducible Bundle & CycloneDX 1.5 SBOM)**
   - `scripts/verify-reproducible-bundle.mjs` builds `bundle/server.mjs` and `bundle/ui/result.html` twice and asserts byte-for-byte SHA-256 equality and zero `evaluator/` references (enforced in 3-OS GitHub Actions CI).
   - `scripts/generate-sbom.mjs --check` validates a zero-dependency **CycloneDX 1.5** JSON SBOM covering all runtime npm dependencies and distributable bundle SHA-256 digests (enforced in 3-OS GitHub Actions CI).
   - `tests/contract/enterprise-security.test.ts` guards against outbound network / process-exec APIs (`http`/`https`/`net`/`tls`/`child_process`/`fetch`) inside `bundle/server.mjs` and verifies `npm pack` allowlist/exclusion boundaries (`.cursor-plugin/` included; `evaluator/`, `tests/`, `.isolated/`, `reports/` excluded).

## Reporting a Vulnerability / 脆弱性の報告

Please report security issues privately using either channel below (do **not** open a public issue containing exploit details):

- **Preferred — GitHub Private Security Advisories**: `https://github.com/SUGUKURU-CO-LTD/takumi-loop/security/advisories/new`
- **Email**: `info@sugu-kuru.co.jp` (Subject: `[SECURITY] takumi-loop`)

Please include:
- Affected version / commit SHA
- Minimal synthetic reproduction steps (never include real invoices, PII, or credentials)
- Expected vs. actual behavior

セキュリティ上の脆弱性を発見された場合は、悪用詳細を含む公開 Issue を作成せず、以下のいずれかから非公開でご報告ください。

- **推奨 — GitHub Private Security Advisories**: `https://github.com/SUGUKURU-CO-LTD/takumi-loop/security/advisories/new`
- **メール**: `info@sugu-kuru.co.jp`（件名: `[SECURITY] takumi-loop`）

※報告時には実在の請求書データ・個人情報（PII）・認証情報を絶対に添付せず、最小限の合成再現手順のみをご記載ください。
