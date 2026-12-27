/**
 * What brand-sync produces — pure functions from (brand, version, release dates) to file contents.
 * No I/O here: scripts/lib/sync-plan.ts compares these against disk, and the tests call them directly.
 *
 * Native naming follows tauri-bundler, never the slug alone (see brand/derive.ts):
 *   - .deb/.rpm install `usr/bin/<mainBinaryName>` and `usr/share/applications/<productName>.desktop`;
 *   - icons land at `usr/share/icons/hicolor/<W>x<H>[@2]/apps/<mainBinaryName>.png` (W/H = pixel size);
 *   - Exec, Icon and StartupWMClass are the mainBinaryName.
 */
import type { BrandConfig } from '../../brand/types.ts';
import { CAPABILITIES } from '../../config/capabilities.ts';
import { cspDirectives, USES_CAMERA, USES_MICROPHONE } from '../../config/csp.ts';
import { native } from '../../src/copy/en/native.ts';
import { NATIVE_FLOOR } from '../../config/targets.ts';
import { mustParseColor, toHex } from '../../tools/vite-plugin-brand/color.ts';
import { DEFAULT_THEME_FILE, defaultThemeCss } from '../brand-default-theme.ts';
import { brandNames, type BrandNames } from './brand-names.ts';
import { freedesktopCategories } from './categories.ts';
import { BRAND_SOURCE, hashComment, xmlComment } from './generated.ts';
import type { JsonObject, OwnedKey } from './json-keys.ts';
import { desktopExecArg, desktopString, pwshQuote, shGlob, shQuote, xmlEscape, yamlScalar } from './quote.ts';

// ── Paths and fixed policy ─────────────────────────────────────────────────────────────────────────────

export const TAURI_CONF = 'src-tauri/tauri.conf.json';
export const TAURI_LINUX_CONF = 'src-tauri/tauri.linux.conf.json';
export const TAURI_WINDOWS_CONF = 'src-tauri/tauri.windows.conf.json';
export const TAURI_MACOS_CONF = 'src-tauri/tauri.macos.conf.json';
/** Merged by the Tauri CLI into the macOS bundle's Info.plist (privacy strings). */
export const TAURI_INFO_PLIST = 'src-tauri/Info.plist';
/** The macOS entitlements (`bundle.macOS.entitlements`; they apply to a signed, hardened-runtime build). */
export const TAURI_ENTITLEMENTS = 'src-tauri/Entitlements.plist';
export const BRAND_GEN_JSON = 'src-tauri/brand.gen.json';
export const FLATPAK_MANIFEST = 'packaging/flatpak/app.flatpak.yml';
export const NATIVE_BUILDS_DOC = 'docs/native-builds.md';
export const INSTALL_REGION = 'install';
/** The command-line app's package: its npm name and the command users type are the slug (a rebrand renames it). */
export const CLI_PACKAGE = 'packages/cli/package.json';
/** The CLI bundle `pnpm cli:build` writes (packages/cli/build.ts), relative to the package. */
export const CLI_BIN_PATH = './dist/cli.js';
/**
 * The third-party notices (`pnpm licenses:gen`, docs/licensing.md), bundled next to the app on every OS as a Tauri
 * resource: Linux /usr/lib/<productName>/, macOS Contents/Resources/, Windows the install directory. The source is
 * relative to src-tauri/.
 */
export const NOTICES_SOURCE = '../licenses/THIRD-PARTY-NOTICES.txt';
export const NOTICES_RESOURCE = 'THIRD-PARTY-NOTICES.txt';

/** Explicit per-OS bundle targets — never "all" (AppImage is opt-in; see docs/native-builds.md). */
export const BUNDLE_TARGETS = {
  linux: ['deb', 'rpm'],
  windows: ['nsis', 'msi'],
  macos: ['app', 'dmg'],
} as const;

/** The icon set `tauri icon` writes and the bundler consumes (paths relative to src-tauri/). */
export const TAURI_BUNDLE_ICONS = [
  'icons/32x32.png',
  'icons/128x128.png',
  'icons/128x128@2x.png',
  'icons/icon.icns',
  'icons/icon.ico',
] as const;

