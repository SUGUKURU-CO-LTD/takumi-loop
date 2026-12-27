import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SERVER_ENTRY = join(process.cwd(), 'dist', 'server', 'index.js');
const CLI_ENTRY = join(process.cwd(), 'dist', 'core', 'cli.js');

function runCli(args: string[]) {
  return spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 15000,
  });
}

describe('Cross-host subprocess verification (symlink-preserved MCP & CLI)', () => {
  it('boots MCP server under --preserve-symlinks and exposes 5 tools & 14 rules', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--preserve-symlinks', SERVER_ENTRY],
      cwd: process.cwd(),
    });
    const client = new Client({ name: 'takumi-cross-host-test', version: '0.1.0' });
    await client.connect(transport);
    try {
      const list = await client.listTools();
      expect(list.tools.map((t) => t.name).sort()).toEqual([
        'takumi_compare_results',
        'takumi_get_evidence',
        'takumi_list_rules',
        'takumi_verify_case',
        'takumi_verify_xml',
      ]);

      const rulesRes = await client.callTool({
        name: 'takumi_list_rules',
        arguments: { profile: 'all' },
      });
      expect((rulesRes.structuredContent as { count: number }).count).toBe(14);
    } finally {
      await client.close();
    }
  });

  it('verifies CLI verify-all (22 planned / 21 executed + 1 simulated missing -> ERROR), list-rules (14), and get-evidence (JP-ISSUER-07 / JP-INV-05)', () => {
    const verifyAll = runCli(['verify-all', '--format', 'json']);
    expect(verifyAll.status).toBe(3);
    const report = JSON.parse(verifyAll.stdout) as {
      overall_status: string;
      exit_code: number;
      rule_set_version: string;
      results: unknown[];
      llm_calls: number;
      integrity: {
        planned_count: number;
        executed_count: number;
        missing_result_ids: string[];
        duplicate_result_ids: string[];
      };
    };
    expect(report.overall_status).toBe('ERROR');
    expect(report.exit_code).toBe(3);
    expect(report.rule_set_version).toBe('1.4.0');
    expect(report.integrity.planned_count).toBe(22);
    expect(report.integrity.executed_count).toBe(21);
    expect(report.integrity.missing_result_ids).toContain(
      'res:inv01-missing-result-error:JP-INV-01-GECS',
    );
    expect(report.results.length).toBe(21);
    expect(report.llm_calls).toBe(0);
    expect(report.integrity.duplicate_result_ids.length).toBe(0);

    const listRules = runCli(['list-rules', '--format', 'json']);
    expect(listRules.status).toBe(0);
    const rules = JSON.parse(listRules.stdout) as Array<{ rule_id: string; sha256: string }>;
    expect(rules.length).toBe(14);
    for (const r of rules) {
      expect(r.sha256).toMatch(/^[a-f0-9]{64}$/);
    }

    const ev = runCli(['get-evidence', '--rule', 'JP-ISSUER-07-FUTURE-REG', '--format', 'json']);
    expect(ev.status).toBe(0);
    const evObj = JSON.parse(ev.stdout) as { rule_id: string };
    expect(evObj.rule_id).toBe('JP-ISSUER-07-FUTURE-REG');

    const evTNum = runCli(['get-evidence', '--rule', 'JP-INV-05-T-NUMBER', '--format', 'json']);
    expect(evTNum.status).toBe(0);
    const evTNumObj = JSON.parse(evTNum.stdout) as { rule_id: string; evidence: unknown[] };
    expect(evTNumObj.rule_id).toBe('JP-INV-05-T-NUMBER');
    expect(evTNumObj.evidence.length).toBe(3);
  });

  it('enforces NDJSON exit codes 2 (REVIEW), 1 (FAIL), and 0 (PASS) for JP-ISSUER-07 policies', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'takumi-cross-host-jp07-'));
    try {
      const baseRecord = {
        registration_number: 'T9990000000004',
        reference_date: '2026-11-30',
        data_as_of: '2026-11-30',
        nta_zenken_future_date_confirmed: true,
        source_rows: [
          {
            sequence_number: 1,
            process: '01',
            kind: '2',
            registration_date: '2027-04-01',
            update_date: '2026-11-20',
            cancel_date: null,
            expire_date: null,
            latest: '1',
          },
        ],
        observed_lookup: {
          kind: 'ok',
          status: 'registered',
          was_registered_on_reference_date: false,
        },
      };

      const undecidedPath = join(tmp, 'undecided.ndjson');
      writeFileSync(
        undecidedPath,
        JSON.stringify({ ...baseRecord, future_registration_policy: 'undecided' }) + '\n',
        'utf8',
      );
      expect(runCli(['verify', '--profile', 'jp-issuer', '--input', undecidedPath]).status).toBe(2);

      const strictPath = join(tmp, 'strict.ndjson');
      writeFileSync(
        strictPath,
        JSON.stringify({ ...baseRecord, future_registration_policy: 'strict_as_of' }) + '\n',
        'utf8',
      );
      expect(runCli(['verify', '--profile', 'jp-issuer', '--input', strictPath]).status).toBe(1);

      const warnPath = join(tmp, 'warn.ndjson');
      writeFileSync(
        warnPath,
        JSON.stringify({
          ...baseRecord,
          future_registration_policy: 'warn_compatible',
          observed_lookup: {
            ...baseRecord.observed_lookup,
            warnings: ['FUTURE_REGISTRATION_DATE'],
          },
        }) + '\n',
        'utf8',
      );
      expect(runCli(['verify', '--profile', 'jp-issuer', '--input', warnPath]).status).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('boots bundled MCP server (bundle/server.mjs) in an isolated temp dir with ZERO node_modules and ZERO dist/', async () => {
    const bundleServer = join(process.cwd(), 'bundle', 'server.mjs');
    const bundleUi = join(process.cwd(), 'bundle', 'ui', 'result.html');
    const srcUi = join(process.cwd(), 'server', 'ui', 'result.html');

    expect(readFileSync(bundleUi, 'utf8')).toBe(readFileSync(srcUi, 'utf8'));
    expect(readFileSync(bundleServer, 'utf8')).not.toContain('evaluator/unseen');

    const tmp = mkdtempSync(join(tmpdir(), 'takumi-zero-deps-'));
    try {
      mkdirSync(join(tmp, 'ui'), { recursive: true });
      copyFileSync(bundleServer, join(tmp, 'server.mjs'));
      copyFileSync(bundleUi, join(tmp, 'ui', 'result.html'));

      const transport = new StdioClientTransport({
        command: process.execPath,
        args: ['--preserve-symlinks', join(tmp, 'server.mjs')],
        cwd: tmp,
      });
      const client = new Client({ name: 'takumi-zero-deps-test', version: '0.1.0' });
      await client.connect(transport);
      try {
        const list = await client.listTools();
        expect(list.tools.map((t) => t.name).sort()).toEqual([
          'takumi_compare_results',
          'takumi_get_evidence',
          'takumi_list_rules',
          'takumi_verify_case',
          'takumi_verify_xml',
        ]);

        const ui = await client.readResource({ uri: 'ui://takumi-loop/result.html' });
        expect(ui.contents[0]?.mimeType).toBe('text/html;profile=mcp-app');
        const html = 'text' in (ui.contents[0] ?? {}) ? String((ui.contents[0] as { text: string }).text) : '';
        expect(html).toContain('Takumi Loop（匠）');

        const failRes = await client.callTool({
          name: 'takumi_verify_case',
          arguments: { case_id: 'inv01-gecs-with-geps-fail' },
        });
        expect(failRes.isError).toBeFalsy();
        const failObj = failRes.structuredContent as {
          overall_status: string;
          exit_code: number;
          llm_calls: number;
        };
        expect(failObj.overall_status).toBe('FAIL');
        expect(failObj.exit_code).toBe(1);
        expect(failObj.llm_calls).toBe(0);

        const xmlPass = await client.callTool({
          name: 'takumi_verify_xml',
          arguments: {
            xml: readFileSync(join(process.cwd(), 'examples', 'jp-invoice', 'xml', 'geps-valid.xml'), 'utf8'),
            buyer_designated_destination: 'GEPS',
            expected_id: '2026-00012345',
            rounding_mode: 'round_half_up',
          },
        });
        expect(xmlPass.isError).toBeFalsy();
        const xmlObj = xmlPass.structuredContent as {
          overall_status: string;
          exit_code: number;
          llm_calls: number;
        };
        expect(xmlObj.overall_status).toBe('PASS');
        expect(xmlObj.exit_code).toBe(0);
        expect(xmlObj.llm_calls).toBe(0);
      } finally {
        await client.close();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
