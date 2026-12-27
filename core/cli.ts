#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  AllowedCaseIdSchema,
  AllowedRuleIdSchema,
  type AllowedCaseId,
  ALLOWED_CASE_IDS,
} from './schemas/index.js';
import { listRules, getRuleById } from './rules/index.js';
import {
  runSyntheticVerification,
  compareTwoCases,
  formatReportAsText,
  formatVerificationReportAsSarif,
  formatXmlReportAsSarif,
  formatBatchXmlReportAsSarif,
  formatIssuerReportAsSarif,
  formatSchematronReportAsSarif,
  type IssuerVerificationReport,
  type JpPintXmlBatchReport,
} from './engine/index.js';
import { RULE_SET_VERSION } from './rules/index.js';
import { TAKUMI_VERSION } from './version.js';
import type { JpPintSpecVersion, ProcurementDestination } from './adapters/jp-invoice.js';
import {
  verifyJpPintInvoiceXml,
  verifyJpPintSchematronConformance,
  type JpPintXmlVerificationReport,
  type SchematronConformanceReport,
} from './adapters/jp-pint-xml.js';
import type { IssuerEntityType } from './adapters/jp-t-number.js';
import {
  evaluateIssuerBoundary,
  evaluateIssuerReregistration,
  evaluateFutureExpiration,
  evaluateFutureRegistration,
  evaluateNotFoundVsUnavailable,
  evaluateCrossToolConsistency,
  evaluatePrivacyGate,
  type IssuerHistoryInput,
} from './adapters/jp-issuer.js';
import { countResults, resolveOverallStatus } from './engine/status.js';

function getArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function printUsage(): void {
  console.log(`Takumi Loop（匠）v${TAKUMI_VERSION} 決定論的検証CLI

使い方:
  takumi --version | -v | version
  takumi verify --case <case_id> [--compare <case_id>] [--format text|json|sarif]
  takumi verify --profile jp-invoice --input <invoice.xml> [--destination GEPS|GECS|PRIVATE_COMPANY|UNSPECIFIED] [--spec 1.1.3|1.2.0] [--rounding round_half_up|floor|ceil|unspecified] [--expected-id <ref>] [--issuer-type corporation|individual_or_association|unspecified] [--check-t-number|--no-check-t-number] [--schematron] [--report <report.json>] [--format text|json|sarif]
  takumi verify --profile jp-invoice --batch <xml_dir> [--destination GEPS|GECS|PRIVATE_COMPANY|UNSPECIFIED] [--spec 1.1.3|1.2.0] [--rounding round_half_up|floor|ceil|unspecified] [--expected-id <ref>] [--issuer-type corporation|individual_or_association|unspecified] [--check-t-number|--no-check-t-number] [--schematron] [--report <report.json>] [--format text|json|sarif]
  takumi verify --profile jp-pint-schematron --input <invoice.xml> [--spec 1.1.3|1.2.0] [--report <report.json>] [--format text|json|sarif]
  takumi verify --profile jp-issuer --input <observed.ndjson> [--report <report.json>] [--format text|json|sarif]
  takumi verify-all [--report <report.json>] [--format text|json|sarif]
  takumi list-rules [--profile all|jp-invoice|jp-issuer] [--format text|json]
  takumi get-evidence --rule <rule_id> [--format text|json]
  takumi compare --baseline <case_id> --candidate <case_id> [--format text|json|sarif]
  takumi init --host cursor|claude|github-actions [--out <path>] [--dry-run]

終了コード:
  0 = PASS
  1 = FAIL
  2 = REVIEW
  3 = ERROR`);
}

const IssuerPeriodSchema = z.object({
  registration_date: z.string().min(1),
  cancellation_date: z.string().nullable(),
  expiration_date: z.string().nullable(),
});

