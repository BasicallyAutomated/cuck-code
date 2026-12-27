/**
 * verify-runs' network-mode checks (ledger A4.2) against the real stack (./fixture.ts): Docker on this machine and the
 * paired worker on the VM. Each role's program TRIES every address it might reach and writes down what happened, so
 * the checks see the real networks, not only the addresses the server handed out:
 *
 *   net-isolated   two sandbox roles of an isolated run: the client is handed no address, and it cannot reach the
 *                  server on its own loopback nor by name (each is alone, network none)
 *   net-run        a run network across machines: a sandbox client reaches the sandbox server by name and the VM's
 *                  Direct server through its relay; it does NOT reach the VM's LAN address directly, this machine,
 *                  or the internet; a Direct client on the VM is told it cannot reach into a sandbox
 *   net-run-apart  two runs at once: a role of one run reaches nothing of the other (neither by name nor by any of
 *                  its sandboxes' addresses), while that run's own client reaches its server (the positive control)
 *
 * After each: no sandbox, relay, network, process or folder of the run is left.
 */
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Run, RunRoleSpec, StartRunRequest } from '../../../../src/api/contract/runs.ts';
import { artifact, fail, nothingLeft, type RunsCheck } from './checks.ts';
import { REMOTE_ROOT, ssh, type RunsStack } from './fixture.ts';

const run = promisify(execFile);
const RUNNER_LABEL = 'cc.runner=code-stack-1';

/** A pong server on 0.0.0.0 (a run network reaches it by name, so loopback alone is not enough). */
const server = (port: number, tag: string): string =>
  `require("net").createServer(c=>c.on("data",d=>c.end("${tag}:"+d))).listen(${String(port)},"0.0.0.0",()=>console.log("listening"))`;

/**
 * Tries each `name=host:port` and writes `{ name: result }` to out.json, then exits 0 (or sleeps first, `hold`).
 * A result is `got:<reply>` (a peer answered), `open` (it connected, nothing came back) or the error code.
 */
function prober(targets: readonly string[], holdSeconds = 0): string {
  return [
    'const fs=require("fs"),net=require("net");',
    'const tryc=(h,p)=>new Promise(res=>{const c=net.connect(+p,h);let open=false;',
    'const t=setTimeout(()=>{c.destroy();res(open?"open":"timeout")},4000);',
    'c.on("connect",()=>{open=true;c.write("hi")});',
    'c.on("data",d=>{clearTimeout(t);c.destroy();res("got:"+d)});',
    'c.on("error",e=>{clearTimeout(t);res(e.code||"error")})});',
    '(async()=>{const r={};',
    `for(const x of ${JSON.stringify(targets)}){const [k,v]=x.split("=");`,
    'const a=v.startsWith("$")?(process.env[v.slice(1)]||""):v;',
    'if(!a){r[k]="no address";continue}const i=a.lastIndexOf(":");r[k]=await tryc(a.slice(0,i),a.slice(i+1))}',
    'fs.writeFileSync("out.json",JSON.stringify(r));',
    `setTimeout(()=>process.exit(0),${String(holdSeconds * 1000)})})()`,
  ].join('');
}

const PROBE_7000 = `node -e 'require("net").connect(7000,"127.0.0.1").on("connect",()=>process.exit(0)).on("error",()=>process.exit(1))'`;

function hub(name: string, command: string, extra: Partial<RunRoleSpec> = {}): RunRoleSpec {
  return {
    name,
    machineId: null,
    level: 'sandbox',
    workdir: null,
    command,
    order: 0,
    readiness: { kind: 'none' },
    port: null,
    until: 'exit',
    artifacts: [],
    ...extra,
  };
}

async function json(stack: RunsStack, done: Run, id: string): Promise<Record<string, string>> {
  return JSON.parse(await artifact(stack, done, id)) as Record<string, string>;
}

const reached = (result: string | undefined): boolean => result !== undefined && /^(got:|open$)/.test(result);

/** This machine's LAN address (a role must never reach it). */
function hostAddress(): string {
  const found = Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .find((entry) => entry.family === 'IPv4' && !entry.internal && /^(10|172|192)\./.test(entry.address));
  if (found === undefined) throw new Error('this machine has no LAN address to probe');
  return found.address;
}

async function docker(args: readonly string[]): Promise<string> {
  return (await run('docker', [...args], { encoding: 'utf8' })).stdout;
}

/** The run networks and relays of the stack still on this machine. */
async function networksLeft(): Promise<readonly string[]> {
  const out = await docker(['network', 'ls', '--filter', `label=${RUNNER_LABEL}`, '--format', '{{.Name}}']);
  return out.split('\n').filter((line) => line.trim() !== '');
}

