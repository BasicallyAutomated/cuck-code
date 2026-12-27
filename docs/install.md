# Install

The app runs on your own machine: macOS, Windows or Linux. There is no server to set up and nothing to sign up for:
you install it, make the admin account the first time you open it, and use it. Its data stays in one app folder on your machine ([the app](architecture/local-mode.md)).

```sh
curl -fsSL https://cuckcode.dev/install.sh | sh        # macOS and Linux
irm https://cuckcode.dev/install.ps1 | iex             # Windows, in PowerShell
cuck open                                              # the app, in your browser
```

The script takes the newest release for your system, checks its SHA-256 and installs it for you alone, with no
administrator: `~/.local/lib/cuck-code` and `~/.local/bin`, or `%LOCALAPPDATA%\Programs`. Everything it needs is
inside, the Node runtime too; `git` is the one thing it expects to find. Run it again to update
([how the download is made](architecture/portable-download.md)).

| You want                                       | How                                                      |
| ---------------------------------------------- | -------------------------------------------------------- |
| The app in your browser, on any system         | the line above, then `cuck open`                         |
| The desktop app                                | the installer for your system ([Desktop](#desktop-app))  |
| The command line on your own folder            | `cuck` in that folder ([Command line](#command-line))    |
| The engine with no window, on a box you choose | `cuck serve` ([Serve](#serve-the-engine-with-no-window)) |
| Another machine the agent may use              | `cuck worker`, paired with a code ([Workers](#workers))  |

All of them share one engine per app folder: whichever starts first runs it, and the others attach to it
([one engine per app folder](architecture/local-mode.md#one-engine-per-app-folder-l10)).

## Desktop app

A build carries its engine (a pinned Node runtime and the engine's files), so there is nothing else to install. One
command per system, once you have the file:

| System             | Install                                          | Remove                                   |
| ------------------ | ------------------------------------------------ | ---------------------------------------- |
| Debian, Ubuntu     | `sudo apt install ./<name>_<version>_amd64.deb`  | `sudo apt remove <package>`              |
| Fedora, EL10       | `sudo dnf install ./<name>-<version>.x86_64.rpm` | `sudo dnf remove <package>`              |
| Windows (per user) | `<name>_<version>_x64-setup.exe /S`              | `%LOCALAPPDATA%\<name>\uninstall.exe /S` |

What has been proven, on unsigned smoke builds ([native builds](native-builds.md)):

- **Debian and Ubuntu**: the `.deb` in fresh Ubuntu 22.04 and 24.04 containers (`docker/run.sh smoke-deb`): the
  declared dependencies alone install it, the installed engine runs (`engine-smoke`), the app reports
  `engine=ready`, and the engine stops when the app is killed.
- **Windows**: the NSIS installer, silent and per user, in Session 0 of a Windows 11 machine
  (`scripts/native/windows/engine-install.sh`): the same engine checks, then the uninstaller leaves nothing behind.
- **EL10**: the `.rpm` in a fresh AlmaLinux 10 container with EPEL (`docker/run.sh smoke-rpm`), the same checks.

The installers are on the site's download page when a release has them. There is none for macOS: use `cuck open`.

## Command line

From the download, `cuck` is on your PATH already. From a checkout:

```sh
pnpm install --frozen-lockfile
pnpm cli:build             # the command line as one file: packages/cli/dist/cli.js
pnpm cli:link              # optional: puts the command on your PATH (a small launcher in ~/.local/bin)
cuck                       # an interactive session in this folder
cuck -p "…"                # one prompt, headless
```

A plain `cuck` boots the app folder's engine, or attaches to the one the desktop app or `cuck serve` already runs.
`cuck mcp` is an MCP server on stdio for outside MCP clients (Claude Code, editors) through that engine, and
`cuck --mock` tries it with no engine at all. Walkthrough: [Quickstart](quickstart.md); every flag: `cuck --help`
and [the CLI recipe](recipes/use-the-cli.md).

`npx @cuckcode/cli` (Node 24 or newer) is the packaged shape of the same file, proven by
`packages/cli/bin/npx-proof.sh` (build, `npm pack`, run through `npm exec` from a clean folder). The packaged file
carries the lock and attach code but not the engine, so on its own it attaches to an engine the desktop app or
`cuck serve` runs. It is not on a public registry yet (ledger AR.5, in Later).

## Serve: the engine with no window

`cuck serve` runs the app folder's engine with no window, for a box with no screen, and can serve the web page on
your network. It is the same engine the desktop app runs.

```sh
cuck serve --lan --interface <name> --password-stdin   # the page on one interface, the password read from stdin
cuck serve status                                      # what the running engine serves
cuck serve pair                                        # a pairing code for a worker
```

The page asks for the password when one is set. Without one it still opens and prints a clear warning: anyone who
can reach the port can use the engine ([the LAN page](architecture/lan-page.md)). The other subcommands (`machines`,
`ceiling`, `accept-workers`, `password`) change the running engine through its attach file, so they work over SSH.

The same engine in one container, for an always-on box: `docker/serve/README.md` (a non-root image, the data in one
volume, the password from a file).

## Workers

A worker is another machine a session may lease. Make a pairing code in the app (the Machines panel, or
`cuck serve pair`), then on the worker:

```sh
cuck worker pair <code> --hub <the app's address>   # makes the device key and pairs
cuck worker run --root <folder>                     # serves sessions in that folder once its owner opts it in
```

The worker dials the app's worker gateway with its own device key over a pinned TLS certificate; nothing on the
worker listens. Each machine gets a ceiling in the app (none, sandbox, direct or full). Instances on one network can
also find each other and pair ([the LAN swarm](architecture/lan-swarm.md)). With a hub's app plugin connected
(Settings › Hub connection, [the app link](architecture/app-link.md)), the hub's agents are the machines instead,
with no second pairing.

## Where the agent's commands run

In a sandbox by default: on Linux, bubblewrap with no network and only the project folder writable. Direct control of
the machine is a choice (`LOCAL_SANDBOX=off`); Windows runs commands directly. A coding project can also use a Docker
sandbox through the runner, the one process that holds the Docker socket (`runner/README.md`).
