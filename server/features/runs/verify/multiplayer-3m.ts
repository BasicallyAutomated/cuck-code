/**
 * multiplayer-3m (ledger A4.6; DESIGN.md § Multi-machine test runs, § Phases 4): a REAL multiplayer test across three
 * machines, recorded live.
 *
 *   the server host          `host-client`, a sandbox role on the run network (A4.2), reaching the server by name
 *                            through the run's peer relay
 *   the scratch VM           `server`, the game server, a Direct role on the paired Linux worker (./fixture.ts)
 *   the Windows PC           `win-client`, a Direct role on the paired Windows worker (./multiplayer-3m-pc.ts,
 *                            through `rq run --class windows`), reaching the server on the LAN
 *
 * The game is a small relay (newline JSON over TCP): each client says hello, the server tells the others, and each
 * client sends five moves and finishes once it has received five from the OTHER client through the server. The run
 * passes only when both clients exit 0, and the artifacts show which moves crossed.
 *
 * Watched live = the live topology view recorded during the run (a labelled assumption, not a person watching):
 * ./multiplayer-3m-live.ts writes the event log the view reads and headless screenshots of the view itself.
 *
 * Then, on all three machines: 0 containers and 0 processes of the run (docker ps / pgrep, and the PC's process list
 * read through a lease on it). The NEGATIVE CONTROL is a second run whose clients keep playing: mid-run the PC's
 * connection is cut; the run must report `win-client` failed (its machine lost) and still tear everything down; once
 * the PC is back, nothing of the run is left there either.
 *
 *   node scripts/verify/multiplayer-3m.ts
 *   (through the dispatcher on the main build host: Docker and the VM's lock)
 *
 * Needs: the image cc-sandbox-node:24, ssh to the scratch VM, and
 * CC_WINDOWS_WORKER_SSH (the PC's ssh destination). The record lands in test-results/multiplayer-3m/<time>/.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RunRoleSpec, StartRunRequest } from '../../../../src/api/contract/runs.ts';
import { machinesOf } from '../../machines/module.ts';
import { artifact } from './checks.ts';
import { REMOTE_ROOT, ssh, startRunsStack, type RunsStack } from './fixture.ts';
import {
  openProject,
  recordLive,
  refreshRuns,
  showRuns,
  startWebApp,
  stopWebApp,
  type LiveView,
} from './multiplayer-3m-live.ts';
import { startPcWorker, type PcWorker } from './multiplayer-3m-pc.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const PORT = 7777;
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';

const SERVER_JS = [
  'const net=require("net"),fs=require("fs");const peers=new Map();',
  'const log=l=>fs.appendFileSync("server.log",l+"\\n");const send=(c,m)=>c.write(JSON.stringify(m)+"\\n");',
  'net.createServer(c=>{let buf="",name=null;c.on("error",()=>{});',
  'c.on("close",()=>{if(name&&peers.get(name)===c){peers.delete(name);log("left "+name)}});',
  'c.on("data",d=>{buf+=d;let i;while((i=buf.indexOf("\\n"))>=0){const line=buf.slice(0,i);buf=buf.slice(i+1);',
  'let m;try{m=JSON.parse(line)}catch{continue}',
  'if(m.t==="hello"){name=String(m.name);peers.set(name,c);log("hello "+name);send(c,{t:"welcome",players:[...peers.keys()]});',
  'for(const o of peers.values())if(o!==c)send(o,{t:"joined",name})}',
  'else if(m.t==="move"&&name){log("move "+name+" "+m.n);for(const o of peers.values())if(o!==c)send(o,{t:"move",from:name,n:m.n})}}})',
  `}).listen(${String(PORT)},"0.0.0.0",()=>{fs.writeFileSync("server.log","listening\\n");console.log("listening")});`,
].join('');

// argv: name, marker, moves. Finishes once it sent its moves and got as many from one other player.
const CLIENT_JS = [
  'const net=require("net"),fs=require("fs");const me=process.argv[1],moves=+process.argv[3];',
  'const a=process.env.SERVER_ADDR||"",i=a.lastIndexOf(":");',
  'const out=(o,code)=>{fs.writeFileSync("received.json",JSON.stringify(o));setTimeout(()=>process.exit(code),300)};',
  'if(i<0){out({me,error:"no SERVER_ADDR"},2)}else{',
  'const c=net.connect(+a.slice(i+1),a.slice(0,i));let buf="",sent=0,started=false,done=false;const got=[],seen=new Set();',
  'const check=()=>{if(done||sent<moves)return;for(const f of seen)if(got.filter(m=>m.from===f).length>=moves){done=true;out({me,addr:a,peers:[...seen],sent,got},0)}};',
  'const start=()=>{if(started)return;started=true;const t=setInterval(()=>{if(sent>=moves){clearInterval(t);return}sent++;',
  'c.write(JSON.stringify({t:"move",n:sent})+"\\n");console.log("sent "+sent);check()},400)};',
  'c.on("connect",()=>c.write(JSON.stringify({t:"hello",name:me})+"\\n"));',
  'c.on("data",d=>{buf+=d;let j;while((j=buf.indexOf("\\n"))>=0){const m=JSON.parse(buf.slice(0,j));buf=buf.slice(j+1);',
  'if(m.t==="welcome"){for(const p of m.players)if(p!==me)seen.add(p);if(seen.size>0)start()}',
  'if(m.t==="joined"){seen.add(m.name);start()}if(m.t==="move"){got.push(m);console.log("got "+m.from+" "+m.n);check()}}});',
  'c.on("error",e=>out({me,addr:a,error:e.code||"error"},3));',
  'setTimeout(()=>out({me,addr:a,peers:[...seen],sent,got,error:"timeout"},4),Math.max(90000,moves*600))}',
].join('');

/** `node -e` of a program, quoted for both /bin/sh and cmd.exe (base64 has no character either one reads). */
const program = (node: string, source: string, args: readonly string[]): string =>
  `${node} -e "eval(Buffer.from('${Buffer.from(source).toString('base64')}','base64').toString())" ${args.join(' ')}`;