/**
 * Flatpak sandbox: exactly these permissions (CI checks the list; widening it is a security review).
 * `--filesystem=host:ro` (2026-11-25, owner report): files dropped from a file
 * manager arrive as host paths (GTK hands over `text/uri-list`, never the file-transfer portal, which EL9's GTK 3.24.31
 * cannot offer anyway), and the app reads them (src-tauri/src/file_drop.rs): a sandbox that cannot see them cannot read
 * a dropped file. Read-only: the app never writes outside its own data folders.
 */
export const FLATPAK_FINISH_ARGS = [
  '--share=ipc',
  '--socket=wayland',
  '--socket=fallback-x11',
  '--device=dri',
  '--share=network',
  '--filesystem=host:ro',
] as const;

/** GNOME 51 is the last runtime shipping webkit2gtk-4.1 (EOL ≈ Sept 2027) — do not bump to 52. */
export const FLATPAK_RUNTIME = { runtime: 'org.gnome.Platform', runtimeVersion: '51', sdk: 'org.gnome.Sdk' } as const;

const METAINFO_DIR = '/usr/share/metainfo';

// ── Inputs ─────────────────────────────────────────────────────────────────────────────────────────────

export interface BrandOutputInput {
  readonly brand: BrandConfig;
  /** package.json version (the app version everywhere). */
  readonly version: string;
  /** version → YYYY-MM-DD; must include `version`. */
  readonly releases: Readonly<Record<string, string>>;
  /** package.json `license` (SPDX), when the project declares one. */
  readonly license?: string | undefined;
}

export type PlannedOutput =
  | { readonly kind: 'text'; readonly path: string; readonly content: string }
  | {
      readonly kind: 'json-keys';
      readonly path: string;
      readonly skeleton: () => JsonObject;
      readonly owned: readonly OwnedKey[];
    }
  | { readonly kind: 'region'; readonly path: string; readonly region: string; readonly body: string };

const hex = (color: string): string => toHex(mustParseColor(color));

/** Bundler icon destinations inside the .deb, derived from the icon list exactly like tauri-bundler does. */
export function debIconPaths(slug: string): readonly { readonly size: number; readonly debPath: string }[] {
  return TAURI_BUNDLE_ICONS.flatMap((icon) => {
    const match = /(\d+)x(\d+)(@2x)?\.png$/.exec(icon);
    if (!match) return [];
    const scale = match[3] ? 2 : 1;
    const size = Number(match[1]) * scale;
    // tauri-bundler names the directory by pixel size and appends `@2` for retina sources (sic).
    return [
      {
        size,
        debPath: `usr/share/icons/hicolor/${String(size)}x${String(size)}${scale === 2 ? '@2' : ''}/apps/${slug}.png`,
      },
    ];
  });
}

// ── Tauri config ───────────────────────────────────────────────────────────────────────────────────────

/** Brand-neutral starting point, written only when src-tauri/tauri.conf.json does not exist yet. */
export function tauriConfSkeleton(): JsonObject {
  return {
    $schema: 'https://schema.tauri.app/config/2',
    productName: '',
    mainBinaryName: '',
    version: '../package.json',
    identifier: '',
    build: {
      beforeDevCommand: 'pnpm dev',
      devUrl: 'http://localhost:1420',
      beforeBuildCommand: 'pnpm build:tauri',
      frontendDist: '../dist/tauri',
    },
    app: {
      withGlobalTauri: false,
      windows: [
        {
          label: 'main',
          // Rust builds the window from this config (hidden until the first commit → no flash).
          create: false,
          title: '',
          visible: false,
          width: 1200,
          height: 800,
          minWidth: 720,
          minHeight: 480,
          center: true,
          backgroundColor: '',
          dragDropEnabled: false,
          // The app's ZoomController (Mod+=/-/0 + Settings → Appearance) is the single zoom path on every
          // OS; Tauri's injected hotkey/wheel zoom would double-apply on macOS/Linux.
          zoomHotkeysEnabled: false,
          useHttpsScheme: false,
        },
      ],
      security: { csp: {}, freezePrototype: false },
    },
    bundle: {
      active: true,
      icon: [],
      publisher: '',
      copyright: '',
      category: '',
      shortDescription: '',
      longDescription: '',
      homepage: '',
      resources: {},
      macOS: { minimumSystemVersion: '', signingIdentity: '-' },
      windows: {
        nsis: { installMode: 'currentUser' },
        wix: { upgradeCode: '' },
        webviewInstallMode: { type: 'downloadBootstrapper', silent: true },
      },
    },
  };
}