/** Every address of the run-network sandboxes alive now (the other run's, for net-run-apart). */
async function runSandboxAddresses(): Promise<readonly string[]> {
  const ids = (await docker(['ps', '-q', '--filter', `label=${RUNNER_LABEL}`, '--filter', 'label=cc.network=run']))
    .split('\n')
    .filter((line) => line.trim() !== '');
  if (ids.length === 0) return [];
  const out = await docker(['inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}', ...ids]);
  return out.split(/\s+/).filter((address) => /^\d+\.\d+\.\d+\.\d+$/.test(address));
}

/** No sandbox, relay, network, process or role folder is left (and the server's run folders are as before). */
async function cleanAfter(stack: RunsStack, done: Run, marker: string, before: ReadonlySet<string>): Promise<string> {
  const base = await nothingLeft(stack, done, marker);
  const networks = await networksLeft();
  if (networks.length > 0) fail(`a run network was left: ${networks.join(', ')}`, done);
  const folders = serverFolders(stack).filter((name) => !before.has(name));
  if (folders.length > 0) fail(`role folders were left on the server host: ${folders.join(', ')}`, done);
  return `${base}; 0 run networks; 0 role folders`;
}

function serverFolders(stack: RunsStack): string[] {
  try {
    return readdirSync(path.join(stack.stack.server.built.services.config.PROJECTS_ROOT, 'server'));
  } catch {
    return [];
  }
}

