/**
 * Zero-dependency SARIF 2.1.0 formatter for Takumi Loop（匠）verification reports.
 * Enables seamless GitHub Code Scanning / VS Code / CI ingestion without external packages.
 */
import type { VerificationRunReport, FieldDiff, RuleCitation } from '../schemas/index.js';
import type {
  JpPintXmlVerificationReport,
  SchematronConformanceReport,
  XmlSourceLocation,
} from '../adapters/jp-pint-xml.js';
import type { AdapterEvaluationResult } from '../adapters/jp-invoice.js';
import { RULE_SET_VERSION, getRuleById } from '../rules/index.js';
import { TAKUMI_VERSION } from '../version.js';

export const SARIF_SCHEMA_URL = 'https://json.schemastore.org/sarif-2.1.0.json';

export interface SarifRuleDescriptor {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription?: { text: string };
  helpUri?: string;
  properties: Record<string, unknown>;
}

export interface SarifRegion {
  startLine: number;
  startColumn: number;
  endLine?: number;
  endColumn?: number;
}

export interface SarifResult {
  ruleId: string;
  level: 'error' | 'warning' | 'note';
  message: { text: string };
  locations?: Array<{
    physicalLocation: {
      artifactLocation: { uri: string };
      region?: SarifRegion;
    };
  }>;
  properties: Record<string, unknown>;
}

export interface SarifLog {
  $schema: string;
  version: '2.1.0';
  runs: Array<{
    tool: {
      driver: {
        name: string;
        semanticVersion: string;
        informationUri: string;
        rules: SarifRuleDescriptor[];
      };
    };
    results: SarifResult[];
    invocations: Array<{
      executionSuccessful: boolean;
      exitCode: 0 | 1 | 2 | 3;
    }>;
    properties: Record<string, unknown>;
  }>;
}

const DEFAULT_UNVERIFIED_NOTICE =
  '送信前の値・XML構造の決定論的検証結果です。実際のGEPS/GECS配送・受付結果、適法性・税務判断は対象外です。';

function toRuleDescriptor(ruleId: string, citation: RuleCitation): SarifRuleDescriptor {
  const registered = getRuleById(ruleId);
  return {
    id: ruleId,
    name: registered?.title ?? ruleId,
    shortDescription: { text: registered?.title ?? citation.source_reference },
    fullDescription: { text: citation.applicability },
    helpUri: citation.source_url,
    properties: {
      source_type: citation.source_type,
      source_reference: citation.source_reference,
      rule_version: citation.rule_version,
      approved_status: citation.approved_status,
      ...(registered ? { sha256: registered.sha256 } : {}),
    },
  };
}

function mapStatusToLevel(status: 'FAIL' | 'REVIEW' | 'ERROR'): 'error' | 'warning' {
  return status === 'REVIEW' ? 'warning' : 'error';
}

function buildResultMessage(
  status: 'FAIL' | 'REVIEW' | 'ERROR',
  reason: string,
  diffs: ReadonlyArray<FieldDiff>,
): string {
  if (diffs.length === 0) return `[${status}] ${reason}`;
  const diffSummary = diffs
    .map((d) => `${d.field}: expected=${d.expected ?? '(null)'} actual=${d.actual ?? '(null)'}`)
    .join('; ');
  return `[${status}] ${reason} (${diffSummary})`;
}

export function formatVerificationReportAsSarif(report: VerificationRunReport): SarifLog {
  const rulesMap = new Map<string, SarifRuleDescriptor>();
  const results: SarifResult[] = [];

  for (const r of report.results) {
    if (!rulesMap.has(r.rule_id)) {
      rulesMap.set(r.rule_id, toRuleDescriptor(r.rule_id, r.citation));
    }
    if (r.status === 'PASS' || r.status === 'NOT_APPLICABLE') continue;
    results.push({
      ruleId: r.rule_id,
      level: mapStatusToLevel(r.status),
      message: { text: buildResultMessage(r.status, r.reason, r.diffs) },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: `takumi-case://${r.case_id}` },
          },
        },
      ],
      properties: {
        status: r.status,
        case_id: r.case_id,
        expected: r.expected_summary,
        actual: r.actual_summary,
        diffs: r.diffs,
        source_url: r.citation.source_url,
      },
    });
  }

  return {
    $schema: SARIF_SCHEMA_URL,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Takumi Loop',
            semanticVersion: TAKUMI_VERSION,
            informationUri: 'https://github.com/SUGUKURU-CO-LTD/takumi-loop',
            rules: [...rulesMap.values()],
          },
        },
        results,
        invocations: [
          {
            executionSuccessful: report.overall_status !== 'ERROR',
            exitCode: report.exit_code,
          },
        ],
        properties: {
          overall_status: report.overall_status,
          rule_set_version: report.rule_set_version,
          run_id: report.run_id,
          llm_calls: 0,
          unverified_scope_notice: DEFAULT_UNVERIFIED_NOTICE,
        },
      },
    ],
  };
}

export interface JpPintXmlBatchFileEntry {
  file: string;
  report: JpPintXmlVerificationReport;
}