function gameRun(stack: RunsStack, pc: PcWorker, marker: string, moves: number, name: string): StartRunRequest {
  const base = { readiness: { kind: 'none' }, port: null, until: 'exit', order: 1 } as const;
  const roles: RunRoleSpec[] = [
    {
      name: 'server',
      machineId: stack.machineId,
      level: 'direct',
      workdir: REMOTE_ROOT,
      command: program('node', SERVER_JS, [marker]),
      order: 0,
      readiness: { kind: 'output', pattern: 'listening' },
      port: PORT,
      until: 'teardown',
      artifacts: ['server.log'],
    },
    {
      ...base,
      name: 'host-client',
      machineId: null,
      level: 'sandbox',
      workdir: null,
      command: program('node', CLIENT_JS, ['host', marker, String(moves)]),
      artifacts: ['received.json'],
    },
    {
      ...base,
      name: 'win-client',
      machineId: pc.machineId,
      level: 'direct',
      workdir: pc.root,
      command: program(`"${pc.node}"`, CLIENT_JS, ['win', marker, String(moves)]),
      artifacts: ['received.json'],
    },
  ];
  return { name, roles, network: 'run', timeoutSeconds: 300, readinessSeconds: 90 };
}

interface Evidence {
  readonly checks: { readonly id: string; readonly ok: boolean; readonly evidence: string }[];
}

function check(record: Evidence, id: string, ok: boolean, evidence: string): void {
  record.checks.push({ id, ok, evidence });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${id}: ${evidence.slice(0, 900)}\n`);
}

/** Node processes of the run on the PC, read through a Direct lease there (the server's own way to the machine). */
async function pcProcesses(stack: RunsStack, pc: PcWorker, marker: string): Promise<number> {
  const machines = machinesOf(stack.stack.server.built.services);
  if (machines === undefined) throw new Error('no machines service');
  const actor = { userId: stack.userId, serverAdmin: false };
  const lease = await machines.startLease(actor, {
    machineId: pc.machineId,
    level: 'direct',
    purpose: 'multiplayer-3m: count what is left',
    root: pc.root,
    mode: 'ask',
    onPermission: () => Promise.resolve('allow_once'),
  });
  try {
    const script = `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*${marker}*' }).Count`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const result = await lease.call({
      id: randomUUID(),
      tool: 'cmd.run',
      input: { command: `"${POWERSHELL}" -NoProfile -EncodedCommand ${encoded}`, timeoutMs: 60_000 },
    });
    const stdout = result.ok ? ((result.output as { stdout?: string }).stdout ?? '') : '';
    const count = Number(stdout.trim());
    if (!result.ok || !Number.isInteger(count))
      throw new Error(`the PC's process count did not run: ${JSON.stringify(result)}`);
    return count;
  } finally {
    await machines.endLease(lease.lease.id, actor, 'done');
  }
}