const IssuerHistoryInputSchema = z.object({
  registration_number: z.string().min(1),
  reference_date: z.string().optional(),
  data_as_of: z.string().min(1),
  nta_zenken_future_date_confirmed: z.boolean(),
  future_registration_policy: z.enum(['undecided', 'strict_as_of', 'warn_compatible']).optional(),
  source_rows: z.array(
    z.object({
      sequence_number: z.number(),
      process: z.string(),
      kind: z.string(),
      registration_date: z.string().nullable(),
      update_date: z.string().nullable().optional(),
      cancel_date: z.string().nullable(),
      expire_date: z.string().nullable(),
      latest: z.enum(['0', '1']),
    }),
  ),
  expect_data_unavailable: z.boolean().optional(),
  expect_invalid_input: z.boolean().optional(),
  observed_lookup: z.object({
    kind: z.enum(['ok', 'error']),
    error_code: z.enum(['INVALID_INPUT', 'DATA_UNAVAILABLE', 'INTERNAL_ERROR']).optional(),
    error_message: z.string().optional(),
    registration_number: z.string().optional(),
    status: z.enum(['registered', 'cancelled', 'expired', 'not_found']).optional(),
    business_type: z.enum(['corporation', 'individual', 'other', 'unknown']).optional(),
    country: z.enum(['domestic', 'specified_foreign', 'other_foreign']).nullable().optional(),
    registration_date: z.string().nullable().optional(),
    cancellation_date: z.string().nullable().optional(),
    expiration_date: z.string().nullable().optional(),
    periods: z.array(IssuerPeriodSchema).optional(),
    corporate_name: z.string().nullable().optional(),
    location: z.string().nullable().optional(),
    was_registered_on_reference_date: z.boolean().nullable().optional(),
    data_as_of: z.string().optional(),
    summary_text: z.string().optional(),
    warnings: z.array(z.string()).optional(),
  }),
  observed_verify_counterparty: z
    .object({
      lookup_source: z.enum([
        'explicit',
        'derived_from_corporate_number',
        'unavailable_in_web_api',
        'not_performed',
      ]),
      status: z.enum(['registered', 'cancelled', 'expired', 'not_found', 'unavailable']),
      was_registered_on_reference_date: z.boolean().nullable(),
      periods: z.array(IssuerPeriodSchema),
      corporate_name: z.string().nullable(),
      location: z.string().nullable(),
      country: z.enum(['domestic', 'specified_foreign', 'other_foreign']).nullable(),
      overall_status: z
        .enum(['verified', 'attention_required', 'discrepancy_detected', 'ambiguous', 'not_found'])
        .optional(),
      data_as_of: z.string().nullable().optional(),
      reference_date_after_data_as_of: z.boolean().optional(),
    })
    .optional(),
});

const DestinationSchema = z.enum(['GEPS', 'GECS', 'PRIVATE_COMPANY', 'UNSPECIFIED']);
const SpecVersionSchema = z.enum(['1.1.3', '1.2.0']);
const RoundingModeSchema = z.enum(['round_half_up', 'floor', 'ceil', 'unspecified']);
const IssuerEntityTypeSchema = z.enum(['corporation', 'individual_or_association', 'unspecified']);

function formatSchematronReportAsText(report: SchematronConformanceReport): string {
  const lines: string[] = [
    `Verification Status: ${report.overall_status} (exit=${report.exit_code})`,
    `Profile: ${report.profile} | Spec: ${report.spec_version} | Checked: ${report.checked_rule_count} | Violations: ${report.violation_count}`,
    `Input SHA-256: ${report.input_sha256}`,
  ];
  if (report.error_code) {
    lines.push(`Error: [${report.error_code}] ${report.error_message ?? ''}`);
    return lines.join('\n');
  }
  for (const v of report.violations) {
    const loc = v.location ? ` [行 ${v.location.startLine}, 列 ${v.location.startColumn}]` : '';
    lines.push(`- [FAIL] ${v.rule_id}${loc}: ${v.message}`);
  }
  lines.push('未検証の範囲: 公式 Saxon/XSLT による完全な Schematron / 全コードリスト照合、実送信・受付結果、適法性・税務判断は対象外です。');
  return lines.join('\n');
}

function formatXmlReportAsText(report: JpPintXmlVerificationReport): string {
  const lines: string[] = [
    `Verification Status: ${report.overall_status} (exit=${report.exit_code})`,
    `Profile: ${report.profile} | Format: ${report.input_format} | Rules: v${report.rule_set_version}`,
  ];
  if (report.error_code) {
    lines.push(`Error: [${report.error_code}] ${report.error_message ?? ''}`);
    return lines.join('\n');
  }
  if (report.parsed_summary) {
    const p = report.parsed_summary;
    const extras: string[] = [];
    if (p.recognized_pint_jp_profile && p.detected_spec_version === 'unknown') {
      extras.push('Profile: JP PINT');
    }
    if (p.document_currency_code !== null) {
      extras.push(`Currency: ${p.document_currency_code}`);
    }
    if (p.document_allowance_charges.length > 0) {
      extras.push(`AllowanceCharges: ${p.document_allowance_charges.length}`);
    }
    lines.push(
      `XML Spec: ${p.detected_spec_version} | IBT-010: ${p.ibt_010_buyer_reference ?? '(なし)'} (count=${p.ibt_010_count}) | IBT-011: ${p.ibt_011_project_reference ?? '(なし)'} (count=${p.ibt_011_count})${extras.length > 0 ? ` | ${extras.join(' | ')}` : ''}`,
    );
  }
  lines.push(
    `Counts: PASS=${report.counts.pass} FAIL=${report.counts.fail} REVIEW=${report.counts.review} ERROR=${report.counts.error} N/A=${report.counts.not_applicable}`,
  );
  for (const r of report.results) {
    lines.push(`- [${r.status}] ${r.rule_id}: ${r.reason}`);
    for (const d of r.diffs) {
      lines.push(`    ${d.field}: expected=${d.expected} actual=${d.actual}`);
    }
    lines.push(`    根拠: ${r.citation.source_reference} (${r.citation.source_url})`);
  }
  lines.push('未検証の範囲: 実際のGEPS/GECS配送・受付結果、適法性・税務判断は対象外です。');
  return lines.join('\n');
}

