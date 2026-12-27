# Google Antigravity Marketplace Submission Kit — Takumi Loop（匠）

**Prepared for**: `v0.6.2` (`RULE_SET_VERSION = 1.4.0` · 14 rules · 22 synthetic cases · 17 XML fixtures · 19 public citation URLs)  
**Status**: **Ready for Partner Intake Form Submission** (merge `v0.6.2` PR to `main`, tag `v0.6.2` Release, optionally publish `@sugukuru/takumi-loop` to npm, then submit the official form)

---

## 1. Readiness Matrix (Technical vs. Human Go-Live Decisions)

| Requirement | Status | Evidence |
|---|---|---|
| `plugin.json` & `.cursor-plugin/plugin.json` parity (`$schema`, `name`, `displayName`, `version`, bilingual `description`, `logo`, `homepage`, `repository`, `license`, 3 `suggestedPrompts`) | ✅ **PASS** | `agy plugin validate --strict .` (0 errors, 0 warnings) + `tests/unit/plugin-manifests.test.ts` |
| Zero-build single-file MCP server bundle (`bundle/server.mjs` + `bundle/ui/result.html`) | ✅ **PASS** | Verified in isolated temp dir with **zero `node_modules/` and zero `dist/`** across macOS / Ubuntu / Windows (`realpathSync` symlink-safe); **2-run SHA-256 reproducible build** enforced in 3-OS CI |
| Supply-chain integrity & zero-outbound-network contract | ✅ **PASS** | CycloneDX 1.5 SBOM (`scripts/generate-sbom.mjs --check`, 96 components) enforced in 3-OS CI; `tests/contract/enterprise-security.test.ts` verifies zero network/exec APIs and zero `evaluator/` references |
| Marketplace-safe workspace-scoped hooks (`scripts/hook-scope.mjs`) | ✅ **PASS** | Silent no-op in unrelated user projects; opt-in via `.takumi-loop.json` / `takumi.config.json` / `@sugukuru/takumi-loop` / `TAKUMI_HOOKS_SCOPE=all` |
| Direct user-input MCP tool (`takumi_verify_xml`) + inline MCP Apps UI | ✅ **PASS** | 5 read-only tools (`openWorldHint: false`, `llm_calls: 0`), `IBT-031` T-number (`JP-INV-05-T-NUMBER`) & optional Schematron conformance, XXE blocked (`ERROR`), CSP empty domains |
| 128×128 square SVG logo with transparent canvas & ~10% margin | ✅ **PASS** | `assets/logo.svg` (`viewBox="0 0 128 128"`, Hex-Seal icon) |
| `LICENSE` (Apache-2.0), `PRIVACY.md`, `SECURITY.md`, `CHANGELOG.md`, `docs/enterprise-security-faq.md`, bilingual `README.md` / `README.ja.md` | ✅ **PASS** | Shipped in `package.json` `"files"` allowlist (96 files, `.cursor-plugin/` included; `evaluator/` / `tests/` / `.isolated/` / `reports/` excluded) |
| 3-OS GitHub Actions CI + **17 files / 178 tests** + metamorphic QA (3,150 iterations) + StrykerJS 5 files (2,447+ mutants, 62.16% baseline, `logicNoCov = 0`) + OpenPeppol 9/9 + Schematron 18/18 + Source monitor **19/19 HTTP `200`** | ✅ **PASS** | `pnpm verify:all`, `verify-reproducible-bundle.mjs`, `generate-sbom.mjs --check`, `agy plugin validate --strict .`, `npm pack --dry-run` all PASS |
| **Human Decision 1**: Repository visibility (`PRIVATE` → `PUBLIC`) | ✅ **DONE (`PUBLIC`)** | Confirmed `PUBLIC` at `https://github.com/SUGUKURU-CO-LTD/takumi-loop` |
| **Human Decision 2**: Contact email & legal disclaimer | ✅ **DONE** | `info@sugu-kuru.co.jp` and EN/JA 4-point disclaimer & limitation of liability in `PRIVACY.md`, `SECURITY.md`, `README.md`, `README.ja.md`, `docs/enterprise-security-faq.md` |
| **Human Decision 3**: Prepend workspace-scope header to `rules/AGENTS.md` | ✅ **DONE** | Landed on `main` (`fdc5ee7`) |
| **Human Decision 4**: Submit Antigravity Marketplace Partner Intake Form | ⏳ **Ready to Submit** | Official form: `https://forms.gle/2EX5RFYPoJe1UgxR9` (source: `antigravity.google/docs/build-plugins`). Post-publish deep link: `antigravity://plugin/takumi-loop?marketplace=antigravity-plugins-partners` |

> **Honest Unverified Boundaries**: Human effort time trial (**`U4`**) remains **`UNVERIFIED`**, live GEPS/GECS transmission & official Saxon/XSLT full UN/ECE codelist checks are out of scope, macOS native `agy` GUI / Claude Code / Codex GUIs remain **`UNVERIFIED`**, and `PostToolUse` `overwriteResult` direct tool-output injection remains host-dependent **`UNVERIFIED`**.

---

## 2. Copy-Paste Partner Intake Form Copy

