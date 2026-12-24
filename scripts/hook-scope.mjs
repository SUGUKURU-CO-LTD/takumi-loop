/**
 * Workspace scope helpers for Takumi Loop Marketplace-safe hooks.
 *
 * Ensures blocking PreToolUse guards and Stop advisories only activate inside:
 * - the `takumi-loop` repository itself,
 * - workspaces that explicitly opt in (`.takumi-loop.json`, `takumi.config.json`,
 *   or `@sugukuru/takumi-loop` in `package.json`),
 * - explicit global override (`TAKUMI_HOOKS_SCOPE=all`), or
 * - synthetic/missing cwd payloads (contract test harnesses).
 *
 * Unrelated real user projects remain unaffected when the plugin is installed globally.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const MAX_PARENT_WALK = 6;
const OPT_IN_FILES = ['.takumi-loop.json', 'takumi.config.json'];
const PROJECT_MARKERS = ['.git', 'package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'pom.xml'];

function safeReadJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function walkAncestors(startDir) {
  const dirs = [];
  let cur = resolve(startDir);
  for (let i = 0; i <= MAX_PARENT_WALK; i += 1) {
    dirs.push(cur);
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return dirs;
}

export function isTakumiManagedWorkspace(agentCwd) {
  if (process.env.TAKUMI_HOOKS_SCOPE === 'all') {
    return true;
  }
  if (!agentCwd || typeof agentCwd !== 'string' || !existsSync(agentCwd)) {
    return true;
  }

  for (const dir of walkAncestors(agentCwd)) {
    for (const marker of OPT_IN_FILES) {
      if (existsSync(join(dir, marker))) {
        return true;
      }
    }
    if (existsSync(join(dir, 'core', 'rules', 'registry.ts'))) {
      return true;
    }
    const pluginPath = join(dir, 'plugin.json');
    if (existsSync(pluginPath)) {
      const pluginJson = safeReadJson(pluginPath);
      if (pluginJson?.name === 'takumi-loop') {
        return true;
      }
    }
    const pkgPath = join(dir, 'package.json');
    if (existsSync(pkgPath)) {
      const pkg = safeReadJson(pkgPath);
      if (
        pkg?.name === '@sugukuru/takumi-loop' ||
        Boolean(pkg?.dependencies?.['@sugukuru/takumi-loop']) ||
        Boolean(pkg?.devDependencies?.['@sugukuru/takumi-loop'])
      ) {
        return true;
      }
    }
  }

  return false;
}

export function hasUnrelatedProjectMarker(agentCwd) {
  if (!agentCwd || typeof agentCwd !== 'string' || !existsSync(agentCwd)) {
    return false;
  }
  if (isTakumiManagedWorkspace(agentCwd)) {
    return false;
  }

  for (const dir of walkAncestors(agentCwd)) {
    for (const marker of PROJECT_MARKERS) {
      if (existsSync(join(dir, marker))) {
        return true;
      }
    }
  }

  return false;
}
