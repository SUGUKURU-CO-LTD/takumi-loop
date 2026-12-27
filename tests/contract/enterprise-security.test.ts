import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = process.cwd();
const BUNDLE_SERVER_PATH = join(ROOT_DIR, 'bundle', 'server.mjs');
const BUNDLE_UI_PATH = join(ROOT_DIR, 'bundle', 'ui', 'result.html');
const PACKAGE_JSON_PATH = join(ROOT_DIR, 'package.json');
const SBOM_SCRIPT_PATH = join(ROOT_DIR, 'scripts', 'generate-sbom.mjs');

const FORBIDDEN_MODULES = ['http', 'https', 'net', 'tls', 'dns', 'dgram', 'child_process'];
const ALLOWED_NODE_BUILTINS = new Set([
  'node:crypto',
  'node:fs',
  'node:module',
  'node:path',
  'node:process',
  'node:url',
]);

describe('Enterprise security & supply-chain contract', () => {
  it('bundle/server.mjs has zero outbound network or process-exec imports, zero fetch(), and zero evaluator references', () => {
    const bundle = readFileSync(BUNDLE_SERVER_PATH, 'utf8');
    expect(bundle.trim().length).toBeGreaterThan(0);

    // Every static import must be an allowlisted local Node built-in.
    const staticImports = [...bundle.matchAll(/^\s*import\s+[^'"]*?from\s*['"]([^'"]+)['"]/gm)].map(
      (match) => match[1]!,
    );
    expect(staticImports.length).toBeGreaterThan(0);
    for (const specifier of staticImports) {
      expect(ALLOWED_NODE_BUILTINS.has(specifier)).toBe(true);
    }

    // Explicitly block forbidden network / process modules across static, dynamic, and require() forms.
    const modAlt = FORBIDDEN_MODULES.join('|');
    const forbiddenImportRe = new RegExp(
      `\\bfrom\\s*['"](?:node:)?(?:${modAlt})['"]|\\brequire\\s*\\(\\s*['"](?:node:)?(?:${modAlt})['"]\\s*\\)|\\bimport\\s*\\(\\s*['"](?:node:)?(?:${modAlt})['"]\\s*\\)`,
    );
    expect(forbiddenImportRe.test(bundle)).toBe(false);

    // Zero outbound fetch() calls.
    expect(/\bfetch\s*\(/.test(bundle)).toBe(false);

    // Zero references to evaluator/ or evaluator/unseen.
    expect(bundle).not.toContain('evaluator/');
    expect(bundle).not.toContain('evaluator/unseen');
  });

  it('bundle/ui/result.html contains no external script tags or external HTTP stylesheets', () => {
    const html = readFileSync(BUNDLE_UI_PATH, 'utf8');
    expect(html.trim().length).toBeGreaterThan(0);
    expect(html).not.toMatch(/<script[^>]+src\s*=/i);
    expect(html).not.toMatch(/<link[^>]+href\s*=\s*['"]?https?:/i);
    expect(html).not.toMatch(/@import\s+url\s*\(\s*['"]?https?:/i);
  });

  it('npm pack --dry-run includes .cursor-plugin manifests and excludes evaluator/, tests/, .isolated/, and reports/', () => {
    const rawJson = execFileSync('npm', ['pack', '--dry-run', '--json'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    const parsed = JSON.parse(rawJson) as Array<{ files: Array<{ path: string }> }>;
    expect(parsed.length).toBeGreaterThan(0);
    const paths = parsed[0]!.files.map((entry) => entry.path.replaceAll('\\', '/'));

    expect(paths).toContain('.cursor-plugin/plugin.json');
    expect(paths).toContain('.cursor-plugin/mcp.json');

    for (const forbiddenPrefix of ['evaluator/', 'tests/', '.isolated/', 'reports/']) {
      expect(paths.filter((p) => p.startsWith(forbiddenPrefix))).toEqual([]);
    }
  });

  it('scripts/generate-sbom.mjs --check exits 0 and validates CycloneDX 1.5 metadata and hashes', () => {
    const rootPkg = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8')) as {
      name: string;
      version: string;
    };
    const stdout = execFileSync(process.execPath, [SBOM_SCRIPT_PATH, '--check'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    const summary = JSON.parse(stdout) as {
      ok: boolean;
      bomFormat: string;
      specVersion: string;
      component: string;
      required_deps_present: string[];
      bundle_hashes: Record<string, string>;
    };

    expect(summary.ok).toBe(true);
    expect(summary.bomFormat).toBe('CycloneDX');
    expect(summary.specVersion).toBe('1.5');
    expect(summary.component).toBe(`${rootPkg.name}@${rootPkg.version}`);
    expect(summary.required_deps_present).toEqual([
      '@modelcontextprotocol/ext-apps',
      '@modelcontextprotocol/sdk',
      'zod',
    ]);
    expect(summary.bundle_hashes['bundle/server.mjs']).toMatch(/^[0-9a-f]{64}$/);
    expect(summary.bundle_hashes['bundle/ui/result.html']).toMatch(/^[0-9a-f]{64}$/);
  });
});