export interface JpPintXmlBatchReport {
  profile: 'jp-invoice';
  input_format: 'jp_pint_ubl_xml_batch';
  batch_dir: string;
  rule_set_version: string;
  file_count: number;
  overall_status: 'PASS' | 'FAIL' | 'REVIEW' | 'ERROR';
  exit_code: 0 | 1 | 2 | 3;
  counts: {
    pass: number;
    fail: number;
    review: number;
    error: number;
    not_applicable: number;
  };
  files: JpPintXmlBatchFileEntry[];
  llm_calls: 0;
}

export function formatBatchXmlReportAsSarif(batch: JpPintXmlBatchReport): SarifLog {
  const rulesMap = new Map<string, SarifRuleDescriptor>();
  const results: SarifResult[] = [];

  for (const entry of batch.files) {
    const fileSarif = formatXmlReportAsSarif(entry.report, entry.file);
    const run = fileSarif.runs[0];
    if (!run) continue;
    for (const rule of run.tool.driver.rules) {
      if (!rulesMap.has(rule.id)) {
        rulesMap.set(rule.id, rule);
      }
    }
    results.push(...run.results);
  }

  return {
    $schema: SARIF_SCHEMA_URL,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Takumi Loop',
            semanticVersion: TAKUMI_VERSION,
            informationUri: 'https://github.com/SUGUKURU-CO-LTD/takumi-loop',
            rules: [...rulesMap.values()],
          },
        },
        results,
        invocations: [
          {
            executionSuccessful: batch.overall_status !== 'ERROR',
            exitCode: batch.exit_code,
          },
        ],
        properties: {
          overall_status: batch.overall_status,
          rule_set_version: batch.rule_set_version,
          batch_dir: batch.batch_dir.replace(/\\/g, '/'),
          file_count: batch.file_count,
          llm_calls: 0,
          unverified_scope_notice: DEFAULT_UNVERIFIED_NOTICE,
        },
      },
    ],
  };
}

function buildPhysicalLocations(
  normalizedUri: string | undefined,
  location: XmlSourceLocation | undefined,
): SarifResult['locations'] {
  if (!normalizedUri) return undefined;
  return [
    {
      physicalLocation: {
        artifactLocation: { uri: normalizedUri },
        ...(location
          ? {
              region: {
                startLine: location.startLine,
                startColumn: location.startColumn,
                ...(location.endLine !== undefined ? { endLine: location.endLine } : {}),
                ...(location.endColumn !== undefined ? { endColumn: location.endColumn } : {}),
              },
            }
          : {}),
      },
    },
  ];
}

export function formatXmlReportAsSarif(
  report: JpPintXmlVerificationReport,
  artifactUri?: string,
): SarifLog {
  const rulesMap = new Map<string, SarifRuleDescriptor>();
  const results: SarifResult[] = [];
  const normalizedUri = artifactUri ? artifactUri.replace(/\\/g, '/') : undefined;

  if (report.error_code) {
    const errRuleId = report.error_code;
    const locations = buildPhysicalLocations(normalizedUri, report.error_location);
    rulesMap.set(errRuleId, {
      id: errRuleId,
      name: errRuleId,
      shortDescription: { text: report.error_message ?? errRuleId },
      properties: { source_type: 'public_spec', category: 'xml_parse_error' },
    });
    results.push({
      ruleId: errRuleId,
      level: 'error',
      message: { text: `[ERROR] ${report.error_message ?? errRuleId}` },
      ...(locations ? { locations } : {}),
      properties: {
        status: 'ERROR',
        error_code: report.error_code,
      },
    });
  } else {
    for (const r of report.results) {
      if (!rulesMap.has(r.rule_id)) {
        rulesMap.set(r.rule_id, toRuleDescriptor(r.rule_id, r.citation));
      }
      if (r.status === 'PASS' || r.status === 'NOT_APPLICABLE') continue;
      const locations = buildPhysicalLocations(normalizedUri, r.location);
      results.push({
        ruleId: r.rule_id,
        level: mapStatusToLevel(r.status),
        message: { text: buildResultMessage(r.status, r.reason, r.diffs) },
        ...(locations ? { locations } : {}),
        properties: {
          status: r.status,
          expected: r.expected_summary,
          actual: r.actual_summary,
          diffs: r.diffs,
          source_url: r.citation.source_url,
        },
      });
    }
  }

  return {
    $schema: SARIF_SCHEMA_URL,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Takumi Loop',
            semanticVersion: TAKUMI_VERSION,
            informationUri: 'https://github.com/SUGUKURU-CO-LTD/takumi-loop',
            rules: [...rulesMap.values()],
          },
        },
        results,
        invocations: [
          {
            executionSuccessful: report.overall_status !== 'ERROR',
            exitCode: report.exit_code,
          },
        ],
        properties: {
          overall_status: report.overall_status,
          rule_set_version: report.rule_set_version,
          input_sha256: report.input_sha256,
          llm_calls: 0,
          unverified_scope_notice: DEFAULT_UNVERIFIED_NOTICE,
        },
      },
    ],
  };
}

