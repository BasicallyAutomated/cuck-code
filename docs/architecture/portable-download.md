# The portable download

One archive per system (macOS, Linux and Windows, each x64 and arm64) with everything the app needs, and two scripts
that install it: what `curl … | sh` and `irm … | iex` run. It needs no administrator and leaves the system's own
Node alone.

| In the archive | What                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------- |
| `runtime/`     | the pinned Node runtime for that system, its checksum checked when it was packed         |
| `engine/`      | the engine's files, and `source.bundle`: the app's own published source with its history |
| `web/`         | the page                                                                                 |
| `cli/`         | the command                                                                              |
| `bin/`         | the launcher: `packaging/portable/command.sh`, or `command.cmd` with CRLF for Windows    |
| `launch.mjs`   | what the launcher runs: it tells the command where the parts are                         |
| `install.json` | the version                                                                              |

Only the runtime and the launcher differ between systems, so one machine packs all six
(`scripts/release-portable.ts`).

## `cuck open`

`packages/cli/src/commands/open/index.ts` starts the app folder's engine, or attaches to the one that runs, serves the
page from its own process on this computer only and opens the browser there. It never writes the LAN page's settings.

The page has no password, so who may use it is decided per request (`server/core/lan/local-page.ts`): the `Host` must
be a loopback name with the page's own port (a name another site points at this computer is refused), and the `Origin`
and `Sec-Fetch-Site` headers must say the request comes from this page. A link from another site may open the page;
nothing another site runs may read from it or act through it.

## The install scripts

`packaging/portable/install.sh` and `install.ps1` read `dl/latest.txt`, download the archive and `SHA256SUMS` from
`dl/<version>/`, stop when the sum differs, unpack into a folder of that version, and move the link last, so an
interrupted update leaves the old version working. `CUCK_VERSION` picks another version.

Publishing one: [publish downloads](../recipes/publish-downloads.md).
