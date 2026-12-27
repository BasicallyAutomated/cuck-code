/**
 * `{command} tree` (devices D8; docs/recipes/working-trees.md): the working trees of this folder's project, on the hub
 * and on every paired device, from a terminal. The canonical repository (its folder under the engine's projects root,
 * the main branch) is shown, never wiped.
 *
 *   tree list [--device <id|hub>]                 the project's trees (or one device's, every project the person sees)
 *   tree get <tree>                               one tree
 *   tree sync <tree> [--no-fast-forward]          the canonical branch's new commits into it
 *   tree push <tree> [--wip]                      its branch back through the collect rules (--wip: uncommitted too)
 *   tree wipe <tree> | --device <id|hub> | --all  [--save | --discard]; a tree holding work needs one of them
 *
 * Common: `--project <id>` (default: this folder's project on the server), `--server <url>` (default: the configured
 * one), `--json` (the API's answer as it is). Its own small grammar, like `transfer`; main.ts dispatches here.
 */
import { parseArgs } from 'node:util';
import type {
  DeviceWorktrees,
  ProjectWorktrees,
  WipeMode,
  WipeWorkingTreesAnswer,
  WipeWorkingTreesRequest,
  WorkingTree,
} from '../../../../src/api/contract/index.ts';
import { loadConfig } from '../config.ts';
import { connect, toCliError } from '../connect.ts';
import { say } from '../copy.ts';
import { CliError, EXIT, type ExitCode } from '../exit.ts';
import { cliPaths } from '../paths.ts';
import { SessionStore } from '../sessions.ts';
import { linkedProject } from '../transfer/project.ts';
import { resolveRoot } from '../workspace.ts';

export interface TreeIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
}

function parse(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      project: { type: 'string' },
      server: { type: 'string' },
      device: { type: 'string' },
      all: { type: 'boolean' },
      save: { type: 'boolean' },
      discard: { type: 'boolean' },
      wip: { type: 'boolean' },
      'no-fast-forward': { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });
}

const short = (sha: string | null): string => (sha === null ? '-' : sha.slice(0, 10));
const count = (value: number | null): string => (value === null ? '?' : String(value));

/** One tree as a line: id, device, branch, state, ahead/behind, uncommitted files, folder. */
export function treeLine(tree: WorkingTree): string {
  return say('tree.line', {
    id: tree.id.slice(0, 8),
    device: `${tree.deviceName}${tree.deviceOnline ? '' : ` ${say('tree.offline')}`}`,
    branch: tree.branch,
    status: tree.status,
    ahead: count(tree.ahead),
    behind: count(tree.behind),
    dirty: count(tree.dirtyFiles),
    head: short(tree.headCommit),
    path: tree.path,
  });
}

function wipeLines(answer: WipeWorkingTreesAnswer): string[] {
  return answer.results.map((result) => {
    const id = result.treeId.slice(0, 8);
    switch (result.outcome) {
      case 'wiped':
        return result.savedTo === null
          ? say('tree.wiped', { id })
          : say('tree.wipedSaved', { id, branch: result.savedTo });
      case 'queued':
        return say('tree.queued', { id });
      case 'needs_choice':
        return say('tree.needsChoice', { id, dirty: count(result.dirtyFiles), ahead: count(result.ahead) });
      case 'refused':
        return say('tree.refused', { id, reason: result.refusal ?? 'failed', error: result.error ?? '' });
    }
  });
}

/** A tree named by its id or the start of it (as `tree list` prints), among the project's. */
function pick(trees: readonly WorkingTree[], asked: string): WorkingTree {
  const found = trees.filter((tree) => tree.id === asked || tree.id.startsWith(asked));
  const [only] = found;
  if (found.length !== 1 || only === undefined)
    throw new CliError(EXIT.usage, say(found.length === 0 ? 'tree.noSuchTree' : 'tree.ambiguous', { tree: asked }));
  return only;
}