async function waitFor(stack: RunsStack, runId: string, until: (run: Run) => boolean, ms: number): Promise<Run> {
  const deadline = Date.now() + ms;
  for (;;) {
    const now = (await stack.api('GET', `/v1/runs/${runId}`)).body as Run;
    if (until(now)) return now;
    if (!['starting', 'running'].includes(now.state) || Date.now() > deadline) fail('waiting on the run', now);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

export const NETWORK_CHECKS: readonly RunsCheck[] = [
  {
    id: 'net-isolated',
    line: 'A4.2',
    claim: 'an isolated run: the client is handed no address and reaches the server neither on loopback nor by name',
    async run(stack, marker) {
      const before = new Set(serverFolders(stack));
      const request: StartRunRequest = {
        name: 'isolated',
        network: 'isolated',
        timeoutSeconds: 120,
        readinessSeconds: 60,
        roles: [
          hub('server', `node -e '${server(7000, 'pong')}' ${marker}`, {
            port: 7000,
            until: 'teardown',
            readiness: { kind: 'command', command: PROBE_7000 },
          }),
          hub(
            'client',
            `node -e '${prober(['env=$SERVER_ADDR', 'loopback=127.0.0.1:7000', 'name=server:7000'])}' ${marker}`,
            { order: 1, artifacts: ['out.json'] },
          ),
        ],
      };
      const done = await stack.settled((await stack.start(request)).id, 150_000);
      if (done.state !== 'passed') fail('the isolated run did not pass', done);
      if (done.network !== 'isolated') fail(`the run reports network ${String(done.network)}`, done);
      const edge = done.edges.find((candidate) => candidate.consumer === 'client');
      if (edge?.reachable !== false) fail(`the client was handed the server: ${JSON.stringify(done.edges)}`, done);
      const out = await json(stack, done, 'client:out.json');
      if (out['env'] !== 'no address') fail(`the client was handed SERVER_ADDR (${JSON.stringify(out)})`, done);
      if (reached(out['loopback']) || reached(out['name']))
        fail(`the isolated client reached the server: ${JSON.stringify(out)}`, done);
      const left = await cleanAfter(stack, done, marker, before);
      return `passed; edge unreachable ("${edge.why ?? ''}"); client probes ${JSON.stringify(out)}; ${left}`;
    },
  },
  {
    id: 'net-run',
    line: 'A4.2',
    claim:
      'a run network: a sandbox client reaches the sandbox server by name and the VM’s Direct server through its relay, and nothing else (the VM directly, this machine, the internet); a Direct client is told it cannot reach into a sandbox',
    async run(stack, marker) {
      const before = new Set(serverFolders(stack));
      const host = hostAddress();
      const vmLan = (await ssh('hostname -I')).trim().split(/\s+/)[0] ?? '';
      if (!/^\d+\.\d+\.\d+\.\d+$/.test(vmLan)) throw new Error(`the VM has no LAN address (${vmLan})`);
      const request: StartRunRequest = {
        name: 'run network',
        network: 'run',
        timeoutSeconds: 150,
        readinessSeconds: 60,
        roles: [
          hub('server', `node -e '${server(7000, 'pong')}' ${marker}`, {
            port: 7000,
            until: 'teardown',
            readiness: { kind: 'command', command: PROBE_7000 },
          }),
          {
            ...hub('game', `node -e '${server(7100, 'pong-game')}' ${marker}`, {
              port: 7100,
              until: 'teardown',
              readiness: { kind: 'output', pattern: 'listening' },
            }),
            machineId: stack.machineId,
            level: 'direct',
            workdir: REMOTE_ROOT,
          },
          hub(
            'client-a',
            `node -e '${prober([
              'server=$SERVER_ADDR',
              'game=$GAME_ADDR',
              `vm-direct=${vmLan}:7100`,
              `this-host=${host}:22`,
              'internet=1.1.1.1:53',
            ])}' ${marker}`,
            { order: 1, artifacts: ['out.json'] },
          ),
          {
            ...hub('client-b', `printf '%s %s' "\${SERVER_ADDR:-unset}" "\${GAME_ADDR:-unset}" > env.txt # ${marker}`, {
              order: 1,
              artifacts: ['env.txt'],
            }),
            machineId: stack.machineId,
            level: 'direct',
            workdir: REMOTE_ROOT,
          },
        ],
      };
      const done = await stack.settled((await stack.start(request)).id, 180_000);
      if (done.state !== 'passed') fail('the run-network run did not pass', done);
      const edge = (consumer: string, provider: string) =>
        done.edges.find((candidate) => candidate.consumer === consumer && candidate.provider === provider);
      if (edge('client-a', 'server')?.via !== 'run-network' || edge('client-a', 'game')?.via !== 'relay')
        fail(`client-a's edges: ${JSON.stringify(done.edges)}`, done);
      if (edge('client-b', 'server')?.reachable !== false || edge('client-b', 'game')?.via !== 'loopback')
        fail(`client-b's edges: ${JSON.stringify(done.edges)}`, done);
      const out = await json(stack, done, 'client-a:out.json');
      if (out['server'] !== 'got:pong:hi')
        fail(`client-a did not reach the server by name: ${JSON.stringify(out)}`, done);
      if (out['game'] !== 'got:pong-game:hi')
        fail(`client-a did not reach the VM's server through the relay: ${JSON.stringify(out)}`, done);
      for (const outside of ['vm-direct', 'this-host', 'internet'])
        if (reached(out[outside])) fail(`client-a reached ${outside}: ${JSON.stringify(out)}`, done);
      const env = await artifact(stack, done, 'client-b:env.txt');
      if (env !== 'unset 127.0.0.1:7100') fail(`client-b was handed ${JSON.stringify(env)}`, done);
      const left = await cleanAfter(stack, done, marker, before);
      const vm = done.roles.find((role) => role.name === 'game')?.machineName ?? 'the VM';
      return `passed on the server host and ${vm}; client-a ${JSON.stringify(out)}; client-b env "${env}" (no inbound door: "${edge('client-b', 'server')?.why ?? ''}"); ${left}`;
    },
  },
  {
    id: 'net-run-apart',
    line: 'A4.2',
    claim:
      'two runs at once: a role of one reaches nothing of the other, while that run’s own client reaches its server',
    async run(stack, marker) {
      const before = new Set(serverFolders(stack));
      const first = await stack.start({
        name: 'run one',
        network: 'run',
        timeoutSeconds: 150,
        readinessSeconds: 60,
        roles: [
          hub('server', `node -e '${server(7000, 'pong')}' ${marker}`, {
            port: 7000,
            until: 'teardown',
            readiness: { kind: 'command', command: PROBE_7000 },
          }),
          hub('holder', `node -e '${prober(['server=$SERVER_ADDR'], 120)}' ${marker}`, {
            order: 1,
            artifacts: ['out.json'],
          }),
        ],
      });
      try {
        await waitFor(stack, first.id, (now) => now.state === 'running', 90_000);
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        const addresses = await runSandboxAddresses();
        if (addresses.length === 0) throw new Error('negative control: no run-network sandbox address was seen');
        const second = await stack.start({
          name: 'run two',
          network: 'run',
          timeoutSeconds: 90,
          readinessSeconds: 60,
          roles: [
            hub(
              'probe',
              `node -e '${prober(['name=server:7000', ...addresses.map((address, i) => `ip${String(i)}=${address}:7000`)])}' ${marker}`,
              { artifacts: ['out.json'] },
            ),
          ],
        });
        const two = await stack.settled(second.id, 120_000);
        if (two.state !== 'passed') fail('the second run did not pass', two);
        const out = await json(stack, two, 'probe:out.json');
        const crossed = Object.entries(out).filter(([, result]) => reached(result));
        if (crossed.length > 0) fail(`a role of run two reached run one: ${JSON.stringify(out)}`, two);
        const one = await stack.api('POST', `/v1/runs/${first.id}/stop`);
        const stopped = one.body as Run;
        const own = await json(stack, stopped, 'holder:out.json');
        if (own['server'] !== 'got:pong:hi')
          fail(`positive control: run one's own client did not reach its server (${JSON.stringify(own)})`, stopped);
        const left = await cleanAfter(stack, stopped, marker, before);
        return `run two probed ${String(addresses.length)} addresses of run one and its name: ${JSON.stringify(out)}; run one's own client got "${own['server'] ?? ''}"; ${left}`;
      } finally {
        await stack.api('POST', `/v1/runs/${first.id}/stop`).catch(() => undefined);
      }
    },
  },
];
