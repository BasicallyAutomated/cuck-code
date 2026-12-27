# Publish a release's downloads

From a version already cut ([cut a release](cut-a-release.md)) to the site and the public repository. Every step but
the last three works offline and publishes nothing.

1. **The snapshot.** `node scripts/private-infra-snapshot.ts --rev <commit> --out <tree>` in the private repository.
   It must end with "no secrets, no private infrastructure" ([public releases](../release.md)).
2. **What earlier databases recorded.** `node scripts/published-migrations.ts --tree <tree> <kept>/source.git@main` in the
   private repository. When it adds any, commit the list and make the snapshot again. Without it, an app folder of the
   last release would refuse to start after an update: a migration is recognised by its whole file, comments included.
3. **The release's commit.** `node scripts/public-source.ts --tree <tree> --repo <kept>/source.git`. Keep that
   repository between releases: each one is a commit on the last. It writes `source.bundle` beside it.
4. **Build from the public source.** Clone `source.git` into a new folder, `pnpm install --frozen-lockfile`, then
   `node scripts/release-portable.ts --build --source <kept>/source.bundle --out <site>`. Never pack from the private
   tree: the engine's files go into the download as they are.
5. **Try it as a person will.** Serve `<site>` on this computer, run its `install.sh` in a clean container and a clean
   account with `CUCK_DOWNLOADS` naming its `/dl`, then `cuck open`, and look at the page.
6. **Put it on the site**: the new `dl/<version>/` first, then `source.git`, the scripts, and `dl/latest.txt` last, so
   nobody is sent to a file that is not there yet. Check each from another machine.
7. **Push the public repository**: `git -C <kept>/source.git push https://github.com/BasicallyAutomated/cuck-code.git
main --tags`. The commit there must be the one the site serves. Then read its secret-scanning alerts: the sample data's
   made-up keys are closed as test data, anything else is a real one to revoke.
8. **Run its Downloads workflow** (`.github/workflows/downloads.yml`): it installs what the site now serves on macOS,
   Windows and Linux, Intel and ARM, and opens the app on each.

## Tests to add

- A change to what is published: `scripts/public-source.test.ts`, `scripts/private-infra-neutral.test.ts`.
- A change to the downloads or the install scripts: `scripts/release-portable.test.ts`, `packages/cli/test/open.test.ts`.

**Done when:** `curl -fsSL <homepage>/install.sh | sh` on a clean machine leaves `cuck --version` answering the new
version, and `git ls-remote <homepage>/source.git` names its tag.
