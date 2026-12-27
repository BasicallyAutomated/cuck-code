# Cut a release

A release is a tag `v<version>` on a commit whose `package.json` has that version and whose `CHANGELOG.md` has its
section. Pushing the tag runs the tag jobs in `docs/ci.md`: they check the tag, build and smoke-test every bundle
(the native jobs in release mode), write the SBOMs and draft the release with the changelog section as its
notes. Nothing is published until someone presses Publish on the draft.

The version lives in `package.json`, and `packages/cli/package.json` (`cuck --version`) and `server/package.json`
(the engine a command may join) get the same one:
`src-tauri/tauri.conf.json` reads it from there, and `src-tauri/Cargo.toml` stays `0.0.0` on purpose (the crate is never published).

## Record changes as you make them

1. With every user-visible change, add a change fragment and commit it with the change:

   ```sh
   pnpm change minor "Search finds messages in threads too."
   ```

   The bump is `major` (breaking: a removed feature, a changed file format, a dropped OS version), `minor` (new
   behaviour) or `patch` (fixes, polish). Write the summary for users, in the voice of
   [02 Voice and copy](../design-bible/02-voice-and-copy.md). The fragment is a small markdown file in `.changes/`;
   edit it freely until the release. `pnpm release:status` lists what is pending and the version it will make.

## Cut the release

1. On an up-to-date `main` with `pnpm verify` green, run `pnpm release:version --dry-run` and read the section it
   prints. Fix fragments if needed.
2. Run `pnpm release:version`. It bumps both manifests by the largest pending bump, writes the section into
   `CHANGELOG.md` (newest first, grouped: breaking changes, new features, fixes) and deletes the fragments.
3. Commit ("Release 1.4.0"), tag and push:

   ```sh
   git tag v1.4.0 && git push origin main v1.4.0
   ```

4. Watch `release.yml`. Its first job runs `pnpm release:check v1.4.0` (the same check you can run locally): a tag
   that does not match `package.json`, a missing changelog section or unreleased fragments stop the release before
   anything builds.
5. Review the draft release: the bundles, the two SBOMs (`<slug>-<version>-npm.cdx.json`,
   `<slug>-<version>-cargo.cdx.json`), the SHA256SUMS file and the notes. Publish it.

## The SBOMs

`pnpm sbom` writes a CycloneDX 1.6 JSON bill of materials for each ecosystem into `dist/sbom/` (`--out` to change
it): the npm packages the app ships (`--include-dev` adds the build tooling) and the Cargo crates of the native shell
(every target platform, dev-dependencies excluded). Each component has its purl, its licence as an SPDX expression
and its lockfile hash, and the files carry the dependency graph. The script uses no third-party tool: pnpm's own `pnpm list`, the
packages' own manifests, `pnpm-lock.yaml`, `cargo metadata --locked` and `src-tauri/Cargo.lock`. It validates the
structure on every run; to check a file against the official schema too, use the CycloneDX CLI (Apache-2.0), for
example `docker run --rm -v "$PWD/dist/sbom:/sbom:ro" cyclonedx/cyclonedx-cli:0.27.2 validate --input-file
/sbom/<file> --input-version v1_6 --fail-on-errors`. Set `SOURCE_DATE_EPOCH` for a reproducible timestamp
(release.yml uses the tagged commit's time).

## Secret scanning

- `pnpm check:secrets` (part of `pnpm check:static`, under a second) scans the tracked and untracked files for
  private keys (PEM, OpenSSH, PGP, the Tauri updater's minisign key, plain or base64), fixed-shape tokens (cloud,
  GitHub, Slack, Stripe, npm, LLM providers) and secret-only files (`.env`, keystores, `.pem`, `.p12`). A false
  positive goes into `scripts/secrets-allow.json` with a reason.
- CI's `secrets` job runs gitleaks (pinned image digest) over the **whole history** with `.gitleaks.toml` (the
  default rules plus reviewed allowlist entries).
- Found a real secret: revoke and rotate it first (it is compromised once pushed), then remove it from the tree;
  rewriting history does not un-leak it.

## Tests to add

- A change to the release scripts: `scripts/release.test.ts`, `scripts/sbom.test.ts` or
  `scripts/check-secrets.test.ts`. A CI change: update the job list in `docs/ci.md`.

**Done when:** `pnpm verify` is green, and the release's draft has every bundle, both SBOMs and the notes.