/** Keys of tauri.conf.json that brand-sync owns (rewritten on every sync; everything else is hand-edited). */
export function tauriConfOwnedKeys(brand: BrandConfig, names: BrandNames = brandNames(brand)): OwnedKey[] {
  const { app } = brand;
  const main = ['app', 'windows', '[label=main]'];
  return [
    { path: ['productName'], value: app.name },
    { path: ['mainBinaryName'], value: names.slug },
    { path: ['identifier'], value: app.identifier },
    // The desktop app's custom URL scheme (tauri-plugin-deep-link; capability `reach.deepLinks`): the brand slug.
    { path: ['plugins', 'deep-link', 'desktop', 'schemes'], value: [names.slug] },
    { path: [...main, 'title'], value: app.name },
    { path: [...main, 'backgroundColor'], value: hex(brand.color.bg.light) },
    { path: ['app', 'security', 'csp'], value: cspDirectives('tauri') },
    { path: ['bundle', 'icon'], value: [...TAURI_BUNDLE_ICONS] },
    { path: ['bundle', 'publisher'], value: app.publisher },
    { path: ['bundle', 'copyright'], value: app.copyright },
    { path: ['bundle', 'category'], value: app.category },
    { path: ['bundle', 'shortDescription'], value: app.description.short },
    { path: ['bundle', 'longDescription'], value: app.description.long },
    { path: ['bundle', 'homepage'], value: app.homepage },
    { path: ['bundle', 'resources', NOTICES_SOURCE], value: NOTICES_RESOURCE },
    { path: ['bundle', 'macOS', 'minimumSystemVersion'], value: NATIVE_FLOOR.macOSMinimumSystemVersion },
    { path: ['bundle', 'windows', 'wix', 'upgradeCode'], value: app.windows.upgradeCode },
  ];
}

function linuxConfOwnedKeys(names: BrandNames): OwnedKey[] {
  const dest = `${METAINFO_DIR}/${names.metainfoFile}`;
  // Relative to src-tauri/ (where the tauri config lives).
  const source = `../packaging/linux/${names.metainfoFile}`;
  return [
    { path: ['bundle', 'targets'], value: [...BUNDLE_TARGETS.linux] },
    { path: ['bundle', 'linux', 'deb', 'files', dest], value: source },
    { path: ['bundle', 'linux', 'rpm', 'files', dest], value: source },
  ];
}

// ── Linux packaging ────────────────────────────────────────────────────────────────────────────────────

function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.split(/[.+-]/).map((p) => (/^\d+$/.test(p) ? Number(p) : 0));
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}

/** AppStream wants a summary without a trailing full stop (appstreamcli: summary-has-dot-suffix). */
const summaryOf = (short: string): string => short.trim().replace(/\.$/, '');

/** Reverse-DNS developer id: the identifier's organisation part (`org.example.app` → `org.example`). */
const developerIdOf = (identifier: string): string => identifier.split('.').slice(0, -1).join('.');

/**
 * AppStream metainfo. `desktopId` differs per channel: the .deb/.rpm keep the bundler's desktop file name,
 * the Flatpak renames it to `<app-id>.desktop`.
 */
