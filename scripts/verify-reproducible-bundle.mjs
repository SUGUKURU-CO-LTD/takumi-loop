#!/usr/bin/env node
/**
 * Deterministic reproducible-build verifier for Takumi Loop MCP server bundles.
 *
 * Runs `node scripts/build-bundle.mjs` twice consecutively, compares the
 * SHA-256 digests of `bundle/server.mjs` and `bundle/ui/result.html` byte for
 * byte, asserts non-empty output, and verifies zero references to `evaluator/`.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
const BUILD_SCRIPT = join(SCRIPT_DIR, 'build-bundle.mjs');
const TARGETS = ['bundle/server.mjs', 'bundle/ui/result.html'];

function snapshotArtifacts() {
  const result = {};
  for (const relPath of TARGETS) {
    const absPath = join(ROOT_DIR, relPath);
    if (!existsSync(absPath)) {
      throw new Error(`Expected build artifact missing: ${relPath}`);
    }
    const bytes = readFileSync(absPath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    result[relPath] = {
      bytes: statSync(absPath).size,
      sha256,
    };
  }
  return result;
}

function runBundleBuild() {
  execFileSync(process.execPath, [BUILD_SCRIPT], {
    cwd: ROOT_DIR,
    stdio: 'pipe',
    encoding: 'utf8',
  });
}

function main() {
  runBundleBuild();
  const run1 = snapshotArtifacts();

  runBundleBuild();
  const run2 = snapshotArtifacts();

  const serverText = readFileSync(join(ROOT_DIR, 'bundle', 'server.mjs'), 'utf8');
  const evaluatorMatches = serverText.match(/evaluator\//g) ?? [];
  const evaluatorRefCount = evaluatorMatches.length;

  const artifacts = {};
  let allMatch = true;
  const errors = [];

  for (const relPath of TARGETS) {
    const a = run1[relPath];
    const b = run2[relPath];
    const match = a.sha256 === b.sha256 && a.bytes === b.bytes;
    const nonEmpty = a.bytes > 0 && b.bytes > 0;
    artifacts[relPath] = {
      bytes: b.bytes,
      sha256_run1: a.sha256,
      sha256_run2: b.sha256,
      match,
      non_empty: nonEmpty,
    };
    if (!match) {
      allMatch = false;
      errors.push(`SHA-256 mismatch for ${relPath}: ${a.sha256} !== ${b.sha256}`);
    }
    if (!nonEmpty) {
      allMatch = false;
      errors.push(`Artifact is empty: ${relPath}`);
    }
  }

  if (serverText.trim().length === 0) {
    allMatch = false;
    errors.push('bundle/server.mjs is whitespace-only');
  }

  if (evaluatorRefCount > 0) {
    allMatch = false;
    errors.push(`bundle/server.mjs contains ${evaluatorRefCount} reference(s) to evaluator/`);
  }

  console.log(
    JSON.stringify(
      {
        ok: allMatch,
        reproducible: allMatch && errors.length === 0,
        evaluator_ref_count: evaluatorRefCount,
        artifacts,
        ...(errors.length > 0 ? { errors } : {}),
      },
      null,
      2,
    ),
  );

  if (!allMatch) {
    process.exit(1);
  }
}

main();