export async function treeMain(argv: readonly string[], io: TreeIo): Promise<ExitCode> {
  if (argv.includes('--help') || argv.includes('-h')) {
    io.stdout.write(`${say('tree.usage')}\n`);
    return EXIT.ok;
  }
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${say('tree.usage')}\n`);
    return EXIT.usage;
  }
  const { values, positionals } = parsed;
  const [action, target] = positionals;
  if (
    !['list', 'get', 'sync', 'push', 'wipe'].includes(action ?? '') ||
    (values.save === true && values.discard === true)
  ) {
    io.stderr.write(`${say('tree.usage')}\n`);
    return EXIT.usage;
  }
  const out = (line: string): void => void io.stdout.write(`${line}\n`);
  const paths = cliPaths(io.env);
  const root = await resolveRoot(null, io.cwd);
  const server = values.server ?? (await loadConfig(paths, root, io.env)).settings.server;
  const connection = await connect({ mock: false, server, paths, env: io.env });
  try {
    const api = connection.client.api;
    const device = values.device;
    const mode: WipeMode | undefined = values.save === true ? 'save' : values.discard === true ? 'discard' : undefined;
    const body: WipeWorkingTreesRequest = mode === undefined ? {} : { mode };
    // A device's own list and wipe-all need no project: they cover every project the person may see.
    if (device !== undefined && target === undefined && (action === 'list' || action === 'wipe')) {
      if (action === 'list') {
        const listed: DeviceWorktrees = await api.listDeviceWorktrees(device);
        if (values.json === true) out(JSON.stringify(listed, null, 2));
        else {
          out(say('tree.device', { name: listed.name, queued: listed.queued, hidden: listed.hidden }));
          for (const tree of listed.trees) out(treeLine(tree));
        }
        return EXIT.ok;
      }
      const answer = await api.wipeDeviceWorktrees(device, body);
      if (values.json === true) out(JSON.stringify(answer, null, 2));
      else for (const line of wipeLines(answer)) out(line);
      return answer.results.some((result) => result.outcome === 'needs_choice' || result.outcome === 'refused')
        ? EXIT.failed
        : EXIT.ok;
    }
    const store = new SessionStore(paths.sessions, root);
    const projectId = values.project ?? (await linkedProject(connection.client, store, connection.server));
    if (projectId === null) throw new CliError(EXIT.usage, say('tree.noProject'));
    const listed: ProjectWorktrees = await api.listProjectWorktrees(projectId);
    if (action === 'list') {
      if (values.json === true) out(JSON.stringify(listed, null, 2));
      else {
        out(
          say('tree.canonical', {
            path: listed.canonical.path,
            branch: listed.canonical.branch,
            head: short(listed.canonical.head),
          }),
        );
        if (listed.trees.length === 0) out(say('tree.none'));
        for (const tree of listed.trees) out(treeLine(tree));
      }
      return EXIT.ok;
    }
    if (action === 'wipe' && values.all === true) {
      const answer = await api.wipeProjectWorktrees(projectId, body);
      if (values.json === true) out(JSON.stringify(answer, null, 2));
      else for (const line of wipeLines(answer)) out(line);
      return answer.results.every((result) => result.outcome === 'wiped' || result.outcome === 'queued')
        ? EXIT.ok
        : EXIT.failed;
    }
    if (target === undefined) throw new CliError(EXIT.usage, say('tree.usage'));
    const tree = pick(listed.trees, target);
    switch (action) {
      case 'get': {
        const one = await api.getWorktree(projectId, tree.id);
        out(values.json === true ? JSON.stringify(one, null, 2) : treeLine(one));
        return EXIT.ok;
      }
      case 'sync': {
        const synced = await api.syncWorktree(projectId, tree.id, { fastForward: values['no-fast-forward'] !== true });
        out(
          values.json === true
            ? JSON.stringify(synced, null, 2)
            : say('tree.synced', { fetched: synced.fetched, held: synced.held ?? say('tree.moved') }),
        );
        return EXIT.ok;
      }
      case 'push': {
        const pushed = await api.pushWorktree(projectId, tree.id, { wip: values.wip === true });
        out(
          values.json === true
            ? JSON.stringify(pushed, null, 2)
            : say('tree.pushed', { commits: pushed.commits, branch: pushed.branch, head: short(pushed.head) }),
        );
        return EXIT.ok;
      }
      default: {
        const answer = await api.wipeWorktree(projectId, tree.id, body);
        if (values.json === true) out(JSON.stringify(answer, null, 2));
        else for (const line of wipeLines(answer)) out(line);
        return answer.results.every((result) => result.outcome === 'wiped' || result.outcome === 'queued')
          ? EXIT.ok
          : EXIT.failed;
      }
    }
  } catch (error) {
    const failure = toCliError(error, connection.server);
    io.stderr.write(`${failure.message}\n`);
    return failure.code;
  } finally {
    await connection.dispose();
  }
}
