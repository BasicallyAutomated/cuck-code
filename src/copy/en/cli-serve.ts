/**
 * `cuck serve` (packages/cli/src/commands/serve, L.16): the engine with no window, the LAN page it serves and the
 * subcommands that change the running engine over SSH. Like ./cli.ts: the command-line app's only, English, `{app}`
 * and `{command}` filled for every string. Tone: docs/design-bible/02-voice-and-copy.md.
 */
export const cliServe = {
  help: {
    open: [
      'Usage: {command} open [--no-browser] [--web-root <folder>]',
      '',
      'Opens {app} in this computer’s browser and keeps it running until Ctrl+C. Only this computer can reach it;',
      '{command} serve --lan is the one for your phone and other machines.',
      '',
      '  --no-browser           Print the address without opening it',
      '  --web-root <folder>    The web build to show (default: the one beside this install)',
    ].join('\n'),
    serve: [
      'Usage: {command} serve [options]',
      '       {command} serve status | pair | machines | ceiling <machine> <level> | accept-workers on|off | password',
      '       {command} serve remote-changes on|off',
      '',
      'Runs {app}’s engine for this machine’s app folder with no window, and keeps it running until Ctrl+C or SIGTERM.',
      'The desktop app, {command} and MCP clients attach to it. If an engine is already running, this attaches and exits.',
      '',
      'Options for the engine:',
      '  --lan                  Serve the web page on your network (the page’s own on/off choice is kept between runs)',
      '  --no-lan               Stop serving it',
      '  --interface <name|ip>  The network card to serve on (default: the one private card; never a Docker or WSL bridge)',
      '  --password-stdin       Read the page’s start-up password from stdin (8 or more characters; never put it on the command',
      '                         line). It is used when the page has none yet; a password set in the app is kept at every start',
      '  --no-password          Start without a password: a page that has none opens to anyone on your network (a password is',
      '                         strongly recommended). A password set in the app is kept',
      '  --reset-password       Replace the stored password with the start-up one (with --password-stdin), or remove it (with',
      '                         --no-password): the way back from a forgotten password',
      '  --web-root <folder>    The web build to serve (default: the one beside this install)',
      '',
      'Subcommands talk to the running engine through the app folder’s attach file, from this machine only:',
      '  status                    The engine, the web page, the worker gateway and the machines',
      '  pair                      Make a one-time code to pair a worker (ten minutes, one use)',
      '  machines                  Every paired machine, its ceiling and its open leases',
      '  ceiling <machine> <level> The highest level the app may use a machine at: none, sandbox, direct or full.',
      '                            Lowering it ends the leases above it. <machine> is its name or id',
      '  accept-workers on|off     Whether paired workers may connect (off drops every one at once)',
      '  password [--none]         Set the web page’s password from stdin, or --none to serve without one. Like Settings ›',
      '                            Network, it is kept across restarts',
      '  remote-changes on|off     Whether the boxes paired with this one on the LAN swarm may change its ceilings',
      '                            and Accept workers (off by default; every change asked is kept and shown here)',
      '',
      'status also lists the boxes this app is linked to on the LAN swarm. With --peer, a subcommand reaches one of',
      'them through this engine (<box> is its name or id):',
      '  status --peer <box>       That box’s web page, worker gateway and machines',
      '  machines --peer <box>     That box’s machines',
      '  ceiling --peer <box> <machine> <level>   Change one of its machines’ ceilings, and',
      '  accept-workers --peer <box> on|off       its Accept workers, when that box allows changes from paired',
      '                            boxes (its own remote-changes on). Otherwise change it on the box itself',
      '',
      'Add --json to a subcommand for one JSON line.',
    ].join('\n'),
  },
  lan: {
    off: 'The web page is off on the network. {command} serve --lan turns it on.',
    on: 'The web page is on the network at {url}. Its previews are at {previewUrl}.',
    interface: 'It serves on {interface}.',
    waiting: 'The web page is on but not serving yet: {problem}.',
    passwordFrom: {
      app: 'Its password was set in the app; it is kept at every start ({command} serve --reset-password replaces it).',
      startup: 'Its password is the start-up one; a password set in the app (Settings › Network) takes over from it.',
      account:
        'It signs in with the admin account; {command} serve --reset-password --password-stdin resets that account’s password.',
    },
    noPassword:
      'WARNING: the web page has no password, so anyone on your network can open the app and use this machine. Set one: {command} serve password (the password on stdin).',
    plainHttp:
      'WARNING: the page was set to plain HTTP: the password and everything shown cross the network unencrypted.',
    fingerprint:
      'It is HTTPS with this certificate (SHA-256 {fingerprint}); check that a phone’s browser shows the same before you continue.',
    noWebRoot:
      'No web build was found to serve, so the page answers the engine’s API only. Pass --web-root <folder> or set LAN_WEB_ROOT.',
    problems: {
      'no-network': 'the chosen network card has no address',
      'engine-unavailable': 'the engine is not ready',
      'bind-failed': 'the address could not be opened',
      'choose-interface': 'choose a network card with --interface',
      'network-changed': 'the machine moved to another network, so the page turned itself off',
      'no-certificate': 'its certificate could not be read (LAN_TLS_CERT and LAN_TLS_KEY)',
    },
  },
  open: {
    at: '{app} is open at {url} on this computer. Press Ctrl+C to stop it.',
    attached:
      '{app} is open at {url} on this computer, on the engine that was already running. Press Ctrl+C to close the page.',
    noWebRoot: 'No web build was found beside this install. Pass --web-root <folder>.',
    lost: 'the program that ran it has closed. Run {command} open again',
  },
  serve: {
    attachedFlags: 'The options were not applied: this engine belongs to the launcher that holds the folder.',
    holding:
      '{app}’s engine is running on 127.0.0.1:{port} for {dir}. Press Ctrl+C to stop it; {command} serve status shows it.',
    attached: 'Another {app} engine already runs for {dir} (pid {pid}, port {port}). Nothing was started.',
    stopped: 'The engine stopped.',
  },
  status: {
    engine: 'Engine: pid {pid}, port {port}, version {version}, folder {dir}.',
    gatewayOn: 'Workers: accepted; the gateway is at {url}, certificate {fingerprint}.',
    gatewayIdle: 'Workers: accepted, but the gateway is not serving yet ({problem}).',
    gatewayOff: 'Workers: not accepted ({command} serve accept-workers on).',
    machines: 'Machines: {count} paired, {online} online.',
    swarmNone: 'LAN swarm: this app is linked to no other box.',
    swarmHeader: 'LAN swarm: linked to {count} box(es):',
    swarmRow: '  {name} ({instanceId})  {state}  {url}',
    swarmOnline: 'online',
    swarmOffline: 'offline',
    swarmPeers: 'LAN swarm: {count} box(es) may use this machine.',
    remoteChangesOn: 'Changes from paired boxes: allowed ({command} serve remote-changes off to stop them).',
    remoteChangesOff: 'Changes from paired boxes: not allowed.',
  },
  remoteChanges: {
    on: 'The boxes paired with this one may now change its ceilings and Accept workers over the LAN swarm. Each change is kept and shown here.',
    off: 'The boxes paired with this one may no longer change it over the LAN swarm.',
  },
  pair: {
    code: 'Pairing code: {code} (valid until {expires}, one use).',
    howTo: 'On the machine to pair: {command} worker pair {code} --hub {url} --pin {fingerprint}',
    noGateway:
      'The worker gateway is not serving, so a worker cannot reach this engine yet ({problem}). Turn the web page on with {command} serve --lan, or accept workers.',
  },
  machines: {
    none: 'No machine is paired. {command} serve pair makes a code for one.',
    row: '{id}  {name}  {os}/{arch}  {state}  ceiling {ceiling}  {leases} lease(s)',
    online: 'online',
    offline: 'offline',
    disabled: 'disabled',
  },
  ceiling: {
    set: '{name}: the ceiling is {ceiling}; {ended} lease(s) above it ended.',
    unknownMachine: 'No machine is called or has the id {machine}. {command} serve machines lists them.',
    ambiguous: 'More than one machine is called {machine}; use its id ({command} serve machines).',
    badLevel: '{level} is not a level: none, sandbox, direct or full.',
  },
  acceptWorkers: {
    on: 'Workers are accepted.',
    off: 'Workers are not accepted: every connected worker was dropped, and none can connect until you turn this on.',
  },
  password: {
    set: 'The web page’s password was changed; every phone signed out.',
    cleared: 'The web page now has no password.',
    empty: 'Nothing was read from stdin: pipe the new password in, or use --none.',
  },
  peer: {
    header: '{name} ({instanceId}), read over the LAN swarm.',
    lanOn: 'Its web page is on at {url}.',
    lanOff: 'Its web page is off on the network.',
    lanNoPassword: 'WARNING: its web page has no password, so anyone on its network can open it.',
    gatewayOn: 'Workers: accepted there; its gateway is at {url}, certificate {fingerprint}.',
    gatewayIdle: 'Workers: accepted there, but its gateway is not serving yet ({problem}).',
    gatewayOff: 'Workers: not accepted there.',
    noMachines: '{name} has no paired machine.',
    unknown:
      'This app is linked to no box called or with the id {peer}. Pair with it first: Settings › Workers › Instances on this network.',
    ambiguous: 'More than one linked box is called {peer}; use its id.',
    readOnly:
      '--peer reaches another box: only status, machines, ceiling and accept-workers take it. Change anything else on {peer} itself.',
    changed: '{name} took the change: {what}.',
    ceilingWhat: 'the ceiling of {machine} is {ceiling}',
    acceptWhat: 'Accept workers is {state}',
  },
  errors: {
    noEngine:
      'No {app} engine is running for {dir}. Start one with {command} serve (or the desktop app), then run this again.',
    usage: 'Usage: {usage}',
    refused: 'The engine refused it ({status}): {message}',
    unknownFlag: 'Unknown option {flag}.',
    both: '{one} and {other} cannot be used together.',
    needsValue: '{flag} needs a value.',
    resetNeedsChoice:
      '--reset-password needs what to reset to: --password-stdin (the password on stdin) or --no-password.',
    lan: 'The web page could not be changed: {message}',
  },
  usage: {
    ceiling: '{command} serve ceiling <machine> <none|sandbox|direct|full>',
    acceptWorkers: '{command} serve accept-workers on|off',
    password: '{command} serve password [--none]   (the new password on stdin)',
    remoteChanges: '{command} serve remote-changes on|off',
  },
} as const;
