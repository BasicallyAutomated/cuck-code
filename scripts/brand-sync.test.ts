import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { brand } from '#brand';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundleArtifactNames, desktopFileName, linuxPackageName, slugOf } from '../brand/derive.ts';
import type { BrandConfig } from '../brand/types.ts';
import { CAPABILITIES } from '../config/capabilities.ts';
import { cspDirectives } from '../config/csp.ts';
import { NATIVE_FLOOR } from '../config/targets.ts';
import { mustParseColor, toHex } from '../tools/vite-plugin-brand/color.ts';
import { PUBLIC_ICONS } from '../tools/vite-plugin-brand/assets.ts';
import {
  brandOutputs,
  BUNDLE_TARGETS,
  debIconPaths,
  desktopEntry,
  entitlementsPlist,
  FLATPAK_FINISH_ARGS,
  flatpakManifest,
  infoPlist,
  installSnippets,
  metainfoXml,
  TAURI_BUNDLE_ICONS,
  tauriConfOwnedKeys,
  tauriConfSkeleton,
} from './lib/brand-outputs.ts';
import { brandNames } from './lib/brand-names.ts';
import { getKey, setKey, type JsonObject, type JsonValue } from './lib/json-keys.ts';
import { shGlob } from './lib/quote.ts';
import { makeTempDir, runScript, writeFixtureBrand } from './lib/testing.ts';
import { REPO_ROOT, readPackageInfo } from './lib/paths.ts';

/** A deliberately hostile but schema-valid identity: spaces, apostrophe, ampersand, markup characters. */
const FIXTURE_APP = {
  name: "Nimbus O'Talk & Co",
  identifier: 'org.nimbuslabs.talk',
  publisher: 'Nimbus Labs <R&D>',
  copyright: 'Copyright 2031 Nimbus Labs',
  category: 'DeveloperTool',
  description: { short: 'Talk to "Nimbus".', long: 'Nimbus keeps <conversations> & notes close.' },
  homepage: 'https://nimbuslabs.test/talk',
  windows: { upgradeCode: '0f3c1a52-8d4e-4b6f-9a17-c2e5d8b4f601' },
} as const;

const fixtureBrand: BrandConfig = { ...brand, app: { ...brand.app, ...FIXTURE_APP } };
const version = readPackageInfo().version;
const hex = (color: string): string => toHex(mustParseColor(color));
const readJson = (file: string): JsonObject => JSON.parse(readFileSync(file, 'utf8')) as JsonObject;
const hasCommand = (command: string): boolean => spawnSync('sh', ['-c', `command -v ${command}`]).status === 0;

/** Splits a /bin/sh command line into argv the way the shell would (no execution of the command itself). */
function shellArgv(command: string): string[] {
  const result = spawnSync('sh', ['-c', `printf '%s\\0' ${command}`], { encoding: 'utf8' });
  expect(result.status).toBe(0);
  return result.stdout.split('\0').slice(0, -1);
}

// ── Minimal JSON-schema key walker: every key we write must exist in the pinned Tauri config schema. ─────
type Schema = Record<string, unknown>;
const tauriSchema = JSON.parse(
  readFileSync(path.join(REPO_ROOT, 'node_modules/@tauri-apps/cli/config.schema.json'), 'utf8'),
) as Schema & { definitions: Record<string, Schema> };

function resolveRef(schema: Schema): Schema {
  const ref = schema['$ref'];
  return typeof ref === 'string'
    ? resolveRef(tauriSchema.definitions[ref.replace('#/definitions/', '')] ?? {})
    : schema;
}

