# Takumi Loop（匠）

**Antigravity Native Plugin / Host-Independent Deterministic Japan Business Logic Verification Engine**

Developed by **SUGUKURU Co., Ltd.**

Takumi Loop（匠）independently and deterministically verifies code outputs against Japanese statutory rules, public specifications (JP PINT, NTA), recipient-specific conditions (GEPS, GECS), and company settings — with zero LLM calls during scoring and full citation provenance.

## Quick Start

```bash
# Install dependencies
pnpm install

# Build, typecheck, lint, test
pnpm typecheck
pnpm lint
pnpm build
pnpm test

# Validate Antigravity plugin strictly
agy plugin validate --strict .

# Run CLI verification (exit codes: 0=PASS, 1=FAIL, 2=REVIEW, 3=ERROR)
pnpm cli verify --case inv01-gecs-with-geps-fail
pnpm cli compare --baseline inv01-gecs-with-geps-fail --candidate inv01-gecs-fixed-pass
node dist/core/cli.js verify --profile jp-invoice --input examples/jp-invoice/xml/geps-valid.xml --destination GEPS --expected-id 2026-00012345 --rounding round_half_up --format sarif
node dist/core/cli.js verify --profile jp-invoice --batch examples/jp-invoice/xml --destination GEPS --format sarif
node dist/core/cli.js init --host cursor --dry-run

# Run domain-specific mutation tests, StrykerJS, benchmarks, source freshness, and full gate
pnpm mutate:domain
pnpm mutate:stryker
pnpm benchmark
pnpm benchmark:effort
pnpm check:sources
pnpm verify:all
npm pack --dry-run
```

## Local Installation (Test Profile Only)

```bash
# Check existing plugins first (never overwrite existing plugins)
agy plugin list

# Install into an approved test profile
agy plugin install .

# Disable without deleting
agy plugin disable takumi-loop
```

## Components

- `plugin.json`, `mcp_config.json`, `hooks.json` — Antigravity native plugin manifest, stdio MCP config, and lifecycle hooks
- `core/` — Host-independent verification engine (`sarif.ts`, `status.ts`), frozen rule registry (SHA-256), Japanese adapters (`jp-invoice`, `jp-pint-xml` — 9/9 OpenPeppol official UBL 2.1 XML compatibility with 12 synthetic fixtures, `jp-issuer`), CLI (`--batch`, `--report` on `verify-all`, `--format text|json|sarif`), domain mutation runner (zero references to `evaluator/`)
- `server/` — Local stdio MCP Server (`@modelcontextprotocol/sdk` v1.32.3 + `@modelcontextprotocol/ext-apps` v1.7.5) with 5 read-only tools (`takumi_verify_case`, `takumi_verify_xml` for raw in-memory JP PINT UBL 2.1 XML verification, `takumi_list_rules`, `takumi_get_evidence`, `takumi_compare_results`) and self-contained inline MCP Apps UI (`ui://takumi-loop/result.html`)
- `skills/` — `/takumi-check`, `/jp-invoice`
- `agents/` — `builder.md` (implementation), `sentinel.md` (read-only independent review)
- `evaluator/` — Separated benchmark runner (`run-benchmark.ts`), standalone Method A / Method B evaluators, and 28-case unseen evaluation suite (`unseen/cases-v1.ts`; never imported by `core/`, `server/`, or `plugin.json`)
- Verified primary-source NTA `2026-11-30` `zenken` CSV evidence (ADR-0003 / ADR-0005): `1,030` `latest='1'` rows with `expireDate > 2026-11-30` and `309` rows with `registrationDate > 2026-11-30` across `j_all_20261130.csv` (`7,975` rows) and `h_all_20261130_001.csv` (`496,431` rows), zero entity PII stored. Upstream fixes merged in `mcp-houjin-bangou` [PR #188](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/188) (`214c7e5`) and [PR #189](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/pull/189) (`9aec104`, Option C non-breaking notices), both 4/4 CI `SUCCESS`.
- **Marketplace-safe workspace-scoped hooks**: Blocking `PreToolUse` guards and `Stop` advisories only activate in `takumi-loop` itself or opted-in projects (`.takumi-loop.json`, `takumi.config.json`, `@sugukuru/takumi-loop` dependency, or `TAKUMI_HOOKS_SCOPE=all`). Unrelated repositories remain unaffected (silent no-op; `PostToolUse` skips generic syntax checks and only emits read-only invoice/issuer rule advisories for matching filenames).
- 3-OS GitHub Actions CI matrix (`macos-latest`, `ubuntu-latest`, `windows-latest`) green; Windows `agy plugin disable` → `enable` → `validate --strict` verified; live Antigravity CLI 1.5.9 native Hooks (`PreToolUse` deny, `PostToolUse` 6-rule advisory, `Stop` single-shot) verified (PR #7 / [ADR-0006](./docs/adr/0006-antigravity-native-hooks-payload-contract.md)); `RULE_SET_VERSION = 1.3.0` (13 rules / 22 synthetic demo cases: `inv01-*`, `inv02-*`, `inv03-*`, `inv04-*`, `issuer-*`).

## Documentation

- Overview Guide (`v0.4.0`, Japanese): [docs/overview.md](./docs/overview.md)
- Changelog: [CHANGELOG.md](./CHANGELOG.md)
- Japanese README: [README.ja.md](./README.ja.md)
- Discovery & Official Docs Audit: [docs/discovery.md](./docs/discovery.md)
- Architecture: [docs/architecture.md](./docs/architecture.md)
- Threat Model: [docs/threat-model.md](./docs/threat-model.md)
- Benchmark Results: [docs/benchmark.md](./docs/benchmark.md)
- Verification Log: [docs/verification-log.md](./docs/verification-log.md)
- Multi-Host & CI Guide: [docs/multi-host-integration.md](./docs/multi-host-integration.md)
- Roadmap: [docs/roadmap.md](./docs/roadmap.md)
- ADRs: [docs/adr/](./docs/adr/)

## License

[Apache-2.0](./LICENSE)
