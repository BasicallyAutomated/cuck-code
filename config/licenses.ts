/**
 * The licence policy: which licences the app may ship and which the toolchain may use. `pnpm check:licenses`
 * (scripts/licenses.ts, part of check:static) applies it to every npm package and Rust crate in the lockfiles;
 * cargo-deny applies the same shipped allowlist to the crates (scripts/deny.toml, kept equal to this file by
 * scripts/licenses.test.ts). Plain-English version and the owner's obligations: docs/licensing.md.
 *
 * Shipped = what reaches users: npm `dependencies` and everything they pull in (the web build, the desktop UI,
 * the CLI), every Rust crate in src-tauri/Cargo.lock (judged all alike: the native binaries link them), fonts.
 * Dev = `devDependencies` and what only they pull in: build, lint and test tools that never ship.
 *
 * To change it: read the licence first. A permissive licence may join SHIPPED_ALLOW; a copyleft or attribution
 * licence never does, it gets a per-package entry in EXCEPTIONS with the reason and the obligation it carries.
 */

export type Ecosystem = 'npm' | 'crate';
export type Scope = 'shipped' | 'dev';

/**
 * Permissive licences: shipping code under them asks only that its notices travel with the app (the generated
 * licenses/THIRD-PARTY-NOTICES.txt does that). Exact SPDX ids; a `WITH` exception counts only when listed as is.
 */
export const SHIPPED_ALLOW = [
  'MIT',
  'MIT-0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'Apache-2.0 WITH LLVM-exception',
  '0BSD',
  'Zlib',
  'BSL-1.0',
  'Unlicense',
  'CC0-1.0',
  'BlueOak-1.0.0',
  'Python-2.0',
  'Unicode-3.0',
  'Unicode-DFS-2016',
  'CDLA-Permissive-2.0',
  // Fonts: may be embedded and shipped with the app; never sold on their own (docs/licensing.md).
  'OFL-1.1',
] as const;

/**
 * Weak copyleft and attribution licences: fine to ship once someone has checked how the package is used, so each
 * use needs an EXCEPTIONS entry naming the package, the reason and the obligation. A pattern matches the SPDX id.
 */
export const REVIEW: readonly { readonly pattern: RegExp; readonly why: string }[] = [
  {
    pattern: /^MPL-2\.0/,
    why: 'MPL-2.0 is file-level copyleft: shipping it is fine, but changes to its files must be published as source',
  },
  {
    pattern: /^LGPL-/,
    why: 'LGPL is fine only when dynamically linked and replaceable by the user; static bundling (a JS bundle, a Rust crate) is not',
  },
  {
    pattern: /^CC-BY-[34]\.0$/,
    why: 'CC-BY requires visible attribution, and is meant for content, not code',
  },
];

/** Licences that are never allowed in shipped code; the ones marked `toolchain` are refused in dev tools too. */
export const DENY: readonly { readonly pattern: RegExp; readonly why: string; readonly toolchain: boolean }[] = [
  {
    pattern: /^AGPL-/,
    why: 'AGPL is network copyleft: offering the app (even as a web service) obliges you to publish all of its source under the AGPL',
    toolchain: true,
  },
  {
    pattern: /^GPL-/,
    why: 'GPL is strong copyleft: distributing it obliges you to release the whole app under the GPL',
    toolchain: false,
  },
  {
    pattern: /^SSPL-/,
    why: 'SSPL is not open source: offering the software as a service obliges you to publish your whole service stack',
    toolchain: true,
  },
  {
    pattern: /^BUSL-/,
    why: 'the Business Source License is source-available, not open source: production or commercial use is restricted',
    toolchain: true,
  },
  {
    pattern: /Commons-Clause/i,
    why: 'the Commons Clause forbids selling the software or a product whose value comes from it',
    toolchain: true,
  },
  {
    pattern: /^Elastic-/,
    why: 'the Elastic License forbids offering the software as a managed service',
    toolchain: true,
  },
  {
    pattern: /^CC-BY(-SA)?-NC/,
    why: 'Creative Commons NonCommercial forbids commercial use',
    toolchain: true,
  },
  {
    pattern: /^CC-BY(-NC)?-ND/,
    why: 'Creative Commons NoDerivatives forbids adapting the work',
    toolchain: false,
  },
  {
    pattern: /^CC-BY-SA-/,
    why: 'Creative Commons ShareAlike is copyleft: adaptations must be shared under the same licence',
    toolchain: false,
  },
  {
    pattern: /^(EUPL|OSL|CPAL|RPL|Sleepycat|QPL)-/,
    why: 'strong or network copyleft: distributing or serving it obliges you to publish your source',
    toolchain: false,
  },
  {
    pattern: /^UNLICENSED$/,
    why: 'npm marks proprietary code with UNLICENSED: there is no licence to use or redistribute it',
    toolchain: true,
  },
];