function unknownKeys(value: JsonValue, rawSchema: Schema, where: string): string[] {
  const schema = resolveRef(rawSchema);
  const branches = [
    ...((schema['anyOf'] as Schema[] | undefined) ?? []),
    ...((schema['oneOf'] as Schema[] | undefined) ?? []),
  ];
  if (branches.length > 0) {
    const results = branches.map((branch) => unknownKeys(value, branch, where));
    return results.find((r) => r.length === 0) ?? results.reduce((a, b) => (a.length <= b.length ? a : b));
  }
  const allOf = (schema['allOf'] as Schema[] | undefined) ?? [];
  if (allOf.length > 0) return allOf.flatMap((branch) => unknownKeys(value, branch, where));
  if (Array.isArray(value)) {
    const items = schema['items'];
    return items && !Array.isArray(items)
      ? value.flatMap((item, i) => unknownKeys(item, items as Schema, `${where}[${String(i)}]`))
      : [];
  }
  if (typeof value !== 'object' || value === null) return [];
  const properties = (schema['properties'] as Record<string, Schema> | undefined) ?? {};
  const additional = schema['additionalProperties'];
  return Object.entries(value).flatMap(([key, inner]) => {
    const property = properties[key];
    if (property) return unknownKeys(inner, property, `${where}.${key}`);
    if (additional === false) return [`${where}.${key}`];
    return typeof additional === 'object' && additional !== null
      ? unknownKeys(inner, additional as Schema, `${where}.${key}`)
      : [];
  });
}