export function metainfoXml(input: BrandOutputInput, desktopId: string): string {
  const { brand } = input;
  const { app } = brand;
  const names = brandNames(brand);
  const x = xmlEscape;
  const paragraphs = app.description.long
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/\s+/g, ' '))
    .filter((p) => p !== '');
  const releases = Object.entries(input.releases).sort(([a], [b]) => compareVersions(b, a));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    xmlComment(),
    '<component type="desktop-application">',
    `  <id>${x(names.flatpakId)}</id>`,
    '  <metadata_license>CC0-1.0</metadata_license>',
    ...(input.license === undefined ? [] : [`  <project_license>${x(input.license)}</project_license>`]),
    `  <name>${x(app.name)}</name>`,
    `  <summary>${x(summaryOf(app.description.short))}</summary>`,
    '  <description>',
    ...paragraphs.map((p) => `    <p>${x(p)}</p>`),
    '  </description>',
    `  <developer id="${x(developerIdOf(app.identifier))}">`,
    `    <name>${x(app.publisher)}</name>`,
    '  </developer>',
    `  <launchable type="desktop-id">${x(desktopId)}</launchable>`,
    `  <url type="homepage">${x(app.homepage)}</url>`,
    '  <provides>',
    `    <binary>${x(names.slug)}</binary>`,
    '  </provides>',
    '  <branding>',
    `    <color type="primary" scheme_preference="light">${hex(brand.color.accent.light)}</color>`,
    `    <color type="primary" scheme_preference="dark">${hex(brand.color.accent.dark)}</color>`,
    '  </branding>',
    '  <content_rating type="oars-1.1" />',
    '  <releases>',
    ...releases.map(([version, date]) => `    <release version="${x(version)}" date="${x(date)}" />`),
    '  </releases>',
    '</component>',
    '',
  ].join('\n');
}

/** Reference desktop entry: the same keys/values tauri-bundler writes (CI validates it; smoke compares WM_CLASS). */
export function desktopEntry(brand: BrandConfig): string {
  const names = brandNames(brand);
  return [
    hashComment(),
    hashComment(`Mirrors usr/share/applications/${names.desktopFile} as written by tauri-bundler.`),
    '[Desktop Entry]',
    'Type=Application',
    `Name=${desktopString(brand.app.name)}`,
    `Comment=${desktopString(brand.app.description.short)}`,
    `Exec=${desktopExecArg(names.slug)}`,
    `Icon=${desktopString(names.slug)}`,
    `StartupWMClass=${desktopString(names.slug)}`,
    `Categories=${freedesktopCategories(brand.app.category)}`,
    'Terminal=false',
    '',
  ].join('\n');
}

/** Shell command from argv, every argument quoted as needed (build-commands run under /bin/sh). */
const sh = (...argv: string[]): string => argv.map(shQuote).join(' ');

/**
 * Flatpak manifest (the EL9 route). Repackages the Ubuntu 22.04 .deb rather than building from source, so
 * the paths inside the .deb follow the bundler's naming rules; everything exported is renamed to the app-id
 * as Flatpak requires.
 */
