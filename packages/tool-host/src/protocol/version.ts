/**
 * The tool-host protocol's version: `major.minor`.
 *
 *  - **major** changes break the wire: a tool removed or renamed, a field's meaning changed, a required input
 *    added. A host and a client only talk when their majors match (the `hello` exchange checks it).
 *  - **minor** changes only add: a new tool (announced in the host's `hello.tools`), a new optional input, a
 *    new output field, a new event kind. A client must ignore output fields and events it does not know, and
 *    must not call a tool the host did not announce.
 *
 * docs/coding-architecture.md › Protocol reference is the prose of this version.
 *
 * History: 1.0 the first set; 1.1 `sys.stats`; 1.2 (W2's one bump, one owner: the A2 contract lane) the `auto`
 * permission mode, the worker envelope and its control messages (./worker.ts), the frame and keepalive limits of a
 * shared worker connection (`WORKER_LIMITS`), the `enforcement` report in `hello` and `sys.stats`, background
 * processes (`proc.spawn`, `proc.read`, `proc.kill`) and `fs.readImage`. A 1.2 host announces only the 1.2 tools it
 * runs; the others are named by the protocol so a newer host can add them without a version change. 1.3 (W3's one
 * bump, one owner: the W3 contract lane cc27) the worker frames `screen.capture` / `screen.capture.result` and
 * `lane.clone` / `lane.push` / `lane.result` (./worker-frames.ts), each sent only to a peer that speaks 1.3 and
 * announces it (`hello.frames`, ./negotiate.ts), and the optional `idle` and `capabilities` reports in `hello` and
 * `sys.stats` (./machine.ts). A 1.2 peer keeps working: nothing 1.3 adds is sent to it. 1.4 (A5.4, lane cc76; one bump, tools only) the
 * language-server tools `lsp.definition`, `lsp.references`, `lsp.hover`, `lsp.symbols` and `lsp.diagnostics`
 * (./lsp.ts), announced in `hello.tools` only by a host with a language server configured; no frame or report changes.
 * 1.5 (devices, 2026-11-21; one bump, the devices contract lane) the device-level working-tree frames
 * `tree.inventory`, `tree.create`, `tree.sync`, `tree.push`, `tree.wipe` and `tree.result` (./worker-trees.ts), each
 * sent only to a peer that speaks 1.5 and announces it (`hello.frames`, ./negotiate.ts); no tool or report changes,
 * so every 1.3 and 1.4 case holds on a 1.5 host.
 */
export const TOOL_PROTOCOL_VERSION = { major: 1, minor: 5 } as const;

export interface ProtocolVersion {
  readonly major: number;
  readonly minor: number;
}

/** `1.0` */
export function formatVersion(version: ProtocolVersion): string {
  return `${String(version.major)}.${String(version.minor)}`;
}

/** `'1.0'` → `{ major: 1, minor: 0 }`; null for anything else. */
export function parseVersion(text: string): ProtocolVersion | null {
  const match = /^(\d{1,4})\.(\d{1,4})$/.exec(text);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return { major: Number(match[1]), minor: Number(match[2]) };
}

/** Two sides can talk when their majors match. */
export function isCompatible(theirs: ProtocolVersion, ours: ProtocolVersion = TOOL_PROTOCOL_VERSION): boolean {
  return theirs.major === ours.major;
}
