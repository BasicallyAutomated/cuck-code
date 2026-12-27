/**
 * The app folder's one engine, from the command line (packages/cli/src/engine, L.10): `serve`, `mcp` and the messages
 * of opening the engine. Like ./cli.ts: the command-line app's only, never in a web bundle, English, `{app}` and
 * `{command}` filled for every string. Tone: docs/design-bible/02-voice-and-copy.md.
 */
export const cliEngine = {
  help: {
    serve:
      'Usage: {command} serve\n\nRuns {app}’s engine for this machine’s app folder and keeps it running until you press Ctrl+C. The desktop app, {command} and outside MCP clients then use this engine. If one is already running, it says so and exits.',
    mcp: 'Usage: {command} mcp [--project <id>]\n\nAn MCP server on stdin and stdout for an outside MCP client (Claude Code, an editor): every message goes to {app}’s engine for this machine, which is started if none is running. Add it to the client as the command `{command} mcp`. With --project, its tools work in that project unless a call names another (and in the folder of it this one is, when the folder is linked to it), as {command} claude setup writes it.',
  },
  serve: {
    holding: '{app}’s engine is running on 127.0.0.1:{port} for {dir}. Press Ctrl+C to stop it.',
    attached: 'Another {app} engine already runs for {dir} (pid {pid}, port {port}). Nothing was started.',
    stopped: 'The engine stopped.',
  },
  sshProxy: {
    help: 'Usage: {command} ssh-proxy --url <wss://gateway> --pin <fingerprint> --token-file <file> [--direct <address:port>] <machine id>\n\nThe swarm’s SSH ProxyCommand: joins ssh’s stdin and stdout to a machine’s sshd, straight over the LAN when --direct answers within 2 s, else relayed by {app}’s worker gateway (its certificate pinned). {app} writes it into the ssh_config of a command it runs; you never call it by hand.',
    usage: 'ssh-proxy needs --url, --pin, --token-file and a machine id ({command} ssh-proxy --help).',
    refused: '{app} would not relay to {machine}: {status}.',
    failed: 'ssh-proxy could not reach {machine}: {message}',
  },
  errors: {
    noTree:
      'This {command} carries no engine, and none is running for this machine. Start the desktop app or {command} serve from a full install, or set the engine’s folder (looked in: {places}).',
    folder: 'The app folder’s engine could not be opened: {message}',
    version:
      'Another {app} engine runs for {dir} (pid {pid}) at version {running}, and this {command} is version {wanted}: they do not work together. Quit the other one (the desktop app, {command} serve or another terminal) and run this again, or use the same version.',
    unknownFlag: 'Unknown option {flag}.',
    noMcp: 'The engine for this machine serves no MCP endpoint yet.',
    engineGone: 'The engine stopped answering ({message}).',
  },
} as const;
