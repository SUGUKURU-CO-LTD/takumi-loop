# Changelog

All notable changes to **Takumi Loop（匠 / `takumi-loop`）** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.2] - 2026-12-28

### Added
- **CLI version flags**: added `takumi --version`, `-v`, and `version` subcommands returning `TAKUMI_VERSION` (`0.6.2`), and displayed the version in `printUsage()`.
- **npm registry metadata & subpath exports** (`package.json`): added `homepage`, `repository`, `bugs`, `keywords`, `./adapters/jp-t-number`, and `./version` exports (verified by `tests/unit/plugin-manifests.test.ts`).
- **Pre-Marketplace security & documentation modernization**: added reproducible bundle / CycloneDX 1.5 SBOM / zero-network contract details to `SECURITY.md`, updated `PRIVACY.md` to 19 citation URLs (`RULE_SET_VERSION = 1.4.0`), linked `docs/enterprise-security-faq.md` from `README.md` and `README.ja.md`, and modernized `docs/marketplace-submission.md`, `docs/multi-host-integration.md`, `docs/architecture.md`, `docs/threat-model.md`, `docs/verification-log.md`, and `docs/quality-and-gcp-marketplace-proposal.md`.

### Changed
- Aligned product version strings to `0.6.2` across `core/version.ts`, `package.json`, `plugin.json`, `.cursor-plugin/plugin.json`, `server/index.ts`, `server/ui/result.html`, `core/cli.ts` (`@v0.6.2`), `scripts/check-sources.mjs`, and contract/unit assertions.
- Updated `plugin.json` and `.cursor-plugin/plugin.json` descriptions to highlight `JP PINT 1.1.3/1.2.0`, `IBT-031` T-number Mod-9, and Schematron conformance.
- Removed internal tracking identifiers and internal review shorthand from public-facing documentation (`CHANGELOG.md`, `README.ja.md`, `docs/`).

## [0.6.1] - 2026-12-28

### Added
- **Direct CLI, MCP (`takumi_verify_xml`), UI, and GitHub Action wiring for `JP-INV-05-T-NUMBER` & `jp-pint-schematron`**:
  - `verifyJpPintInvoiceXml` and `takumi_verify_xml` now auto-evaluate `JP-INV-05-T-NUMBER` (`IBT-031` supplier `PartyTaxScheme/CompanyID`) whenever present in the XML, or explicitly when `check_t_number: true` / `issuer_entity_type` is supplied (preserving 100% backward compatibility for minimal XML snippets omitting `<cac:AccountingSupplierParty>`).
  - Added optional `issuer_entity_type` (`corporation | individual_or_association | unspecified`), `check_t_number`, and `schematron` parameters to `VerifyXmlInputSchema` (`takumi_verify_xml`), `core/engine/verifier.ts`, `core/adapters/jp-pint-xml.ts`, and `server/ui/result.html` (`extractInlineXmlArgs`).
  - Added CLI flags `--issuer-type`, `--check-t-number` / `--no-check-t-number`, and `--schematron` on `takumi verify --profile jp-invoice` (both `--input` and `--batch`), plus standalone `--profile jp-pint-schematron --input <file.xml> [--spec 1.1.3|1.2.0] [--format text|json|sarif]`.
  - Added `ibt_031_supplier_tax_id` 1-based line/column source location tracking in `core/adapters/jp-pint-xml.ts` and `formatSchematronReportAsSarif` in `core/engine/sarif.ts`.
  - Extended `.github/actions/takumi-verify/action.yml` with `issuer-type`, `check-t-number`, `schematron`, and `profile: jp-pint-schematron`.

### Changed
- Aligned product version strings to `0.6.1` across `core/version.ts`, `package.json`, `plugin.json`, `.cursor-plugin/plugin.json`, `server/index.ts`, `server/ui/result.html`, `core/cli.ts` (`@v0.6.1`), `scripts/check-sources.mjs`, and contract/unit assertions.
- Updated `docs/release-checklist.md` (fixing stale `v0.5.1` / `117 tests` / `private` repository entries to `v0.6.1` / `PUBLIC` / `19/19 HTTP 200` / current test count), `README.md`, `README.ja.md`, `skills/takumi-check/SKILL.md`, `skills/jp-invoice/SKILL.md`, `docs/overview.md`, `docs/roadmap.md`, and `docs/enterprise-security-faq.md`.