function formatBatchXmlReportAsText(batch: JpPintXmlBatchReport): string {
  const lines: string[] = [
    `Batch Verification Status: ${batch.overall_status} (exit=${batch.exit_code})`,
    `Profile: ${batch.profile} | Files: ${batch.file_count} | Rules: v${batch.rule_set_version}`,
    `Counts: PASS=${batch.counts.pass} FAIL=${batch.counts.fail} REVIEW=${batch.counts.review} ERROR=${batch.counts.error} N/A=${batch.counts.not_applicable}`,
  ];
  for (const entry of batch.files) {
    lines.push(`- [${entry.report.overall_status}] ${entry.file} (exit=${entry.report.exit_code})`);
    if (entry.report.error_code) {
      lines.push(`    Error: [${entry.report.error_code}] ${entry.report.error_message ?? ''}`);
    }
    for (const r of entry.report.results) {
      if (r.status === 'PASS' || r.status === 'NOT_APPLICABLE') continue;
      lines.push(`    [${r.status}] ${r.rule_id}: ${r.reason}`);
    }
  }
  lines.push('未検証の範囲: 実際のGEPS/GECS配送・受付結果、適法性・税務判断は対象外です。');
  return lines.join('\n');
}

function formatIssuerReportAsText(report: IssuerVerificationReport): string {
  const lines: string[] = [
    `Verification Status: ${report.overall_status} (exit=${report.exit_code})`,
    `Profile: ${report.profile} | Rules: v${RULE_SET_VERSION}`,
    `Counts: PASS=${report.counts.pass} FAIL=${report.counts.fail} REVIEW=${report.counts.review} ERROR=${report.counts.error} N/A=${report.counts.not_applicable}`,
  ];
  for (const r of report.results) {
    if (r.status === 'PASS' || r.status === 'NOT_APPLICABLE') continue;
    lines.push(`- [${r.status}] ${r.registration_number} ${r.rule_id}: ${r.reason}`);
    for (const d of r.diffs) {
      lines.push(`    ${d.field}: expected=${d.expected ?? '(null)'} actual=${d.actual ?? '(null)'}`);
    }
    lines.push(`    根拠: ${r.citation.source_reference} (${r.citation.source_url})`);
  }
  lines.push('未検証の範囲: 実際のGEPS/GECS配送・受付結果、適法性・税務判断は対象外です。');
  return lines.join('\n');
}