describe('brand outputs (pure)', () => {
  it('fills every brand-owned tauri.conf.json key from the brand, config/csp.ts and config/targets.ts', () => {
    const conf = tauriConfSkeleton();
    for (const key of tauriConfOwnedKeys(brand)) setKey(conf, key.path, key.value);
    const main = ['app', 'windows', '[label=main]'];
    expect(conf['productName']).toBe(brand.app.name);
    expect(conf['mainBinaryName']).toBe(slugOf(brand.app.name));
    expect(conf['identifier']).toBe(brand.app.identifier);
    expect(getKey(conf, [...main, 'title'])).toBe(brand.app.name);
    expect(getKey(conf, [...main, 'backgroundColor'])).toBe(hex(brand.color.bg.light));
    expect(getKey(conf, ['app', 'security', 'csp'])).toEqual(cspDirectives('tauri'));
    expect(getKey(conf, ['bundle', 'publisher'])).toBe(brand.app.publisher);
    expect(getKey(conf, ['bundle', 'homepage'])).toBe(brand.app.homepage);
    expect(getKey(conf, ['bundle', 'windows', 'wix', 'upgradeCode'])).toBe(brand.app.windows.upgradeCode);
    expect(getKey(conf, ['bundle', 'macOS', 'minimumSystemVersion'])).toBe(NATIVE_FLOOR.macOSMinimumSystemVersion);
    expect(getKey(conf, ['bundle', 'icon'])).toEqual([...TAURI_BUNDLE_ICONS]);
  });

  it('writes only keys that exist in the pinned Tauri config schema', () => {
    const conf = tauriConfSkeleton();
    for (const key of tauriConfOwnedKeys(brand)) setKey(conf, key.path, key.value);
    expect(unknownKeys(conf, tauriSchema, '$')).toEqual([]);
    for (const output of brandOutputs({ brand, version, releases: { [version]: '2030-01-01' } })) {
      // Tauri's config files only (the CLI's package.json is npm's).
      if (output.kind !== 'json-keys' || !output.path.startsWith('src-tauri/')) continue;
      const doc = output.skeleton();
      for (const key of output.owned) setKey(doc, key.path, key.value);
      expect(unknownKeys(doc, tauriSchema, output.path)).toEqual([]);
    }
  });

  it('declares explicit per-OS bundle targets, never "all"', () => {
    const outputs = brandOutputs({ brand, version, releases: { [version]: '2030-01-01' } });
    const targets = Object.fromEntries(
      outputs.flatMap((o) =>
        o.kind === 'json-keys'
          ? o.owned.filter((k) => k.path.join('.') === 'bundle.targets').map((k) => [o.path, k.value])
          : [],
      ),
    );
    expect(targets).toEqual({
      'src-tauri/tauri.linux.conf.json': ['deb', 'rpm'],
      'src-tauri/tauri.windows.conf.json': ['nsis', 'msi'],
      'src-tauri/tauri.macos.conf.json': ['app', 'dmg'],
    });
    expect(JSON.stringify(BUNDLE_TARGETS)).not.toContain('"all"');
  });

  it('names Linux artifacts with the bundler rules (raw productName for files, kebab for package/binary/icons)', () => {
    const names = brandNames(fixtureBrand);
    expect(names.desktopFile).toBe(desktopFileName(FIXTURE_APP.name));
    expect(names.pkgName).toBe(linuxPackageName(FIXTURE_APP.name));
    expect(names.slug).toBe('nimbus-o-talk-co');
    expect(debIconPaths(names.slug).map((i) => i.debPath)).toEqual([
      'usr/share/icons/hicolor/32x32/apps/nimbus-o-talk-co.png',
      'usr/share/icons/hicolor/128x128/apps/nimbus-o-talk-co.png',
      'usr/share/icons/hicolor/256x256@2/apps/nimbus-o-talk-co.png',
    ]);
    // The installer files carry productName; only the package metadata inside them is kebab-cased.
    expect(bundleArtifactNames(FIXTURE_APP.name)).toMatchObject({
      debGlob: "Nimbus O'Talk & Co_*_*.deb",
      rpmGlob: "Nimbus O'Talk & Co-*.rpm",
      nsisGlob: "Nimbus O'Talk & Co_*-setup.exe",
      msiGlob: "Nimbus O'Talk & Co_*.msi",
      dmgGlob: "Nimbus O'Talk & Co_*.dmg",
    });
  });

  it('escapes hostile identity values in metainfo and the desktop entry', () => {
    const xml = metainfoXml(
      { brand: fixtureBrand, version, releases: { '0.0.9': '2029-05-01', [version]: '2030-01-01' } },
      'X.desktop',
    );
    expect(xml).toContain('<name>Nimbus O&apos;Talk &amp; Co</name>');
    expect(xml).toContain('<name>Nimbus Labs &lt;R&amp;D&gt;</name>');
    expect(xml).toContain('<summary>Talk to &quot;Nimbus&quot;</summary>');
    expect(xml).toContain('<p>Nimbus keeps &lt;conversations&gt; &amp; notes close.</p>');
    expect(xml).toContain('<developer id="org.nimbuslabs">');
    // Newest release first.
    expect(xml.indexOf(`version="${version}"`)).toBeLessThan(xml.indexOf('version="0.0.9"'));

    const desktop = desktopEntry(fixtureBrand);
    expect(desktop).toContain(`Name=${FIXTURE_APP.name}\n`);
    expect(desktop).toContain('Exec=nimbus-o-talk-co\n');
    expect(desktop).toContain('Icon=nimbus-o-talk-co\n');
    expect(desktop).toContain('StartupWMClass=nimbus-o-talk-co\n');
    expect(desktop).toContain('Categories=Development;\n');
    expect(desktop).toContain('Terminal=false\n');
  });

  it('asks for the microphone and the camera on macOS (privacy strings, entitlements) only while they are used', () => {
    const asking = infoPlist(fixtureBrand, { microphone: true, camera: false }, false);
    expect(asking).toContain('<key>NSMicrophoneUsageDescription</key>');
    // The catalog text with the (escaped) app name in it.
    expect(asking).toContain('<string>Nimbus O&apos;Talk &amp; Co uses the microphone to record');
    expect(asking).not.toContain('NSCameraUsageDescription');
    // Voice mode or calls on: the broader reason.
    expect(infoPlist(fixtureBrand, { microphone: true, camera: false }, true)).toContain(
      '<string>Nimbus O&apos;Talk &amp; Co uses the microphone only while you talk',
    );
    const calling = infoPlist(fixtureBrand, { microphone: true, camera: true }, true);
    expect(calling).toContain('<key>NSCameraUsageDescription</key>');
    expect(calling).toContain('<string>Nimbus O&apos;Talk &amp; Co uses the camera only during the video calls');
    const both = entitlementsPlist({ microphone: true, camera: true });
    expect(entitlementsPlist({ microphone: true, camera: false })).toContain(
      '<key>com.apple.security.device.audio-input</key>\n  <true/>',
    );
    expect(entitlementsPlist({ microphone: true, camera: false })).not.toContain('device.camera');
    expect(both).toContain('<key>com.apple.security.device.camera</key>\n  <true/>');
    // Off (local mode too, on by default since L.15): no key at all (macOS would show a string for a permission
    // the app never asks for).
    const none = { microphone: false, camera: false };
    expect(infoPlist(fixtureBrand, none)).not.toContain('<key>');
    expect(entitlementsPlist(none, false)).not.toContain('<key>');
    // Local mode: the engine's Node runtime is signed with these, and V8 aborts under the hardened runtime without them.
    const local = entitlementsPlist(none, true);
    expect(local).toContain('<key>com.apple.security.cs.allow-jit</key>\n  <true/>');
    expect(local).toContain('<key>com.apple.security.cs.allow-unsigned-executable-memory</key>\n  <true/>');
    expect(entitlementsPlist(none, false)).not.toContain('com.apple.security.cs.');
    for (const xml of [asking, calling, both]) {
      expect(xml.split('\n').slice(0, 5).join('\n')).toContain('GENERATED from brand/brand.config.ts');
      expect(xml).toMatch(/<plist version="1.0">\n<dict>[\s\S]*<\/dict>\n<\/plist>\n$/);
    }
  });

  it('shell-quotes Flatpak build commands so names with spaces and quotes stay single arguments', () => {
    const yml = flatpakManifest(fixtureBrand);
    const names = brandNames(fixtureBrand);
    const commands = yml
      .slice(yml.indexOf('build-commands:\n'))
      .split('\n')
      .filter((line) => line.startsWith('      - '))
      .map((line) => JSON.parse(line.slice('      - '.length)) as string);
    const desktopInstall = commands.find((c) => c.includes('usr/share/applications/'));
    expect(desktopInstall).toBeDefined();
    expect(shellArgv((desktopInstall ?? '').replace(/^install /, ''))).toEqual([
      '-Dm644',
      `usr/share/applications/${names.desktopFile}`,
      `/app/share/applications/${names.flatpakId}.desktop`,
    ]);
    expect(commands).toContain(`install -Dm755 usr/bin/${names.slug} /app/bin/${names.slug}`);
    // The engine (local mode): its Node next to the executable, the resource tree where Tauri looks for it.
    expect(commands.some((c) => c.includes(`usr/bin/${names.slug}-node /app/bin/${names.slug}-node`))).toBe(true);
    const treeCopy = commands.find((c) => c.startsWith('cp -a '));
    expect(shellArgv((treeCopy ?? '').replace(/^cp /, ''))).toEqual(['-a', `usr/lib/${names.appName}`, '/app/lib/']);
    expect(yml).toContain(`id: ${names.flatpakId}\n`);
    expect(yml).toContain(`command: ${names.slug}\n`);
  });
});

