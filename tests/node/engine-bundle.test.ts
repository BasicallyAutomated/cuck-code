/**
 * The desktop release bundle's engine (scripts/native/engine-bundle.ts, packaging/engine): the file list comes from
 * the checked-in bundle list, the workspace packages resolve inside the tree, the Node runtime is the pinned
 * version with pinned checksums, and the zip reader gets node.exe out of Node's Windows archive. The staged tree
 * itself is proven by running it (scripts/native/engine-smoke.ts) on each OS.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { exportsEntry, workspaceTarget, type WorkspaceMap } from '../../packaging/engine/resolve.ts';
import { NODE_ARCHIVES, NODE_VERSION, TARGETS, archiveName } from '../../scripts/native/engine/node-dist.ts';
import {
  BUNDLE_LIST,
  filesOnDisk,
  loadBundleList,
  parseBundleList,
  trackedFiles,
  workspaceMap,
} from '../../scripts/native/engine/tree.ts';
import { zipEntries } from '../../scripts/native/engine/zip.ts';

const REPO = join(import.meta.dirname, '..', '..');
const listText = readFileSync(join(REPO, BUNDLE_LIST), 'utf8');

const MAP: WorkspaceMap = {
  '@scope/ui': {
    '.': 'packages/ui/src/index.ts',
    './code': 'packages/ui/src/code.ts',
    './internal/*': 'packages/ui/src/*',
  },
  '@scope/ui-extra': { '.': 'packages/ui-extra/src/index.ts' },
};

describe('workspaceTarget', () => {
  it('maps the package, a named subpath and a wildcard subpath into the tree', () => {
    expect(workspaceTarget('@scope/ui', MAP)).toBe('packages/ui/src/index.ts');
    expect(workspaceTarget('@scope/ui/code', MAP)).toBe('packages/ui/src/code.ts');
    expect(workspaceTarget('@scope/ui/internal/styles/index.css', MAP)).toBe('packages/ui/src/styles/index.css');
    expect(workspaceTarget('@scope/ui-extra', MAP)).toBe('packages/ui-extra/src/index.ts');
  });

  it('leaves everything else to Node, and refuses an unexported or escaping subpath', () => {
    expect(workspaceTarget('fastify', MAP)).toBeNull();
    expect(workspaceTarget('node:fs', MAP)).toBeNull();
    expect(workspaceTarget('@scope/uix', MAP)).toBeNull();
    expect(workspaceTarget('@scope/ui/nope', MAP)).toBeNull();
    expect(workspaceTarget('@scope/ui/internal/../../../etc/passwd', MAP)).toBeNull();
  });

  it('reads string targets and the Node import conditions out of an exports field', () => {
    expect(exportsEntry('packages/x', './src/index.ts')).toEqual({ '.': 'packages/x/src/index.ts' });
    expect(
      exportsEntry('packages/x', { '.': { types: './a.d.ts', import: './src/a.ts' }, './b': './src/b.ts' }),
    ).toEqual({
      '.': 'packages/x/src/a.ts',
      './b': 'packages/x/src/b.ts',
    });
  });
});

describe('the engine tree is the checked-in bundle list', () => {
  const plan = loadBundleList(REPO);

  it('copies what the runtime stage copies, and installs from the deps stage manifests', () => {
    expect(plan.sources).toEqual(
      expect.arrayContaining(['server', 'src', 'config', 'help', 'package.json', 'runner/src']),
    );
    expect(plan.manifests).toEqual(expect.arrayContaining(['pnpm-lock.yaml', 'package.json', 'server/package.json']));
    for (const source of [...plan.sources, ...plan.manifests])
      expect(existsSync(join(REPO, source)), source).toBe(true);
  });

  it('resolves every workspace package the image links, to files that exist', () => {
    expect(plan.workspacePackages).toEqual(['ui', 'agent-runtime', 'memory', 'model-routing', 'tool-host']);
    const map = workspaceMap(REPO, plan.workspacePackages);
    expect(Object.keys(map)).toHaveLength(5);
    for (const [name, exports] of Object.entries(map)) {
      for (const [subpath, file] of Object.entries(exports)) {
        if (subpath.endsWith('*')) continue;
        expect(existsSync(join(REPO, file)), `${name} ${subpath} → ${file}`).toBe(true);
      }
    }
  });

  it('refuses a list it cannot read, and one naming a file that is not there (negative control)', () => {
    expect(() =>
      parseBundleList(listText.replace(/"workspacePackages": \[[^\]]*\]/, '"workspacePackages": []')),
    ).toThrow(/workspacePackages/);
    expect(() => parseBundleList('{"manifests":["a"],"sources":["b"]}')).toThrow(/workspacePackages/);
    const root = mkdtempSync(join(tmpdir(), 'engine-list-'));
    try {
      mkdirSync(join(root, 'scripts/native/engine'), { recursive: true });
      writeFileSync(
        join(root, BUNDLE_LIST),
        JSON.stringify({ manifests: ['gone.json'], sources: ['server'], workspacePackages: ['ui'] }),
      );
      expect(() => loadBundleList(root)).toThrow(/gone\.json/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the Node runtime', () => {
  it('has an archive for every desktop target', () => {
    for (const triple of ['x86_64-unknown-linux-gnu', 'universal-apple-darwin', 'x86_64-pc-windows-msvc']) {
      expect(TARGETS[triple]?.length, triple).toBeGreaterThan(0);
    }
    expect(TARGETS['universal-apple-darwin']).toEqual(['darwin-x64', 'darwin-arm64']);
  });

  it('pins a SHA-256 for every archive', () => {
    for (const [platform, archive] of Object.entries(NODE_ARCHIVES)) {
      expect(archive.sha256, platform).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(archiveName('win-x64')).toBe(`node-v${NODE_VERSION}-win-x64.zip`);
  });
});

/** A minimal zip: one stored and one deflated entry, as nodejs.org's archives hold them. */
function zipOf(entries: Readonly<Record<string, { data: Buffer; deflate: boolean }>>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, { data, deflate }] of Object.entries(entries)) {
    const body = deflate ? deflateRawSync(data) : data;
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

describe('zipEntries', () => {
  it('reads stored and deflated entries by name and skips the rest', () => {
    const exe = Buffer.from('MZ'.repeat(5000));
    const zip = zipOf({
      'node/README.md': { data: Buffer.from('readme'), deflate: false },
      'node/node.exe': { data: exe, deflate: true },
      'node/LICENSE': { data: Buffer.from('MIT'), deflate: false },
    });
    const found = zipEntries(zip, ['node/node.exe', 'node/LICENSE', 'node/missing']);
    expect(found.get('node/node.exe')?.equals(exe)).toBe(true);
    expect(found.get('node/LICENSE')?.toString()).toBe('MIT');
    expect(found.has('node/README.md')).toBe(false);
    expect(found.has('node/missing')).toBe(false);
  });

  it('refuses something that is not a zip', () => {
    expect(() => zipEntries(Buffer.alloc(100), ['x'])).toThrow(/end of central directory/);
  });
});

describe("the tree's file list without git", () => {
  it('walks the same files git lists for the bundle (a source tarball, a builder container)', () => {
    const { sources } = loadBundleList(REPO);
    const fromGit = trackedFiles(REPO, sources);
    const onDisk = new Set(filesOnDisk(REPO, sources));
    // Everything git ships is found on disk; the walk may hold untracked work files, never ignored output.
    expect(fromGit.filter((file) => !onDisk.has(file))).toEqual([]);
    expect([...onDisk].filter((file) => /(^|\/)(node_modules|dist|coverage)\//.test(file))).toEqual([]);
  });

  it('skips what .gitignore keeps out of a checkout', () => {
    const root = mkdtempSync(join(tmpdir(), 'engine-tree-'));
    try {
      for (const file of [
        'server/main.ts',
        'server/node_modules/x/index.js',
        'server/dist/a.js',
        'server/.env',
        'server/.env.local',
        'server/.env.example',
        'server/a.tsbuildinfo',
        'server/.DS_Store',
        'server/lib/b.ts',
      ]) {
        mkdirSync(join(root, file, '..'), { recursive: true });
        writeFileSync(join(root, file), '');
      }
      expect(filesOnDisk(root, ['server/'])).toEqual(['server/.env.example', 'server/lib/b.ts', 'server/main.ts']);
      // Not a checkout: trackedFiles falls back to the walk (and drops tests).
      writeFileSync(join(root, 'server/main.test.ts'), '');
      expect(trackedFiles(root, ['server'])).toEqual(['server/.env.example', 'server/lib/b.ts', 'server/main.ts']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
