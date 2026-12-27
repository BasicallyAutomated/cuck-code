# Let your own Cuck Code update itself from a session

You run Cuck Code as an always-on instance in a container (the serve image, [docker/serve](../../docker/serve/README.md))
and you work on Cuck Code inside it. This recipe lets an agent in one of those sessions ask to deploy a newer commit
of Cuck Code to that same instance, a person accepts the card, and the update runs to the end even though it replaces
the process that showed the card. The pieces are in `packaging/self-update/` (its [README](../../packaging/self-update/README.md)
has every command's contract), the runner is [the deploy runner](../deploy-runner.md), and the proof is
`scripts/verify/self-update.ts`.

**Why it does not kill itself.** The update is a job on a runner on the HOST, outside the container. The build runs
first, while every session keeps working. When the runner restarts the container, Docker's SIGTERM pauses each turn at
its next step boundary. The new process holds every session until the runner's health gate passes, then continues the
asking turn and tells it what happened. A failed gate puts the old image back (and the data copy, when a migration
could not be undone), and the turn continues on the old version. The asking turn need not still be running: the person
can accept the card after it has ended, and the update runs the same way; what became of it (which build the session
now runs on) is then a `[deploy]` note its next turn reads.

## What you need

- A Linux host with Docker (compose and buildx), systemd with cgroup v2, flock, git and GNU coreutils. Root on it.
- A user that can read the canonical repository and is not root (`CCSU_GIT_USER`, default the app's own data owner):
  root never runs git in that folder, because an agent in the app's container can write its config. That user only
  bundles the branch out; root checks the bundle into its own mirror and builds from there.
- A third machine with Docker for the watchdog, on another physical host than the first.
- The canonical repository of your Cuck Code readable on the first host.

## Steps

1. Copy `packaging/self-update/site.env.example` to a private place and fill in every value for your host: the
   repository, the compose folder and files, the data folder, the image repository, the caps. It is read, never run.
2. Write the runner's config (the shape in [the deploy runner](../deploy-runner.md#configuration)) with ONE target for
   the app itself: the pre-gates `pressure-wait`, `plan-check` and `build`, the `snapshot` and `restore` commands, and
   a health gate of three checks against the app's own page (the build id, the sign-in page, the readiness read), each
   pinned to the page's certificate. The packaging README has the target block.
3. On the host, as root:

   ```sh
   packaging/self-update/install-runner.sh --instance main --site <site.env> --runner-config <runner.json> \
     --repo <canonical repository> --commit <commit>
   ```

   It installs a pinned Node, the runner's code at that commit, the units, the build slice and the capped builder,
   and makes the runner's secrets on the host (printed as paths and fingerprints, never their text). Add
   `--show-enrolment` once to scan the status page's authenticator code from the terminal.

4. Open the runner's API port to the watchdog's address only, and its status page to the network you choose.
5. Write the watchdog's config, then install it on the third machine:

   ```sh
   packaging/self-update/install-watchdog.sh --instance main --host <ssh destination> --runner-host <address> \
     --config <watchdog.json>
   ```

   Its ssh key is made on that machine and can run exactly one script here (the rollback, a forced command).

6. Make a throwaway copy of the site (its own compose project and image repository, both named with "proof", its
   own runner instance and watchdog) and run the proof on it:

   ```sh
   systemd-run --slice=cc-build.slice --wait --collect --pipe -- \
     node scripts/verify/self-update.ts --site-file <proof site.env> --watchdog-ctl stdio --json <result.json>
   ```

   The proof builds the whole site from this tree and removes it after (`--keep` leaves it): a repository with one
   commit per version a leg deploys, the real app built from it (`scripts/verify/lib/self-update-proof/`: the engine
   from source, its sessions driven by a scripted model), the site's runner unit pointed at this tree's runner, and
   the watchdog on the third machine. That machine is reached through `--watchdog-ctl stdio`: the proof prints a
   request line `@@ctl {"id":…,"op":"watchdog.up"|"watchdog.down","args":…}` on stdout and reads the answer
   `@@ctl-reply {"id":…,"ok":…,"out":…}` on stdin, so a wrapper on a machine that reaches both hosts can answer it.
   The site file adds the `CCSU_PROOF_*` keys (the secrets folder, the LAN address, the port base, the runner unit and
   config, the watchdog's view of the runner and its ssh login); the watchdog needs the site's page, runner API and
   alert sink open to it for the run.

   Install the result file where the app's deploy settings name it as the clearance. A self-update is refused
   without a clearing result.

7. Give the app's compose service `stop_grace_period: 180s` and mount the app's copy of its runner secret read-only.
8. Build and start the FIRST self-update-capable image by hand, because only a build that knows its own id can update
   itself:

   ```sh
   packaging/self-update/bin/build --site <site.env> --manual main
   docker tag <image>:cc-<12 hex> <image>:latest
   docker tag <the image running now> <image>:rollback
   # set the compose .env image to <image>:latest, keep a copy of the old .env, then:
   docker compose up -d
   ```

9. Tell the app where the runner is (its deploy settings: the runner, the target and the self block). From then on,
   an agent in a session asks for a commit of the branch, the card shows what will change, and a person accepts (then
   or later: the card waits on the Approvals page until it is answered or its approval expires).

To undo: the uninstallers (`packaging/self-update/uninstall-runner.sh`, `packaging/self-update/uninstall-watchdog.sh`)
remove what the installers added and keep the journal and secrets unless asked to purge; put the old `.env` back for
the image.

## Tests to add

- Changing a script in `packaging/self-update/`: its test in `tests/node/self-update/`, with a negative control that
  fails when the rule is removed (each existing test has one).
- Changing the serve image's build id: `tests/node/self-update/build-id.test.ts`.
- Changing the proof's legs or its result file: `tests/node/self-update/verify-result.test.ts`, and run the proof once
  on the throwaway site.

**Done when:** `pnpm verify` is green, the tests above pass, and the proof's result file on the throwaway site clears.
