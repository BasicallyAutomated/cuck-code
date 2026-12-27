# Quickstart

The app runs on your own machine: no server of ours and no online account. The first time you open its page you make
an admin account, which stays on your machine. This guide runs it from the command line on a folder of your own.
The downloads and the desktop app carry the same engine: [Install](install.md).

## The command line on your own folder

The agent runs in the app folder's engine (the command line boots it, or attaches to the one the desktop app already
runs). It keeps its sessions in a SQLite file in the app folder, and works on the folder you start it in through the
tool host, which asks before it changes anything ([the app](architecture/local-mode.md)).

You need Node 24 or newer, pnpm 10 (`corepack enable` gives you the version the repository pins), git, and a model
provider key.

<!-- quickstart:local:start -->

```sh
git clone <repository> app-src
cd app-src
pnpm install --frozen-lockfile
pnpm cli:build
cd ..
mkdir my-project
cd my-project
git init -q
echo "Remember to water the plants." > notes.txt
export ANTHROPIC_API_KEY=<your key>
node ../app-src/packages/cli/dist/cli.js -p "What does notes.txt say?"
```

<!-- quickstart:local:end -->

What happened:

- `pnpm cli:build` made the command line as one self-contained file, `packages/cli/dist/cli.js`.
- The command booted the engine for its app folder (a later launch, or the desktop app, attaches to it instead of
  starting a second one); `-p` runs one prompt and prints the answer (`--output-format json` for scripts). Leave
  out `-p` for the interactive terminal UI.
- The agent read `notes.txt` through the tool host, which keeps it inside `my-project`. It writes nothing unless you
  allow it: the permission mode starts at `ask`.
- The key is read from the environment and kept in memory only: it is never written to a file, a log or the
  database. `ANTHROPIC_BASE_URL` points it at a compatible gateway instead of the vendor. Keys you save in the app go
  in its vault (the OS keychain, or a 0600 file on a headless box).
- Nothing to set up first: while the app default pool (Settings › AI accounts) is empty, each start fills it with
  the keys the environment provides, so this first turn has an account to pay. Once you put accounts in it yourself,
  your pool is what pays and is never changed again. With no key in the environment, the turn stops with "No account
  can pay for this work."

Next:

- `pnpm cli:link` puts the command on your `PATH` (a small launcher in `~/.local/bin`), so you can run it by name.
- `--continue` resumes the last session in this folder; `--help` lists every flag.
- `cuck serve` runs the same engine with no window, and can serve the web page on your network:
  [Install › Serve](install.md#serve-the-engine-with-no-window).

## Where to go next

- [Install](install.md): every way to install, and what each one has been proven on.
- [The app](architecture/local-mode.md): how the app stores data and runs its engine.
- [Security policy](../SECURITY.md) and [Contributing](../CONTRIBUTING.md).
