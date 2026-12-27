/**
 * verify-runs' checks against the real stack (./fixture.ts): each throws with what it saw when its claim does not
 * hold, and answers its evidence when it does. A4.1's run and its timeout; A4.3's gate and lease checks are in
 * ./tool-checks.ts.
 *
 * The three roles of every run: `server` and `client-a` in the server host's sandbox for the run (one container,
 * so client-a reaches the server on its loopback), `client-b` Direct on the VM (which cannot reach a sandbox until
 * the run network exists: it must be told so, not handed a wrong address).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Run, RunArtifactContent, StartRunRequest } from '../../../../src/api/contract/runs.ts';
import { REMOTE_ROOT, SCRATCH, ssh, type RunsStack } from './fixture.ts';

export interface RunsCheck {
  readonly id: string;
  readonly line: 'A4.1' | 'A4.2' | 'A4.3' | 'A4.4';
  readonly claim: string;
  run(stack: RunsStack, marker: string): Promise<string>;
}

const SERVER = [
  'const fs=require("fs");',
  'const s=require("net").createServer(c=>c.on("data",d=>{fs.appendFileSync("server.log","got "+d+"\\n");c.end("pong:"+d)}));',
  's.listen(7000,"127.0.0.1",()=>{fs.writeFileSync("server.log","listening\\n");console.log("listening")})',
].join('');
const CLIENT = [
  'const fs=require("fs");const [h,p]=(process.env.SERVER_ADDR||"").split(":");',
  'if(!p){fs.writeFileSync("out.txt","no address");process.exit(2)}',
  'const c=require("net").connect(+p,h,()=>c.write("hello"));',
  'c.on("data",d=>{fs.writeFileSync("out.txt",String(d));process.exit(0)});',
  'c.on("error",e=>{fs.writeFileSync("out.txt","error "+e.code);process.exit(3)})',
].join('');
const PROBE = `node -e 'require("net").connect(7000,"127.0.0.1").on("connect",()=>process.exit(0)).on("error",()=>process.exit(1))'`;
const IDLE = `node -e 'setInterval(()=>{},1000)'`;

export function fail(what: string, run: Run): never {
  const roles = run.roles.map(
    (role) =>
      `${role.name}=${role.state}${role.reason === null ? '' : ` (${role.reason})`}` +
      ((role.state === 'failed' || (role.exitCode ?? 0) !== 0) && role.logTail !== ''
        ? ` [output: ${role.logTail.slice(-300)}]`
        : ''),
  );
  throw new Error(
    `${what} [run ${run.state}; ${roles.join(', ')}; events: ${run.events
      .map((e) => e.text)
      .slice(-6)
      .join(' | ')}]`,
  );
}

function threeRoles(machineId: string, marker: string, timeoutSeconds: number, idle: boolean): StartRunRequest {
  return {
    name: idle ? 'teardown at the timeout' : 'lobby',
    timeoutSeconds,
    readinessSeconds: Math.min(60, timeoutSeconds),
    roles: [
      {
        name: 'server',
        machineId: null,
        level: 'sandbox',
        workdir: null,
        command: `node -e '${SERVER}' ${marker}`,
        order: 0,
        readiness: { kind: 'command', command: PROBE },
        port: 7000,
        until: 'teardown',
        artifacts: ['server.log'],
      },
      {
        name: 'client-a',
        machineId: null,
        level: 'sandbox',
        workdir: null,
        command: idle ? `${IDLE} ${marker}` : `node -e '${CLIENT}' ${marker}`,
        order: 1,
        readiness: { kind: 'none' },
        port: null,
        until: 'exit',
        artifacts: ['out.txt'],
      },
      {
        name: 'client-b',
        machineId,
        level: 'direct',
        workdir: REMOTE_ROOT,
        command: idle
          ? `${IDLE} ${marker}`
          : `printf '%s' "\${SERVER_ADDR:-unset}" > env.txt; hostname > host.txt # ${marker}`,
        order: 1,
        readiness: { kind: 'none' },
        port: null,
        until: 'exit',
        artifacts: ['env.txt', 'host.txt'],
      },
    ],
  };
}

export async function artifact(stack: RunsStack, run: Run, id: string): Promise<string> {
  const got = await stack.api('GET', `/v1/runs/${run.id}/artifacts/${encodeURIComponent(id)}`);
  if (got.status !== 200) fail(`artifact ${id}: ${String(got.status)}`, run);
  return (got.body as RunArtifactContent).content;
}

/** Nothing of the run is left: no sandbox, no process (here, inside a sandbox, or on the VM), no folder. */
export async function nothingLeft(stack: RunsStack, run: Run, marker: string): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  const containers = stack.containers();
  const processes = await stack.processes(marker);
  const hubFolder = path.join(stack.stack.server.built.services.config.PROJECTS_ROOT, 'server', run.id);
  const remoteFolder = (await ssh(`test -e '${REMOTE_ROOT}/.runs/${run.id}' && echo left || echo gone`)).trim();
  if (containers.length > 0) fail(`a sandbox was left: ${containers.join(', ')}`, run);
  if (processes.here > 0 || processes.scratch > 0)
    fail(`processes were left: ${String(processes.here)} here, ${String(processes.scratch)} on the VM`, run);
  if (existsSync(hubFolder)) fail(`the run's folder was left on the server host: ${hubFolder}`, run);
  if (remoteFolder !== 'gone') fail('the role’s folder was left on the VM', run);
  return 'docker ps -a: 0 sandboxes; pgrep: 0 here, 0 on the VM; both folders gone';
}

