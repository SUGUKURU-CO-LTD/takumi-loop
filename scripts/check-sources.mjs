#!/usr/bin/env node
/**
 * Zero-dependency online source-freshness monitor for Takumi Loop rules.
 *
 * Reads RULES from built `dist/core/rules/index.js`, deduplicates all
 * `source_url` entries (including `evidence[].source_url`, fragment-stripped),
 * and verifies reachability & freshness headers (`ETag`, `Last-Modified`,
 * `Content-Length`, HTTP status).
 *
 * Usage:
 *   node scripts/check-sources.mjs --offline-dry-run
 *   node scripts/check-sources.mjs [--report reports/source-freshness-report.json]
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
const DIST_RULES_PATH = join(ROOT_DIR, 'dist', 'core', 'rules', 'index.js');
const REQUEST_TIMEOUT_MS = 10_000;

function parseArgs(argv) {
  let offlineDryRun = false;
  let reportPath = join(ROOT_DIR, 'reports', 'source-freshness-report.json');

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--offline-dry-run') {
      offlineDryRun = true;
    } else if (arg === '--report' && i + 1 < argv.length) {
      reportPath = resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--report=')) {
      reportPath = resolve(process.cwd(), arg.slice('--report='.length));
    }
  }

  return { offlineDryRun, reportPath };
}

function normalizeUrlForFetch(rawUrl) {
  const parsed = new URL(rawUrl);
  parsed.hash = '';
  return parsed.toString();
}

function collectUniqueUrls(rules) {
  const byUrl = new Map();

  const record = (rawUrl, ruleId, retrievedAt) => {
    if (!rawUrl || typeof rawUrl !== 'string') return;
    let normalized;
    try {
      normalized = normalizeUrlForFetch(rawUrl);
    } catch {
      return;
    }
    const entry = byUrl.get(normalized) ?? {
      url: normalized,
      rule_ids: new Set(),
      retrieved_at_dates: new Set(),
    };
    entry.rule_ids.add(ruleId);
    if (retrievedAt) entry.retrieved_at_dates.add(retrievedAt);
    byUrl.set(normalized, entry);
  };

  for (const rule of rules) {
    record(rule.source_url, rule.rule_id, rule.retrieved_at);
    if (Array.isArray(rule.evidence)) {
      for (const ev of rule.evidence) {
        record(ev.source_url, rule.rule_id, ev.retrieved_at);
      }
    }
  }

  return [...byUrl.values()]
    .map((entry) => ({
      url: entry.url,
      rule_ids: [...entry.rule_ids].sort(),
      retrieved_at_dates: [...entry.retrieved_at_dates].sort(),
    }))
    .sort((a, b) => a.url.localeCompare(b.url));
}

async function fetchWithTimeout(url, method) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method,
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'user-agent': 'takumi-loop-source-monitor/0.3.0 (+https://github.com/SUGUKURU-CO-LTD/takumi-loop)',
      },
    });
    if (method === 'GET' && res.body) {
      await res.body.cancel().catch(() => {});
    }
    return {
      ok: res.ok,
      status: res.status,
      method,
      final_url: res.url,
      content_type: res.headers.get('content-type'),
      content_length: res.headers.get('content-length'),
      etag: res.headers.get('etag'),
      last_modified: res.headers.get('last-modified'),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkSingleUrl(entry) {
  const startedAt = Date.now();
  try {
    let result = await fetchWithTimeout(entry.url, 'HEAD');
    // Some government servers reject HEAD with 403/405/501; fall back to GET + cancel.
    if (!result.ok && (result.status === 403 || result.status === 405 || result.status === 501)) {
      result = await fetchWithTimeout(entry.url, 'GET');
    }
    return {
      ...entry,
      ...result,
      elapsed_ms: Date.now() - startedAt,
      error: result.ok ? null : `HTTP ${result.status}`,
    };
  } catch (err) {
    return {
      ...entry,
      ok: false,
      status: null,
      method: 'HEAD',
      final_url: null,
      content_type: null,
      content_length: null,
      etag: null,
      last_modified: null,
      elapsed_ms: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main() {
  const { offlineDryRun, reportPath } = parseArgs(process.argv.slice(2));

  if (!existsSync(DIST_RULES_PATH)) {
    console.error(
      `[check-sources] Built rules module not found at ${DIST_RULES_PATH}. Run "pnpm build" first.`,
    );
    process.exit(1);
  }

  const rulesMod = await import(pathToFileURL(DIST_RULES_PATH).href);
  const rules = rulesMod.RULES ?? [];
  const ruleSetVersion = rulesMod.RULE_SET_VERSION ?? 'unknown';
  const entries = collectUniqueUrls(rules);

  if (offlineDryRun) {
    const summary = {
      mode: 'offline-dry-run',
      rule_set_version: ruleSetVersion,
      rule_count: rules.length,
      unique_url_count: entries.length,
      checked_at: new Date().toISOString(),
      network_requests: 0,
      urls: entries,
    };
    console.log(JSON.stringify(summary, null, 2));
    process.exit(0);
  }

  const results = [];
  for (const entry of entries) {
    results.push(await checkSingleUrl(entry));
  }

  const okCount = results.filter((r) => r.ok).length;
  const failedCount = results.length - okCount;
  const report = {
    mode: 'live',
    rule_set_version: ruleSetVersion,
    rule_count: rules.length,
    unique_url_count: entries.length,
    ok_count: okCount,
    failed_count: failedCount,
    all_ok: failedCount === 0,
    checked_at: new Date().toISOString(),
    results,
  };

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(report, null, 2));

  process.exit(failedCount === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('[check-sources] Fatal error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
