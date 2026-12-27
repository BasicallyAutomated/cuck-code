# Licensing

Can you deploy and sell an app built from this template? **Yes.** Everything the web build, the desktop apps
(`.deb`, `.rpm`, Flatpak, NSIS/MSI, macOS) and the CLI ship is under licences that allow commercial use, change
and redistribution. A few of them come with obligations, listed below, and one gate keeps it that way as
dependencies change: `pnpm check:licenses`.

> **This is not legal advice.** It is an engineering summary of the licences in the tree as of 2026-10-16. Have a
> lawyer review it, and the generated notices, before a commercial launch.

## What you must do (the obligations)

1. **Ship the notices.** Almost every licence here (MIT, BSD, ISC, Apache-2.0, Zlib, OFL, Unicode) asks that its
   copyright and licence text travel with the software. The build does this for you:
   `licenses/THIRD-PARTY-NOTICES.txt` (generated) ships as `/licenses.txt` in every web and Tauri build, as
   `THIRD-PARTY-NOTICES.txt` next to the desktop app (Linux `/usr/lib/<productName>/`, Flatpak
   `/app/share/licenses/<app-id>/`, macOS `Contents/Resources/`, Windows the install folder), and in the app under
   **Settings › About › Open-source licences**. Keep all three. If you replace the About screen, keep a way to reach
   the notices. Each artifact you ship carries its own notices, listing what it contains and nothing else: the
   app's list the npm packages the app bundles, the Rust crates and the other components.
