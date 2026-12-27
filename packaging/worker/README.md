# Worker releases (A3.4)

`cuck worker` installs and updates itself only from a **signed** release (packages/cli/src/worker/update.ts; the
design is docs/architecture/machines.md § Signed releases).

```sh
node packaging/worker/sign.ts dev-key                 # a DEV key pair in .dev-keys/ (git-ignored)
node packaging/worker/sign.ts sign <releaseDir> --version 0.2.0 --platform linux-x64 --entry cuck.js
```

`sign` writes `manifest.json` (every file's SHA-256 and size, the platform, the version, the entry) and
`manifest.sig` (Ed25519 over the manifest's exact bytes) into the release folder. A worker accepts a release only
when the signature verifies against a key it already pins, the platform is its own, the version is newer than the one
running, and every file matches; it stages the release and switches `current` in one rename.

The dev key proves the mechanism and never signs anything shipped. The production release key (where it lives, who
may sign, the ceremony) is ledger AR.7, and it is never AutoHUB's agent key. Proof: packages/cli/src/worker/update.test.ts.
