import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import {
  VerifyCaseInputSchema,
  VerifyXmlInputSchema,
  ListRulesInputSchema,
  GetEvidenceInputSchema,
  CompareResultsInputSchema,
  RuleDefinitionSchema,
  VerificationRunReportSchema,
} from '../core/schemas/index.js';
import { getRuleById, listRules } from '../core/rules/index.js';
import {
  compareTwoCases,
  formatReportAsText,
  runInlineXmlVerification,
  runSyntheticVerification,
} from '../core/engine/index.js';

export const PLUGIN_VERSION = '0.6.2';
export const UI_RESOURCE_URI = 'ui://takumi-loop/result.html';

function resolveUiHtmlPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, 'ui', 'result.html'),
    join(here, '..', '..', 'server', 'ui', 'result.html'),
  ];
  for (const path of candidates) {
    try {
      readFileSync(path, 'utf8');
      return path;
    } catch {
      continue;
    }
  }
  return candidates[0]!;
}

export function createTakumiMcpServer(): McpServer {
  const server = new McpServer({
    name: 'takumi-loop',
    version: PLUGIN_VERSION,
  });

  const uiHtmlPath = resolveUiHtmlPath();

  const uiResourceMeta = {
    ui: {
      csp: {
        connectDomains: [],
        resourceDomains: [],
        frameDomains: [],
        baseUriDomains: [],
      },
      prefersBorder: true,
    },
  };

  registerAppResource(
    server,
    'Takumi Loop Verification Result Card',
    UI_RESOURCE_URI,
    {
      description: '日本の法令・公的仕様・境界条件の検証結果を表示するインラインカード（単一HTML・外部スクリプトなし）',
      mimeType: RESOURCE_MIME_TYPE,
      _meta: uiResourceMeta,
    },
    async () => {
      const html = readFileSync(uiHtmlPath, 'utf8');
      return {
        contents: [
          {
            uri: UI_RESOURCE_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: uiResourceMeta,
          },
        ],
      };
    },
  );

  registerAppTool(
    server,
    'takumi_verify_case',
    {
      title: 'Takumi Loop 検証実行',
      description:
        '許可済みの合成デモケースに対して決定論的な日本向け業務仕様検証（INV-01 / INV-02 / JP-ISSUER）を実行し、期待値・実際の値・公式根拠・未検証範囲を返します。任意のコマンド・ファイルパス・URL・期待値は受け付けません。',
      inputSchema: VerifyCaseInputSchema.shape,
      outputSchema: VerificationRunReportSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: {
          resourceUri: UI_RESOURCE_URI,
        },
      },
    },
    async (args) => {
      const parsed = VerifyCaseInputSchema.parse(args);
      const report = runSyntheticVerification([parsed.case_id], parsed.compare_with_case_id);
      return {
        content: [
          {
            type: 'text',
            text: formatReportAsText(report),
          },
        ],
        structuredContent: report,
      };
    },
  );

  registerAppTool(
    server,
    'takumi_verify_xml',
    {
      title: 'Takumi Loop JP PINT XML 検証',
      description:
        'インラインで渡された JP PINT UBL 2.1 Invoice XML 文字列をメモリ上で決定論的に検証します（GEPS / GECS / JP PINT / 端数処理 / IBT-031 T番号構文・法人Mod-9 / オプションで OpenPeppol JP PINT Schematron 整合性・LLM呼出0回）。XXE宣言（<!DOCTYPE / <!ENTITY）は ERROR 拒否し、ファイルパス・URL・コマンドは受け付けません。Deterministically verifies raw JP PINT UBL 2.1 XML text in-memory (including IBT-031 T-number and optional Schematron conformance) without file paths, URLs, or commands.',
      inputSchema: VerifyXmlInputSchema.shape,
      outputSchema: VerificationRunReportSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: {
          resourceUri: UI_RESOURCE_URI,
        },
      },
    },
    async (args) => {
      const parsed = VerifyXmlInputSchema.parse(args);
      const report = runInlineXmlVerification(parsed);
      return {
        content: [
          {
            type: 'text',
            text: formatReportAsText(report),
          },
        ],
        structuredContent: report,
      };
    },
  );

  registerAppTool(
    server,
    'takumi_compare_results',
    {
      title: 'Takumi Loop 修正例比較',
      description:
        '比較元（修正前）と比較先（修正後）の2つの許可済み合成ケースを検証し、ステータス変化と解消した差分項目を比較カードで表示します。',
      inputSchema: CompareResultsInputSchema.shape,
      outputSchema: VerificationRunReportSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: {
          resourceUri: UI_RESOURCE_URI,
        },
      },
    },
    async (args) => {
      const parsed = CompareResultsInputSchema.parse(args);
      const report = compareTwoCases(parsed.baseline_case_id, parsed.candidate_case_id);
      return {
        content: [
          {
            type: 'text',
            text: formatReportAsText(report),
          },
        ],
        structuredContent: report,
      };
    },
  );

  server.registerTool(
    'takumi_list_rules',
    {
      title: 'Takumi Loop 検証規則一覧',
      description:
        '登録済みの日本向け検証規則（法令・公的仕様・送信先固有条件・会社固有設定を分離）とバージョン・承認状態を一覧取得します。',
      inputSchema: ListRulesInputSchema.shape,
      outputSchema: {
        rules: z.array(RuleDefinitionSchema),
        count: z.number().int().min(0),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const parsed = ListRulesInputSchema.parse(args);
      const rules = [...listRules(parsed.profile)];
      const lines = rules.map(
        (r) =>
          `- ${r.rule_id} v${r.version} [${r.source_type}] (${r.approved_status}): ${r.title}\n  根拠: ${r.source_reference}`,
      );
      return {
        content: [
          {
            type: 'text',
            text: `検証規則一覧 (${rules.length}件 / profile=${parsed.profile}):\n${lines.join('\n')}`,
          },
        ],
        structuredContent: {
          rules,
          count: rules.length,
        },
      };
    },
  );

  server.registerTool(
    'takumi_get_evidence',
    {
      title: 'Takumi Loop 公式根拠取得',
      description:
        '指定した検証規則IDの固定バージョン、原典URL、適用期間、例外条件、証跡一覧、SHA-256ハッシュを取得します。',
      inputSchema: GetEvidenceInputSchema.shape,
      outputSchema: RuleDefinitionSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const parsed = GetEvidenceInputSchema.parse(args);
      const rule = getRuleById(parsed.rule_id);
      if (!rule) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `指定された規則IDが見つかりません: ${parsed.rule_id}`,
            },
          ],
        };
      }
      const evLines = rule.evidence.map(
        (e) => `- [${e.id}] ${e.title} (${e.source_reference})\n  ${e.source_url}\n  ${e.excerpt_summary}`,
      );
      return {
        content: [
          {
            type: 'text',
            text: [
              `${rule.rule_id} v${rule.version}: ${rule.title}`,
              `根拠種別: ${rule.source_type} / 承認状態: ${rule.approved_status}`,
              `有効期間: ${rule.effective_from} 〜 ${rule.effective_until ?? '継続'}`,
              `適用条件: ${rule.applicability}`,
              `SHA-256: ${rule.sha256}`,
              '--- 証跡 ---',
              ...evLines,
            ].join('\n'),
          },
        ],
        structuredContent: rule,
      };
    },
  );

  return server;
}

async function main(): Promise<void> {
  const server = createTakumiMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function normalizeRealPath(p: string): string {
  try {
    return realpathSync(p).toLowerCase();
  } catch {
    return resolve(p).toLowerCase();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  normalizeRealPath(fileURLToPath(import.meta.url)) === normalizeRealPath(process.argv[1]);

if (isDirectExecution) {
  main().catch((err) => {
    process.stderr.write(
      JSON.stringify({
        level: 'error',
        logger: 'takumi-loop-mcp',
        error: err instanceof Error ? err.message : String(err),
      }) + '\n',
    );
    process.exit(1);
  });
}