/*
 * Dev tools never reach users, so notices and file-level copyleft do not apply to them: a dev-only package may use
 * SHIPPED_ALLOW and every REVIEW licence without an exception (today: axe-core and lightningcss under MPL-2.0,
 * caniuse-lite and @promptbook/utils under CC-BY-4.0, spdx-exceptions under CC-BY-3.0). GPL and the other DENY
 * licences not marked `toolchain` need a dev-scope EXCEPTIONS entry (someone decided the tool stays out of the
 * shipped output); the `toolchain` ones (AGPL, SSPL, BUSL, …) are refused outright.
 */

export interface LicenceException {
  readonly ecosystem: Ecosystem;
  /** The npm package or crate name (every version: the licence term below pins what is accepted). */
  readonly package: string;
  /** The exact term this package may use beyond the allowlist (`MPL-2.0`). */
  readonly licence: string;
  readonly scope: Scope;
  /** Why it is acceptable here: what the package is, how the app uses it. */
  readonly reason: string;
  /** What shipping it obliges the owner to do (repeated in docs/licensing.md). */
  readonly obligation: string;
}

const MPL_UNMODIFIED =
  'Ship its notice (generated). It is used unmodified from crates.io; if its files are ever changed, publish the changed files as source under MPL-2.0.';

export const EXCEPTIONS: readonly LicenceException[] = [
  // Tauri's Linux/Windows/macOS webview layer (wry) reads HTML with dom_query, which pulls in Servo's CSS parser.
  {
    ecosystem: 'crate',
    package: 'cssparser',
    licence: 'MPL-2.0',
    scope: 'shipped',
    reason: "Servo's CSS parser, used by wry and tauri-utils (through dom_query) to read the app's HTML",
    obligation: MPL_UNMODIFIED,
  },
  {
    ecosystem: 'crate',
    package: 'cssparser-macros',
    licence: 'MPL-2.0',
    scope: 'shipped',
    reason: "cssparser's compile-time macros (Servo)",
    obligation: MPL_UNMODIFIED,
  },
  {
    ecosystem: 'crate',
    package: 'selectors',
    licence: 'MPL-2.0',
    scope: 'shipped',
    reason: "Servo's CSS selector engine, used by dom_query (wry, tauri-utils)",
    obligation: MPL_UNMODIFIED,
  },
  {
    ecosystem: 'crate',
    package: 'dtoa-short',
    licence: 'MPL-2.0',
    scope: 'shipped',
    reason: 'number formatting for cssparser (Servo)',
    obligation: MPL_UNMODIFIED,
  },
  {
    ecosystem: 'crate',
    package: 'option-ext',
    licence: 'MPL-2.0',
    scope: 'shipped',
    reason: "a one-function helper of dirs-sys, which Tauri uses to find the user's app data directories",
    obligation: MPL_UNMODIFIED,
  },
];

/**
 * Rules about packages themselves, judged before their licence: a package can declare a permissive licence and still
 * not be one the app may ship. `licence` set: packages matching `pattern` may carry only that licence (anything else
 * means it is not the package family we vetted). `licence` absent: never allowed, in shipped code or dev tools.
 */
export interface PackageRule {
  readonly ecosystem: Ecosystem;
  /** Matches the package name. */
  readonly pattern: RegExp;
  readonly licence?: string;
  readonly why: string;
  readonly fix: string;
}

const RICH_TEXT_RECIPE = 'docs/recipes/use-the-rich-text-editor.md#licensing-pro-extensions-are-banned';

export const PACKAGE_RULES: readonly PackageRule[] = [
  {
    // The rich-text editor (packages/ui/src/RichText) is built on Tiptap's open-source core. Tiptap also sells "Pro"
    // extensions (AI, comments, collaboration history, export, …) through a private npm registry.
    ecosystem: 'npm',
    pattern: /^@tiptap-pro\//,
    why: "Tiptap Pro extensions are paid, closed-source packages from Tiptap's private registry (registry.tiptap.dev): their licence is a subscription, not one that lets you ship or sell them in your app",
    fix: `use an open-source @tiptap/* extension (MIT) or write the extension yourself (${RICH_TEXT_RECIPE})`,
  },
  {
    ecosystem: 'npm',
    pattern: /^@tiptap-cloud\//,
    why: "@tiptap-cloud packages belong to Tiptap's paid cloud services, not the open-source editor",
    fix: `use an open-source @tiptap/* package (MIT), or a self-hosted y-prosemirror provider for collaboration (${RICH_TEXT_RECIPE})`,
  },
  {
    ecosystem: 'npm',
    pattern: /^@tiptap\//,
    licence: 'MIT',
    why: 'every open-source Tiptap package is MIT: an @tiptap package under another licence is not part of the open-source core the editor allows',
    fix: `remove it, or replace it with an MIT @tiptap/* package or your own extension (${RICH_TEXT_RECIPE})`,
  },
];

