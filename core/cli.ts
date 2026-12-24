#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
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
} from './engine/index.js';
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
  console.log(`Takumi Loop（匠）決定論的検証CLI

使い方:
  takumi verify --case <case_id> [--compare <case_id>] [--format text|json]
  takumi verify --profile jp-issuer --input <observed.ndjson> [--report <report.json>]
  takumi verify-all [--format text|json]
  takumi list-rules [--profile all|jp-invoice|jp-issuer] [--format text|json]
  takumi get-evidence --rule <rule_id> [--format text|json]
  takumi compare --baseline <case_id> --candidate <case_id> [--format text|json]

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

function main(): void {
  const args = process.argv.slice(2);
  const cmd = args[0];
  const formatRaw = getArg(args, '--format');
  if (formatRaw !== undefined && formatRaw !== 'text' && formatRaw !== 'json') {
    console.error(`Invalid --format: ${formatRaw} (allowed: text, json)`);
    process.exit(3);
  }
  const format = formatRaw === 'json' ? 'json' : 'text';

  if (!cmd || cmd === '--help' || cmd === '-h') {
    printUsage();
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
    const inputPath = getArg(args, '--input');
    const profile = getArg(args, '--profile');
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
      const payload = {
        profile: 'jp-issuer',
        overall_status: status,
        exit_code: exitCode,
        counts,
        results: evalResults,
        llm_calls: 0,
      };
      if (reportPath) {
        writeFileSync(reportPath, JSON.stringify(payload, null, 2), 'utf8');
      }
      console.log(JSON.stringify(payload, null, 2));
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
    console.log(format === 'json' ? JSON.stringify(report, null, 2) : formatReportAsText(report));
    process.exit(report.exit_code);
  }

  if (cmd === 'verify-all') {
    const report = runSyntheticVerification([...ALLOWED_CASE_IDS]);
    console.log(format === 'json' ? JSON.stringify(report, null, 2) : formatReportAsText(report));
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
    console.log(format === 'json' ? JSON.stringify(report, null, 2) : formatReportAsText(report));
    process.exit(report.exit_code);
  }

  console.error(`Unknown command: ${cmd}`);
  printUsage();
  process.exit(3);
}

main();