2. **Fonts (SIL OFL 1.1: the brand's three Fontsource families).** You may embed and ship them in the app, for
   free or for sale. You may not sell the font files on their own, and if you modify a font you must not publish
   the modified version under its original name (the "Reserved Font Name" rule). Using them unmodified, as the
   template does, needs nothing beyond the notices.
3. **MPL-2.0 crates (cssparser, cssparser-macros, selectors, dtoa-short, option-ext).** File-level copyleft. Using
   them unmodified from crates.io, as now, needs only the notices. If you ever patch one of their files, publish
   the source of the changed files under MPL-2.0. Your own code is not affected.
4. **LGPL system libraries (Linux).** WebKitGTK, GTK and the GNOME 51 Flatpak runtime are LGPL (some runtime parts
   GPL). The app links them dynamically from the system or the runtime and does not ship or modify them: keep it
   that way (no static linking, no bundled patched copies). The `.deb`/`.rpm` depend on the distribution's
   packages; the Flatpak uses the runtime Flathub/GNOME distributes.
5. **Apache-2.0 NOTICE files.** Where a package ships a `NOTICE` file, the generator includes it in the notices.
   Nothing to do by hand.

**The engine** (`server/`) is a separate artifact with its own notices: `server/THIRD-PARTY-NOTICES.txt` lists the npm packages its `dependencies` reach (Fastify, Kysely, ws, …), and the app's notices do not. The desktop app's engine bundle and the `serve` image (`docker/serve/`) carry it; if you ship the engine another way, ship that file with it.

## Platform terms that are not open-source licences

- **Windows: MSVC and the Windows SDK.** The Windows build links Microsoft's C runtime statically (Tauri's
  default) under the Visual Studio licence's redistribution terms, which allow shipping it inside your app.
  Building needs Visual Studio Build Tools or Community, which follow the Community licence: free for
  individuals, open-source work, education and up to five users in a non-enterprise organisation; an enterprise
  (in Microsoft's terms, more than 250 PCs or users, or more than US $1 million a year in revenue) needs paid
  Visual Studio subscriptions for the people who build. The Linux
  cross-build (`docker/run.sh build-windows`, cargo-xwin) downloads the same CRT and SDK from Microsoft under the
  same terms; that is why it refuses to run without `ACCEPT_MSVC_LICENSE=1`. Check those terms against your
  organisation before you build commercially.
- **Windows: WebView2.** The installer uses the Evergreen bootstrapper (`webviewInstallMode: downloadBootstrapper`),
  which downloads the WebView2 runtime from Microsoft at install time; nothing of the runtime is in your
  installer. Microsoft's WebView2 distribution terms allow distributing the bootstrapper and runtime with your
  app. The WebView2 SDK loader linked into the app (from the `webview2-com-sys` crate) is under Microsoft's
  BSD-style licence and is in the notices.
- **macOS: signing and notarisation.** The template's builds are ad-hoc signed. Selling outside the Mac App Store
  without Gatekeeper warnings needs a Developer ID certificate and notarisation, which require a paid Apple
  Developer Program membership (the App Store needs it too, plus App Review). These are Apple's programme terms,
  not licences of anything in the tree.
- **Test-only tools never ship.** The macOS VM's virtual microphone, BlackHole 2ch, is GPL-3.0; it is installed
  only in the test VM (docs/native-builds.md) and nothing of it is in the app. The same holds for the Docker
  images, Playwright and its browsers, WebdriverIO, the CI actions and the scanners: they build and test the app,
  they are not part of it.

## The project's own licence

This project is licensed under the **Apache License 2.0**: `LICENSE` at the repository root, with `NOTICE` beside
it, and `"license": "Apache-2.0"` in every `package.json` and `license = "Apache-2.0"` in every `Cargo.toml`.
Every dependency here is compatible with it. Contributions come in under the same licence, with a DCO sign-off
(`CONTRIBUTING.md`).

## Inventory (2026-10-16)

`pnpm licenses:report` prints the current counts. Shipped means it reaches users; dev means build and test only.

| Group                           | Count | Licences (as used)                                                                                                                                                                                                                                                         |
| ------------------------------- | ----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm, shipped by the app         |   143 | MIT 136 (2 of them chosen from MIT OR Apache-2.0), OFL-1.1 3 (the fonts), ISC 2 (lucide-react, @ungap/structured-clone), Apache-2.0 1 (remend), BSD-3-Clause 1 (highlight.js)                                                                                              |
| npm, shipped by the server      |    90 | MIT 78, BSD-3-Clause 5, ISC 4, 0BSD 2, Apache-2.0 1 (reflect-metadata); in its own notices (2026-10-27)                                                                                                                                                                    |
| npm, dev                        |   835 | MIT, ISC, Apache-2.0, BSD-2/3-Clause, BlueOak, CC0, MIT-0, 0BSD, Python-2.0, Unlicense; MPL-2.0 (lightningcss and its platform binaries, axe-core), CC-BY-4.0 (caniuse-lite, @promptbook/utils), CC-BY-3.0 (spdx-exceptions), one `MIT OR GPL-3.0` (jszip, used under MIT) |
| Rust crates linked into the app |   366 | MIT (most, often chosen from MIT OR Apache-2.0), Unicode-3.0 15, Zlib 2, BSD-3-Clause 2, Apache-2.0 2, ISC 1, MIT-0 1, MPL-2.0 4 (reviewed)                                                                                                                                |
| Rust crates, build/dev/e2e only |   110 | the same families, plus cssparser-macros (MPL-2.0, reviewed); judged as strictly as shipped crates                                                                                                                                                                         |
| Other components                |     3 | Rust standard library (MIT OR Apache-2.0), WebView2 SDK loader (BSD-3-Clause), Unicode CLDR emoji names (Unicode-3.0)                                                                                                                                                      |

What the builds contain besides packages:

- **Fonts:** the three Fontsource packages above (`@fontsource-variable/*`, SIL OFL 1.1, their `LICENSE` files are
  in the notices). A rebrand that uses `local` font files (docs/rebranding.md) must add each family's licence to
  `ASSETS` in `config/licenses.ts`.
- **Icons:** lucide-react (ISC; some icons derived from Feather, MIT, both in its licence file). The brand glyphs,
  spot illustrations, brand icon and logos are original work.
- **Emoji:** the picker's names follow the Unicode CLDR short names (Unicode-3.0, in the notices); the emoji
  themselves are drawn by the system's emoji font, which the app does not ship.
- **Mock media:** the mock avatar and media placeholder are small PNGs made for the template, and voice clips are
  synthesised in code: original, nothing third-party.
- **Runtimes (not shipped by the app):** WebView2 (Microsoft, downloaded by the bootstrapper), WKWebView (macOS),
  WebKitGTK and the GNOME 51 runtime (LGPL, dynamically linked).

### The reviewed exceptions

From `EXCEPTIONS` in `config/licenses.ts` (and the matching `exceptions` in `scripts/deny.toml`):

| Package (crate)    | Licence | Why it is acceptable                                                                |
| ------------------ | ------- | ----------------------------------------------------------------------------------- |
| `cssparser`        | MPL-2.0 | Servo's CSS parser; wry and tauri-utils read the app's HTML with it (via dom_query) |
| `cssparser-macros` | MPL-2.0 | its compile-time macros                                                             |
| `selectors`        | MPL-2.0 | Servo's selector engine, same path                                                  |
| `dtoa-short`       | MPL-2.0 | number formatting for cssparser                                                     |
| `option-ext`       | MPL-2.0 | a helper of dirs-sys, which Tauri uses to find app data folders                     |

Obligation for all five: ship the notices; publish changed files if you ever modify them.

`OVERRIDES` records one package whose metadata lacks a licence field: `css-value` 0.0.1 (dev only, a WebdriverIO
dependency), MIT per its README.

## The policy and the gate

`pnpm check:licenses` (part of `check:static`, so of `pnpm verify` and CI) judges every npm package and every crate
in the lockfiles against `config/licenses.ts`:

- **Allowed in shipped code:** MIT, MIT-0, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0 (also with the LLVM
  exception), 0BSD, Zlib, BSL-1.0, Unlicense, CC0-1.0, BlueOak-1.0.0, Python-2.0, Unicode-3.0, Unicode-DFS-2016,
  CDLA-Permissive-2.0, and OFL-1.1 for fonts.
- **Review (allowed only with a per-package exception, its reason and obligation):** MPL-2.0, LGPL (dynamic
  linking only), CC-BY.
- **Denied in shipped code:** GPL, AGPL, SSPL, BUSL, the Commons Clause, the Elastic License, CC-BY-NC/ND/SA,
  EUPL/OSL and similar copyleft, npm's `UNLICENSED`, and anything unknown or unparseable.
- **Dev tools** may use every allowed and review licence without an exception; GPL needs a dev-scope exception;
  AGPL, SSPL, BUSL, the Commons Clause, Elastic and NonCommercial licences are refused even there.
- **Banned by name** (`BANNED`), whatever their metadata says and in dev tools too: HyperFormula (GPL-3.0 or a paid
  commercial licence) and Handsontable (free for non-commercial use only). The spreadsheet uses its own engine
  (`src/lib/sheets`) and grid (`packages/ui/src/Spreadsheet`); `.xlsx` files go through SheetJS CE (Apache-2.0), installed
  from its official CDN tarball (pinned by URL and lockfile integrity; it is not on the npm registry).

Licences are SPDX expressions: `MIT OR Apache-2.0` passes when either side does (the notices then use MIT),
`MIT AND Zlib` needs both, `GPL-3.0 OR MIT` passes under MIT. Every failure prints the package, its licence, why
it fails and what to do. Rust crates are judged twice: by `pnpm check:licenses` from `licenses/crates.json` (a
snapshot of `cargo metadata`, so the gate needs no Rust toolchain), and by cargo-deny against crates.io metadata
(`scripts/ci-supply-chain.sh`, in `pnpm check:containers` and the weekly supply-chain workflow).

The notices are generated and checked like `docs/openapi.json`, one file per shipped artifact
(`NOTICES_ARTIFACTS` in `scripts/lib/notices.ts`): `pnpm licenses:gen` writes them all, `pnpm check:licenses`
fails while any is stale. The gate still judges every package in the tree, whichever artifact ships it, and dev
tools too; the artifacts only decide which notices list a package. The app's, `licenses/THIRD-PARTY-NOTICES.txt`,
lists what the root `dependencies` reach, the crates linked into the desktop app and the other components (this is
the file the app bundles, so it carries nothing the app does not contain).
The reference backend's, `server/THIRD-PARTY-NOTICES.txt`, lists what `server/package.json` › `dependencies` reach.
Each lists every package it ships with its licence and the licence, copyright and NOTICE files it ships (for a
package offering a choice, only the files of the licence used), identical texts once; a package without any file
gets the canonical text from `licenses/texts/` with its authors. Another artifact with its own runtime packages (a
second server, a worker) is one more `NOTICES_ARTIFACTS` entry: its package directory, its notices file, and the
place that ships the file.

## Supply-chain accepted risks

`scripts/ci-supply-chain.sh` (frozen install, `pnpm audit --audit-level high`, OSV-Scanner over both lockfiles,
cargo-deny) must pass. The rule for a finding, in order: upgrade the direct dependency that pulls it in; else
bump the transitive version within its range (`pnpm update -r --depth Infinity --lockfile-only <pkg>`); else a
`pnpm-workspace.yaml` override with a comment saying why no upstream release fixes it; else, for a dev tool that
never ships with no fix, accept it here. `minimumReleaseAge` (7 days) is never bypassed; `minimumReleaseAgeExclude`
stays empty unless an urgent CVE fix needs it, with a comment. Accepted findings live in `osv-scanner.toml`
(OSV: `[[IgnoredVulns]]` with a reason and, where a fix is coming, an `ignoreUntil` date that fails the gate again)
and `scripts/deny.toml` (`ignore`, with a review date); a dated one is also in backlog.

Where the lockfile stands (2026-11-19):

- **Overrides** (`pnpm-workspace.yaml`, each with its comment): `@puppeteer/browsers` 3.2.5 (WebdriverIO 9 asks ^2,
  whose `extract-zip` has no patched release and whose `proxy-agent` chain carries `basic-ftp` and `ip-address`
  findings; dev-only, native E2E driver downloads), `mocha>serialize-javascript` 7.1.3 (mocha 10 asks ^6; every
  fix is in 7.x), and glob 14.0.6 / minimatch 11.0.8 for every glob 9 to 14.0.1 and minimatch 7 to 11.0.0
  (GHSA-3g3m-2fjr-6pw4, GHSA-g3hv-75wg-m249: no fix on the 9.x/10.x lines; dev-only, under WebdriverIO 9 and the
  eslint set).
- **Accepted, a false positive:** SheetJS CE 0.20.3 (GHSA-4r6h-8v6p-xvw6, GHSA-5pgg-2g8v-p4x9). It is installed from
  the SheetJS CDN because the npm package is abandoned, and OSV's npm record cannot see that 0.20.3 is past both
  fixes (0.19.3 and 0.20.2).
- **Accepted, no fix we can take, not shipped as a vulnerability:** the archived gtk-rs GTK3 stack under
  tauri/wry/tao (glib 0.18.5 RUSTSEC-2024-0429, proc-macro-error 1.0.4); the standalone `zvariant`,
  `zvariant_derive` and `zbus_names` crates under zbus 5 (unmaintained notices, merged into zbus 6, so the move is
  the Tauri plugins'); chrono 0.4.45 (RUSTSEC-2026-0543, unmaintained, no fix: an optional serde_with dependency no
  crate enables, so it is in Cargo.lock but never compiled). Review 2027-01-15.
- **Dated:** none. zip 4.6.1 went with tauri-plugin-updater 2.14.1 (zip 9.5.1), serialize-javascript with the 7.1.3
  override, and block-buffer 0.10.4 needs no entry since GHSA-qwgh-2vcv-g2f7 was narrowed to 0.11 to 0.12.0.

## Adding a dependency safely

1. Check the licence before you add it (npm page, `Cargo.toml`, its `LICENSE` file). Prefer MIT, ISC, BSD or
   Apache-2.0 packages.
2. Add it the usual way: an exact pin, the 7-day release age (`pnpm-workspace.yaml`), `docker/run.sh lock` for
   crates. Runtime code goes in `dependencies` (it is then judged as shipped); build and test tools in
   `devDependencies`. The CLI's runtime packages are `dependencies` too: the CLI ships.
   The reference backend's runtime packages are `dependencies` in `server/package.json`: they ship in its image and its notices, never in the app's.
3. Run `pnpm licenses:gen` (it needs `cargo` when `Cargo.lock` changed: it refreshes `licenses/crates.json`), then
   commit every file it writes (`licenses/` and each artifact's notices) with the lockfile.
4. If the gate fails:
   - **denied licence:** find an alternative; no exception can allow it in shipped code;
   - **review licence:** prefer an alternative; otherwise add an `EXCEPTIONS` entry naming the package, the reason
     and the obligation (for a crate, also add it to `exceptions` in `scripts/deny.toml`), and add a row above;
   - **unknown or missing licence:** read the package's licence file; add an `OVERRIDES` entry with the licence and
     where you found it (exact version), or replace the package;
   - **a new permissive licence:** read it, then add it to `SHIPPED_ALLOW` and `scripts/deny.toml` together.
5. Bundling an image, sound, data file or font file directly (not through a package)? Add it to `ASSETS` in
   `config/licenses.ts` so it is judged and listed.

**The rich-text editor (Wave 6R):** Tiptap's open-source packages (`@tiptap/*`, MIT) and ProseMirror
(`prosemirror-*`, MIT) with `linkifyjs`, `orderedmap`, `rope-sequence` and `w3c-keyname` (MIT). Tiptap's paid "Pro"
extensions and its private registry are refused by a package rule, not a licence one (`PACKAGE_RULES`,
`BANNED_REGISTRIES` in `config/licenses.ts`): [use-the-rich-text-editor › Licensing](recipes/use-the-rich-text-editor.md#licensing-pro-extensions-are-banned).

**Expected additions (the coding workspace):** CodeMirror 6 (`@codemirror/*`, `@lezer/*`, MIT), xterm.js
(`@xterm/*`, MIT), Ink and its tree for the CLI (MIT, ISC, `MIT OR CC0-1.0`) and portable-pty with its crates (MIT,
`MIT OR Apache-2.0`, `BSD-2-Clause OR Apache-2.0`) all pass the policy as it stands; their notices grow
`licenses/THIRD-PARTY-NOTICES.txt` (the size budget of its lazy chunk in `config/budgets.ts` has headroom for them).