export function flatpakManifest(brand: BrandConfig): string {
  const names = brandNames(brand);
  const id = names.flatpakId;
  const desktopDest = `/app/share/applications/${id}.desktop`;
  const commands = [
    sh('ar', 'x', 'app.deb'),
    'tar -xf data.tar.*',
    sh('install', '-Dm755', `usr/bin/${names.slug}`, `/app/bin/${names.slug}`),
    // A local-mode build carries the engine: its Node runtime next to the executable (Tauri `externalBin`) and its
    // tree in the resources, which Tauri finds at <exe>/../lib/<productName> (so /app/lib/<productName> here).
    `if [ -e ${sh(`usr/bin/${names.slug}-node`)} ]; then ${sh('install', '-Dm755', `usr/bin/${names.slug}-node`, `/app/bin/${names.slug}-node`)}; fi`,
    sh('mkdir', '-p', '/app/lib'),
    sh('cp', '-a', `usr/lib/${names.appName}`, '/app/lib/'),
    sh('install', '-Dm644', `usr/share/applications/${names.desktopFile}`, desktopDest),
    sh('desktop-file-edit', `--set-icon=${id}`, desktopDest),
    sh('install', '-Dm644', names.metainfoFile, `/app/share/metainfo/${names.metainfoFile}`),
    ...debIconPaths(names.slug).map(({ size, debPath }) =>
      sh('install', '-Dm644', debPath, `/app/share/icons/hicolor/${String(size)}x${String(size)}/apps/${id}.png`),
    ),
    // The third-party notices: a Tauri resource in the .deb (/usr/lib/<productName>/), Flatpak's licence directory here.
    sh(
      'install',
      '-Dm644',
      `usr/lib/${names.appName}/${NOTICES_RESOURCE}`,
      `/app/share/licenses/${id}/${NOTICES_RESOURCE}`,
    ),
  ];
  const y = yamlScalar;
  return [
    hashComment(),
    '#',
    '# Repackages the .deb from the Ubuntu 22.04 builder (copy it next to this file as app.deb), then:',
    '#   flatpak-builder --force-clean --repo=<repo> <build-dir> packaging/flatpak/app.flatpak.yml',
    '# The metainfo next to this file is the Flatpak variant (its launchable is the renamed desktop file).',
    `id: ${y(id)}`,
    `runtime: ${y(FLATPAK_RUNTIME.runtime)}`,
    `runtime-version: ${y(FLATPAK_RUNTIME.runtimeVersion)}`,
    `sdk: ${y(FLATPAK_RUNTIME.sdk)}`,
    `command: ${y(names.slug)}`,
    'finish-args:',
    ...FLATPAK_FINISH_ARGS.map((arg) => `  - ${y(arg)}`),
    'modules:',
    `  - name: ${y(names.slug)}`,
    '    buildsystem: simple',
    // The engine's Node is nodejs.org's own binary, checked against its SHASUMS256 at staging: kept byte for byte.
    '    build-options:',
    '      no-debuginfo: true',
    '    sources:',
    '      - type: file',
    '        path: app.deb',
    '        only-arches:',
    '          - x86_64',
    '      - type: file',
    `        path: ${y(names.metainfoFile)}`,
    '    build-commands:',
    ...commands.map((command) => `      - ${y(command)}`),
    '',
  ].join('\n');
}

// ── Docs: install snippets ─────────────────────────────────────────────────────────────────────────────

/** Body of the `brand:install` region in docs/native-builds.md (Prettier-stable markdown: no tables). */
export function installSnippets(brand: BrandConfig): string {
  const names = brandNames(brand);
  const a = names.artifacts;
  const fence = (lang: string, ...lines: string[]): string => [`\`\`\`${lang}`, ...lines, '```'].join('\n');
  const mountPoint = `/Volumes/${names.appName}`;
  return [
    // Deliberately not the GENERATED header: that marks whole files, and this page is hand-written around the block.
    xmlComment(`Generated by \`pnpm brand:sync\` from ${BRAND_SOURCE}: edit the brand file, not this block.`),
    '',
    'Artifact names follow tauri-bundler (see `brand/derive.ts`); `*` stands for version and architecture.',
    '',
    '**Ubuntu 22.04+ / Debian 12+ (`.deb`)**',
    '',
    fence('sh', `sudo apt install ./${shGlob(a.debGlob)}`),
    '',
    '**AlmaLinux / RHEL / Rocky 10, Fedora 43+ (`.rpm`)** — WebKitGTK comes from EPEL on EL10:',
    '',
    fence(
      'sh',
      'sudo dnf install -y epel-release && sudo crb enable # EL10 only',
      `sudo dnf install ./${shGlob(a.rpmGlob)}`,
    ),
    '',
    '**AlmaLinux / RHEL 9 and any other distribution (Flatpak)**',
    '',
    fence(
      'sh',
      'flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo',
      `flatpak install --user ./${shQuote(a.flatpakBundle)}`,
      `flatpak run ${shQuote(names.flatpakId)}`,
    ),
    '',
    '**Windows 10/11** — per-user NSIS installer (MSI for managed deployments):',
    '',
    fence(
      'powershell',
      `Get-ChildItem ${pwshQuote(a.nsisGlob)} | ForEach-Object { Start-Process -Wait -FilePath $_.FullName }`,
      `Get-ChildItem ${pwshQuote(a.msiGlob)} | ForEach-Object { Start-Process -Wait msiexec -ArgumentList '/i', $_.FullName }`,
    ),
    '',
    '**macOS 15+ (`.dmg`, ad-hoc signed)** — clear the quarantine flag because the build is not notarized:',
    '',
    fence(
      'sh',
      `hdiutil attach ${shGlob(a.dmgGlob)}`,
      `cp -R ${shQuote(`${mountPoint}/${a.macApp}`)} /Applications/`,
      `hdiutil detach ${shQuote(mountPoint)}`,
      `xattr -dr com.apple.quarantine ${shQuote(`/Applications/${a.macApp}`)}`,
    ),
  ].join('\n');
}

