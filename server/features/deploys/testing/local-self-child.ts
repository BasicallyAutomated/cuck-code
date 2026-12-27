/**
 * One launch of the local engine for the D.7 proof (../verify-local-self.test.ts), configured exactly as
 * server/main.ts configures it (`withLocalAppSecret(loadConfig())`, `startServer(config, LOCAL_MODULES)`, the
 * `engine-ready port=<n>` line), its build id from CUCK_BUILD_ID, with a stand-in for its sessions' runs (as
 * ./local-desk-child.ts): it attaches the session port the in-process engine attaches, and runs, from one JSON line
 * on stdin each:
 *
 *   {"op":"request","id":…,"sessionId":…,"targetId":…,"version":…,"why":…,"schemaSql"?:…}   a turn opens and its
 *        `request_deploy` reaches the desk; prints {"id":…,"answer":…}. The turn stays open until "end".
 *   {"op":"end","sessionId":…}        the turn ends (its card stays for the person)
 *   {"op":"held","id":…}              prints {"id":…,"held":<the sessions are held>}
 *   {"op":"boundary","id":…,"sessionId":…}   what the session's model reads at its next step boundary
 *   {"op":"notes","id":…,"sessionId":…}      the notes waiting for that session's model, left waiting
 *
 * `--resume=<sessionId>`: the session had a turn the drain paused; it runs again only once the sessions may run (the
 * sessions module's start, `whenSessionsRun`), and prints {"sessions":"running"} then. Every notice prints as
 * {"notice":{"sessionId":…,"text":…,"live":<a run of that session was open>}}. `--mutant=<name>` sets the desk's proof
 * seam (./wiring.ts › DEPLOY_WIRING_MUTANTS); `--policy-decides` lets a trust policy answer the card (the mutant of
 * ../../approvals › PERSON_ONLY_TOOLS); `--press-unbound` lets the launch token alone decide it. Every mutant must be
 * caught.
 *
 * `--real`: no stand-in. The sessions are the app's own (its in-process engine, its drain at SIGTERM, its resume
 * through the gate, the runtime's boundary inbox, the 409 for a new turn while held), and the model is a stand-in
 * vendor behind OPENAI_BASE_URL; only `held` and `notes` are read from stdin. `--session-mutant=<name>` plants one
 * of ../local-gate.ts › DEPLOY_SESSION_MUTANTS.
 */
import { createInterface } from 'node:readline';
import { personPressLine } from '../../../core/auth/person-press.ts';
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { approvalSeams } from '../../approvals/service.ts';
import { LOCAL_MODULES } from '../../index.ts';
import { DEPLOY_SESSION_MUTANTS, deploySessionSeams, type DeploySessionMutant } from '../local-gate.ts';
import { deploysOf, localDeploySeams } from '../local.ts';
import { DEPLOY_WIRING_MUTANTS, type DeployWiringMutant } from '../wiring.ts';

const out = (value: unknown): void => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
};
const flag = (name: string): string | null =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

const mutant = flag('mutant');
if (mutant !== null) {
  if (!DEPLOY_WIRING_MUTANTS.includes(mutant as DeployWiringMutant)) throw new Error(`no mutant ${mutant}`);
  localDeploySeams.mutant = mutant as DeployWiringMutant;
}
if (process.argv.includes('--policy-decides')) approvalSeams.policyDecides = true;
if (process.argv.includes('--press-unbound')) approvalSeams.pressUnbound = true;
const sessionMutant = flag('session-mutant');
if (sessionMutant !== null) {
  if (!DEPLOY_SESSION_MUTANTS.includes(sessionMutant as DeploySessionMutant))
    throw new Error(`no session mutant ${sessionMutant}`);
  deploySessionSeams[sessionMutant as DeploySessionMutant] = true;
}
const real = process.argv.includes('--real');
const resume = flag('resume');

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, LOCAL_MODULES);
exitOnSignals(server);
const services = server.built.services;

const runs = new Map<string, { readonly runKey: string; readonly abort: AbortController }>();
let turns = 0;
const deploys = deploysOf(services);
if (!real) {
  deploys.attach({
    runOf: (sessionId) => runs.get(sessionId)?.runKey ?? null,
    notice(sessionId, text) {
      out({ notice: { sessionId, text, live: runs.has(sessionId) } });
      return Promise.resolve();
    },
  });
  // The turn a drain paused: back only once the sessions may run (the sessions module's own start waits the same way).
  deploys.whenSessionsRun(() => {
    if (resume !== null) runs.set(resume, { runKey: 'resumed', abort: new AbortController() });
    out({ sessions: 'running' });
    return Promise.resolve();
  });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  void (async () => {
    const command = JSON.parse(line) as Record<string, string>;
    const id = command['id'] ?? '';
    try {
      if (command['op'] === 'request') {
        const sessionId = command['sessionId'] ?? '';
        turns += 1;
        const turn = { runKey: `run-${String(turns)}`, abort: new AbortController() };
        runs.set(sessionId, turn);
        const access = deploys.access();
        const answer =
          access === null
            ? { status: 'no-desk' }
            : await access.request(
                {
                  sessionId,
                  targetId: command['targetId'] ?? '',
                  version: command['version'] ?? '',
                  why: command['why'] ?? '',
                  ...(command['schemaSql'] === undefined ? {} : { schemaSql: command['schemaSql'] }),
                },
                turn.abort.signal,
              );
        out({ id, answer });
      } else if (command['op'] === 'end') {
        const sessionId = command['sessionId'] ?? '';
        runs.get(sessionId)?.abort.abort();
        runs.delete(sessionId);
        out({ id, ended: sessionId });
      } else if (command['op'] === 'held') {
        out({ id, held: deploys.sessionsHeld() });
      } else if (command['op'] === 'notes') {
        const sessionId = command['sessionId'] ?? '';
        out({
          id,
          texts: deploys
            .notes()
            .waiting()
            .filter((n) => n.sessionId === sessionId)
            .map((n) => n.body),
        });
      } else if (command['op'] === 'boundary') {
        const read = deploys.notes().boundary(undefined);
        const session = { id: command['sessionId'] ?? '' } as Parameters<typeof read>[0];
        out({ id, texts: await read(session, new AbortController().signal, []) });
      }
    } catch (error) {
      out({ id, error: error instanceof Error ? error.message : String(error) });
    }
  })();
});

// The window's press key, said on this pipe as server/main.ts says it to the desktop app (core/auth/person-press.ts).
process.stdout.write(`${personPressLine()}\n`);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