export const RUN_CHECKS: readonly RunsCheck[] = [
  {
    id: 'three-roles',
    line: 'A4.1',
    claim:
      'a server and two clients start in order, wait for readiness, get the reachable address (and are told the unreachable one), artifacts come back, nothing is left',
    async run(stack, marker) {
      const run = await stack.settled((await stack.start(threeRoles(stack.machineId, marker, 120, false))).id, 150_000);
      if (run.state !== 'passed') fail('the run did not pass', run);
      const at = (kind: string, role: string) => run.events.findIndex((e) => e.kind === kind && e.role === role);
      const ready = at('ready', 'server');
      if (ready < 0 || at('started', 'client-a') < ready || at('started', 'client-b') < ready)
        fail('a client started before the server was ready', run);
      const edge = (consumer: string) => run.edges.find((e) => e.consumer === consumer && e.provider === 'server');
      if (edge('client-a')?.reachable !== true || edge('client-b')?.reachable !== false)
        fail(`edges: ${JSON.stringify(run.edges)}`, run);
      const reply = await artifact(stack, run, 'client-a:out.txt');
      const log = await artifact(stack, run, 'server:server.log');
      const env = await artifact(stack, run, 'client-b:env.txt');
      const host = (await artifact(stack, run, 'client-b:host.txt')).trim();
      if (reply !== 'pong:hello') fail(`client-a got ${JSON.stringify(reply)}`, run);
      if (!log.includes('listening') || !log.includes('got hello')) fail(`server.log: ${JSON.stringify(log)}`, run);
      if (env !== 'unset') fail(`client-b was handed ${JSON.stringify(env)}`, run);
      if (host !== SCRATCH) fail(`client-b ran on ${JSON.stringify(host)}`, run);
      const left = await nothingLeft(stack, run, marker);
      return `passed; ready@${String(ready)} before both client starts; client-a got "${reply}" over SERVER_ADDR; client-b on ${host} told unreachable (env "${env}"); ${String(run.artifacts.length)} artifacts; ${left}`;
    },
  },
  {
    id: 'timeout-teardown',
    line: 'A4.1',
    claim: 'at the timeout every role is torn down: no orphan container or process on either machine',
    async run(stack, marker) {
      const started = await stack.start(threeRoles(stack.machineId, marker, 25, true));
      // Negative control: while it runs, the same probes SEE its sandbox and processes on both machines.
      let seen = { containers: 0, here: 0, scratch: 0 };
      for (let waited = 0; waited < 60_000; waited += 1_000) {
        const now = (await stack.api('GET', `/v1/runs/${started.id}`)).body as Run;
        if (now.state === 'running') {
          const processes = await stack.processes(marker);
          seen = { containers: stack.containers().length, ...processes };
          break;
        }
        if (!['starting'].includes(now.state)) fail('the run ended before it was running', now);
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      if (seen.containers === 0 || seen.here === 0 || seen.scratch === 0)
        throw new Error(`negative control: the probes saw nothing while it ran (${JSON.stringify(seen)})`);
      const run = await stack.settled(started.id, 90_000);
      if (run.state !== 'timed_out') fail('the run did not time out', run);
      const left = await nothingLeft(stack, run, marker);
      return `while running: ${String(seen.containers)} sandbox, ${String(seen.here)} processes here, ${String(seen.scratch)} on the VM; timed_out; ${left}`;
    },
  },
];