/** The run's own sandboxes and relays (by its label: the project's sandbox the live view opened is not the run's). */
const runContainers = (runId: string): readonly string[] =>
  execFileSync('docker', ['ps', '-a', '--filter', `label=cc.run=${runId}`, '--format', '{{.Names}}'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((line) => line.trim() !== '');

/**
 * Nothing of the run is left on the server host and the VM: no container or network of it, no process, no role
 * folder.
 */
async function leftovers(stack: RunsStack, runId: string, marker: string): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  const containers = runContainers(runId);
  const networks = execFileSync(
    'docker',
    ['network', 'ls', '--filter', `label=cc.run=${runId}`, '--format', '{{.Name}}'],
    {
      encoding: 'utf8',
    },
  )
    .split('\n')
    .filter((line) => line.trim() !== '');
  const processes = await stack.processes(marker);
  const folder = (await ssh(`test -e '${REMOTE_ROOT}/.runs/${runId}' && echo left || echo gone`)).trim();
  const ok =
    containers.length === 0 &&
    networks.length === 0 &&
    processes.here === 0 &&
    processes.scratch === 0 &&
    folder === 'gone';
  const text = `docker ps -a (the run's label): ${String(containers.length)}; networks ${String(networks.length)}; pgrep: ${String(processes.here)} on the server host, ${String(processes.scratch)} on the scratch VM; VM role folder ${folder}`;
  return ok ? text : `LEFT: ${text} ${containers.join(' ')}`;
}

const scratchContainers = async (): Promise<string> =>
  (
    await ssh('if command -v docker >/dev/null 2>&1; then sudo -n docker ps -q | wc -l; else echo "0 (no engine)"; fi')
  ).trim();

async function main(): Promise<void> {
  const destination = process.env['CC_WINDOWS_WORKER_SSH'] ?? '';
  if (destination === '') throw new Error('set CC_WINDOWS_WORKER_SSH (docs/architecture/machines.md)');
  const marker = `mp3m${randomBytes(5).toString('hex')}`;
  const dir = path.join(REPO_ROOT, 'test-results/multiplayer-3m', new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const record: Evidence & Record<string, unknown> = { marker, checks: [] };
  const apiPort = 47_700 + Math.floor(Math.random() * 200);
  const webPort = apiPort + 300;
  const web = `http://127.0.0.1:${String(webPort)}`;
  // The VM's user bus (a clean image lacks dbus-user-session): without it a Direct lease falls back to prlimit, under
  // which Node cannot even start at a role's 512 MiB (V8 fails to reserve its code range; Intake). Rolled back after.
  await ssh(
    'dpkg -s dbus-user-session >/dev/null 2>&1 || (sudo -n apt-get -qq update && sudo -n DEBIAN_FRONTEND=noninteractive apt-get -qq install -y dbus-user-session >/dev/null); ' +
      'sudo -n loginctl enable-linger "$(id -un)"; systemctl --user daemon-reload; systemctl --user start dbus.socket; test -S "$XDG_RUNTIME_DIR/bus" && echo bus-ok',
    600_000,
  );
  const stack = await startRunsStack({ port: apiPort, corsOrigins: [web] });
  let pc: PcWorker | null = null;
  let app: ReturnType<typeof startWebApp> extends Promise<infer T> ? T | null : never = null;
  let view: LiveView | null = null;
  try {
    pc = await startPcWorker(stack, destination, marker);
    const machines = (await stack.api('GET', '/v1/machines')).body as {
      machines: { name: string; os: string; id: string }[];
    };
    record['machines'] = machines.machines.map(({ id, name, os }) => ({ id, name, os }));
    check(
      record,
      'three-machines',
      machines.machines.some((m) => m.os === 'windows'),
      JSON.stringify(record['machines']),
    );
    app = await startWebApp(stack.stack.url, webPort);
    view = await openProject(web, stack.stack.project.name);

    // ── the run ───────────────────────────────────────────────────────────────────────────────────────────────
    const started = await stack.start(gameRun(stack, pc, marker, 5, 'multiplayer across three machines'));
    await showRuns(view);
    let during: { here: number; scratch: number; pc: number; containers: number } | null = null;
    const live = await recordLive(stack, started.id, view, path.join(dir, 'run'), async (run) => {
      if (during !== null || run.roles.some((role) => !['ready', 'exited'].includes(role.state)) || pc === null) return;
      // The probes' positive control: while the roles run, the same counts see them on all three machines.
      const seen = await stack.processes(marker);
      during = {
        ...seen,
        pc: await pcProcesses(stack, pc, marker).catch(() => -1),
        containers: runContainers(run.id).length,
      };
    });
    const run = live.run;
    record['run'] = {
      id: run.id,
      state: run.state,
      roles: run.roles,
      edges: run.edges,
      samples: live.samples,
      shots: live.shots.length,
    };
    check(
      record,
      'run-passed',
      run.state === 'passed',
      `state ${run.state}; ${run.roles.map((r) => `${r.name}@${r.machineName}=${r.state}${r.reason === null ? '' : ` (${r.reason})`}`).join(', ')}`,
    );
    const where = Object.fromEntries(run.roles.map((role) => [role.name, role.placement]));
    check(
      record,
      'placements',
      where['server'] === 'worker-direct' &&
        where['host-client'] === 'hub-sandbox' &&
        where['win-client'] === 'worker-direct',
      JSON.stringify(where),
    );
    const edges = run.edges.map(
      (edge) =>
        `${edge.consumer}->${edge.provider} ${edge.reachable ? (edge.via ?? '') : `unreachable: ${edge.why ?? ''}`}`,
    );
    check(
      record,
      'edges',
      run.edges.filter((edge) => edge.provider === 'server' && edge.reachable).length === 2,
      edges.join('; '),
    );
    const host = JSON.parse(await artifact(stack, run, 'host-client:received.json').catch(() => '{}')) as {
      got?: { from: string; n: number }[];
      addr?: string;
    };
    const win = JSON.parse(await artifact(stack, run, 'win-client:received.json').catch(() => '{}')) as {
      got?: { from: string; n: number }[];
      addr?: string;
    };
    const serverLog = await artifact(stack, run, 'server:server.log').catch(() => '');
    const fromWin = (host.got ?? []).filter((move) => move.from === 'win').length;
    const fromHost = (win.got ?? []).filter((move) => move.from === 'host').length;
    record['game'] = { host, win, serverLog };
    check(
      record,
      'messages-crossed',
      fromWin >= 5 && fromHost >= 5 && serverLog.includes('hello host') && serverLog.includes('hello win'),
      `host-client (via ${host.addr ?? '?'}) got ${String(fromWin)} moves from win; win-client (via ${win.addr ?? '?'}) got ${String(fromHost)} from host; server.log ${String(serverLog.split('\n').length)} lines`,
    );
    check(
      record,
      'watched-live',
      live.samples >= 4 && live.shots.length >= 3,
      `${String(live.samples)} event-log samples, ${String(live.shots.length)} screenshots in ${path.relative(REPO_ROOT, dir)}/run`,
    );
    const shown = await view.page.getByText('multiplayer across three machines', { exact: true }).count();
    check(record, 'view-shows-run', shown > 0, `the topology view names the run ${String(shown)} time(s) at its end`);
    const seenDuring = during as { here: number; scratch: number; pc: number; containers: number } | null;
    check(
      record,
      'probes-see-it-running',
      seenDuring !== null && seenDuring.scratch > 0 && seenDuring.pc > 0 && seenDuring.containers > 0,
      JSON.stringify(seenDuring),
    );
    const left = await leftovers(stack, run.id, marker);
    const pcLeft = await pcProcesses(stack, pc, marker);
    check(
      record,
      'teardown',
      !left.startsWith('LEFT') && pcLeft === 0,
      `${left}; scratch VM containers ${await scratchContainers()}; Windows PC node processes ${String(pcLeft)} (no container engine)`,
    );

    // ── the negative control: the PC's connection cut mid-run ─────────────────────────────────────────────────
    // The view reads its list again only while a run it knows is live, and treats it as fresh for 60 s (Intake): a
    // run started after that is seen once the list is stale and the tab mounts again (./multiplayer-3m-live.ts).
    const sinceEnd = Date.now() - Date.parse(run.endedAt ?? new Date().toISOString());
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, 65_000 - sinceEnd)));
    const second = await stack.start(gameRun(stack, pc, marker, 2_000, 'negative control: a client machine lost'));
    await refreshRuns(view, stack.stack.project.name);
    const cut: { at: number | null } = { at: null };
    const control = await recordLive(stack, second.id, view, path.join(dir, 'negative'), async (now) => {
      const playing = now.roles.every((role) => role.state === 'ready');
      if (
        cut.at === null &&
        playing &&
        now.events.some((event) => event.kind === 'started' && event.role === 'win-client')
      ) {
        await new Promise((resolve) => setTimeout(resolve, 4_000));
        pc?.cut();
        cut.at = Date.now();
      }
    });
    const negativeShown = await view.page.getByText('negative control: a client machine lost', { exact: true }).count();
    check(
      record,
      'negative-watched-live',
      negativeShown > 0 && control.samples >= 4,
      `${String(control.samples)} event-log samples, ${String(control.shots.length)} screenshots of the view showing this run`,
    );
    const lostRole = control.run.roles.find((role) => role.name === 'win-client');
    record['negative'] = { state: control.run.state, roles: control.run.roles, events: control.run.events.slice(-12) };
    check(
      record,
      'negative-role-failed',
      cut.at !== null &&
        control.run.state === 'failed' &&
        lostRole?.state === 'failed' &&
        (lostRole.reason ?? '').includes('lost its connection'),
      `state ${control.run.state}; win-client ${lostRole?.state ?? '?'} (${lostRole?.reason ?? ''}); ended ${String(cut.at === null ? '?' : Math.round((Date.parse(control.run.endedAt ?? '') - cut.at) / 1000))} s after the cut`,
    );
    const controlLeft = await leftovers(stack, control.run.id, marker).catch(
      (error: unknown) => `LEFT: ${String(error)}`,
    );
    if (cut.at !== null) pc.restore();
    for (
      let waited = 0;
      waited < 90_000 && !(machinesOf(stack.stack.server.built.services)?.isConnected(pc.machineId) ?? false);
      waited += 1_000
    )
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    // The server ended the lost role's lease while the PC was away; back, the PC hears it and stops the role.
    let pcControlLeft = -1;
    for (let tries = 0; tries < 20; tries += 1) {
      pcControlLeft = await pcProcesses(stack, pc, marker).catch(() => -1);
      if (pcControlLeft === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
    check(
      record,
      'negative-teardown',
      !controlLeft.startsWith('LEFT') && pcControlLeft === 0,
      `${controlLeft}; scratch VM containers ${await scratchContainers()}; Windows PC (reconnected) node processes ${String(pcControlLeft)}`,
    );
  } finally {
    await view?.browser.close().catch(() => undefined);
    if (app !== null) stopWebApp(app);
    const jobLog = (await pc?.stop().catch((error: unknown) => String(error))) ?? '';
    await stack.stop();
    record['studioPcJob'] = jobLog.split('\n').filter((line) => line.startsWith('cc90 job') || line.startsWith('rq:'));
    const here = execFileSync('bash', ['-c', `pgrep -f -a '[${marker.slice(0, 1)}]${marker.slice(1)}' | wc -l`], {
      encoding: 'utf8',
    }).trim();
    const scratch = (
      await ssh(`pgrep -f -a '[${marker.slice(0, 1)}]${marker.slice(1)}' | wc -l`).catch(() => '?')
    ).trim();
    const containers = execFileSync('docker', ['ps', '-aq', '--filter', 'label=cc.runner=code-stack-1'], {
      encoding: 'utf8',
    })
      .split('\n')
      .filter((line) => line !== '').length;
    record['after'] = {
      hostProcesses: here,
      hostContainers: containers,
      scratchProcesses: scratch,
      scratchContainers: await scratchContainers().catch(() => '?'),
    };
    process.stdout.write(
      `after everything stopped: ${JSON.stringify(record['after'])}; PC job: ${JSON.stringify(record['studioPcJob'])}\n`,
    );
    writeFileSync(path.join(dir, 'record.json'), `${JSON.stringify(record, null, 2)}\n`);
    process.stdout.write(`record: ${path.relative(REPO_ROOT, dir)}/record.json\n`);
  }
  const failed = record.checks.filter((entry) => !entry.ok);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

/** Ends the process once the record is written, whatever handle a failed step left open. */
function exitSoon(): void {
  setTimeout(() => process.exit(), 2_000).unref();
}

await main().catch((error: unknown) => {
  process.stderr.write(`multiplayer-3m: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
exitSoon();
