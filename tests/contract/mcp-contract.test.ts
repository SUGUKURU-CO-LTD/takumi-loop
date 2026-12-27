import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { VerifyXmlInputSchema } from '../../core/schemas/index.js';

const SERVER_ENTRY = join(process.cwd(), 'dist', 'server', 'index.js');

async function withMcpClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const transport = new StdioClientTransport({
    command: 'node',
    args: [SERVER_ENTRY],
    cwd: process.cwd(),
  });
  const client = new Client({ name: 'takumi-contract-test', version: '0.1.0' });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

describe('MCP Server & MCP Apps contract (real stdio transport)', () => {
  it('exposes the 5 required tools and binds inline UI resource URI', async () => {
    await withMcpClient(async (client) => {
      const list = await client.listTools();
      expect(client.getServerVersion()?.version).toBe('0.6.2');
      const names = list.tools.map((t) => t.name).sort();
      expect(names).toEqual([
        'takumi_compare_results',
        'takumi_get_evidence',
        'takumi_list_rules',
        'takumi_verify_case',
        'takumi_verify_xml',
      ]);

      const verifyTool = list.tools.find((t) => t.name === 'takumi_verify_case');
      const uiMeta = (verifyTool?._meta as { ui?: { resourceUri?: string } } | undefined)?.ui;
      expect(uiMeta?.resourceUri).toBe('ui://takumi-loop/result.html');

      const verifyXmlTool = list.tools.find((t) => t.name === 'takumi_verify_xml');
      const xmlUiMeta = (verifyXmlTool?._meta as { ui?: { resourceUri?: string } } | undefined)?.ui;
      expect(xmlUiMeta?.resourceUri).toBe('ui://takumi-loop/result.html');
    });
  });

  it('serves ui://takumi-loop/result.html with MCP App MIME type and no external scripts', async () => {
    await withMcpClient(async (client) => {
      const resList = await client.listResources();
      expect(resList.resources.some((r) => r.uri === 'ui://takumi-loop/result.html')).toBe(true);

      const read = await client.readResource({ uri: 'ui://takumi-loop/result.html' });
      const first = read.contents[0];
      expect(first?.mimeType).toBe('text/html;profile=mcp-app');
      const cspMeta = (
        first as { _meta?: { ui?: { csp?: { connectDomains?: string[]; resourceDomains?: string[] } } } } | undefined
      )?._meta?.ui?.csp;
      expect(cspMeta?.connectDomains).toEqual([]);
      expect(cspMeta?.resourceDomains).toEqual([]);
      const html = 'text' in (first ?? {}) ? String((first as { text: string }).text) : '';
      expect(html).toContain('Takumi Loop（匠）');
      expect(html).toContain('未検証の範囲');
      expect(html).toContain('適用条件: ');
      expect(html).toContain('appCapabilities');
      expect(html).toContain('ui/notifications/initialized');
      expect(html).toContain('ui/notifications/tool-input');
      expect(html).toContain('ui/open-link');
      expect(html).toContain('ui/notifications/tool-cancelled');
      expect(html).toContain('ui/resource-teardown');
      expect(html).toContain('ui/update-model-context');
      expect(html).toContain("msg.method === 'ping'");
      expect(html).toContain('takumi_verify_xml');
      expect(html).toContain("version: '0.6.2'");
      expect(html).not.toContain('clientCapabilities');
      expect(html).not.toMatch(/<script[^>]+src=/i);
    });
  });

  it('returns plain-text content and valid structuredContent for verify/list/evidence/compare', async () => {
    await withMcpClient(async (client) => {
      const failRes = await client.callTool({
        name: 'takumi_verify_case',
        arguments: { case_id: 'inv01-gecs-with-geps-fail' },
      });
      expect(failRes.isError).toBeFalsy();
      const failStructured = failRes.structuredContent as {
        overall_status: string;
        exit_code: number;
        llm_calls: number;
      };
      expect(failStructured.overall_status).toBe('FAIL');
      expect(failStructured.exit_code).toBe(1);
      expect(failStructured.llm_calls).toBe(0);
      expect(JSON.stringify(failRes.content)).toContain('GECS');

      const cmpRes = await client.callTool({
        name: 'takumi_compare_results',
        arguments: {
          baseline_case_id: 'inv01-gecs-with-geps-fail',
          candidate_case_id: 'inv01-gecs-fixed-pass',
        },
      });
      const cmpStructured = cmpRes.structuredContent as {
        comparison: { baseline_status: string; candidate_status: string; status_changed: boolean };
      };
      expect(cmpStructured.comparison.baseline_status).toBe('FAIL');
      expect(cmpStructured.comparison.candidate_status).toBe('PASS');
      expect(cmpStructured.comparison.status_changed).toBe(true);

      const rulesRes = await client.callTool({
        name: 'takumi_list_rules',
        arguments: { profile: 'jp-invoice' },
      });
      expect((rulesRes.structuredContent as { count: number }).count).toBe(7);

      const issuerRulesRes = await client.callTool({
        name: 'takumi_list_rules',
        arguments: { profile: 'jp-issuer' },
      });
      expect((issuerRulesRes.structuredContent as { count: number }).count).toBe(7);

      const futureRegReview = await client.callTool({
        name: 'takumi_verify_case',
        arguments: { case_id: 'issuer-future-reg-review' },
      });
      expect(
        (futureRegReview.structuredContent as { overall_status: string }).overall_status,
      ).toBe('REVIEW');

      const evRes = await client.callTool({
        name: 'takumi_get_evidence',
        arguments: { rule_id: 'JP-INV-01-GECS' },
      });
      expect((evRes.structuredContent as { source_url: string }).source_url).toContain(
        'gecs.mlit.go.jp',
      );

      const pint120Ev = await client.callTool({
        name: 'takumi_get_evidence',
        arguments: { rule_id: 'JP-INV-03-PINT-120' },
      });
      expect(pint120Ev.isError).toBeFalsy();
      expect((pint120Ev.structuredContent as { rule_id: string }).rule_id).toBe(
        'JP-INV-03-PINT-120',
      );

      const pint120Fail = await client.callTool({
        name: 'takumi_verify_case',
        arguments: { case_id: 'inv03-pint120-missing-rate-fail' },
      });
      expect((pint120Fail.structuredContent as { overall_status: string }).overall_status).toBe(
        'FAIL',
      );

      const temp1pctCmp = await client.callTool({
        name: 'takumi_compare_results',
        arguments: {
          baseline_case_id: 'inv04-temp1pct-return-wrong-rate-fail',
          candidate_case_id: 'inv04-temp1pct-return-fixed-pass',
        },
      });
      const temp1pctStructured = temp1pctCmp.structuredContent as {
        comparison: { baseline_status: string; candidate_status: string; status_changed: boolean };
      };
      expect(temp1pctStructured.comparison.baseline_status).toBe('FAIL');
      expect(temp1pctStructured.comparison.candidate_status).toBe('PASS');
      expect(temp1pctStructured.comparison.status_changed).toBe(true);
    });
  });

  it('rejects arbitrary paths, commands, URLs, or caller-supplied expected values', async () => {
    expect(
      VerifyXmlInputSchema.safeParse({
        xml: '<Invoice/>',
        file_path: '/etc/passwd',
        expected: 'PASS',
      }).success,
    ).toBe(false);

    await withMcpClient(async (client) => {
      const injected = await client.callTool({
        name: 'takumi_verify_case',
        arguments: {
          case_id: '/etc/passwd',
          command: 'whoami',
          expected: 'PASS',
        },
      });
      expect(injected.isError).toBe(true);

      const injectedXml = await client.callTool({
        name: 'takumi_verify_xml',
        arguments: {
          xml: '',
          buyer_designated_destination: 'INVALID_DEST',
          file_path: '/etc/passwd',
          expected: 'PASS',
        },
      });
      expect(injectedXml.isError).toBe(true);
    });
  });

  it('verifies inline JP PINT UBL 2.1 XML via takumi_verify_xml (PASS/FAIL/REVIEW/ERROR)', async () => {
    const xmlDir = join(process.cwd(), 'examples', 'jp-invoice', 'xml');
    const loadXml = (name: string) => readFileSync(join(xmlDir, name), 'utf8');

    await withMcpClient(async (client) => {
      const passRes = await client.callTool({
        name: 'takumi_verify_xml',
        arguments: {
          xml: loadXml('geps-valid.xml'),
          buyer_designated_destination: 'GEPS',
          expected_id: '2026-00012345',
          rounding_mode: 'round_half_up',
        },
      });
      expect(passRes.isError).toBeFalsy();
      const passObj = passRes.structuredContent as {
        overall_status: string;
        exit_code: number;
        llm_calls: number;
      };
      expect(passObj.overall_status).toBe('PASS');
      expect(passObj.exit_code).toBe(0);
      expect(passObj.llm_calls).toBe(0);

      const failRes = await client.callTool({
        name: 'takumi_verify_xml',
        arguments: {
          xml: loadXml('gecs-with-geps-fail.xml'),
          buyer_designated_destination: 'GECS',
          expected_id: '123456789',
        },
      });
      expect(failRes.isError).toBeFalsy();
      const failObj = failRes.structuredContent as {
        overall_status: string;
        exit_code: number;
        results: Array<{ rule_id: string }>;
      };
      expect(failObj.overall_status).toBe('FAIL');
      expect(failObj.exit_code).toBe(1);
      expect(failObj.results.some((r) => r.rule_id === 'JP-INV-01-GECS')).toBe(true);

      const reviewRes = await client.callTool({
        name: 'takumi_verify_xml',
        arguments: {
          xml: loadXml('geps-valid.xml'),
        },
      });
      expect(reviewRes.isError).toBeFalsy();
      expect((reviewRes.structuredContent as { overall_status: string }).overall_status).toBe(
        'REVIEW',
      );
      expect((reviewRes.structuredContent as { exit_code: number }).exit_code).toBe(2);

      const xxeRes = await client.callTool({
        name: 'takumi_verify_xml',
        arguments: {
          xml: loadXml('xxe-doctype-error.xml'),
          buyer_designated_destination: 'GEPS',
        },
      });
      expect(xxeRes.isError).toBeFalsy();
      const xxeObj = xxeRes.structuredContent as {
        overall_status: string;
        exit_code: number;
        results: Array<{ actual_summary: string }>;
      };
      expect(xxeObj.overall_status).toBe('ERROR');
      expect(xxeObj.exit_code).toBe(3);
      expect(xxeObj.results[0]?.actual_summary).toBe('XML_XXE_FORBIDDEN');

      const acRes = await client.callTool({
        name: 'takumi_verify_xml',
        arguments: {
          xml: loadXml('doc-allowance-charge-pass.xml'),
          buyer_designated_destination: 'PRIVATE_COMPANY',
          rounding_mode: 'round_half_up',
        },
      });
      expect(acRes.isError).toBeFalsy();
      expect((acRes.structuredContent as { overall_status: string }).overall_status).toBe('PASS');
      expect((acRes.structuredContent as { exit_code: number }).exit_code).toBe(0);

      // v0.6.1: JP-INV-05-T-NUMBER wiring through takumi_verify_xml
      const tCorpFail = await client.callTool({
        name: 'takumi_verify_xml',
        arguments: {
          xml: loadXml('t-number-corp-checksum-fail.xml'),
          buyer_designated_destination: 'PRIVATE_COMPANY',
          issuer_entity_type: 'corporation',
        },
      });
      expect(tCorpFail.isError).toBeFalsy();
      const tCorpFailObj = tCorpFail.structuredContent as {
        overall_status: string;
        exit_code: number;
        results: Array<{ rule_id: string; status: string }>;
      };
      expect(tCorpFailObj.overall_status).toBe('FAIL');
      expect(tCorpFailObj.exit_code).toBe(1);
      expect(
        tCorpFailObj.results.some((r) => r.rule_id === 'JP-INV-05-T-NUMBER' && r.status === 'FAIL'),
      ).toBe(true);

      const tReview = await client.callTool({
        name: 'takumi_verify_xml',
        arguments: {
          xml: loadXml('t-number-non-mod9-unspecified-review.xml'),
          buyer_designated_destination: 'PRIVATE_COMPANY',
        },
      });
      expect(tReview.isError).toBeFalsy();
      const tReviewObj = tReview.structuredContent as {
        overall_status: string;
        exit_code: number;
        results: Array<{ rule_id: string; status: string }>;
      };
      expect(tReviewObj.overall_status).toBe('REVIEW');
      expect(tReviewObj.exit_code).toBe(2);
      expect(
        tReviewObj.results.some((r) => r.rule_id === 'JP-INV-05-T-NUMBER' && r.status === 'REVIEW'),
      ).toBe(true);

      // v0.6.1: optional OpenPeppol JP PINT Schematron wiring through takumi_verify_xml
      const schPass = await client.callTool({
        name: 'takumi_verify_xml',
        arguments: {
          xml: loadXml('peppol-schematron-full-valid.xml'),
          buyer_designated_destination: 'PRIVATE_COMPANY',
          schematron: true,
        },
      });
      expect(schPass.isError).toBeFalsy();
      const schPassObj = schPass.structuredContent as {
        overall_status: string;
        exit_code: number;
        results: Array<{ rule_id: string; status: string }>;
      };
      expect(schPassObj.overall_status).toBe('PASS');
      expect(schPassObj.exit_code).toBe(0);
      expect(
        schPassObj.results.some((r) => r.rule_id === 'JP-INV-05-T-NUMBER' && r.status === 'PASS'),
      ).toBe(true);
      expect(
        schPassObj.results.some((r) => r.rule_id === 'JP-INV-01-PINT' && r.status === 'PASS'),
      ).toBe(true);
    });
  });
});