function buildInitSnippet(host: 'cursor' | 'claude' | 'github-actions'): string {
  const thisDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(thisDir, '..', '..');
  const serverEntry = resolve(repoRoot, 'dist', 'server', 'index.js');
  const hooksDir = resolve(repoRoot, 'scripts');

  if (host === 'cursor') {
    return (
      JSON.stringify(
        {
          mcpServers: {
            'takumi-loop': {
              command: 'node',
              args: [serverEntry],
            },
          },
        },
        null,
        2,
      ) + '\n'
    );
  }

  if (host === 'claude') {
    return (
      JSON.stringify(
        {
          mcpServers: {
            'takumi-loop': {
              command: 'node',
              args: [serverEntry],
            },
          },
          hooks: {
            PreToolUse: [
              {
                matcher: '*',
                hooks: [
                  {
                    type: 'command',
                    command: `node "${resolve(hooksDir, 'pre-tool-guard.mjs')}" --host=claude`,
                    timeout: 10,
                  },
                ],
              },
            ],
            PostToolUse: [
              {
                matcher: '*',
                hooks: [
                  {
                    type: 'command',
                    command: `node "${resolve(hooksDir, 'post-edit-check.mjs')}" --host=claude`,
                    timeout: 10,
                  },
                ],
              },
            ],
            Stop: [
              {
                hooks: [
                  {
                    type: 'command',
                    command: `node "${resolve(hooksDir, 'stop-gate.mjs')}" --host=claude`,
                    timeout: 10,
                  },
                ],
              },
            ],
          },
        },
        null,
        2,
      ) + '\n'
    );
  }

  return `name: Takumi Loop Verification (Advisory)

on:
  pull_request:

permissions:
  contents: read

jobs:
  takumi-verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Run Takumi Loop (advisory mode — does not block merge)
        id: takumi
        uses: SUGUKURU-CO-LTD/takumi-loop/.github/actions/takumi-verify@v0.6.2
        with:
          profile: jp-invoice
          input: examples/jp-invoice/xml/geps-valid.xml
          destination: GEPS
          expected-id: "2026-00012345"
          rounding: round_half_up
          sarif: "true"
          mode: advisory
      # Optional: upload SARIF to GitHub Code Scanning
      # - name: Upload Takumi SARIF
      #   if: always() && steps.takumi.outputs.sarif-path != ''
      #   uses: github/codeql-action/upload-sarif@v3
      #   with:
      #     sarif_file: \${{ steps.takumi.outputs.sarif-path }}
`;
}