export interface IssuerVerificationReport {
  profile: 'jp-issuer';
  overall_status: 'PASS' | 'FAIL' | 'REVIEW' | 'ERROR';
  exit_code: 0 | 1 | 2 | 3;
  counts: {
    pass: number;
    fail: number;
    review: number;
    error: number;
    not_applicable: number;
  };
  results: Array<AdapterEvaluationResult & { registration_number: string }>;
  llm_calls: 0;
}

export function formatIssuerReportAsSarif(
  report: IssuerVerificationReport,
  artifactUri?: string,
): SarifLog {
  const rulesMap = new Map<string, SarifRuleDescriptor>();
  const results: SarifResult[] = [];
  const normalizedUri = artifactUri ? artifactUri.replace(/\\/g, '/') : undefined;
  const locations = normalizedUri
    ? [{ physicalLocation: { artifactLocation: { uri: normalizedUri } } }]
    : undefined;

  for (const r of report.results) {
    if (!rulesMap.has(r.rule_id)) {
      rulesMap.set(r.rule_id, toRuleDescriptor(r.rule_id, r.citation));
    }
    if (r.status === 'PASS' || r.status === 'NOT_APPLICABLE') continue;
    results.push({
      ruleId: r.rule_id,
      level: mapStatusToLevel(r.status),
      message: { text: buildResultMessage(r.status, r.reason, r.diffs) },
      ...(locations ? { locations } : {}),
      properties: {
        status: r.status,
        registration_number: r.registration_number,
        expected: r.expected_summary,
        actual: r.actual_summary,
        diffs: r.diffs,
        source_url: r.citation.source_url,
      },
    });
  }

  return {
    $schema: SARIF_SCHEMA_URL,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Takumi Loop',
            semanticVersion: TAKUMI_VERSION,
            informationUri: 'https://github.com/SUGUKURU-CO-LTD/takumi-loop',
            rules: [...rulesMap.values()],
          },
        },
        results,
        invocations: [
          {
            executionSuccessful: report.overall_status !== 'ERROR',
            exitCode: report.exit_code,
          },
        ],
        properties: {
          overall_status: report.overall_status,
          rule_set_version: RULE_SET_VERSION,
          llm_calls: 0,
          unverified_scope_notice: DEFAULT_UNVERIFIED_NOTICE,
        },
      },
    ],
  };
}

export function formatSchematronReportAsSarif(
  report: SchematronConformanceReport,
  artifactUri?: string,
): SarifLog {
  const rulesMap = new Map<string, SarifRuleDescriptor>();
  const results: SarifResult[] = [];
  const normalizedUri = artifactUri ? artifactUri.replace(/\\/g, '/') : undefined;

  if (report.overall_status === 'ERROR') {
    const errRuleId = report.error_code ?? 'XML_MALFORMED';
    rulesMap.set(errRuleId, {
      id: errRuleId,
      name: errRuleId,
      shortDescription: { text: report.error_message ?? errRuleId },
      properties: { source_type: 'public_spec', category: 'schematron_parse_error' },
    });
    results.push({
      ruleId: errRuleId,
      level: 'error',
      message: { text: `[ERROR] ${report.error_message ?? errRuleId}` },
      ...(normalizedUri
        ? {
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: normalizedUri },
                },
              },
            ],
          }
        : {}),
      properties: {
        status: 'ERROR',
        error_code: errRuleId,
      },
    });
  } else {
    for (const v of report.violations) {
      if (!rulesMap.has(v.rule_id)) {
        rulesMap.set(v.rule_id, {
          id: v.rule_id,
          name: `JP PINT ${report.spec_version} Schematron ${v.rule_id}`,
          shortDescription: { text: v.message },
          helpUri: 'https://docs.peppol.eu/poac/jp/pint-jp/',
          properties: {
            source_type: 'public_spec',
            spec_version: report.spec_version,
            severity: v.severity,
          },
        });
      }
      const locations = buildPhysicalLocations(normalizedUri, v.location);
      results.push({
        ruleId: v.rule_id,
        level: 'error',
        message: { text: `[FAIL] [${v.rule_id}] ${v.message}` },
        ...(locations ? { locations } : {}),
        properties: {
          status: 'FAIL',
          spec_version: report.spec_version,
          severity: v.severity,
        },
      });
    }
  }

  return {
    $schema: SARIF_SCHEMA_URL,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Takumi Loop',
            semanticVersion: TAKUMI_VERSION,
            informationUri: 'https://github.com/SUGUKURU-CO-LTD/takumi-loop',
            rules: [...rulesMap.values()],
          },
        },
        results,
        invocations: [
          {
            executionSuccessful: report.overall_status !== 'ERROR',
            exitCode: report.exit_code,
          },
        ],
        properties: {
          profile: report.profile,
          spec_version: report.spec_version,
          overall_status: report.overall_status,
          rule_set_version: RULE_SET_VERSION,
          checked_rule_count: report.checked_rule_count,
          violation_count: report.violation_count,
          input_sha256: report.input_sha256,
          llm_calls: 0,
          unverified_scope_notice: DEFAULT_UNVERIFIED_NOTICE,
        },
      },
    ],
  };
}
