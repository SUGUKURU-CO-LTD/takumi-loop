import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(join(ROOT, relativePath), 'utf8')) as T;
}

describe('Plugin manifest parity (Antigravity + Cursor)', () => {
  it('keeps package.json, plugin.json, and .cursor-plugin/plugin.json versions and licenses in sync', () => {
    const pkg = readJson<{ version: string; license: string }>('package.json');
    const agy = readJson<{ name: string; version: string; license: string; logo: string }>(
      'plugin.json',
    );
    const cursor = readJson<{
      name: string;
      version: string;
      license: string;
      logo: string;
      mcpServers: string;
      skills: string;
    }>('.cursor-plugin/plugin.json');

    expect(agy.name).toBe('takumi-loop');
    expect(cursor.name).toBe(agy.name);
    expect(agy.version).toBe(pkg.version);
    expect(cursor.version).toBe(pkg.version);
    expect(agy.license).toBe(pkg.license);
    expect(cursor.license).toBe(pkg.license);

    expect(existsSync(join(ROOT, agy.logo))).toBe(true);
    expect(existsSync(join(ROOT, cursor.logo))).toBe(true);
    expect(existsSync(join(ROOT, cursor.mcpServers))).toBe(true);
    expect(existsSync(join(ROOT, cursor.skills))).toBe(true);
  });

  it('points both Antigravity and Cursor MCP manifests at the portable zero-dependency bundle', () => {
    const agyMcp = readJson<{ mcpServers: Record<string, { command: string; args: string[] }> }>(
      'mcp_config.json',
    );
    const cursorMcp = readJson<{
      mcpServers: Record<string, { command: string; args: string[] }>;
    }>('.cursor-plugin/mcp.json');

    const agyServer = agyMcp.mcpServers['takumi-loop'];
    const cursorServer = cursorMcp.mcpServers['takumi-loop'];

    expect(agyServer?.command).toBe('node');
    expect(agyServer?.args).toEqual(['${PLUGIN_ROOT}/bundle/server.mjs']);

    expect(cursorServer?.command).toBe('node');
    expect(cursorServer?.args).toEqual(['${CURSOR_PLUGIN_ROOT}/bundle/server.mjs']);

    for (const raw of [JSON.stringify(agyMcp), JSON.stringify(cursorMcp)]) {
      expect(raw).not.toMatch(/[A-Za-z]:\\\\|\/Users\/|\/home\//);
    }
  });

  it('includes npm registry metadata and valid subpath exports in package.json', () => {
    const pkg = readJson<{
      homepage?: string;
      repository?: { type?: string; url?: string };
      bugs?: { url?: string };
      keywords?: string[];
      exports: Record<string, string>;
    }>('package.json');

    expect(pkg.homepage).toMatch(/^https:\/\/github\.com\/SUGUKURU-CO-LTD\/takumi-loop/);
    expect(pkg.repository?.type).toBe('git');
    expect(pkg.repository?.url).toBe('git+https://github.com/SUGUKURU-CO-LTD/takumi-loop.git');
    expect(pkg.bugs?.url).toBe('https://github.com/SUGUKURU-CO-LTD/takumi-loop/issues');
    expect(Array.isArray(pkg.keywords) && pkg.keywords.length >= 10).toBe(true);

    expect(pkg.exports['./adapters/jp-t-number']).toBe('./dist/core/adapters/jp-t-number.js');
    expect(pkg.exports['./version']).toBe('./dist/core/version.js');

    for (const [, target] of Object.entries(pkg.exports)) {
      const tsSource = target.replace(/^\.\/dist\//, '').replace(/\.js$/, '.ts');
      expect(existsSync(join(ROOT, tsSource))).toBe(true);
    }
  });
});
