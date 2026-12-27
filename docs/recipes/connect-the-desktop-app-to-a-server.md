# Connect the desktop app to a server

The desktop window can work on this computer (its own engine, the default) or on another computer running the app,
such as a home server: Settings › Where this window works. On a server, everything the window shows comes from that
computer, so the same work is open in the desktop app here, in the server's own page on a phone, and in a hub the
server is linked to. How it runs: [local mode](../architecture/local-mode.md) § The window on a server.

## Use it

1. **On the server**, share the app on the network with a password: Settings › Open on my network in its desktop
   app, or `cuck serve --lan` (the [LAN page](../architecture/lan-page.md)). It shows its address (for example
   `https://10.0.0.20:47800`) and its certificate's SHA-256 fingerprint.
2. **On this computer**, open Settings › Where this window works › Connect to a server…, type the address and choose
   Check the server. The app reads the server's certificate and sends it nothing.
3. Compare the fingerprint shown with the server's. Only if they are the same, type the server's password and choose
   They match: connect. The window reloads and works on the server; the section says which server and how it is going.
4. **Back to this computer:** Use this computer (it asks first). Nothing on the server is deleted.

What the person sees later:

- **Signed out:** the server keeps its sign-ins in its database (`lan_sessions`, the
  [LAN page](../architecture/lan-page.md) § The password), so a restart or update of the server keeps this window
  signed in. A sign-in ends after 30 days, when the server's password is changed or removed, when its page is turned
  off, when plain HTTP is turned on or off there, or on sign-out. Then the relay answers `server-sign-in-needed`, and instead of every panel's error the window
  shows **Signed out of** the server with **Sign in again** (the password step of this section: the pinned
  certificate is kept, and the window reloads once signed in). The section says so too and offers the same.
- **Certificate changed:** the window refuses the server and says so; nothing is sent. The window shows that the
  server presented a different certificate, with **Check the new certificate** (the connect dialog with the address
  typed in): check the new fingerprint, or use this computer until you know why.
- **Server off:** the window keeps trying and the pages say the app's engine is not answering (`engine_unreachable`).

A browser on the server's LAN page gets the same state when its sign-in ended (the gateway's `password-required`):
**Sign in again** reloads the page, which the gateway answers with its sign-in form.

On AlmaLinux / RHEL 9 the desktop app is the Flatpak; `scripts/native/el9-desktop.sh build` then `install` puts it in
one user's menu with no root ([native builds](../native-builds.md), EL9 = Flatpak).

## How it is built

| Piece                                  | What it does                                                                                   |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `src-tauri/src/remote.rs`              | the four commands, the stored choice (`server.json`), the one-shot probe, sign-in and sign-out |
| `src-tauri/src/engine.rs`              | the supervisor runs the relay in place of the engine; `Engine::restart` switches between them  |
| `src-tauri/capabilities/remote.json`   | the commands, granted to the main window only                                                  |
| `server/core/remote/main.ts`           | the relay's entry: `probe`, `sign-in` (password on stdin), `sign-out`, or the relay itself     |
| `server/core/remote/relay.ts`          | the loopback relay: launch token, CORS for the webview, the realtime hello check, pinned HTTPS |
| `server/core/remote/client.ts`         | the probe (reads the certificate, writes nothing) and the gateway's sign-in and sign-out       |
| `server/core/remote/session-file.ts`   | the server's session cookie, in an owner-only file (never the password)                        |
| `src/app/code/local/ServerSection.tsx` | the settings section and its two-step dialog                                                   |
| `src/api/worker/access-errors.ts`      | the relay's and the gateway's bare answers as contract errors (`signed_out`, …)                |
| `src/app/server-access/`               | the sign-in state that stands instead of the shell when the server refuses the window          |
| `server/core/lan/sessions.ts`          | the server's sign-ins, kept in its database across restarts (hashes only)                      |
| `src/platform/tauri/remote-server.ts`  | `Platform.localEngine.server` over the commands                                                |

The rules it keeps:

- The window's page never changes origin, so no remote origin gets IPC, and the CSP and navigation guard stay as
  they are. The webview never sees the server's address in a request, its cookie, or its certificate.
- The relay writes nothing to a server before the connection presented exactly the pinned certificate. There is no
  "accept any certificate".
- The password is never stored: it reaches a short-lived Node process's stdin once. What is kept is the server's own
  session cookie (0600, in the app's data folder) and the choice (address and fingerprint, in its config folder).
- Only `https:` addresses, a name or an IPv4 address. A server that forced plain HTTP cannot be connected to.

Not covered yet: the server's previews (`/p/…`, `/pv/…`) are not relayed (open them on the server's own page); there
is no check that the app and the server run the
same version (build the desktop app from the commit the server runs); the first-run screen does not offer the choice.

## Tests to add

- A change to the address or fingerprint rules: `src-tauri/src/remote_tests.rs` and `server/core/remote/remote.test.ts`
  (both sides parse an address, and must agree).
- A change to what the relay forwards or refuses: `server/core/remote/remote.test.ts` (it runs the relay against the
  real LAN gateway over HTTPS, with a raw TLS listener as the negative control for the pin).
- A change to the launch or a restart: `src-tauri/src/engine_tests.rs` (the fake engine's `relay` and `one-shot` modes).
- A change to the section: `tests/unit/code/local-server.test.tsx`.
- A change to what the window shows when the server refuses it: `tests/unit/code/server-access.test.tsx` (the
  relay's answers through the real HttpBackend to the sign-in state; mutants in `server-access-mutants.sh`).
- A change to how the server keeps sign-ins: `server/features/lan/verify-lan-sessions.test.ts` (a sign-in across a
  second boot on the same data folder; mutants in `verify-lan-sessions-mutants.sh`).
- A new command: `src-tauri/capabilities/remote.json`, `src-tauri/build.rs` and the ACL snapshot
  (`UPDATE_ACL_SNAPSHOT=1 docker/run.sh rust-check`, then review `src-tauri/tests/acl.snapshot`).

**Done when:** `pnpm verify` is green, and `docker/run.sh rust-check` passes.
