# Google Antigravity Marketplace Submission Kit — Takumi Loop（匠）

**Prepared for**: `v0.5.0` (`RULE_SET_VERSION = 1.3.0`)  
**Status**: **Technically Ready** (human go-live decisions listed below remain intentionally pending)

---

## 1. Readiness Matrix (Technical vs. Human Go-Live Decisions)

| Requirement | Status | Evidence |
|---|---|---|
| `plugin.json` schema (`$schema`, `name`, `displayName`, `version`, bilingual `description`, `logo`, `homepage`, `repository`, `license`, 3 `suggestedPrompts`) | ✅ **PASS** | `agy plugin validate --strict .` (0 errors, 0 warnings) |
| Zero-build single-file MCP server bundle (`bundle/server.mjs` + `bundle/ui/result.html`) | ✅ **PASS** | Verified in isolated temp dir with **zero `node_modules/` and zero `dist/`** across macOS / Ubuntu / Windows (`realpathSync` symlink-safe) |
| Marketplace-safe workspace-scoped hooks (`scripts/hook-scope.mjs`) | ✅ **PASS** | Silent no-op in unrelated user projects; opt-in via `.takumi-loop.json` / `takumi.config.json` / `@sugukuru/takumi-loop` / `TAKUMI_HOOKS_SCOPE=all` |
| Direct user-input MCP tool (`takumi_verify_xml`) + inline MCP Apps UI | ✅ **PASS** | 5 read-only tools (`openWorldHint: false`, `llm_calls: 0`), XXE blocked (`ERROR`), CSP empty domains |
| 128×128 square SVG logo with transparent canvas & ~10% margin | ✅ **PASS** | `assets/logo.svg` (`viewBox="0 0 128 128"`) |
| `LICENSE` (Apache-2.0), `PRIVACY.md`, `SECURITY.md`, `CHANGELOG.md`, bilingual `README.md` / `README.ja.md` | ✅ **PASS** | Included in `package.json` `"files"` allowlist |
| 3-OS GitHub Actions CI + 12 files / 110 tests + StrykerJS 5 files (`logicNoCov = 0`) + OpenPeppol 9/9 + Source monitor 17/17 | ✅ **PASS** | All green, zero secrets, `evaluator/` excluded from `dist/` and `bundle/` |
| **Human Decision 1**: Repository visibility (`PRIVATE` → `PUBLIC` or dedicated public release mirror) | ⏳ **Pending** | Currently `PRIVATE` per initial governance rule |
| **Human Decision 2**: Contact email & legal disclaimer review | ⏳ **Pending** | Review `PRIVACY.md` & `SECURITY.md` before external filing |
| **Human Decision 3**: Submit Antigravity Marketplace Partner Intake Form | ⏳ **Pending** | Never submitted automatically by an AI agent |

---

## 2. Copy-Paste Partner Intake Form Copy

- **Plugin Name**: `takumi-loop`
- **Display Name**: `Takumi Loop（匠）`
- **Version**: `0.5.0`
- **License**: `Apache-2.0`
- **Short Tagline (EN)**: `Deterministic, zero-LLM verification for Japanese e-invoices (JP PINT / GEPS / GECS) and NTA tax-issuer boundaries.`
- **Full Description (EN)**:
  > Takumi Loop independently and deterministically verifies code outputs and raw JP PINT UBL 2.1 Invoice XML against Japanese public specifications (OpenPeppol JP PINT 1.1.3 / 1.2.0, GEPS, GECS, NTA tax rounding & qualified-invoice issuer registries) with zero LLM calls during scoring and full official citation provenance in an inline MCP Apps UI card (`ui://takumi-loop/result.html`). Runs 100% locally via a pre-built zero-dependency bundle (`bundle/server.mjs`) with workspace-scoped hooks that never interfere with unrelated repositories.
- **Permissions / Hooks / Network Disclosure**:
  - **Network**: None during verification (`openWorldHint: false`; inline UI CSP has empty `connectDomains`, `resourceDomains`, `frameDomains`).
  - **Filesystem**: MCP tools take allowlisted demo IDs or raw XML strings only (no file paths, URLs, or commands).
  - **Hooks**: `PreToolUse` and `Stop` hooks are scoped strictly to the `takumi-loop` repo or opted-in projects (`.takumi-loop.json`, `takumi.config.json`, `@sugukuru/takumi-loop` dependency, or `TAKUMI_HOOKS_SCOPE=all`).
  - **Data / Privacy**: Zero telemetry, zero PII collection, in-memory XML parsing only (`PRIVACY.md`).
- **Disclaimer**: Pre-submission field/structure verification only — not legal/tax advice and not a guarantee of transmission or acceptance by GEPS/GECS/NTA.

---

## 3. 3-Minute Reviewer Walkthrough

1. Call `takumi_verify_case` with `{ "case_id": "inv01-gecs-with-geps-fail" }` → expect **`FAIL`** (inline card showing `GECS` vs `GEPS`, official MLIT manual citation, and unverified scope).
2. Call `takumi_compare_results` with `{ "baseline_case_id": "inv01-gecs-with-geps-fail", "candidate_case_id": "inv01-gecs-fixed-pass" }` → expect **`FAIL → PASS`**.
3. Call `takumi_verify_xml` with the minimal XML in `README.md` (`"For Marketplace Reviewers"`) under `buyer_designated_destination: "GECS"` (`FAIL`), `"GEPS"` (`PASS`), omitted (`REVIEW`), and with `<!DOCTYPE foo>` (`ERROR` / `XML_XXE_FORBIDDEN`).
4. Call `takumi_list_rules` and `takumi_get_evidence` (`rule_id: "JP-INV-01-GECS"`) → inspect separated provenance (`statute` / `public_spec` / `recipient_condition` / `company_setting`) and SHA-256 hash.
