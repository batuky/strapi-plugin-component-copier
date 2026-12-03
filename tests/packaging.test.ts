import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PUBLISHED_PACKAGE_NAME,
  RELEASE_TRACKS,
  buildPublishManifest,
  runNpmPackDryRun,
  stageReleasePackage,
  verifyBuiltBundles,
} from '../scripts/release-packaging.mjs';

const REPO_ROOT = path.resolve(__dirname, '..');
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function readJson(filePath: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Dual Major-Version Release Packaging & Marketplace Metadata (ADR-0002)', () => {
  it('configures complete Strapi Marketplace metadata, MIT license, and zero workspace:* runtime dependencies in both v4 (1.x) and v5 (2.x) manifests', () => {
    const v4Pkg = readJson(path.join(REPO_ROOT, 'packages/strapi-v4/package.json'));
    const v5Pkg = readJson(path.join(REPO_ROOT, 'packages/strapi-v5/package.json'));

    for (const [label, pkg, expectedMajor, expectedTag, expectedFiles] of [
      ['v4', v4Pkg, 1, 'strapi-v4', ['dist', 'strapi-server.js', 'strapi-admin.js']],
      ['v5', v5Pkg, 2, 'latest', ['dist']],
    ] as const) {
      expect(pkg['license'], `${label} license`).toBe('MIT');
      expect(String(pkg['version']), `${label} semver major`).toMatch(
        new RegExp(`^${expectedMajor}\\.\\d+\\.\\d+`),
      );
      expect(pkg['files'], `${label} files allowlist`).toEqual([...expectedFiles]);
      expect(pkg['publishConfig'], `${label} publishConfig`).toEqual({
        access: 'public',
        tag: expectedTag,
      });

      const strapiMeta = pkg['strapi'] as Record<string, unknown>;
      expect(strapiMeta, `${label} strapi metadata`).toMatchObject({
        name: 'component-copier',
        kind: 'plugin',
        displayName: 'Component Copier',
      });
      expect(typeof strapiMeta['description']).toBe('string');
      expect((strapiMeta['description'] as string).trim().length).toBeGreaterThan(20);

      expect(pkg['repository'], `${label} repository`).toMatchObject({
        type: 'git',
        url: expect.stringContaining('batuky/strapi-plugin-component-copier'),
      });
      expect(Array.isArray(pkg['keywords']) && (pkg['keywords'] as string[]).includes('strapi-plugin')).toBe(
        true,
      );

      // Zero workspace:* runtime dependencies (core is bundled into dist/)
      const deps = (pkg['dependencies'] ?? {}) as Record<string, string>;
      for (const [depName, depRange] of Object.entries(deps)) {
        expect(depRange, `${label} runtime dep ${depName} must not use workspace:*`).not.toMatch(
          /^workspace:/,
        );
      }
    }

    // Strapi v4 must NOT bundle peer deps as runtime dependencies
    const v4Deps = (v4Pkg['dependencies'] ?? {}) as Record<string, string>;
    expect(Object.keys(v4Deps)).toEqual([]);
    expect((v4Pkg['peerDependencies'] as Record<string, string>)['@strapi/strapi']).toBe('^4.15.0');
    expect((v5Pkg['peerDependencies'] as Record<string, string>)['@strapi/strapi']).toBe('^5.0.0');
  });

  it('transforms workspace manifests into publish-ready strapi-plugin-component-copier manifests and rejects invalid workspace:* deps or wrong majors', () => {
    const v4Raw = readJson(path.join(REPO_ROOT, 'packages/strapi-v4/package.json'));
    const v5Raw = readJson(path.join(REPO_ROOT, 'packages/strapi-v5/package.json'));

    const v4Pub = buildPublishManifest(v4Raw, 'v4');
    expect(v4Pub.name).toBe(PUBLISHED_PACKAGE_NAME);
    expect(v4Pub.publishConfig).toEqual({ access: 'public', tag: 'strapi-v4' });
    expect(v4Pub.devDependencies).toBeUndefined();
    expect(v4Pub.scripts).toBeUndefined();
    expect(v4Pub.strapi).toMatchObject({ name: 'component-copier', kind: 'plugin' });

    const v5Pub = buildPublishManifest(v5Raw, 'v5');
    expect(v5Pub.name).toBe(PUBLISHED_PACKAGE_NAME);
    expect(v5Pub.publishConfig).toEqual({ access: 'public', tag: 'latest' });
    expect(v5Pub.devDependencies).toBeUndefined();
    expect(v5Pub.scripts).toBeUndefined();
    expect(v5Pub.exports).toEqual(v5Raw['exports']);
    expect(v5Pub.dependencies).toEqual({ 'fractional-indexing': '^3.2.0' });

    // Rejects workspace:* runtime dependency
    expect(() =>
      buildPublishManifest(
        {
          ...v4Raw,
          dependencies: { '@strapi-plugin-component-copier/core': 'workspace:*' },
        },
        'v4',
      ),
    ).toThrow(/workspace:/);

    // Rejects major version mismatch (e.g., 2.x published on v4 track)
    expect(() => buildPublishManifest({ ...v4Raw, version: '2.0.0' }, 'v4')).toThrow(/major/i);
  });

  it('verifies compiled v4 and v5 bundles inline core cleanly without bundling Strapi or React peer dependencies', () => {
    const v4Result = verifyBuiltBundles(path.join(REPO_ROOT, RELEASE_TRACKS.v4.packageDir), 'v4');
    expect(v4Result.ok, v4Result.errors.join('\n')).toBe(true);
    expect(v4Result.checkedFiles).toEqual(
      expect.arrayContaining(['dist/server/index.js', 'dist/admin/index.js']),
    );

    const v5Result = verifyBuiltBundles(path.join(REPO_ROOT, RELEASE_TRACKS.v5.packageDir), 'v5');
    expect(v5Result.ok, v5Result.errors.join('\n')).toBe(true);
    expect(v5Result.checkedFiles).toEqual(
      expect.arrayContaining([
        'dist/server/index.js',
        'dist/server/index.mjs',
        'dist/admin/index.js',
        'dist/admin/index.mjs',
      ]),
    );
  });

  it('stages both v4 (1.x) and v5 (2.x) release packages and produces clean npm pack --dry-run tarballs', () => {
    for (const track of ['v4', 'v5'] as const) {
      const stageDir = createTempDir(`copier-pack-${track}-`);
      const staged = stageReleasePackage({
        repoRoot: REPO_ROOT,
        track,
        outDir: stageDir,
      });

      expect(staged.manifest.name).toBe(PUBLISHED_PACKAGE_NAME);
      expect(fs.existsSync(path.join(stageDir, 'README.md'))).toBe(true);
      expect(fs.existsSync(path.join(stageDir, 'LICENSE'))).toBe(true);

      const tarball = runNpmPackDryRun(stageDir) as {
        name: string;
        version: string;
        files: Array<{ path: string }>;
      };

      expect(tarball.name).toBe(PUBLISHED_PACKAGE_NAME);
      const expectedMajor = track === 'v4' ? '1.' : '2.';
      expect(tarball.version.startsWith(expectedMajor)).toBe(true);

      const filePaths = tarball.files.map((f) => f.path);
      expect(filePaths).toContain('package.json');
      expect(filePaths).toContain('README.md');
      expect(filePaths).toContain('LICENSE');

      if (track === 'v4') {
        expect(filePaths).toContain('strapi-server.js');
        expect(filePaths).toContain('strapi-admin.js');
        expect(filePaths).toContain('dist/server/index.js');
        expect(filePaths).toContain('dist/server/index.d.ts');
        expect(filePaths).toContain('dist/admin/index.js');
        expect(filePaths).toContain('dist/admin/index.d.ts');
      } else {
        expect(filePaths).toContain('dist/server/index.js');
        expect(filePaths).toContain('dist/server/index.mjs');
        expect(filePaths).toContain('dist/server/src/index.d.ts');
        expect(filePaths).toContain('dist/admin/index.js');
        expect(filePaths).toContain('dist/admin/index.mjs');
        expect(filePaths).toContain('dist/admin/src/index.d.ts');
      }

      // No source, tests, or config leaks
      for (const filePath of filePaths) {
        expect(filePath).not.toMatch(/^(server|admin|tests)\//);
        expect(filePath).not.toMatch(/tsconfig|vitest|tsup/);
      }
    }
  }, 30_000);
});
