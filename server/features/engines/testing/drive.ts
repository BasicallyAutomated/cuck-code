/**
 * Drives one engine run for a verifier: starts it as the project's account through the REAL path (`startEngineRun`),
 * sends the messages one turn at a time, records what reached the transcript and the cards, and stops it.
 */
import type { ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExternalEngineKind, Mode, PersonDecision } from '@cuckcode/agent-runtime';
import type { PermissionRequestPart } from '../../../../src/api/contract/index.ts';
import type { Actor } from '../../accounts/service.ts';
import type { ReportedCost, RelaySummary } from '../relay.ts';
import { defaultSpawn } from '../claude-code.ts';
import { startEngineRun, type EngineRunDeps } from '../run.ts';
import type { World } from './world.ts';

export interface Drive {
  readonly error: unknown;
  readonly summary: RelaySummary | null;
  readonly texts: string;
  readonly tools: readonly { readonly name: string; readonly target: string; readonly ok: boolean | null }[];
  readonly cards: readonly PermissionRequestPart[];
  readonly costs: readonly ReportedCost[];
  readonly root: string;
}

export type Seams = Pick<EngineRunDeps, 'chooseAccount' | 'signIns' | 'costs' | 'adapter' | 'hostEnv'>;

const TURN_MS = 8_000;

export async function drive(
  world: World,
  engine: ExternalEngineKind,
  projectId: string,
  messages: readonly string[],
  options: {
    readonly actor?: Actor;
    readonly decide?: PersonDecision;
    readonly mode?: Mode;
    readonly seams?: Seams;
    /** Resume this engine session (a later turn of a session: the engine started again on it), in `root`. */
    readonly resumeId?: string;
    /** The run's folder (a resumed session runs where it ran before). Absent: a new one. */
    readonly root?: string;
    /** End the run with SIGKILL once its messages are answered (a run killed, not stopped). */
    readonly kill?: boolean;
  } = {},
): Promise<Drive> {
  const actor = options.actor ?? world.actor;
  const root = options.root ?? join(world.projectsRoot, `run-${engine}-${projectId.slice(0, 8)}-${String(Date.now())}`);
  await mkdir(root, { recursive: true });
  const texts: string[] = [];
  const tools: Drive['tools'][number][] = [];
  const cards: PermissionRequestPart[] = [];
  const costs: ReportedCost[] = [];
  let turnDone: (() => void) | null = null;
  return world.inTenant(actor, async (db) => {
    const seams = options.seams ?? {};
    // The engine's process, kept when the run is to be killed (SIGKILL, with its stdin still open).
    const spawned: { child: ChildProcess | null } = { child: null };
    const adapter: Seams['adapter'] =
      options.kill === true
        ? {
            ...seams.adapter,
            spawn: (command, args, spawnOptions) => {
              const child = (seams.adapter?.spawn ?? defaultSpawn)(command, args, spawnOptions);
              spawned.child = child;
              return child;
            },
          }
        : seams.adapter;
    try {
      const run = await startEngineRun(
        {
          env: world.env(db),
          actor,
          accountsRoot: world.accountsRoot,
          binaries: world.binaries,
          hostEnv: seams.hostEnv ?? process.env,
          ...(seams.chooseAccount === undefined ? {} : { chooseAccount: seams.chooseAccount }),
          ...(seams.signIns === undefined ? {} : { signIns: seams.signIns }),
          ...(adapter === undefined ? {} : { adapter }),
          costs: (base) => {
            const sink = seams.costs?.(base) ?? base;
            return {
              async record(cost) {
                await sink.record(cost);
                costs.push(cost);
                turnDone?.();
              },
            };
          },
        },
        {
          engine,
          projectId,
          sessionId: `session-${projectId.slice(0, 8)}`,
          root,
          mode: options.mode ?? 'ask',
          modelId: null,
          resumeId: options.resumeId ?? null,
          context: { kind: 'session', projectId, sessionId: `session-${projectId.slice(0, 8)}` },
        },
        {
          sink: {
            text: (delta) => texts.push(delta),
            tool: (name, target, ok) => tools.push({ name, target, ok }),
            card: (part) => cards.push(part),
          },
          decide: () => Promise.resolve(options.decide ?? 'allow_once'),
        },
        new AbortController().signal,
      );
      const state = { ended: false };
      void run.done.then(() => {
        state.ended = true;
        turnDone?.();
      });
      for (const message of messages) {
        if (state.ended) break;
        const turn = new Promise<void>((resolve) => {
          turnDone = resolve;
          setTimeout(resolve, TURN_MS).unref();
        });
        await run.port.send(run.handle, message).catch(() => undefined);
        await turn;
      }
      if (!state.ended) spawned.child?.kill('SIGKILL');
      if (!state.ended) await run.port.stop(run.handle, { force: options.kill === true }).catch(() => undefined);
      const summary = await Promise.race([
        run.done,
        new Promise<null>((resolve) =>
          setTimeout(() => {
            resolve(null);
          }, TURN_MS).unref(),
        ),
      ]);
      if (summary === null) await run.port.stop(run.handle, { force: true }).catch(() => undefined);
      return { error: null, summary, texts: texts.join(''), tools, cards, costs, root };
    } catch (error) {
      return { error, summary: null, texts: texts.join(''), tools, cards, costs, root };
    }
  });
}