// ── macOS privacy strings and entitlements ─────────────────────────────────────────────────────────────

const PLIST_HEAD = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
];

/** A plist dictionary of string or boolean values (none: an empty one). */
function plist(entries: readonly (readonly [string, string | true])[], note: string): string {
  const body = entries.flatMap(([key, value]) => [
    `  <key>${xmlEscape(key)}</key>`,
    value === true ? '  <true/>' : `  <string>${xmlEscape(value)}</string>`,
  ]);
  return [
    ...PLIST_HEAD,
    xmlComment(),
    xmlComment(note),
    '<plist version="1.0">',
    '<dict>',
    ...body,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

/** The capture devices the app asks the OS for (config/csp.ts follows the capability switches). */
export interface CaptureDevices {
  readonly microphone: boolean;
  readonly camera: boolean;
}

const CAPTURE_DEVICES: CaptureDevices = { microphone: USES_MICROPHONE, camera: USES_CAMERA };

/**
 * Whether the microphone is used for more than voice messages (voice mode, a chat's voice turns, calls): then macOS shows the broader
 * reason string. Only voice messages: the narrow one, so the prompt never names a feature the build left out.
 */
const MICROPHONE_FOR_TALK =
  CAPABILITIES.media.voiceMode ||
  CAPABILITIES.media.sessionVoice ||
  (CAPABILITIES.messaging.enabled && CAPABILITIES.media.calls);

/**
 * The macOS Info.plist additions: NSMicrophoneUsageDescription (catalog text, `native.microphoneUsage`, or
 * `native.microphoneUsageTalk` when voice mode or calls use it too) while the app records, NSCameraUsageDescription
 * (`native.cameraUsage`) while video calls are on. Without them macOS ends the app when it asks for the device.
 * Nothing otherwise.
 */
export function infoPlist(
  brand: BrandConfig,
  devices: CaptureDevices = CAPTURE_DEVICES,
  talk: boolean = MICROPHONE_FOR_TALK,
): string {
  const reason = (text: string): string => text.replaceAll('{appName}', brand.app.name);
  const entries: (readonly [string, string])[] = [
    ...(devices.microphone
      ? [['NSMicrophoneUsageDescription', reason(talk ? native.microphoneUsageTalk : native.microphoneUsage)] as const]
      : []),
    ...(devices.camera ? [['NSCameraUsageDescription', reason(native.cameraUsage)] as const] : []),
  ];
  return plist(
    entries,
    'Privacy strings follow config/capabilities.ts (messaging.voiceNotes, media.*) and src/copy/en/native.ts.',
  );
}

/** Desktop local mode is on (src-tauri/src/local_mode.rs answers `not-enabled` to every command otherwise). */
export const LOCAL_MODE: boolean = CAPABILITIES.code.enabled && CAPABILITIES.code.localMode;

/**
 * src-tauri/brand.gen.json: what the native shell compiles in from the brand (the window background per scheme) and
 * from config/capabilities.ts (`localMode`: whether local mode's commands do anything).
 */
export function brandGenJson(brand: BrandConfig, localMode: boolean = LOCAL_MODE): string {
  const json = {
    backgroundColor: { light: hex(brand.color.bg.light), dark: hex(brand.color.bg.dark) },
    localMode,
  };
  return `${JSON.stringify(json, null, 2)}\n`;
}

/**
 * The macOS entitlements the hardened runtime needs: audio input while the app records, the camera for video calls,
 * and, with local mode, what V8 needs to run at all: Tauri signs the engine's Node runtime (an externalBin) with the
 * app's entitlements, and under the hardened runtime V8 aborts at start (`CodeRange::InitReservation`) without
 * executable memory it may write (x86_64) or JIT pages (arm64). The release signing can give the runtime its own
 * entitlements instead (docs/architecture/local-mode.md › The release bundle).
 */
export function entitlementsPlist(devices: CaptureDevices = CAPTURE_DEVICES, localMode: boolean = LOCAL_MODE): string {
  const entries: (readonly [string, true])[] = [
    ...(devices.microphone ? [['com.apple.security.device.audio-input', true] as const] : []),
    ...(devices.camera ? [['com.apple.security.device.camera', true] as const] : []),
    ...(localMode
      ? ([
          ['com.apple.security.cs.allow-jit', true],
          ['com.apple.security.cs.allow-unsigned-executable-memory', true],
        ] as const)
      : []),
  ];
  return plist(entries, 'Entitlements follow config/capabilities.ts (messaging.voiceNotes, media.*, code.localMode).');
}

// ── Everything ─────────────────────────────────────────────────────────────────────────────────────────

/** The full set of brand-derived outputs (icons are handled separately: they are binary and expensive). */
export function brandOutputs(input: BrandOutputInput): PlannedOutput[] {
  const { brand } = input;
  const names = brandNames(brand);
  return [
    { kind: 'json-keys', path: TAURI_CONF, skeleton: tauriConfSkeleton, owned: tauriConfOwnedKeys(brand, names) },
    { kind: 'json-keys', path: TAURI_LINUX_CONF, skeleton: () => ({}), owned: linuxConfOwnedKeys(names) },
    {
      kind: 'json-keys',
      path: TAURI_WINDOWS_CONF,
      skeleton: () => ({}),
      owned: [{ path: ['bundle', 'targets'], value: [...BUNDLE_TARGETS.windows] }],
    },
    {
      kind: 'json-keys',
      path: TAURI_MACOS_CONF,
      skeleton: () => ({}),
      owned: [
        { path: ['bundle', 'targets'], value: [...BUNDLE_TARGETS.macos] },
        // Relative to src-tauri/, like every bundle path.
        { path: ['bundle', 'macOS', 'entitlements'], value: './Entitlements.plist' },
      ],
    },
    { kind: 'text', path: TAURI_INFO_PLIST, content: infoPlist(brand) },
    { kind: 'text', path: TAURI_ENTITLEMENTS, content: entitlementsPlist() },
    { kind: 'text', path: BRAND_GEN_JSON, content: brandGenJson(brand) },
    { kind: 'text', path: DEFAULT_THEME_FILE, content: defaultThemeCss(brand) },
    { kind: 'text', path: `packaging/linux/${names.metainfoFile}`, content: metainfoXml(input, names.desktopFile) },
    { kind: 'text', path: `packaging/linux/${names.flatpakId}.desktop`, content: desktopEntry(brand) },
    { kind: 'text', path: FLATPAK_MANIFEST, content: flatpakManifest(brand) },
    {
      kind: 'text',
      path: `packaging/flatpak/${names.metainfoFile}`,
      content: metainfoXml(input, `${names.flatpakId}.desktop`),
    },
    { kind: 'region', path: NATIVE_BUILDS_DOC, region: INSTALL_REGION, body: installSnippets(brand) },
    {
      kind: 'json-keys',
      path: CLI_PACKAGE,
      skeleton: () => ({}),
      owned: [
        { path: ['name'], value: names.cliPackage },
        { path: ['bin'], value: { [names.cliCommand]: CLI_BIN_PATH } },
      ],
    },
  ];
}