## [0.6.0] - 2026-12-27

### Added
- **Formal promotion of `JP-INV-05-T-NUMBER` into `core/rules/registry.ts` (`RULE_SET_VERSION = 1.4.0`)**:
  - Expanded the protected rule registry from 13 to **14 rules** across **19 unique public citation URLs** (22 synthetic demo cases / 17 synthetic JP PINT XML fixtures).
  - Covers offline `IBT-031` seller registration T-number syntax and corporate Mod-9 check-digit validation, preserving the `REVIEW` principle for individual/sole-proprietor issuers to prevent false exclusions.
- **`takumi_get_evidence` & `PostToolUse` hook integration**: wired `JP-INV-05-T-NUMBER` into evidence retrieval (`takumi_get_evidence` / CLI `get-evidence`) and `PostToolUse` rule advisories (keeping host-dependent `overwriteResult` injection honestly marked `UNVERIFIED` where not observed in the host runtime).
- **CI supply-chain verification gates (`.github/workflows/ci.yml`)**: integrated reproducible bundle verification (`node scripts/verify-reproducible-bundle.mjs`) and CycloneDX 1.5 SBOM validation (`node scripts/generate-sbom.mjs --check`) directly into the CI workflow.

### Changed
- Aligned product version strings to `0.6.0` across `core/version.ts`, `package.json`, `plugin.json`, `.cursor-plugin/plugin.json`, `server/index.ts` (`PLUGIN_VERSION`), `server/ui/result.html` (`appInfo.version`), `core/cli.ts` (default Action ref `@v0.6.0`), `scripts/check-sources.mjs` (`user-agent`: `takumi-loop-source-monitor/0.6.0`), and version assertions (`tests/contract/mcp-contract.test.ts`, `tests/contract/ui-runtime.test.ts`, `tests/unit/sarif.test.ts`).
- Synced `README.md`, `README.ja.md`, `skills/takumi-check/SKILL.md`, `skills/jp-invoice/SKILL.md`, `docs/overview.md`, `docs/roadmap.md`, `docs/release-checklist.md`, and `docs/enterprise-security-faq.md` to `v0.6.0` / `RULE_SET_VERSION = 1.4.0` (14 rules / 22 synthetic demo cases / 17 XML fixtures / 19 unique URLs) while preserving honest `UNVERIFIED` boundaries (`U4` human effort measurement, macOS native `agy` / Claude Code / Codex GUI checks, and `PostToolUse` `overwriteResult` host-dependent behavior).

## [0.5.2] - 2026-12-27