function main(): void {
  const args = process.argv.slice(2);
  const cmd = args[0];
  const formatRaw = getArg(args, '--format');
  if (formatRaw !== undefined && formatRaw !== 'text' && formatRaw !== 'json' && formatRaw !== 'sarif') {
    console.error(`Invalid --format: ${formatRaw} (allowed: text, json, sarif)`);
    process.exit(3);
  }
  const format: 'text' | 'json' | 'sarif' =
    formatRaw === 'json' ? 'json' : formatRaw === 'sarif' ? 'sarif' : 'text';

  if (!cmd || cmd === '--help' || cmd === '-h') {
    printUsage();
    process.exit(0);
  }

  if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    console.log(TAKUMI_VERSION);
    process.exit(0);
  }

  if (cmd === 'list-rules') {
    const profileRaw = getArg(args, '--profile') ?? 'all';
    if (profileRaw !== 'all' && profileRaw !== 'jp-invoice' && profileRaw !== 'jp-issuer') {
      console.error(`Invalid profile: ${profileRaw}`);
      process.exit(3);
    }
    const rules = listRules(profileRaw);
    if (format === 'json') {
      console.log(JSON.stringify(rules, null, 2));
    } else {
      for (const r of rules) {
        console.log(`${r.rule_id} v${r.version} [${r.source_type}] (${r.approved_status}) — ${r.title}`);
        console.log(`  根拠: ${r.source_reference} (${r.source_url})`);
      }
    }
    process.exit(0);
  }

  if (cmd === 'get-evidence') {
    const ruleRaw = getArg(args, '--rule');
    const parsed = AllowedRuleIdSchema.safeParse(ruleRaw);
    if (!parsed.success) {
      console.error(`Invalid or missing --rule: ${ruleRaw ?? '(none)'}`);
      process.exit(3);
    }
    const rule = getRuleById(parsed.data);
    if (!rule) {
      console.error(`Rule not found: ${parsed.data}`);
      process.exit(3);
    }
    if (format === 'json') {
      console.log(JSON.stringify(rule, null, 2));
    } else {
      console.log(`${rule.rule_id} v${rule.version}: ${rule.title}`);
      console.log(`種別: ${rule.source_type} | 承認状態: ${rule.approved_status} | SHA-256: ${rule.sha256}`);
      for (const ev of rule.evidence) {
        console.log(`  [${ev.id}] ${ev.title} — ${ev.source_reference}`);
        console.log(`    URL: ${ev.source_url}`);
        console.log(`    要約: ${ev.excerpt_summary}`);
      }
    }
    process.exit(0);
  }

  if (cmd === 'verify') {
    const batchDir = getArg(args, '--batch');
    const inputPath = getArg(args, '--input');
    const profile = getArg(args, '--profile');
    if (batchDir && profile === 'jp-invoice') {
      const reportPath = getArg(args, '--report');
      const destRaw = getArg(args, '--destination') ?? 'UNSPECIFIED';
      const parsedDest = DestinationSchema.safeParse(destRaw);
      if (!parsedDest.success) {
        console.error(
          JSON.stringify({
            profile: 'jp-invoice',
            overall_status: 'ERROR',
            exit_code: 3,
            error: `Invalid --destination: ${destRaw} (allowed: GEPS, GECS, PRIVATE_COMPANY, UNSPECIFIED)`,
          }),
        );
        process.exit(3);
      }
      const specRaw = getArg(args, '--spec');
      let specVersion: JpPintSpecVersion | undefined;
      if (specRaw !== undefined) {
        const parsedSpec = SpecVersionSchema.safeParse(specRaw);
        if (!parsedSpec.success) {
          console.error(
            JSON.stringify({
              profile: 'jp-invoice',
              overall_status: 'ERROR',
              exit_code: 3,
              error: `Invalid --spec: ${specRaw} (allowed: 1.1.3, 1.2.0)`,
            }),
          );
          process.exit(3);
        }
        specVersion = parsedSpec.data;
      }
      const roundingRaw = getArg(args, '--rounding');
      let roundingMode: 'round_half_up' | 'floor' | 'ceil' | 'unspecified' | undefined;
      if (roundingRaw !== undefined) {
        const parsedRounding = RoundingModeSchema.safeParse(roundingRaw);
        if (!parsedRounding.success) {
          console.error(
            JSON.stringify({
              profile: 'jp-invoice',
              overall_status: 'ERROR',
              exit_code: 3,
              error: `Invalid --rounding: ${roundingRaw} (allowed: round_half_up, floor, ceil, unspecified)`,
            }),
          );
          process.exit(3);
        }
        roundingMode = parsedRounding.data;
      }
      const resolvedDir = resolve(batchDir);
      let xmlFiles: string[];
      try {
        if (!statSync(resolvedDir).isDirectory()) {
          throw new Error('Path is not a directory');
        }
        xmlFiles = readdirSync(resolvedDir)
          .filter((name) => name.toLowerCase().endsWith('.xml'))
          .sort((a, b) => a.localeCompare(b))
          .map((name) => join(resolvedDir, name));
      } catch (err) {
        console.error(
          JSON.stringify({
            profile: 'jp-invoice',
            overall_status: 'ERROR',
            exit_code: 3,
            error: `Failed to scan --batch directory: ${err instanceof Error ? err.message : String(err)}`,
          }),
        );
        process.exit(3);
      }
      if (xmlFiles.length === 0) {
        console.error(
          JSON.stringify({
            profile: 'jp-invoice',
            overall_status: 'ERROR',
            exit_code: 3,
            error: `No .xml files found in --batch directory: ${resolvedDir}`,
          }),
        );
        process.exit(3);
      }
      const issuerTypeRaw = getArg(args, '--issuer-type');
      let issuerEntityType: IssuerEntityType | undefined;
      if (issuerTypeRaw !== undefined) {
        const parsedIssuerType = IssuerEntityTypeSchema.safeParse(issuerTypeRaw);
        if (!parsedIssuerType.success) {
          console.error(
            JSON.stringify({
              profile: 'jp-invoice',
              overall_status: 'ERROR',
              exit_code: 3,
              error: `Invalid --issuer-type: ${issuerTypeRaw} (allowed: corporation, individual_or_association, unspecified)`,
            }),
          );
          process.exit(3);
        }
        issuerEntityType = parsedIssuerType.data;
      }
      const checkTNumber = args.includes('--no-check-t-number')
        ? false
        : args.includes('--check-t-number')
          ? true
          : undefined;
      const runSchematron = args.includes('--schematron');
      const expectedId = getArg(args, '--expected-id') ?? null;
      const entries = xmlFiles.map((filePath) => {
        const xmlRaw = readFileSync(filePath, 'utf8');
        const report = verifyJpPintInvoiceXml(xmlRaw, {
          buyer_designated_destination: parsedDest.data as ProcurementDestination,
          expected_id: expectedId,
          ...(specVersion !== undefined ? { spec_version: specVersion } : {}),
          ...(roundingMode !== undefined ? { rounding_mode: roundingMode } : {}),
          ...(issuerEntityType !== undefined ? { issuer_entity_type: issuerEntityType } : {}),
          ...(checkTNumber !== undefined ? { check_t_number: checkTNumber } : {}),
          ...(runSchematron ? { schematron: true } : {}),
        });
        return {
          file: relative(process.cwd(), filePath).replace(/\\/g, '/'),
          report,
        };
      });
      const counts = countResults(entries.map((e) => e.report.overall_status));
      const { status, exitCode } = resolveOverallStatus(counts, {
        planned_count: entries.length,
        executed_count: entries.length,
        missing_result_ids: [],
        duplicate_result_ids: [],
        stale_commit_detected: false,
        rule_version_mismatch: false,
        timed_out: false,
        interrupted: false,
        applicability_undetermined: counts.review > 0,
      });
      const batchReport: JpPintXmlBatchReport = {
        profile: 'jp-invoice',
        input_format: 'jp_pint_ubl_xml_batch',
        batch_dir: batchDir.replace(/\\/g, '/'),
        rule_set_version: RULE_SET_VERSION,
        file_count: entries.length,
        overall_status: status,
        exit_code: exitCode,
        counts,
        files: entries,
        llm_calls: 0,
      };
      if (reportPath) {
        mkdirSync(dirname(resolve(reportPath)), { recursive: true });
        writeFileSync(reportPath, JSON.stringify(batchReport, null, 2), 'utf8');
      }
      console.log(
        format === 'json'
          ? JSON.stringify(batchReport, null, 2)
          : format === 'sarif'
            ? JSON.stringify(formatBatchXmlReportAsSarif(batchReport), null, 2)
            : formatBatchXmlReportAsText(batchReport),
      );
      process.exit(batchReport.exit_code);
    }

    if (inputPath && profile === 'jp-invoice') {
      const reportPath = getArg(args, '--report');
      const destRaw = getArg(args, '--destination') ?? 'UNSPECIFIED';
      const parsedDest = DestinationSchema.safeParse(destRaw);
      if (!parsedDest.success) {
        console.error(
          JSON.stringify({
            profile: 'jp-invoice',
            overall_status: 'ERROR',
            exit_code: 3,
            error: `Invalid --destination: ${destRaw} (allowed: GEPS, GECS, PRIVATE_COMPANY, UNSPECIFIED)`,
          }),
        );
        process.exit(3);
      }
      const specRaw = getArg(args, '--spec');
      let specVersion: JpPintSpecVersion | undefined;
      if (specRaw !== undefined) {
        const parsedSpec = SpecVersionSchema.safeParse(specRaw);
        if (!parsedSpec.success) {
          console.error(
            JSON.stringify({
              profile: 'jp-invoice',
              overall_status: 'ERROR',
              exit_code: 3,
              error: `Invalid --spec: ${specRaw} (allowed: 1.1.3, 1.2.0)`,
            }),
          );
          process.exit(3);
        }
        specVersion = parsedSpec.data;
      }
      const roundingRaw = getArg(args, '--rounding');
      let roundingMode: 'round_half_up' | 'floor' | 'ceil' | 'unspecified' | undefined;
      if (roundingRaw !== undefined) {
        const parsedRounding = RoundingModeSchema.safeParse(roundingRaw);
        if (!parsedRounding.success) {
          console.error(
            JSON.stringify({
              profile: 'jp-invoice',
              overall_status: 'ERROR',
              exit_code: 3,
              error: `Invalid --rounding: ${roundingRaw} (allowed: round_half_up, floor, ceil, unspecified)`,
            }),
          );
          process.exit(3);
        }
        roundingMode = parsedRounding.data;
      }
      let xmlRaw: string;
      try {
        xmlRaw = readFileSync(inputPath, 'utf8');
      } catch (err) {
        console.error(
          JSON.stringify({
            profile: 'jp-invoice',
            overall_status: 'ERROR',
            exit_code: 3,
            error: `Failed to read input XML file: ${err instanceof Error ? err.message : String(err)}`,
          }),
        );
        process.exit(3);
      }
      const issuerTypeRaw = getArg(args, '--issuer-type');
      let issuerEntityType: IssuerEntityType | undefined;
      if (issuerTypeRaw !== undefined) {
        const parsedIssuerType = IssuerEntityTypeSchema.safeParse(issuerTypeRaw);
        if (!parsedIssuerType.success) {
          console.error(
            JSON.stringify({
              profile: 'jp-invoice',
              overall_status: 'ERROR',
              exit_code: 3,
              error: `Invalid --issuer-type: ${issuerTypeRaw} (allowed: corporation, individual_or_association, unspecified)`,
            }),
          );
          process.exit(3);
        }
        issuerEntityType = parsedIssuerType.data;
      }
      const checkTNumber = args.includes('--no-check-t-number')
        ? false
        : args.includes('--check-t-number')
          ? true
          : undefined;
      const runSchematron = args.includes('--schematron');
      const expectedId = getArg(args, '--expected-id') ?? null;
      const report = verifyJpPintInvoiceXml(xmlRaw, {
        buyer_designated_destination: parsedDest.data as ProcurementDestination,
        expected_id: expectedId,
        ...(specVersion !== undefined ? { spec_version: specVersion } : {}),
        ...(roundingMode !== undefined ? { rounding_mode: roundingMode } : {}),
        ...(issuerEntityType !== undefined ? { issuer_entity_type: issuerEntityType } : {}),
        ...(checkTNumber !== undefined ? { check_t_number: checkTNumber } : {}),
        ...(runSchematron ? { schematron: true } : {}),
      });
      if (reportPath) {
        mkdirSync(dirname(resolve(reportPath)), { recursive: true });
        writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
      }
      console.log(
        format === 'json'
          ? JSON.stringify(report, null, 2)
          : format === 'sarif'
            ? JSON.stringify(formatXmlReportAsSarif(report, inputPath), null, 2)
            : formatXmlReportAsText(report),
      );
      process.exit(report.exit_code);
    }

    if (inputPath && profile === 'jp-pint-schematron') {
      const reportPath = getArg(args, '--report');
      const specRaw = getArg(args, '--spec');
      let specVersion: JpPintSpecVersion | undefined;
      if (specRaw !== undefined) {
        const parsedSpec = SpecVersionSchema.safeParse(specRaw);
        if (!parsedSpec.success) {
          console.error(
            JSON.stringify({
              profile: 'jp-pint-schematron',
              overall_status: 'ERROR',
              exit_code: 3,
              error: `Invalid --spec: ${specRaw} (allowed: 1.1.3, 1.2.0)`,
            }),
          );
          process.exit(3);
        }
        specVersion = parsedSpec.data;
      }
      let xmlRaw: string;
      try {
        xmlRaw = readFileSync(inputPath, 'utf8');
      } catch (err) {
        console.error(
          JSON.stringify({
            profile: 'jp-pint-schematron',
            overall_status: 'ERROR',
            exit_code: 3,
            error: `Failed to read input XML file: ${err instanceof Error ? err.message : String(err)}`,
          }),
        );
        process.exit(3);
      }
      const report = verifyJpPintSchematronConformance(
        xmlRaw,
        specVersion !== undefined ? { spec_version: specVersion } : {},
      );
      if (reportPath) {
        mkdirSync(dirname(resolve(reportPath)), { recursive: true });
        writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
      }
      console.log(
        format === 'json'
          ? JSON.stringify(report, null, 2)
          : format === 'sarif'
            ? JSON.stringify(formatSchematronReportAsSarif(report, inputPath), null, 2)
            : formatSchematronReportAsText(report),
      );
      process.exit(report.exit_code);
    }

    if (inputPath && profile === 'jp-issuer') {
      const reportPath = getArg(args, '--report');
      let lines: string[];
      try {
        lines = readFileSync(inputPath, 'utf8')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.length > 0);
      } catch (err) {
        console.error(
          JSON.stringify({
            profile: 'jp-issuer',
            overall_status: 'ERROR',
            exit_code: 3,
            error: `Failed to read input file: ${err instanceof Error ? err.message : String(err)}`,
          }),
        );
        process.exit(3);
      }
      const evalResults = [];
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        let rawJson: unknown;
        try {
          rawJson = JSON.parse(line);
        } catch (err) {
          console.error(
            JSON.stringify({
              profile: 'jp-issuer',
              overall_status: 'ERROR',
              exit_code: 3,
              error: `Invalid JSON at line ${i + 1}: ${err instanceof Error ? err.message : String(err)}`,
            }),
          );
          process.exit(3);
        }
        const parsedRecord = IssuerHistoryInputSchema.safeParse(rawJson);
        if (!parsedRecord.success) {
          console.error(
            JSON.stringify({
              profile: 'jp-issuer',
              overall_status: 'ERROR',
              exit_code: 3,
              error: `Invalid IssuerHistoryInput at line ${i + 1}: ${parsedRecord.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`,
            }),
          );
          process.exit(3);
        }
        const record = parsedRecord.data as IssuerHistoryInput;
        const checks = [
          evaluateIssuerBoundary(record),
          evaluateIssuerReregistration(record),
          evaluateFutureExpiration(record),
          evaluateFutureRegistration(record),
          evaluateNotFoundVsUnavailable(record),
          evaluateCrossToolConsistency(record),
          evaluatePrivacyGate(record),
        ];
        evalResults.push(...checks.map((c) => ({ registration_number: record.registration_number, ...c })));
      }
      const counts = countResults(evalResults.map((r) => r.status));
      const { status, exitCode } = resolveOverallStatus(counts, {
        planned_count: evalResults.length,
        executed_count: evalResults.length,
        missing_result_ids: [],
        duplicate_result_ids: [],
        stale_commit_detected: false,
        rule_version_mismatch: false,
        timed_out: false,
        interrupted: false,
        applicability_undetermined: counts.review > 0,
      });
      const payload: IssuerVerificationReport = {
        profile: 'jp-issuer',
        overall_status: status,
        exit_code: exitCode,
        counts,
        results: evalResults,
        llm_calls: 0,
      };
      if (reportPath) {
        mkdirSync(dirname(resolve(reportPath)), { recursive: true });
        writeFileSync(reportPath, JSON.stringify(payload, null, 2), 'utf8');
      }
      const issuerFormat: 'text' | 'json' | 'sarif' = formatRaw ?? 'json';
      console.log(
        issuerFormat === 'json'
          ? JSON.stringify(payload, null, 2)
          : issuerFormat === 'sarif'
            ? JSON.stringify(formatIssuerReportAsSarif(payload, inputPath), null, 2)
            : formatIssuerReportAsText(payload),
      );
      process.exit(exitCode);
    }

    const caseRaw = getArg(args, '--case');
    const parsedCase = AllowedCaseIdSchema.safeParse(caseRaw);
    if (!parsedCase.success) {
      console.error(`Invalid or missing --case: ${caseRaw ?? '(none)'}`);
      console.error(`Allowed: ${ALLOWED_CASE_IDS.join(', ')}`);
      process.exit(3);
    }
    const compareRaw = getArg(args, '--compare');
    let compareId: AllowedCaseId | undefined;
    if (compareRaw) {
      const parsedCompare = AllowedCaseIdSchema.safeParse(compareRaw);
      if (!parsedCompare.success) {
        console.error(`Invalid --compare: ${compareRaw}`);
        process.exit(3);
      }
      compareId = parsedCompare.data;
    }
    const report = runSyntheticVerification([parsedCase.data], compareId);
    console.log(
      format === 'json'
        ? JSON.stringify(report, null, 2)
        : format === 'sarif'
          ? JSON.stringify(formatVerificationReportAsSarif(report), null, 2)
          : formatReportAsText(report),
    );
    process.exit(report.exit_code);
  }

  if (cmd === 'verify-all') {
    const reportPath = getArg(args, '--report');
    const report = runSyntheticVerification([...ALLOWED_CASE_IDS]);
    if (reportPath) {
      mkdirSync(dirname(resolve(reportPath)), { recursive: true });
      writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
    }
    console.log(
      format === 'json'
        ? JSON.stringify(report, null, 2)
        : format === 'sarif'
          ? JSON.stringify(formatVerificationReportAsSarif(report), null, 2)
          : formatReportAsText(report),
    );
    process.exit(report.exit_code);
  }

  if (cmd === 'compare') {
    const bRaw = getArg(args, '--baseline');
    const cRaw = getArg(args, '--candidate');
    const pb = AllowedCaseIdSchema.safeParse(bRaw);
    const pc = AllowedCaseIdSchema.safeParse(cRaw);
    if (!pb.success || !pc.success) {
      console.error('Both --baseline and --candidate must be valid allowlisted case IDs.');
      process.exit(3);
    }
    const report = compareTwoCases(pb.data, pc.data);
    console.log(
      format === 'json'
        ? JSON.stringify(report, null, 2)
        : format === 'sarif'
          ? JSON.stringify(formatVerificationReportAsSarif(report), null, 2)
          : formatReportAsText(report),
    );
    process.exit(report.exit_code);
  }

  if (cmd === 'init') {
    const hostRaw = getArg(args, '--host');
    if (hostRaw !== 'cursor' && hostRaw !== 'claude' && hostRaw !== 'github-actions') {
      console.error(
        `Invalid or missing --host: ${hostRaw ?? '(none)'} (allowed: cursor, claude, github-actions)`,
      );
      process.exit(3);
    }
    const outPath = getArg(args, '--out');
    const dryRun = args.includes('--dry-run');
    const snippet = buildInitSnippet(hostRaw);

    if (!outPath || dryRun) {
      console.log(snippet.trimEnd());
      process.exit(0);
    }

    const resolvedOut = resolve(outPath);
    if (existsSync(resolvedOut)) {
      console.error(
        `Refusing to overwrite existing file: ${resolvedOut}. Use --dry-run to inspect the snippet safely.`,
      );
      process.exit(3);
    }
    mkdirSync(dirname(resolvedOut), { recursive: true });
    writeFileSync(resolvedOut, snippet, 'utf8');
    console.log(`Generated ${hostRaw} config: ${resolvedOut}`);
    process.exit(0);
  }

  console.error(`Unknown command: ${cmd}`);
  printUsage();
  process.exit(3);
}

main();