/**
 * File names tauri-bundler 2.12 writes, recorded from real bundles: `docker/run.sh build-deb` writes
 * `<productName>_<version>_<arch>.deb` and the RPM smoke installs `<productName>-<version>-<release>.<arch>.rpm`;
 * NSIS, MSI and DMG carry the same productName prefix. The decoys use the kebab package name, which is what the
 * `Package:` / RPM `Name:` metadata says but no file is called.
 */
function bundlerFiles(appName: string) {
  const pkg = linuxPackageName(appName);
  return {
    deb: `${appName}_0.1.0_amd64.deb`,
    rpm: `${appName}-0.1.0-1.x86_64.rpm`,
    nsis: `${appName}_0.1.0_x64-setup.exe`,
    msi: `${appName}_0.1.0_x64_en-US.msi`,
    dmg: `${appName}_0.1.0_aarch64.dmg`,
    decoys: [`${pkg}_0.1.0_amd64.deb`, `${pkg}-0.1.0-1.x86_64.rpm`, `${pkg}_0.1.0_x64-setup.exe`],
  };
}

describe('install snippets (docs/native-builds.md)', () => {
  const tmp = makeTempDir('brand-install');
  afterAll(() => {
    tmp.cleanup();
  });

  /** A directory holding the installers the bundler would write for `appName`, plus kebab-named decoys. */
  function bundleDir(appName: string): { dir: string; files: ReturnType<typeof bundlerFiles> } {
    const files = bundlerFiles(appName);
    const dir = mkdtempSync(path.join(tmp.dir, 'bundle-'));
    for (const name of [files.deb, files.rpm, files.nsis, files.msi, files.dmg, ...files.decoys]) {
      writeFileSync(path.join(dir, name), '');
    }
    return { dir, files };
  }

  /** The snippet line that starts with `prefix`, minus the prefix. */
  function lineAfter(snippets: string, prefix: string): string {
    const line = snippets.split('\n').find((l) => l.startsWith(prefix));
    expect(line, `no line starting with ${prefix}`).toBeDefined();
    return (line ?? '').slice(prefix.length);
  }

  /** What /bin/sh expands `words` to in `dir` (globs included; nothing is executed). */
  function shExpand(dir: string, words: string): string[] {
    const result = spawnSync('sh', ['-c', `printf '%s\\0' ${words}`], { cwd: dir, encoding: 'utf8' });
    expect(result.stderr).toBe('');
    return result.stdout.split('\0').slice(0, -1);
  }

  it.each([
    ['the default brand', brand],
    ['a name with spaces, an apostrophe and an ampersand', fixtureBrand],
  ])('the shell commands find the installers tauri-bundler writes, for %s', (_label, b) => {
    const { dir, files } = bundleDir(b.app.name);
    const snippets = installSnippets(b);
    expect(shExpand(dir, lineAfter(snippets, 'sudo apt install ./'))).toEqual([files.deb]);
    expect(shExpand(dir, lineAfter(snippets, 'sudo dnf install ./'))).toEqual([files.rpm]);
    expect(shExpand(dir, lineAfter(snippets, 'hdiutil attach '))).toEqual([files.dmg]);
  });

  it.skipIf(!hasCommand('pwsh'))(
    'the PowerShell commands find the installers tauri-bundler writes',
    { timeout: 30_000 },
    () => {
      const { dir, files } = bundleDir(fixtureBrand.app.name);
      const snippets = installSnippets(fixtureBrand);
      // Keep each Get-ChildItem pipeline's source; print the names it finds instead of installing them.
      const sources = snippets
        .split('\n')
        .filter((l) => l.startsWith('Get-ChildItem '))
        .map((l) => l.slice(0, l.indexOf(' | ')));
      expect(sources).toHaveLength(2);
      const script = sources
        .map((source) => `${source} | ForEach-Object { [Console]::Out.Write($_.Name + [char]0) }`)
        .join('; ');
      const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
        cwd: dir,
        encoding: 'utf8',
      });
      expect(result.stderr).toBe('');
      expect(result.stdout.split('\0').slice(0, -1)).toEqual([files.nsis, files.msi]);
    },
  );
});

