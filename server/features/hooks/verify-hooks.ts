/**
 * verify-hooks (A5.2): a project's hooks run in the project's LOCAL sandbox (bubblewrap on this machine: only the
 * project folder writable, a private empty /tmp, no network), never in the server's own process, through the server's
 * own hook port (./port.ts) and API. The stack of ../code/real-stack.ts (the real server/main.ts, SQLite, one
 * person); the code profile's runtime over the code workspace's tool host; a scripted model. "Ran in the sandbox"
 * means: the hook's /tmp is not this machine's (a marker planted in this machine's /tmp is invisible to it, and what
 * it writes to /tmp never lands here), and its process id is real. What a hook leaves for the checks goes in the
 * project folder, the one place it can write. Checks, each printed PASS/FAIL:
 *
 *  1. events      SessionStart, PreToolUse, PostToolUse and Stop each fire, in the sandbox (each appends its event, what
 *                 it saw of this machine's /tmp and its pid to a file in the project folder); SessionStart's text and
 *                 PostToolUse's context reach the model; a Stop hook sends the model back once
 *  2. blocking    a PreToolUse hook that exits 2 refuses `write_file`: the step is refused with the hook's message, the
 *                 model is told it, and the file is not written
 *  3. not-here    every hook ran in the sandbox: this machine's planted /tmp marker was invisible to it, what it wrote
 *                 to /tmp is not in this machine's /tmp, its pid is positive; the runs are recorded (the Hooks panel)
 *  4. imported    a hook imported from Claude Code's settings is off and unreviewed and does not run; turning it on is
 *                 refused (409, and the table's own check refuses a direct UPDATE); a review naming a wrong SHA-256 is
 *                 refused; after a review with the right one it runs and refuses the call
 *  5. hub         negative control: a hook port whose sandbox is the hub (local mode's answer) runs nothing
 *  6. MUTANT      a port told the hub's own processes are a sandbox runs the hook HERE: check 3's test catches it
 *  7. MUTANT      a listing that ignores `enabled` runs the imported hook before its review: check 4's test catches it
 *
 *   node server/features/hooks/verify-hooks.ts   (or scripts/verify/hooks.ts)
 *
 * Needs bubblewrap (the default LOCAL_SANDBOX); with LOCAL_SANDBOX=off the hooks run directly and check 3 fails.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createRuntime,
  inProcessToolHost,
  type ModelEvent,
  type ModelRequest,
  type ToolHostPort,
} from '@cuckcode/agent-runtime';
import type { HookPort } from '@cuckcode/agent-runtime/hooks';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import { done, fakePorts, manualClock, memorySessionStore, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { sql } from 'kysely';
import type { CodeHook, CodeHookList } from '../../../src/api/contract/index.ts';
import { NodeFs, NodeProcesses } from '../../../packages/tool-host/src/node/index.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { startCodeStack } from '../code/real-stack.ts';
import { openForCode, workspacesOf } from '../code/workspace.ts';
import { defaultHosting } from '../sessions/hosting.ts';
import { hookPortFor } from './port.ts';
import { HOOK_RULES } from './service.ts';

const results: { readonly name: string; readonly ok: boolean; readonly detail: string }[] = [];
function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` — ${detail}`}\n`);
}

const call = (id: string, name: string, input: unknown): ModelEvent => ({ type: 'tool_use', id, name, input });
const say = (text: string): readonly ModelEvent[] => [{ type: 'text.delta', text }, done('end_turn')];
const io = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once' as const) };
const signal = new AbortController().signal;
const sessions = memorySessionStore(randomUUID, manualClock());

function runtimeOver(host: ToolHostPort, hooks: HookPort, replies: Parameters<typeof scriptedModel>[0]) {
  const model = scriptedModel(replies);
  const runtime = createRuntime(
    fakePorts({ model, toolHost: host, sessions, newId: randomUUID, hooks }),
    CODE_PROFILE,
    {
      jsonSchemaOf: () => ({ type: 'object' }),
    },
  );
  return { runtime, model };
}

const text = (requests: readonly ModelRequest[]): string => JSON.stringify(requests.map((request) => request.messages));

const stack = await startCodeStack({});
const hubFolder = mkdtempSync(join(tmpdir(), 'hooks-hub-'));
try {
  const services = stack.server.built.services;
  const token = stack.token;
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${stack.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, json: (await response.json().catch(() => null)) as unknown };
  };
  const principal = await stack.principal();
  const projectId = stack.project.id;
  const hooksPath = `/v1/code/projects/${projectId}/hooks`;
  // What a sandbox file holds, read in the sandbox itself (the same processes the hooks ran on).
  const project = await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
    openForCode(db, services, principal, projectId, 'work'),
  );
  const execution = await workspacesOf(services).execution(project);
  const inSandbox = async (command: string): Promise<string> => {
    let out = '';
    await execution.processes.run({
      command,
      cwd: '.',
      env: execution.baseEnv,
      signal,
      onOutput: (_stream, chunk) => {
        out += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
      },
    });
    return out;
  };
  const mark = `cc-hooks-${randomUUID()}`;
  // A marker on THIS machine's /tmp: a hook in the sandbox does not see it (its /tmp is private and empty).
  const hostMark = join('/tmp', `${mark}-host`);
  writeFileSync(hostMark, 'this machine');
  // Hooks leave their trail in the project folder (their cwd, the one place they can write), not in /tmp.
  const trail = `.${mark}`;
  const log = (event: string) =>
    `touch /tmp/${mark}-own; echo "${event} $(test -e ${hostMark} && echo sees-host-tmp || echo private-tmp) $$ $(test -e /tmp/${mark}-own && echo own-tmp)" >> ${trail}`;
  const create = async (event: string, matcher: string | null, command: string) => {
    const made = await api('POST', hooksPath, {
      event,
      matcher,
      command,
      timeoutMs: 20_000,
      required: false,
      enabled: true,
    });
    if (made.status !== 200) throw new Error(`could not create the ${event} hook: ${JSON.stringify(made.json)}`);
    return made.json as CodeHook;
  };
  const made = [
    await create('SessionStart', null, `${log('SessionStart')}; echo "Session context from the sandbox."`),
    await create('PreToolUse', 'read_file', log('PreToolUse')),
    await create(
      'PreToolUse',
      'write_file',
      `${log('PreToolUse')}; echo 'writes are frozen for this release' >&2; exit 2`,
    ),
    await create(
      'PostToolUse',
      'read_file',
      `${log('PostToolUse')}; echo '{"hookSpecificOutput":{"additionalContext":"the post hook read it"}}'`,
    ),
    await create(
      'Stop',
      null,
      `${log('Stop')}; if [ ! -f ${trail}-stop ]; then touch ${trail}-stop; echo 'run the checks first' >&2; exit 2; fi`,
    ),
  ];

  const hosting = defaultHosting(services);
  const handle = await hosting.toolHost(principal, projectId, randomUUID());
  const sandboxHost = inProcessToolHost(handle.host);
  try {
    // 1–3: one session's first turn.
    const first = runtimeOver(sandboxHost, hookPortFor(services, principal), [
      [
        call('r1', 'read_file', { path: 'README.md' }),
        call('w1', 'write_file', { path: 'frozen.txt', content: 'x' }),
        done('tool_use'),
      ],
      say('done'),
      say('checked'),
    ]);
    const session = await first.runtime.createSession({
      projectId,
      title: 'hooks',
      mode: 'acceptEdits',
      ceiling: { max: 'acceptEdits', reason: 'keys' },
    });
    const turn = await first.runtime.runTurn(session.id, 'read and write', io, signal);
    const events = (await inSandbox(`cat ${trail} 2>/dev/null`))
      .trim()
      .split('\n')
      .filter((line) => line !== '');
    const fired = new Set(events.map((line) => line.split(' ')[0]));
    const all = text(first.model.requests);
    check(
      'events: SessionStart, PreToolUse, PostToolUse and Stop fire; their context reaches the model; Stop sends it back once',
      ['SessionStart', 'PreToolUse', 'PostToolUse', 'Stop'].every((event) => fired.has(event)) &&
        all.includes('Session context from the sandbox.') &&
        all.includes('the post hook read it') &&
        all.includes('run the checks first') &&
        first.model.requests.length === 3 &&
        turn.status === 'done',
      `fired ${JSON.stringify(events)}, ${String(first.model.requests.length)} model calls, turn ${turn.status}`,
    );
    const write = turn.steps.find((step) => step.kind === 'tool' && step.call.name === 'write_file');
    const written = (await inSandbox('test -f frozen.txt && echo yes || echo no')).trim();
    check(
      'blocking: the PreToolUse hook refuses write_file with its message, the model is told, the file is not written',
      write?.kind === 'tool' &&
        write.decision === 'refused' &&
        !write.outcome.ok &&
        write.outcome.message.includes('writes are frozen for this release') &&
        all.includes('writes are frozen for this release') &&
        written === 'no',
      `step ${JSON.stringify(write?.kind === 'tool' ? write.outcome : null)}, file ${written}`,
    );
    const listed = (await api('GET', hooksPath)).json as CodeHookList;
    const sightings = new Set(events.map((line) => line.split(' ')[1]));
    const pids = events.map((line) => Number(line.split(' ')[2]));
    const wroteOwnTmp = events.every((line) => line.split(' ')[3] === 'own-tmp');
    check(
      "not-here: every hook ran in the sandbox (this machine's /tmp marker invisible, its own /tmp writes not landing here, a real pid); runs recorded",
      events.length > 0 &&
        sightings.size === 1 &&
        sightings.has('private-tmp') &&
        wroteOwnTmp &&
        pids.every((pid) => Number.isInteger(pid) && pid > 0) &&
        !existsSync(join('/tmp', `${mark}-own`)) &&
        listed.runs.length >= 6,
      `hooks saw ${JSON.stringify([...sightings])}, pids ${JSON.stringify(pids)}, own /tmp here ${String(existsSync(join('/tmp', `${mark}-own`)))}, ${String(listed.runs.length)} runs recorded`,
    );
    for (const hook of made) await api('DELETE', `${hooksPath}/${hook.id}`);

    // 4: an imported hook.
    const mark2 = `.cc-hooks-imported-${randomUUID()}`;
    const settings = {
      hooks: {
        PreToolUse: [
          {
            matcher: 'read_file',
            hooks: [
              {
                type: 'command',
                command: `echo ran >> ${mark2}; echo 'the imported hook says no' >&2; exit 2`,
                timeout: 20,
              },
            ],
          },
        ],
      },
    };
    const imported = await api('POST', `${hooksPath}/import`, {
      settingsJson: JSON.stringify(settings),
      source: '.claude/settings.json',
    });
    const hook = (imported.json as CodeHookList).hooks.find((candidate) => candidate.source === 'import');
    const readTurn = async (port: HookPort) => {
      const run = runtimeOver(sandboxHost, port, [
        [call('r2', 'read_file', { path: 'README.md' }), done('tool_use')],
        say('done'),
      ]);
      const s = await run.runtime.createSession({
        projectId,
        title: 'imported',
        mode: 'acceptEdits',
        ceiling: { max: 'acceptEdits', reason: 'keys' },
      });
      const result = await run.runtime.runTurn(s.id, 'read it', io, signal);
      const step = result.steps.find((candidate) => candidate.kind === 'tool');
      return step?.kind === 'tool' ? step : null;
    };
    const ranInSandbox = async (marker: string) =>
      (await inSandbox(`test -f ${marker} && echo yes || echo no`)).trim() === 'yes';
    const beforeReview = await readTurn(hookPortFor(services, principal));
    const quietBefore = beforeReview?.decision !== 'refused' && !(await ranInSandbox(mark2));
    const switchOn = hook === undefined ? null : await api('PATCH', `${hooksPath}/${hook.id}`, { enabled: true });
    const table = { refused: false };
    if (hook !== undefined)
      await sql`update code_hooks set enabled = true where id = ${hook.id}`.execute(services.db).catch(() => {
        table.refused = true;
      });
    const wrongSha =
      hook === undefined
        ? null
        : await api('POST', `${hooksPath}/${hook.id}/review`, { commandSha256: '0'.repeat(64), enable: true });
    const reviewed =
      hook === undefined
        ? null
        : await api('POST', `${hooksPath}/${hook.id}/review`, { commandSha256: hook.commandSha256, enable: true });
    const afterReview = await readTurn(hookPortFor(services, principal));
    check(
      'imported: off and unreviewed, does not run; turning it on is refused (409 and the table check); a wrong SHA-256 is refused; reviewed, it runs and refuses',
      hook !== undefined &&
        !hook.enabled &&
        hook.reviewedAt === null &&
        quietBefore &&
        switchOn?.status === 409 &&
        table.refused &&
        wrongSha?.status === 409 &&
        reviewed?.status === 200 &&
        afterReview?.decision === 'refused' &&
        !afterReview.outcome.ok &&
        afterReview.outcome.message.includes('the imported hook says no') &&
        (await ranInSandbox(mark2)),
      `import ${String(imported.status)}, before ${String(beforeReview?.decision)}, on ${String(switchOn?.status)}, table ${String(table.refused)}, wrong ${String(wrongSha?.status)}, review ${String(reviewed?.status)}, after ${String(afterReview?.decision)}`,
    );

    // 7: MUTANT — a listing that ignores `enabled`, over a second imported hook.
    const mark7 = `.cc-hooks-mutant-${randomUUID()}`;
    await api('DELETE', `${hooksPath}/${hook?.id ?? ''}`);
    const settings7 = {
      hooks: {
        PreToolUse: [{ matcher: 'read_file', hooks: [{ type: 'command', command: `echo ran >> ${mark7}; exit 2` }] }],
      },
    };
    await api('POST', `${hooksPath}/import`, { settingsJson: JSON.stringify(settings7), source: 'mutant' });
    const ignoresEnabled = hookPortFor(services, principal, {
      rules: {
        ...HOOK_RULES,
        enabled: (db, id, event) =>
          db.selectFrom('code_hooks').selectAll().where('project_id', '=', id).where('event', '=', event).execute(),
      },
    });
    const mutantRead = await readTurn(ignoresEnabled);
    const caught7 = !(mutantRead?.decision !== 'refused' && !(await ranInSandbox(mark7)));
    check(
      "MUTANT caught: a listing that ignores `enabled` runs the imported hook before its review (check 4's 'does not run' fails)",
      caught7,
      `step ${String(mutantRead?.decision)}, ran ${String(await ranInSandbox(mark7))}`,
    );
    // 5 + 6: where the runner is told the hooks run.
    const mark5 = `cc-hooks-hub-${randomUUID()}`;
    await api('POST', hooksPath, {
      event: 'PreToolUse',
      matcher: 'read_file',
      command: `touch /tmp/${mark5}; uname -n`,
      timeoutMs: 20_000,
      required: false,
      enabled: true,
    });
    const hubProcesses = new NodeProcesses(await NodeFs.create(hubFolder));
    const hubEnv = { PATH: process.env['PATH'] ?? '/usr/bin:/bin' };
    const onHub = runtimeOver(
      sandboxHost,
      hookPortFor(services, principal, {
        sandbox: () => Promise.resolve({ where: 'hub', processes: hubProcesses, env: hubEnv }),
      }),
      [[call('r5', 'read_file', { path: 'README.md' }), done('tool_use')], say('done')],
    );
    const s5 = await onHub.runtime.createSession({
      projectId,
      title: 'hub',
      mode: 'acceptEdits',
      ceiling: { max: 'acceptEdits', reason: 'keys' },
    });
    await onHub.runtime.runTurn(s5.id, 'read', io, signal).catch(() => null);
    check(
      'hub: negative control — a sandbox that says it is the hub runs no hook here',
      !existsSync(join('/tmp', mark5)),
      '',
    );
    const mutant = runtimeOver(
      sandboxHost,
      hookPortFor(services, principal, {
        sandbox: () => Promise.resolve({ where: 'sandbox', processes: hubProcesses, env: hubEnv }),
      }),
      [[call('r6', 'read_file', { path: 'README.md' }), done('tool_use')], say('done')],
    );
    const s6 = await mutant.runtime.createSession({
      projectId,
      title: 'mutant',
      mode: 'acceptEdits',
      ceiling: { max: 'acceptEdits', reason: 'keys' },
    });
    await mutant.runtime.runTurn(s6.id, 'read', io, signal).catch(() => null);
    check(
      "MUTANT caught: the hub's own processes called a sandbox run the hook HERE (check 3's marker test fails)",
      existsSync(join('/tmp', mark5)),
      `marker here: ${String(existsSync(join('/tmp', mark5)))}`,
    );
    rmSync(join('/tmp', mark5), { force: true });
    rmSync(hostMark, { force: true });
    await inSandbox(`rm -f ${trail} ${trail}-stop ${mark2} ${mark7}`);
  } finally {
    await handle.dispose();
  }
} finally {
  rmSync(hubFolder, { recursive: true, force: true });
  await stack.stop();
}

const failed = results.filter((result) => !result.ok);
process.stdout.write(`\nverify-hooks: ${String(results.length - failed.length)}/${String(results.length)} passed\n`);
process.exit(failed.length === 0 ? 0 : 1);
