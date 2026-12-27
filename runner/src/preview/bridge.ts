/**
 * The programs the runner (and the hub, through `exec`) runs INSIDE a sandbox to reach a port on its own loopback.
 * A sandbox has no network (NetworkMode none), so its dev server or game server listens on 127.0.0.1 inside it and is
 * reached through an exec: the bridge pipes the exec's stdin to a TCP connection on that port and the connection
 * back to its stdout. Every value the hub could influence is an argv entry (`$1`…), never part of a script.
 *
 * Node first (every JavaScript project's image has it), then Python 3; a sandbox with neither cannot be previewed
 * and says so (exit 127, the reason on stderr).
 */

const NODE_BRIDGE = [
  "const s=require('net').connect(Number(process.argv[1]),'127.0.0.1');",
  "s.on('connect',()=>{process.stdin.pipe(s);});",
  's.pipe(process.stdout);',
  "s.on('error',(e)=>{process.stderr.write('cc-forward: '+(e.code||'error')+'\\n');process.exit(2);});",
  "process.stdout.on('finish',()=>process.exit(0));",
  "process.stdin.on('error',()=>{});",
].join('');

const PYTHON_BRIDGE = [
  'import os,socket,sys,threading',
  "s=socket.create_connection(('127.0.0.1',int(sys.argv[1])))",
  'def up():',
  '    while True:',
  '        b=os.read(0,65536)',
  '        if not b:',
  '            try: s.shutdown(socket.SHUT_WR)',
  '            except OSError: pass',
  '            return',
  '        s.sendall(b)',
  'threading.Thread(target=up,daemon=True).start()',
  'o=sys.stdout.buffer',
  'while True:',
  '    b=s.recv(65536)',
  '    if not b: break',
  '    o.write(b); o.flush()',
].join('\n');

const NODE_PROBE =
  "const s=require('net').connect(Number(process.argv[1]),'127.0.0.1');s.on('connect',()=>process.exit(0));s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),2000);";
const PYTHON_PROBE = [
  'import socket,sys',
  'try:',
  "    socket.create_connection(('127.0.0.1',int(sys.argv[1])),2).close()",
  'except OSError:',
  '    sys.exit(1)',
].join('\n');

// `$1` the Node program, `$2` the Python one, `$3` the port.
const CHOOSE = [
  'if command -v node >/dev/null 2>&1; then exec node -e "$1" "$3"; fi',
  'if command -v python3 >/dev/null 2>&1; then exec python3 -c "$2" "$3"; fi',
  'echo "cc-forward: this sandbox has neither node nor python3" >&2; exit 127',
].join('\n');

/** Ports a sandbox may be reached on: never a privileged one (the bridge is the sandbox user's own client). */
export const MIN_PORT = 1024;
export const MAX_PORT = 65535;

/** The argv of a bridge to `port` (the runner's own exec, ./forward.ts). */
export function bridgeArgv(port: number): readonly string[] {
  return ['/bin/sh', '-c', CHOOSE, 'cc-forward', NODE_BRIDGE, PYTHON_BRIDGE, String(port)];
}

/** The argv of a check that answers exit 0 when something listens on `port` inside the sandbox, else 1. */
export function probeArgv(port: number): readonly string[] {
  return ['/bin/sh', '-c', CHOOSE, 'cc-probe', NODE_PROBE, PYTHON_PROBE, String(port)];
}