describe('brand-sync CLI', () => {
  const tmp = makeTempDir('brand-sync');
  const out = path.join(tmp.dir, 'out');
  const outFile = (rel: string): string => path.join(out, rel);
  let fixtureFile = '';
  const defaultNames = brandNames(brand);
  const fixtureNames = brandNames(fixtureBrand);

  beforeAll(() => {
    fixtureFile = writeFixtureBrand(tmp.dir, { app: FIXTURE_APP });
    // Opt the doc into the generated install block, like the real docs/native-builds.md.
    mkdirSync(outFile('docs'), { recursive: true });
    writeFileSync(
      outFile('docs/native-builds.md'),
      readFileSync(path.join(REPO_ROOT, 'docs/native-builds.md'), 'utf8'),
    );
  });
  afterAll(() => {
    tmp.cleanup();
  });

  const sync = (...args: string[]) =>
    runScript('brand-sync.ts', ['--out', out, '--skip-icons', ...args], { SOURCE_DATE_EPOCH: '1893456000' });

  it('generates every brand-derived file for the default brand', () => {
    const result = sync();
    // Brand validation warnings (e.g. contrast advisories) are the schema's business, not a sync failure.
    expect(result.stderr.split('\n').filter((line) => line !== '' && !line.startsWith('brand warning'))).toEqual([]);
    expect(result.status).toBe(0);
    const conf = readJson(outFile('src-tauri/tauri.conf.json'));
    expect(conf['productName']).toBe(brand.app.name);
    expect(conf['version']).toBe('../package.json');
    expect(getKey(conf, ['build', 'frontendDist'])).toBe('../dist/tauri');
    expect(readJson(outFile('src-tauri/brand.gen.json'))).toEqual({
      backgroundColor: { light: hex(brand.color.bg.light), dark: hex(brand.color.bg.dark) },
      localMode: CAPABILITIES.code.enabled && CAPABILITIES.code.localMode,
    });
    const linux = readJson(outFile('src-tauri/tauri.linux.conf.json'));
    const metainfoDest = `/usr/share/metainfo/${defaultNames.metainfoFile}`;
    expect(getKey(linux, ['bundle', 'linux', 'deb', 'files', metainfoDest])).toBe(
      `../packaging/linux/${defaultNames.metainfoFile}`,
    );
    expect(getKey(linux, ['bundle', 'linux', 'rpm', 'files', metainfoDest])).toBe(
      `../packaging/linux/${defaultNames.metainfoFile}`,
    );

    const metainfo = readFileSync(outFile(`packaging/linux/${defaultNames.metainfoFile}`), 'utf8');
    expect(metainfo).toContain('GENERATED from brand/brand.config.ts — do not edit');
    expect(metainfo).toContain(`<id>${defaultNames.flatpakId}</id>`);
    expect(metainfo).toContain(`<launchable type="desktop-id">${defaultNames.desktopFile}</launchable>`);
    expect(metainfo).toContain(`<release version="${version}" date="2030-01-01" />`);
    const flatpakMetainfo = readFileSync(outFile(`packaging/flatpak/${defaultNames.metainfoFile}`), 'utf8');
    expect(flatpakMetainfo).toContain(`<launchable type="desktop-id">${defaultNames.flatpakId}.desktop</launchable>`);
    expect(existsSync(outFile(`packaging/linux/${defaultNames.flatpakId}.desktop`))).toBe(true);
    expect(readFileSync(outFile('docs/native-builds.md'), 'utf8')).toContain(
      `sudo apt install ./${shGlob(defaultNames.artifacts.debGlob)}`,
    );
  });

  it('pins the Flatpak finish-args to exactly the reviewed set', () => {
    const yml = readFileSync(outFile('packaging/flatpak/app.flatpak.yml'), 'utf8');
    const block = /finish-args:\n((?: {2}- .*\n)+)/.exec(yml)?.[1] ?? '';
    expect(
      block
        .trim()
        .split('\n')
        .map((line) => line.replace(/^\s*- /, '').replace(/^'(.*)'$/, '$1')),
    ).toEqual([...FLATPAK_FINISH_ARGS]);
    expect(FLATPAK_FINISH_ARGS).toEqual([
      '--share=ipc',
      '--socket=wayland',
      '--socket=fallback-x11',
      '--device=dri',
      '--share=network',
      '--filesystem=host:ro',
    ]);
    expect(yml).toMatch(/runtime: org\.gnome\.Platform\nruntime-version: '51'\nsdk: org\.gnome\.Sdk\n/);
  });

  it('passes --check right after a sync, and is idempotent', () => {
    expect(sync('--check').status).toBe(0);
    const again = sync();
    expect(again.status).toBe(0);
    expect(again.stdout).toContain('up to date');
  });

  it('reports drift in owned keys and generated files, but not in hand-owned keys', () => {
    const confPath = outFile('src-tauri/tauri.conf.json');
    const original = readFileSync(confPath, 'utf8');
    const flatpakPath = outFile('packaging/flatpak/app.flatpak.yml');
    const flatpakOriginal = readFileSync(flatpakPath, 'utf8');
    try {
      // Hand-owned key (window size) + reformatting: not drift.
      const handEdited = readJson(confPath);
      setKey(handEdited, ['app', 'windows', '[label=main]', 'width'], 1337);
      writeFileSync(confPath, JSON.stringify(handEdited));
      expect(sync('--check').status).toBe(0);

      // Brand-owned key + generated file edited: drift, each file listed.
      setKey(handEdited, ['productName'], 'Someone Else');
      writeFileSync(confPath, JSON.stringify(handEdited, null, 2));
      writeFileSync(flatpakPath, flatpakOriginal.replace('--device=dri', '--device=all'));
      const check = sync('--check');
      expect(check.status).toBe(1);
      expect(check.stderr).toContain('src-tauri/tauri.conf.json: brand-owned keys differ: productName');
      expect(check.stderr).toContain('packaging/flatpak/app.flatpak.yml');

      // A sync restores owned values and keeps the hand-owned edit.
      expect(sync().status).toBe(0);
      const restored = readJson(confPath);
      expect(restored['productName']).toBe(brand.app.name);
      expect(getKey(restored, ['app', 'windows', '[label=main]', 'width'])).toBe(1337);
      expect(readFileSync(flatpakPath, 'utf8')).toBe(flatpakOriginal);
    } finally {
      writeFileSync(confPath, original);
    }
    expect(sync('--check').status).toBe(0);
  });

  it('reports a missing generated file', () => {
    const file = outFile('src-tauri/brand.gen.json');
    const original = readFileSync(file, 'utf8');
    writeFileSync(file, '{}\n');
    const check = sync('--check');
    expect(check.status).toBe(1);
    expect(check.stderr).toContain('src-tauri/brand.gen.json');
    writeFileSync(file, original);
  });

  it('treats a CRLF checkout (Windows core.autocrlf) as unchanged', () => {
    const files = ['packaging/flatpak/app.flatpak.yml', 'docs/native-builds.md'].map(outFile);
    const originals = files.map((file) => readFileSync(file, 'utf8'));
    files.forEach((file, i) => {
      writeFileSync(file, (originals[i] ?? '').replaceAll('\n', '\r\n'));
    });
    expect(sync('--check').status).toBe(0);
    files.forEach((file, i) => {
      writeFileSync(file, originals[i] ?? '');
    });
  });

  it('rebrands to a fixture: new names, old identifier files and keys removed', () => {
    const result = sync('--brand', fixtureFile);
    expect(result.status).toBe(0);
    const conf = readJson(outFile('src-tauri/tauri.conf.json'));
    expect(conf['productName']).toBe(FIXTURE_APP.name);
    expect(conf['mainBinaryName']).toBe(fixtureNames.slug);
    expect(conf['identifier']).toBe(FIXTURE_APP.identifier);
    expect(getKey(conf, ['bundle', 'category'])).toBe(FIXTURE_APP.category);
    expect(getKey(conf, ['bundle', 'windows', 'wix', 'upgradeCode'])).toBe(FIXTURE_APP.windows.upgradeCode);
    // Hand-owned skeleton keys survive the rebrand.
    expect(getKey(conf, ['app', 'windows', '[label=main]', 'width'])).toBe(1200);

    const packaging = readdirSync(outFile('packaging/linux')).sort();
    expect(packaging).toEqual([`${fixtureNames.flatpakId}.desktop`, fixtureNames.metainfoFile].sort());
    expect(existsSync(outFile(`packaging/flatpak/${defaultNames.metainfoFile}`))).toBe(false);
    const files = getKey(readJson(outFile('src-tauri/tauri.linux.conf.json')), ['bundle', 'linux', 'deb', 'files']);
    expect(files).toEqual({
      [`/usr/share/metainfo/${fixtureNames.metainfoFile}`]: `../packaging/linux/${fixtureNames.metainfoFile}`,
    });

    // The command-line app is renamed with the brand: npm name and the command users type.
    const cli = readJson(outFile('packages/cli/package.json'));
    expect(cli['name']).toBe(fixtureNames.cliPackage);
    expect(cli['bin']).toEqual({ [fixtureNames.cliCommand]: './dist/cli.js' });

    const doc = readFileSync(outFile('docs/native-builds.md'), 'utf8');
    expect(doc).toContain(`flatpak run ${fixtureNames.flatpakId}`);
    expect(doc).not.toContain(defaultNames.flatpakId);
    // The fixture is now the reference; the default brand would drift.
    expect(sync('--check', '--brand', fixtureFile).status).toBe(0);
    expect(sync('--check').status).toBe(1);
  });

  it('rejects an invalid brand before writing anything', () => {
    const bad = writeFixtureBrand(tmp.dir, { app: { identifier: 'Not.Reverse' }, fileName: 'bad.brand.mts' });
    const result = sync('--brand', bad);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('app.identifier');
  });

  it.skipIf(!hasCommand('desktop-file-validate'))('emits a desktop entry desktop-file-validate accepts', () => {
    const file = outFile(`packaging/linux/${fixtureNames.flatpakId}.desktop`);
    const result = spawnSync('desktop-file-validate', [file], { encoding: 'utf8' });
    expect(result.stdout + result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it.skipIf(!hasCommand('appstreamcli'))('emits metainfo appstreamcli validates', () => {
    for (const rel of [
      `packaging/linux/${fixtureNames.metainfoFile}`,
      `packaging/flatpak/${fixtureNames.metainfoFile}`,
    ]) {
      const result = spawnSync('appstreamcli', ['validate', '--no-net', outFile(rel)], { encoding: 'utf8' });
      expect(result.status, result.stdout + result.stderr).toBe(0);
    }
  });
});

describe('brand-sync icons', () => {
  const tmp = makeTempDir('brand-icons');
  afterAll(() => {
    tmp.cleanup();
  });
  const run = (...args: string[]) => runScript('brand-sync.ts', ['--out', tmp.dir, ...args]);

  it(
    'rasterizes once, skips when the source hash matches, and --check catches a changed icon source',
    { timeout: 120_000 },
    () => {
      const first = run();
      expect(first.status, first.stderr).toBe(0);
      for (const icon of TAURI_BUNDLE_ICONS) expect(existsSync(path.join(tmp.dir, 'src-tauri', icon))).toBe(true);
      expect(existsSync(path.join(tmp.dir, 'src-tauri/icons/android'))).toBe(false);
      expect(existsSync(path.join(tmp.dir, 'src-tauri/icons/ios'))).toBe(false);
      expect(readdirSync(path.join(tmp.dir, 'public/brand')).sort()).toEqual(PUBLIC_ICONS.map((i) => i.file).sort());
      // Source hash, then a sha256sum line for every output (bundle, Windows Store tiles and web PNGs alike).
      const record = readFileSync(path.join(tmp.dir, 'brand/.icon-source.sha256'), 'utf8');
      expect(record).toMatch(/^[0-9a-f]{64}\n(?:[0-9a-f]{64} {2}\S+\n)+$/);
      expect(record).toContain('  src-tauri/icons/icon.png\n');
      expect(record).toContain('  src-tauri/icons/Square44x44Logo.png\n');
      expect(record).toContain('  public/brand/icon-512.png\n');

      const second = run();
      expect(second.stdout).toContain('up to date');
      expect(run('--check').status).toBe(0);

      // Hand-edited, wrong-size, deleted or extra rasters are drift, and the next sync repairs them.
      const icon = (rel: string) => path.join(tmp.dir, rel);
      copyFileSync(icon('src-tauri/icons/32x32.png'), icon('src-tauri/icons/icon.png'));
      copyFileSync(icon('public/brand/icon-32.png'), icon('public/brand/icon-512.png'));
      rmSync(icon('src-tauri/icons/Square44x44Logo.png'));
      mkdirSync(icon('src-tauri/icons/android'));
      writeFileSync(icon('src-tauri/icons/android/stray.png'), 'x');
      const tampered = run('--check');
      expect(tampered.status, tampered.stdout + tampered.stderr).toBe(1);
      expect(tampered.stderr).toContain('missing src-tauri/icons/Square44x44Logo.png');
      expect(tampered.stderr).toContain('changed public/brand/icon-512.png, src-tauri/icons/icon.png');
      expect(tampered.stderr).toContain('unexpected src-tauri/icons/android/stray.png');
      const repaired = run();
      expect(repaired.status, repaired.stderr).toBe(0);
      expect(repaired.stdout).toContain('icons');
      expect(existsSync(icon('src-tauri/icons/android'))).toBe(false);
      // Same files recorded; not byte-equal: `tauri icon` writes icon.icns non-deterministically, which is why
      // the record stores what was generated rather than re-rasterizing to compare.
      const recorded = (text: string) => text.split('\n').map((line) => line.slice(66));
      expect(recorded(readFileSync(icon('brand/.icon-source.sha256'), 'utf8'))).toEqual(recorded(record));
      expect(run('--check').status).toBe(0);

      // A different accent changes the generated icon → stale until the next sync.
      const recolored = writeFixtureBrand(tmp.dir, {
        color: { accent: { light: '#3346b8', dark: '#9aacff' }, focusRing: { light: '#3346b8', dark: '#9aacff' } },
        fileName: 'recolored.brand.mts',
      });
      const check = run('--check', '--brand', recolored);
      expect(check.status, check.stdout + check.stderr).toBe(1);
      expect(check.stderr).toContain('icon source changed');
    },
  );
});
