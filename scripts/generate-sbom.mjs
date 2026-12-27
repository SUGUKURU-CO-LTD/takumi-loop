#!/usr/bin/env node
/**
 * Zero-dependency CycloneDX 1.5 SBOM generator & validator for Takumi Loop.
 *
 * Collects root package metadata, runtime npm dependencies declared in
 * `package.json` (`dependencies`) plus their transitive runtime dependencies
 * from `node_modules`, and SHA-256 digests for distributable bundle artifacts
 * (`bundle/server.mjs` and `bundle/ui/result.html`).
 *
 * Usage:
 *   node scripts/generate-sbom.mjs [--out reports/sbom.cdx.json]
 *   node scripts/generate-sbom.mjs --check
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
const DEFAULT_OUT = join(ROOT_DIR, 'reports', 'sbom.cdx.json');
const BUNDLE_ARTIFACTS = ['bundle/server.mjs', 'bundle/ui/result.html'];
const REQUIRED_RUNTIME_DEPS = ['@modelcontextprotocol/ext-apps', '@modelcontextprotocol/sdk', 'zod'];
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function parseArgs(argv) {
  let checkOnly = false;
  let outPath = DEFAULT_OUT;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      checkOnly = true;
    } else if (arg === '--out' && i + 1 < argv.length) {
      outPath = resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--out=')) {
      outPath = resolve(process.cwd(), arg.slice('--out='.length));
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { checkOnly, outPath };
}

function sha256Hex(bufferOrString) {
  return createHash('sha256').update(bufferOrString).digest('hex');
}

function toNpmPurl(name, version) {
  if (name.startsWith('@')) {
    const slashIdx = name.indexOf('/');
    if (slashIdx > 1) {
      const scope = name.slice(0, slashIdx);
      const pkgName = name.slice(slashIdx + 1);
      return `pkg:npm/${encodeURIComponent(scope)}/${encodeURIComponent(pkgName)}@${encodeURIComponent(version)}`;
    }
  }
  return `pkg:npm/${encodeURIComponent(name)}@${encodeURIComponent(version)}`;
}

function normalizeLicenses(pkgJson) {
  if (typeof pkgJson.license === 'string' && pkgJson.license.trim()) {
    const expr = pkgJson.license.trim();
    if (/[() ]/.test(expr)) {
      return [{ expression: expr }];
    }
    return [{ license: { id: expr } }];
  }
  if (pkgJson.license && typeof pkgJson.license === 'object' && typeof pkgJson.license.type === 'string') {
    return [{ license: { id: pkgJson.license.type.trim() } }];
  }
  if (Array.isArray(pkgJson.licenses) && pkgJson.licenses.length > 0) {
    const items = pkgJson.licenses
      .map((entry) => {
        if (typeof entry === 'string' && entry.trim()) return { license: { id: entry.trim() } };
        if (entry && typeof entry.type === 'string' && entry.type.trim()) {
          return { license: { id: entry.type.trim() } };
        }
        return null;
      })
      .filter(Boolean);
    if (items.length > 0) return items;
  }
  return [{ license: { name: 'UNKNOWN' } }];
}

function resolvePackageDir(pkgName, fromDir) {
  let current = fromDir;
  while (true) {
    const candidate = join(current, 'node_modules', ...pkgName.split('/'));
    if (existsSync(join(candidate, 'package.json'))) {
      return candidate;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  const rootCandidate = join(ROOT_DIR, 'node_modules', ...pkgName.split('/'));
  if (existsSync(join(rootCandidate, 'package.json'))) {
    return rootCandidate;
  }
  return null;
}

function collectRuntimeComponents(rootPkg) {
  const seenKeys = new Set();
  const components = [];
  const missingDeps = [];

  const rootDeps = Object.keys(rootPkg.dependencies ?? {}).sort();
  const queue = rootDeps.map((name) => ({ name, fromDir: ROOT_DIR }));

  while (queue.length > 0) {
    const { name, fromDir } = queue.shift();
    const pkgDir = resolvePackageDir(name, fromDir);
    if (!pkgDir) {
      missingDeps.push(name);
      continue;
    }

    const pkgJsonPath = join(pkgDir, 'package.json');
    const rawBytes = readFileSync(pkgJsonPath);
    const pkgJson = JSON.parse(rawBytes.toString('utf8'));
    const version = typeof pkgJson.version === 'string' ? pkgJson.version : '0.0.0';
    const dedupeKey = `${pkgJson.name ?? name}@${version}`;

    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const resolvedName = typeof pkgJson.name === 'string' ? pkgJson.name : name;
    const purl = toNpmPurl(resolvedName, version);
    components.push({
      type: 'library',
      'bom-ref': purl,
      name: resolvedName,
      version,
      scope: 'required',
      purl,
      licenses: normalizeLicenses(pkgJson),
      hashes: [
        {
          alg: 'SHA-256',
          content: sha256Hex(rawBytes),
        },
      ],
    });

    const realPkgDir = realpathSync(pkgDir);
    const childDeps = Object.keys(pkgJson.dependencies ?? {}).sort();
    for (const childName of childDeps) {
      queue.push({ name: childName, fromDir: realPkgDir });
    }
  }

  return { components, missingDeps };
}

function collectBundleComponents(rootVersion) {
  const components = [];
  const missingArtifacts = [];

  for (const relPath of BUNDLE_ARTIFACTS) {
    const absPath = join(ROOT_DIR, relPath);
    if (!existsSync(absPath)) {
      missingArtifacts.push(relPath);
      continue;
    }
    const bytes = readFileSync(absPath);
    const digest = sha256Hex(bytes);
    components.push({
      type: 'file',
      'bom-ref': `file:${relPath}`,
      name: relPath,
      version: rootVersion,
      purl: `pkg:generic/${encodeURIComponent('takumi-loop')}/${relPath}@${encodeURIComponent(rootVersion)}`,
      licenses: [{ license: { id: 'Apache-2.0' } }],
      hashes: [
        {
          alg: 'SHA-256',
          content: digest,
        },
      ],
    });
  }

  return { components, missingArtifacts };
}

function deriveDeterministicSerialNumber(payloadForHash) {
  const hex = sha256Hex(JSON.stringify(payloadForHash));
  const part1 = hex.slice(0, 8);
  const part2 = hex.slice(8, 12);
  const part3 = `5${hex.slice(13, 16)}`;
  const variantNibble = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const part4 = `${variantNibble}${hex.slice(17, 20)}`;
  const part5 = hex.slice(20, 32);
  return `urn:uuid:${part1}-${part2}-${part3}-${part4}-${part5}`;
}

function generateSbom() {
  const rootPkgBytes = readFileSync(join(ROOT_DIR, 'package.json'));
  const rootPkg = JSON.parse(rootPkgBytes.toString('utf8'));
  const rootName = rootPkg.name;
  const rootVersion = rootPkg.version;

  const { components: runtimeComponents, missingDeps } = collectRuntimeComponents(rootPkg);
  const { components: bundleComponents, missingArtifacts } = collectBundleComponents(rootVersion);

  const components = [...runtimeComponents, ...bundleComponents].sort((a, b) => {
    if (a.type !== b.type) return a.type.localeCompare(b.type);
    return a['bom-ref'].localeCompare(b['bom-ref']);
  });

  const metadata = {
    tools: [
      {
        vendor: 'SUGUKURU Co., Ltd.',
        name: 'takumi-loop-sbom-generator',
        version: rootVersion,
      },
    ],
    component: {
      type: 'application',
      'bom-ref': toNpmPurl(rootName, rootVersion),
      name: rootName,
      version: rootVersion,
      purl: toNpmPurl(rootName, rootVersion),
      licenses: normalizeLicenses(rootPkg),
      hashes: [
        {
          alg: 'SHA-256',
          content: sha256Hex(rootPkgBytes),
        },
      ],
    },
  };

  const sbom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: deriveDeterministicSerialNumber({ metadata, components }),
    version: 1,
    metadata,
    components,
  };

  return { sbom, rootPkg, missingDeps, missingArtifacts };
}

function validateSbom(sbom, rootPkg, missingDeps, missingArtifacts) {
  const errors = [];

  if (sbom.bomFormat !== 'CycloneDX') errors.push(`bomFormat must be "CycloneDX", got "${sbom.bomFormat}"`);
  if (sbom.specVersion !== '1.5') errors.push(`specVersion must be "1.5", got "${sbom.specVersion}"`);
  if (sbom.version !== 1) errors.push(`version must be 1, got "${sbom.version}"`);
  if (sbom.metadata?.component?.name !== rootPkg.name) {
    errors.push(`metadata.component.name mismatch: "${sbom.metadata?.component?.name}" vs "${rootPkg.name}"`);
  }
  if (sbom.metadata?.component?.version !== rootPkg.version) {
    errors.push(`metadata.component.version mismatch: "${sbom.metadata?.component?.version}" vs "${rootPkg.version}"`);
  }
  if (!Array.isArray(sbom.components) || sbom.components.length === 0) {
    errors.push('components array must be non-empty');
  }
  if (missingDeps.length > 0) {
    errors.push(`missing runtime dependencies in node_modules: ${missingDeps.join(', ')}`);
  }
  if (missingArtifacts.length > 0) {
    errors.push(`missing bundle artifacts: ${missingArtifacts.join(', ')}`);
  }

  for (const dep of REQUIRED_RUNTIME_DEPS) {
    if (!sbom.components.some((c) => c.type === 'library' && c.name === dep)) {
      errors.push(`required runtime dependency missing from SBOM: ${dep}`);
    }
  }
  for (const relPath of BUNDLE_ARTIFACTS) {
    if (!sbom.components.some((c) => c.type === 'file' && c.name === relPath)) {
      errors.push(`required bundle artifact missing from SBOM: ${relPath}`);
    }
  }

  for (const comp of sbom.components) {
    if (!comp.name || typeof comp.name !== 'string') errors.push(`component missing name: ${comp['bom-ref']}`);
    if (!comp.version || typeof comp.version !== 'string') {
      errors.push(`component missing version: ${comp.name}`);
    }
    if (!comp.purl || typeof comp.purl !== 'string' || !comp.purl.startsWith('pkg:')) {
      errors.push(`component has invalid purl: ${comp.name} (${comp.purl})`);
    }
    if (!Array.isArray(comp.licenses) || comp.licenses.length === 0) {
      errors.push(`component missing licenses: ${comp.name}`);
    }
    if (!Array.isArray(comp.hashes) || comp.hashes.length === 0) {
      errors.push(`component missing hashes: ${comp.name}`);
    } else {
      for (const h of comp.hashes) {
        if (h.alg !== 'SHA-256' || typeof h.content !== 'string' || !SHA256_HEX_RE.test(h.content)) {
          errors.push(`component has invalid SHA-256 hash: ${comp.name}`);
        }
      }
    }
  }

  return errors;
}

function main() {
  const { checkOnly, outPath } = parseArgs(process.argv.slice(2));
  const { sbom, rootPkg, missingDeps, missingArtifacts } = generateSbom();
  const errors = validateSbom(sbom, rootPkg, missingDeps, missingArtifacts);

  const libraryCount = sbom.components.filter((c) => c.type === 'library').length;
  const fileCount = sbom.components.filter((c) => c.type === 'file').length;
  const bundleHashes = Object.fromEntries(
    sbom.components
      .filter((c) => c.type === 'file')
      .map((c) => [c.name, c.hashes?.[0]?.content ?? null]),
  );

  if (errors.length > 0) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          bomFormat: sbom.bomFormat,
          specVersion: sbom.specVersion,
          version: sbom.metadata.component.version,
          errors,
        },
        null,
        2,
      ),
    );
    process.exit(1);
  }

  if (!checkOnly) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(sbom, null, 2)}\n`, 'utf8');
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        mode: checkOnly ? 'check' : 'write',
        output: checkOnly ? null : outPath,
        bomFormat: sbom.bomFormat,
        specVersion: sbom.specVersion,
        serialNumber: sbom.serialNumber,
        component: `${sbom.metadata.component.name}@${sbom.metadata.component.version}`,
        runtime_libraries: libraryCount,
        bundle_files: fileCount,
        total_components: sbom.components.length,
        required_deps_present: REQUIRED_RUNTIME_DEPS,
        bundle_hashes: bundleHashes,
      },
      null,
      2,
    ),
  );
}

main();