/** Registries packages must never come from (a lockfile tarball URL or an .npmrc scope registry naming one). */
export const BANNED_REGISTRIES: readonly { readonly pattern: RegExp; readonly why: string }[] = [
  {
    pattern: /registry\.tiptap\.dev/i,
    why: "Tiptap's private registry serves only Tiptap Pro packages, which may not ship in the app",
  },
];

/** A package whose metadata has no usable licence field, with the licence a person found and where. */
export interface LicenceOverride {
  readonly ecosystem: Ecosystem;
  readonly package: string;
  /** Exact version: a new release must be looked at again. */
  readonly version: string;
  readonly licence: string;
  readonly evidence: string;
}

export const OVERRIDES: readonly LicenceOverride[] = [
  {
    ecosystem: 'npm',
    package: 'css-value',
    version: '0.0.1',
    licence: 'MIT',
    evidence:
      'package.json has no "license" field; the "License" section of its Readme.md is the MIT text, "Copyright (c) 2012 TJ Holowaychuk" (WebdriverIO dependency, dev only)',
  },
];

/**
 * When a package offers a choice (`MIT OR Apache-2.0`), the notices use the first of these it offers: the short,
 * familiar texts first. Licences not listed come after, in SHIPPED_ALLOW order.
 */
export const PREFERRED = ['MIT', 'ISC', '0BSD', 'MIT-0', 'BSD-2-Clause', 'BSD-3-Clause', 'Zlib', 'Apache-2.0'] as const;

/** Third-party material bundled in the app that is not an npm package or a crate. */
export interface BundledAsset {
  readonly name: string;
  /** Version or release, '' when it has none. */
  readonly version: string;
  readonly licence: string;
  /** The copyright holders, as the notice names them. */
  readonly holders: string;
  readonly source: string;
  readonly usedFor: string;
}

/**
 * Everything else the builds contain that someone else made: listed in the notices (PART 3) and judged like a
 * package. Original work (the brand glyphs, illustrations, mock images and sounds) is not listed; fonts arrive as
 * npm packages (@fontsource-variable/*) and are covered there. Add an entry when you bundle a third-party image,
 * sound, data file or font file directly (docs/licensing.md).
 */
export const ASSETS: readonly BundledAsset[] = [
  {
    name: 'Rust standard library',
    version: '',
    licence: 'MIT OR Apache-2.0',
    holders: 'The Rust Project Developers',
    source: 'https://github.com/rust-lang/rust',
    usedFor: 'linked into the desktop application (every Rust program contains it)',
  },
  {
    // The webview2-com-sys crate (MIT) carries Microsoft's WebView2 SDK loader, linked into the Windows build;
    // the SDK's own licence (Microsoft's wording of BSD-3-Clause) asks for its notice in binary redistributions.
    name: 'Microsoft Edge WebView2 SDK loader (WebView2LoaderStatic)',
    version: '',
    licence: 'BSD-3-Clause',
    holders: 'Microsoft Corporation',
    source: 'https://www.nuget.org/packages/Microsoft.Web.WebView2 (bundled in the webview2-com-sys crate)',
    usedFor: 'finding and starting the WebView2 runtime in the Windows application',
  },
  {
    name: 'Unicode CLDR emoji names',
    version: '',
    licence: 'Unicode-3.0',
    holders: 'Unicode, Inc.',
    source: 'https://cldr.unicode.org/',
    usedFor: "the names of the emoji picker's emoji follow the CLDR short names (src/copy/en/emoji.ts)",
  },
];

/** A package refused by NAME, whatever licence its metadata declares (in shipped code and dev tools alike). */
export interface BannedPackage {
  readonly ecosystem: Ecosystem;
  /** Matches the package name (and its scoped or renamed variants). */
  readonly pattern: RegExp;
  /** What its licence does to an app that ships it. */
  readonly why: string;
  /** What the template uses instead. */
  readonly instead: string;
}

/**
 * Packages whose licence terms rule them out even though their metadata may look acceptable (a dual licence, a
 * "free for non-commercial use" key, a licence that changed between versions). `pnpm check:licenses` refuses them
 * by name; no EXCEPTIONS entry can allow them.
 */
export const BANNED: readonly BannedPackage[] = [
  {
    ecosystem: 'npm',
    pattern: /^(?:hyperformula|@hyperformula\/.+)$/,
    why: 'HyperFormula is GPL-3.0 or a paid commercial licence: shipping it under the GPL obliges you to release the whole app as GPL',
    instead: 'the spreadsheet formula engine in src/lib/sheets (docs/recipes/spreadsheets.md)',
  },
  {
    ecosystem: 'npm',
    pattern: /^(?:handsontable|@handsontable\/.+|react-handsontable)$/,
    why: 'Handsontable is free for non-commercial use only: a commercial app needs a paid licence key',
    instead: 'the SheetGrid and Spreadsheet components in packages/ui/src/Spreadsheet (docs/recipes/spreadsheets.md)',
  },
];