### Added
- **CI Action dogfooding** (PR #25): added `takumi-verify` Composite Action advisory + SARIF step to `.github/workflows/ci.yml`.
- **Live Cursor Windows GUI verification** (PR #26): recorded Cursor `3.34.8` Windows x64 GUI MCP verification (`takumi_verify_case` FAIL + `takumi_compare_results` FAIL → PASS text fallback) in `docs/multi-host-integration.md` and `docs/verification-log.md`.
- **Cursor plugin manifest** (PR #27): added `.cursor-plugin/plugin.json` and `.cursor-plugin/mcp.json` alongside `agy plugin validate --strict` and manifest parity unit tests (`tests/unit/plugin-manifests.test.ts`).
- **Hex-Seal brand logo** (PR #28): modernized `assets/logo.svg` to the Hex-Seal (Takumi) liquid-glass icon.
- **Supply-chain integrity & enterprise security suite**:
  - `scripts/generate-sbom.mjs` (`pnpm sbom`): zero-dependency **CycloneDX 1.5** JSON SBOM generator & `--check` validator covering runtime npm dependencies (`@modelcontextprotocol/ext-apps`, `@modelcontextprotocol/sdk`, `zod` + transitive deps) and SHA-256 digests of `bundle/server.mjs` and `bundle/ui/result.html`.
  - `scripts/verify-reproducible-bundle.mjs` (`pnpm verify:reproducible`): deterministic two-run bundle build verifier checking byte-for-byte SHA-256 equality, non-empty output, and zero `evaluator/` references.
  - `tests/contract/enterprise-security.test.ts`: contract test enforcing zero outbound network / process-exec imports, zero `fetch()`, zero `evaluator/` references, zero external UI scripts/stylesheets, `npm pack` allowlist/exclusion guarantees (`.cursor-plugin` included; `evaluator/`, `tests/`, `.isolated/`, `reports/` excluded), and CycloneDX 1.5 SBOM check pass.
  - `docs/enterprise-security-faq.md`: Japanese enterprise IT/security & legal review FAQ (data sovereignty, XXE/boundary guards, supply-chain reproducibility/SBOM, workspace-scoped hooks + CI defense-in-depth, disclaimers/`UNVERIFIED` scope, and `info@sugu-kuru.co.jp` contact).
- **v0.5.2 verification engine enhancements**:
  - SARIF 2.1.0 `0.5.2` version alignment, line/column `region` locations, and input XML `input_sha256` provenance.
  - Offline `IBT-031` T-number validation & `ADR-0007`.
  - 900+ seed deterministic metamorphic testing suite (3,150 iterations).
  - **Zero-dependency OpenPeppol JP PINT Schematron offline conformance verifier** (`core/adapters/jp-pint-schematron.ts`, re-exported from `core/adapters/jp-pint-xml.ts` and `package.json` `./adapters/jp-pint-schematron`): covers `PINT-jurisdiction-aligned-rules.sch` (`1.1.3` & `1.2.0`) plus core monetary balance equations (`ibr-co-10`, `ibr-co-13`, `ibr-co-15`) with exact `BigInt` decimal arithmetic. Verified **18 / 18 PASS** against official OpenPeppol `1.1.3` (9 samples, 52 checks) and `1.2.0` (9 samples, 53 checks) XML examples in a temporary directory (deleted immediately; not bundled).

### Fixed
- **Missing `.cursor-plugin` directory in `npm pack` tarball**: added `".cursor-plugin"` to `package.json` `"files"` allowlist so `.cursor-plugin/plugin.json` and `.cursor-plugin/mcp.json` ship in packaged distributions.
- **Windows Node `[DEP0190]` deprecation warning** (`tests/contract/enterprise-security.test.ts`): replaced `execFileSync(..., { shell: true })` with `execSync('npm pack --dry-run --json')`.

### Changed
- Aligned version strings to `0.5.2` across `package.json`, `plugin.json`, `.cursor-plugin/plugin.json`, `server/index.ts` (`PLUGIN_VERSION`), `server/ui/result.html` (`appInfo.version`), `core/cli.ts` (default Action ref `@v0.5.2`), `scripts/check-sources.mjs` (`user-agent`), and contract assertions (`tests/contract/mcp-contract.test.ts`, `tests/contract/ui-runtime.test.ts`).
- Synced `docs/roadmap.md` and `docs/overview.md` with PR #25–#28 and `v0.5.2` status while preserving honest `UNVERIFIED` disclosures (`U4` human effort measurement, macOS native `agy` / Claude Code / Codex GUI checks).

## [0.5.1] - 2026-12-24

### Added
- **`jp-issuer` SARIF 2.1.0 & `--format text|json|sarif` parity** (`core/engine/sarif.ts`, `core/engine/index.ts`, `core/cli.ts`, `.github/actions/takumi-verify/action.yml`): added `IssuerVerificationReport` & `formatIssuerReportAsSarif` (default CLI `--format` remains `json` for backwards compatibility), plus Composite Action `jp-issuer` SARIF support.
- **SEP-1865 MCP Apps lifecycle & context attachment** (`server/ui/result.html`): added `ping`, `ui/resource-teardown`, `ui/notifications/tool-input`, nested `hostContext.theme`, and capability-gated `"結果をチャットに添付"` (`ui/update-model-context`) button.
- **Quality & 2-stage Marketplace strategy doc**: added `docs/quality-and-gcp-marketplace-proposal.md` (quality roadmap & Antigravity → GCP Marketplace strategy).

### Fixed
- **XML parser whitespace self-closing tag & foreign `TaxCurrencyCode` guards** (`core/adapters/jp-pint-xml.ts`): fixed `extractAllBlocks` so `<tag />` does not swallow subsequent elements (preserving attribute slashes like `xmlns="http://..."`), and skipped JPY integer rounding when `TaxCurrencyCode` is non-JPY.
- **Inline XML card `"再検証"` (`btn-rerun`) button error** (`server/ui/result.html`): reruns `takumi_verify_xml` from captured `ui/notifications/tool-input` (or shows safe guidance when absent) and adds an `inline-xml` option to `#case-select` instead of calling `takumi_verify_case('inline-xml')`.

### Changed
- Set `author.url` in `plugin.json` and `package.json` to `https://sugu-kuru.co.jp`.
- Added `info@sugu-kuru.co.jp` contact and bilingual 4-point legal disclaimer & limitation of liability to `PRIVACY.md`, `SECURITY.md`, `README.md`, and `README.ja.md`.
- Scoped `rules/AGENTS.md` to Takumi Loop tools and opted-in workspaces so unrelated user repositories are not over-restricted.
- Aligned `McpServer` initialization version (`PLUGIN_VERSION`), UI `appInfo.version`, `scripts/check-sources.mjs` User-Agent, and Composite Action default ref to `v0.5.1`; rebuilt `bundle/server.mjs` + `bundle/ui/result.html`.
- Suite now **12 files / 117 tests PASS**.

## [0.5.0] - 2026-12-24

### Added
- **Zero-build single-file MCP server bundle (`bundle/server.mjs` + `bundle/ui/result.html`)** (PR #21 / #22):
  - Built via `esbuild` `0.28.2` (`scripts/build-bundle.mjs`, `minify: false` for auditability, zero references to `evaluator/`).
  - Updated `mcp_config.json` to launch `${PLUGIN_ROOT}/bundle/server.mjs` with zero `pnpm install` / `node_modules` / build step on external installs.
  - Verified in isolated temp directory with zero `node_modules/` and zero `dist/` across macOS, Ubuntu, and Windows.
- **Direct inline XML verification MCP tool (`takumi_verify_xml`)** (PR #20):
  - Strict Zod schema (`VerifyXmlInputSchema`), max 1 MiB, XXE rejection (`ERROR` / `XML_XXE_FORBIDDEN`), independent `buyer_designated_destination`, inline MCP Apps card (`ui://takumi-loop/result.html`). Total **5 read-only MCP tools**.
- **Marketplace-safe workspace-scoped hooks (`scripts/hook-scope.mjs`)** (PR #19):
  - `PreToolUse` blocking guards and `Stop` advisories activate only in `takumi-loop` itself or opted-in projects (`.takumi-loop.json`, `takumi.config.json`, `@sugukuru/takumi-loop` dependency, or `TAKUMI_HOOKS_SCOPE=all`). Unrelated repositories remain unaffected (silent no-op; `PostToolUse` skips generic JS/JSON syntax checks).
- **S9 live demo runner, U4 time-trial calculator & agent delegation runbook** (PR #18):
  - `scripts/run-s9-demo.mjs` (`pnpm demo:s9`), `scripts/calc-time-trial.mjs` (`pnpm trial:calc`), `docs/human-handoff-prompts.md`.
- **Google Antigravity Marketplace Submission Package** (PR #22):
  - Added `PRIVACY.md` (bilingual EN/JA), `SECURITY.md` (bilingual EN/JA), `docs/marketplace-submission.md`, upgraded `assets/logo.svg` to 128×128 square transparent canvas with ~10% margin, updated `plugin.json` with `homepage` and bilingual `description` / `suggestedPrompts`, and added `"For Marketplace Reviewers"` walkthrough in `README.md`.

### Fixed
- **macOS symlinked temp-dir MCP boot (`server/index.ts`)** (PR #22): switched `isDirectExecution` to `realpathSync()` normalization so `/var` → `/private/var` symlink paths on macOS launch the bundled stdio MCP server cleanly.

### Changed
- Bumped `package.json`, `plugin.json`, `scripts/check-sources.mjs` User-Agent, and `takumi init --host github-actions` default Action ref to `v0.5.0`.
- Suite now **12 files / 110 tests PASS**.

## [0.4.0] - 2026-12-24

### Added
- **OpenPeppol Official JP PINT UBL 2.1 Compatibility (9 / 9 live PASS)** (PR #16):
  - `recognized_pint_jp_profile` recognizing minor-version-omitted `urn:peppol:pint:(billing|selfbilling|nontaxinvoice)-1@jp-1` profiles.
  - Document-level `<cac:AllowanceCharge>` (`IBG-20` / `IBG-21`) extraction outside `<InvoiceLine>` (stripping `<TaxScheme>`) applied to `JP-INV-02-ROUNDING` taxable base.
  - Foreign-currency / accounting-currency (`DocumentCurrencyCode` / `TaxCurrencyCode` / `TaxSubtotal.currency_id`) guard skipping mismatched JPY rounding checks.
  - Negative return / credit invoice guard skipping non-negative integer yen rounding checks.
  - 3 new synthetic XML fixtures (`doc-allowance-charge-pass.xml`, `foreign-currency-tax-acct-pass.xml`, `return-negative-amount-pass.xml`, **12 XML fixtures total**, OpenPeppol zip not bundled).
- **Zero-dependency online source freshness monitor (`scripts/check-sources.mjs` / `pnpm check:sources`)** (PR #16):
  - Deduplicates all `source_url` entries (including `evidence[].source_url`, fragment-stripped) from `dist/core/rules/index.js`.
  - Verified live: **17 / 17 unique URLs HTTP `200`** (`all_ok: true`, `failed_count: 0`). Includes `--offline-dry-run` regression test.
- **Composite Action `batch` & SARIF 2.1.0 Code Scanning outputs (`.github/actions/takumi-verify/action.yml`)** (PR #17):
  - Added `batch` input (for `jp-invoice` directory verification) and `sarif` input / `sarif-path` output (emitting SARIF 2.1.0 alongside JSON).
  - Fails closed (`ERROR` / exit `3`) when both `input` and `batch` are set.
  - Added `--report <path>` support to `takumi verify-all` and bumped `takumi init --host github-actions` default ref to `@v0.4.0` (with optional commented `upload-sarif@v3` snippet).
  - Expanded cross-OS `tests/integration/action-dogfood.test.ts` with 4 new cases (`batch-pass-sarif`, `advisory-fail-sarif`, `verify-all-sarif`, `both-input-and-batch-error`).

### Changed
- Bumped `package.json`, `plugin.json`, `scripts/check-sources.mjs` User-Agent, and `takumi init --host github-actions` Action ref to `v0.4.0`.
- Updated StrykerJS 5-file metrics after PR #16 UBL 2.1 expansion: **2,447 mutants**, **62.16%** total (`62.98%` covered), `1,519` killed, `2` benign regex-empty timeouts, `894` survived, `32` no cov, `0` runtime errors, **`logicNoCov = 0`** across all 5 files. Suite now **12 files / 106 tests PASS**.

## [0.3.0] - 2026-12-24

### Added
- **Zero-dependency SARIF 2.1.0 output (`core/engine/sarif.ts`, `--format sarif`)** (PR #14 / #15): emit GitHub Code Scanning / VS Code-compatible SARIF 2.1.0 JSON for `verify`, `verify-all`, `compare`, single XML, and batch XML modes (including `XML_XXE_FORBIDDEN` parse errors and rule deduplication).
- **Batch XML verification (`--batch <xml_dir>`)** (PR #15): deterministically sort and verify all `*.xml` files in a directory with fail-closed `ERROR(3)` on missing/unreadable/empty directories, supporting `--format text|json|sarif` and `--report <path>`.
- **Expanded synthetic JP PINT XML fixtures (9 total)** (PR #14 / #15):
  - `mixed-rates-10-8-pass.xml` (mixed 10% + 8% invoice)
  - `pint120-valid-pass.xml` (JP PINT 1.2.0 `S` 10% + `O` no tax rate)
  - `temp1pct-aaa-category-pass.xml` (JP PINT 1.2.0 `2027-04-01` temporary 1% category `AAA`)
- **Cross-OS Composite Action dogfooding test (`tests/integration/action-dogfood.test.ts`)** (PR #14): executes the real `action.yml` `run:` script natively on `macos-latest`, `ubuntu-latest`, and `windows-latest` CI runners (advisory FAIL, strict PASS, strict FAIL, `verify-all`, unique `mktemp` paths).

### Fixed
- **macOS BSD `mktemp` portability in `.github/actions/takumi-verify/action.yml`** (PR #14): generate unique report paths using trailing `XXXXXX` + `.json` suffix so BSD `mktemp` on macOS expands cleanly.
- **Japanese ERP XML hardening in `core/adapters/jp-pint-xml.ts`** (PR #14): strip leading UTF-8 BOM (`\uFEFF`), unwrap `<![CDATA[...]]>` verbatim without double-decoding XML entities (ignoring CDATA during tag-balance scanning), and handle self-closing `<cbc:BuyerReference/>` safely while preserving strict `<!DOCTYPE`/`<!ENTITY` rejection.
- **Narrow-viewport (380px) UI polish in `server/ui/result.html`** (PR #15): prevent `.mode-pill` / action badge wrapping and keep `<select>` overflow ellipsis clean on narrow screens.

### Changed
- Expanded StrykerJS (`stryker.config.mjs`) from 4 to 5 files (adding `core/engine/sarif.ts`) and reinforced `jp-invoice.ts` / `jp-pint-xml.ts` / `sarif.ts` tests: **62.60%** total (**63.43%** covered, `2,297` mutants, `1,436` killed, `2` benign regex-empty timeouts, `829` survived, `30` no cov, `0` runtime errors, **`logicNoCov = 0`** across all 5 files). Suite now **12 files / 103 tests PASS**.
- Bumped `package.json`, `plugin.json`, and `takumi init --host github-actions` default Action ref to `v0.3.0`.

## [0.2.1] - 2026-12-24

### Fixed
- **`.github/actions/takumi-verify/action.yml`** (PR #11): bootstrap `pnpm install --frozen-lockfile --ignore-scripts && pnpm build` when `dist/core/cli.js` is absent for external consumers (failing closed to `ERROR` / exit `3` on build failure), and isolate per-step reports with `mktemp "${RUNNER_TEMP}/takumi-report-XXXXXX.json"`.
- **`core/cli.ts`** (PR #11): replace POSIX-only `TAKUMI_HOOK_HOST=claude node ...` with cross-platform `node ... --host=claude` in `takumi init --host claude`, and call `mkdirSync(dirname(resolve(reportPath)), { recursive: true })` before writing `--report` in both `jp-invoice` and `jp-issuer` modes.
- **`core/adapters/jp-pint-xml.ts`** (PR #11): strip nested `<TaxScheme>...</TaxScheme>` before extracting tax category `<cbc:ID>` in both `ClassifiedTaxCategory` and `TaxCategory` so missing category IDs return `null` instead of `'VAT'` (suite now **10 files / 95 tests PASS**).

### Changed
- Bumped `package.json`, `plugin.json`, and `takumi init --host github-actions` default Action ref to `v0.2.1`.
- Synced `docs/roadmap.md`, `README.ja.md`, and `README.md` with `v0.2.0` completion status, 4-file StrykerJS coverage, and `jp-pint-xml` adapter listing.

## [0.2.0] - 2026-12-24

### Added
- **JP PINT UBL 2.1 XML Parser & CLI (`core/adapters/jp-pint-xml.ts`)**:
  - Zero-dependency, offline, XXE-safe parser rejecting `<!DOCTYPE` / `<!ENTITY`, empty inputs, oversized (>1 MiB) payloads, and malformed/unclosed XML with `ERROR` (exit `3`).
  - Extracts `CustomizationID` (`1.1.3` / `1.2.0`), `IssueDate`, `IBT-010` + occurrence count, `IBT-011` + occurrence count, `InvoiceLine` tax category/rate, and `TaxTotal/TaxSubtotal`.
  - CLI command `takumi verify --profile jp-invoice --input <file.xml> --destination <GEPS|GECS|PRIVATE_COMPANY|UNSPECIFIED> [--spec] [--rounding] [--expected-id] [--report]`.
  - 6 synthetic UBL 2.1 XML fixtures under `examples/jp-invoice/xml/` (included in `package.json` `files` allowlist).
- **Reusable GitHub Action & Multi-Host Scaffolding**:
  - `.github/actions/takumi-verify/action.yml` Composite Action defaulting to non-blocking `mode: advisory` (writes `$GITHUB_STEP_SUMMARY`) with opt-in `mode: strict`.
  - CLI command `takumi init --host cursor|claude|github-actions [--out <path>] [--dry-run]` refusing to overwrite existing files.
- **S8 / D10 Technical Decision & S9 Demo Draft**:
  - Added `docs/technical-decision.md` (D10 limited-continuation verdict with exact verified evidence and unverified disclosures).
  - Added `docs/demo-draft.md` (internal S9 script, citations 公1–公9, misinterpretation-prevention notices, 4 customer interview questions).

### Changed
- Bumped `package.json` and `plugin.json` versions from `0.1.0` to `0.2.0`.
- Expanded StrykerJS (`stryker.config.mjs`) from 3 to 4 files (`core/adapters/jp-pint-xml.ts` added): **2,068 mutants**, **61.03%** total (`61.92%` covered), `1,260` killed, `2` benign regex-empty timeouts, `776` survived, `30` no cov, `0` runtime errors, **`logicNoCov = 0`** across all 4 files.

### Fixed
- **`core/adapters/jp-pint-xml.ts` nested `<cbc:ID>` fallback bug** (caught via StrykerJS 4-file expansion): when `<cac:InvoiceLine>` omitted `<cbc:ID>`, `extractFirstText(block, 'ID')` matched nested `<cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID>` instead of falling back to `line-1` / `line-2`. Stripped `<Item>`, `<ClassifiedTaxCategory>`, and `<TaxScheme>` before extracting the line ID, and added a unit regression test covering numeric XML entities (`&#x...;`/`&#...;`), boundary code points, line ID fallback, and 8% reduced-rate rounding (suite now **10 files / 94 tests PASS**).

### Note
- Live dogfooding of `./.github/actions/takumi-verify` inside `.github/workflows/ci.yml` is deferred to a separate human-applied CI PR because the installed `takumi-loop` `PreToolUse` hook guards `.github/workflows/` against unapproved automated edits.

## [0.1.0] - 2026-12-24

Initial release candidate for internal pilot use by SUGUKURU Co., Ltd. (`RULE_SET_VERSION = 1.3.0`).

### Added
- **Antigravity Native Plugin & Local MCP Server**:
  - `plugin.json`, `mcp_config.json`, `hooks.json`, `assets/logo.svg`, `rules/AGENTS.md`, `agents/builder.md`, `agents/sentinel.md`, `skills/takumi-check/SKILL.md`, `skills/jp-invoice/SKILL.md`.
  - Local stdio MCP Server (`@modelcontextprotocol/sdk` v1.32.3 + `@modelcontextprotocol/ext-apps` v1.7.5) with 4 allowlist-only tools (`takumi_verify_case`, `takumi_list_rules`, `takumi_get_evidence`, `takumi_compare_results`).
  - Self-contained MCP Apps inline UI (`ui://takumi-loop/result.html`) with light/dark themes, accessibility, 380px narrow-viewport support, `ResizeObserver`, and plain-text / `structuredContent` CLI fallbacks.
- **Host-Independent Deterministic Engine (`core/`)**:
  - 4-state fail-closed verdict model (`PASS=0`, `FAIL=1`, `REVIEW=2`, `ERROR=3`), integrity guards against 0 executed / missing / duplicate / stale SHA / version mismatch / timeout / interruption.
  - 13 rules (`RULE_SET_VERSION = 1.3.0`) with recursive SHA-256 provenance and strict source separation (`statute` / `public_spec` / `recipient_condition` / `company_setting`), plus 22 interactive synthetic demo cases:
    - `INV-01` (`JP-INV-01-GEPS`, `JP-INV-01-GECS`, `JP-INV-01-PINT`)
    - `INV-02` (`JP-INV-02-ROUNDING`)
    - `INV-03` (`JP-INV-03-PINT-120` — JP PINT 1.1.3 / 1.2.0 parallel)
    - `JP-INV-04` (`JP-INV-04-TEMP-1PCT` — temporary 1% tax rate return rule)
    - `JP-ISSUER-01..07` (including confirmed `JP-ISSUER-03-FUTURE-EXPIRE` v1.1.0 & `JP-ISSUER-07-FUTURE-REG` v1.0.0)
- **Multi-Host Hooks & Cross-Host Subprocess Verification**:
  - `PreToolUse` / `PostToolUse` / `Stop` hooks supporting both official Antigravity native camelCase `toolCall` / `overwriteResult` / `Stop` contract (verified live on Antigravity CLI 1.5.9 Round-2, PR #7 / ADR-0006) and Claude Code mode (`TAKUMI_HOOK_HOST=claude` / `--host=claude`).
  - Symlink-preserved MCP & CLI regression suite (`tests/integration/cli-cross-host.test.ts`), `nodeLinker: hoisted` compatibility (`pnpm-workspace.yaml`).
- **Primary-Source Empirical Evidence (`mcp-houjin-bangou`)**:
  - NTA `2026-11-30` monthly `zenken` CSV anonymous counts (ADR-0003 / ADR-0005): confirmed 1,030 future-expiration rows and 309 future-registration rows (zero entity PII stored).
  - Upstream fixes merged: `mcp-houjin-bangou` PR #188 (`214c7e5`, real defect fix) and PR #189 (`9aec104`, Option C non-breaking future registration / expiration / cancellation notices).
- **Independent Evaluation, Mutation Testing & 3-OS CI**:
  - Separated `evaluator/` suite (28×3 = 84 comparisons, 6 fault tests, 0 repro diffs, 0 fault false-PASS) and structural effort baseline (`pnpm benchmark:effort`).
  - Domain mutation suite (`7/7 killed` + `1 equivalent`) and StrykerJS (`1,704` mutants, `59.86%`, `logicNoCov = 0`).
  - GitHub Actions 3-OS CI matrix (`ubuntu-latest`, `macos-latest`, `windows-latest`) with `dist/evaluator` exclusion check.
- **Release Packaging**:
  - Added Apache-2.0 `LICENSE`, `CHANGELOG.md`, and explicit `package.json` `"files"` allowlist excluding `evaluator/`, `.isolated/`, `tests/`, and `reports/`.

### Known Unverified / Deferred Items
- `overwriteResult` visual injection into `PostToolUse` tool output (supported on Antigravity CLI v1.5.22+ / App v2.38.0+; CLI 1.5.9 confirmed stdout `systemMessage`).
- Human working-time trial (`U4`: `T_B` / `T_C` in `docs/time-trial-protocol.md`).
- Native macOS `agy` GUI & non-Antigravity host GUI (Claude Code / Codex / Cursor) live connection tests (`U5`).
- External Marketplace publication & commercial features (deferred per Section 16; repository remains `PRIVATE`).
