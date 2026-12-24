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
});