- **Plugin Name**: `takumi-loop`
- **Display Name**: `Takumi Loop（匠）`
- **Version**: `0.6.2`
- **License**: `Apache-2.0`
- **Repository URL**: `https://github.com/SUGUKURU-CO-LTD/takumi-loop`
- **Homepage URL**: `https://github.com/SUGUKURU-CO-LTD/takumi-loop#readme`
- **Author Website**: `https://sugu-kuru.co.jp`
- **Privacy Policy URL**: `https://github.com/SUGUKURU-CO-LTD/takumi-loop/blob/main/PRIVACY.md`
- **Security Policy URL**: `https://github.com/SUGUKURU-CO-LTD/takumi-loop/blob/main/SECURITY.md`
- **Publisher / Contact Email**: `SUGUKURU Co., Ltd.（スグクル株式会社） — info@sugu-kuru.co.jp`
- **Official Submission Form**: `https://forms.gle/2EX5RFYPoJe1UgxR9`
- **Short Tagline (EN)**: `Deterministic, zero-LLM verification for Japanese e-invoices (JP PINT 1.1.3/1.2.0, T-number Mod-9, Schematron, GEPS/GECS) and NTA tax-issuer boundaries.`
- **Full Description (EN)**:
  > Takumi Loop independently and deterministically verifies code outputs and raw JP PINT UBL 2.1 Invoice XML against Japanese public specifications (OpenPeppol JP PINT 1.1.3 / 1.2.0, Schematron `aligned-ibr-*` / `ibr-co-*`, `IBT-031` T-number syntax & corporate Mod-9 check with false-exclusion-safe `REVIEW` handling, GEPS, GECS, NTA tax rounding & qualified-invoice issuer boundaries) with zero LLM calls during scoring and full official citation provenance in an inline MCP Apps UI card (`ui://takumi-loop/result.html`). Runs 100% locally via a pre-built, reproducible, zero-dependency bundle (`bundle/server.mjs`) backed by CycloneDX 1.5 SBOM verification and workspace-scoped hooks that never interfere with unrelated repositories.
- **Permissions / Hooks / Network Disclosure**:
  - **Network**: None during verification (`openWorldHint: false`; inline UI CSP has empty `connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`; verified by `tests/contract/enterprise-security.test.ts`).
  - **Filesystem**: MCP tools take allowlisted demo IDs or raw XML strings only (no file paths, URLs, or commands; 1 MiB max; `<!DOCTYPE` / `<!ENTITY` rejected as `ERROR`).
  - **Hooks**: `PreToolUse` and `Stop` hooks are scoped strictly to the `takumi-loop` repo or opted-in projects (`.takumi-loop.json`, `takumi.config.json`, `@sugukuru/takumi-loop` dependency, or `TAKUMI_HOOKS_SCOPE=all`).
  - **Data / Privacy**: Zero telemetry, zero PII collection, in-memory XML parsing only (`PRIVACY.md`).
- **Disclaimer (EN/JA)**: Pre-submission technical field/structure verification only — not legal, tax, or accounting advice, and not a guarantee of transmission, acceptance, or exhaustive compliance with GEPS/GECS/NTA rules. Provided "AS IS" under Apache-2.0 without warranty or liability (`PRIVACY.md`). / 送信前の値・XML構造の決定論的検証のみを対象とし、税務・法務・会計助言および到達・受付・全仕様適合の保証は行いません（Apache-2.0・現状有姿提供・責任制限あり）。

---

## 3. 3-Minute Reviewer Walkthrough

1. Call `takumi_verify_case` with `{ "case_id": "inv01-gecs-with-geps-fail" }` → expect **`FAIL`** (inline card showing `GECS` vs `GEPS`, official MLIT manual citation, and unverified scope).
2. Call `takumi_compare_results` with `{ "baseline_case_id": "inv01-gecs-with-geps-fail", "candidate_case_id": "inv01-gecs-fixed-pass" }` → expect **`FAIL → PASS`**.
3. Call `takumi_verify_xml` with the minimal XML in `README.md` (`"For Marketplace Reviewers"`) under `buyer_designated_destination: "GECS"` (`FAIL`), `"GEPS"` (`PASS`), omitted (`REVIEW`), and with `<!DOCTYPE foo>` (`ERROR` / `XML_XXE_FORBIDDEN`).
4. Call `takumi_verify_xml` with a synthetic T-number (`<cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>T0999000000001</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>`) inside `<Invoice>...</Invoice>` under `buyer_designated_destination: "PRIVATE_COMPANY"`:
   - `issuer_entity_type` omitted → **`REVIEW`** (`JP-INV-05-T-NUMBER`, protects sole proprietors from false Mod-9 rejection)
   - `issuer_entity_type: "corporation"` → **`FAIL`** (`JP-INV-05-T-NUMBER`)
5. Call `takumi_list_rules` (14 rules) and `takumi_get_evidence` (`rule_id: "JP-INV-05-T-NUMBER"` or `"JP-INV-01-GECS"`) → inspect separated provenance (`statute` / `public_spec` / `recipient_condition` / `company_setting`) and SHA-256 hash.

---

## 4. `plugin.json` Manifest Compatibility & `rules/AGENTS.md` Scope

- `agy plugin validate --strict .` passes with **0 errors and 0 warnings**.
- `rules/AGENTS.md` already opens with an explicit bilingual scope header (`fdc5ee7`) clarifying that §1 & §3 apply only when invoking `takumi_*` MCP tools / Takumi Loop verification, and §2 & §4 apply only inside `takumi-loop` or explicitly opted-in workspaces.
- Extra metadata fields in `plugin.json` (`$schema`, `license`, `keywords`) are harmlessly ignored by the runtime loader and retained for schema tooling and Marketplace catalog readability.
