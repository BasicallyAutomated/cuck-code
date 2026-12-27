/**
 * verify-tool-promotion (A5.6): a tool an agent wrote in a session is promoted, after a person's review, to the
 * project's (and the organisation's) library as a new version, and a later session runs the promoted version in the
 * local sandbox (bubblewrap on this machine: a private empty /tmp, no network), never in the server's process. The
 * server's own registry (./session.ts), API (./module.ts) and library tools (./library-tools.ts). Checks, each printed
 * PASS/FAIL:
 *
 *  1. candidate   `write_tool` in a session makes the tool a candidate in the project's library, with its script's SHA-256
 *  2. review      promoting with the SHA-256 of another script is refused (409): the review covers what is stored
 *  3. versions    promoting it, changing the script and promoting again gives versions 1 and 2, each kept as reviewed
 *  4. session     a NEW session (a new runtime) is offered the newest version and running it executes in the sandbox
 *                 (a marker planted in this machine's /tmp is invisible to it, its own /tmp marker does not land
 *                 here, its pid is real) with version 2's script
 *  5. org         the organisation's library takes it too (its own version 1)
 *  6. hub         negative control: the same library tool over an in-process host on a hub folder refuses: nothing runs
 *  7. MUTANT      an always-yes sandbox test runs the promoted script in the hub's own process (marker here): check 4's
 *                 test catches it
 *  8. MUTANT      a review rule that accepts any SHA-256 promotes a script nobody read: check 2's test catches it
 *
 *   node server/features/tools/verify-tool-promotion.ts   (or scripts/verify/tool-promotion.ts)
 *
 * Needs bubblewrap (the default LOCAL_SANDBOX); with LOCAL_SANDBOX=off check 4 fails.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createRuntime,
  inProcessToolHost,
  type ModelEvent,
  type ModelRequest,
  type ToolHostPort,
} from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import { done, fakePorts, manualClock, memorySessionStore, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { LibraryTool, ToolLibrary } from '../../../src/api/contract/index.ts';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { startCodeStack } from '../code/real-stack.ts';
import { defaultHosting } from '../sessions/hosting.ts';
import { LIBRARY_RULES, promoteTool, scriptSha256 } from './library.ts';
import { libraryToolsFor } from './library-tools.ts';
import { isCodeSandboxHost, writtenToolsOf } from './session.ts';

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
const CEILING = { max: 'acceptEdits', reason: 'keys' } as const;

/**
 * v1 and v2 of the script: each touches /tmp/<mark> and answers what it saw of this machine (a marker planted at
 * /tmp/<mark>-host is `shared` if visible, `private` in the sandbox) with its pid, and which version it is.
 */
const script = (version: number): string =>
  [
    'input=$(cat)',
    'mark=$(printf %s "$input" | sed -E \'s/.*"mark":"([a-z0-9-]+)".*/\\1/\')',
    'touch "/tmp/$mark"',
    'if [ -e "/tmp/$mark-host" ]; then seen=shared; else seen=private; fi',
    `printf '{"host":"%s-%s","mark":"%s","v":${String(version)}}' "$seen" "$$" "$mark"`,
  ].join('\n');
const writeInput = (version: number) => ({
  name: 'where_promoted',
  description: 'Says whether it runs apart from this machine and leaves a marker file in /tmp named by `mark`.',
  language: 'sh',
  script: script(version),
  input_schema: { type: 'object', properties: { mark: { type: 'string' } }, required: ['mark'] },
});

function lastResults(requests: readonly ModelRequest[]): string {
  return JSON.stringify(
    requests
      .at(-1)
      ?.messages.flatMap((message) => message.content)
      .filter((part) => part.type === 'tool_result') ?? [],
  );
}
function ranOn(text: string, mark: string): { host: string; v: string } | null {
  const pattern = /\\?"host\\?":\\?"([^"\\]*)\\?",\\?"mark\\?":\\?"([^"\\]*)\\?",\\?"v\\?":(\d)/g;
  for (const match of text.matchAll(pattern)) if (match[2] === mark) return { host: match[1] ?? '', v: match[3] ?? '' };
  return null;
}

const stack = await startCodeStack({});
const hubFolder = mkdtempSync(join(tmpdir(), 'promotion-hub-'));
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
  const libraryPath = `/v1/code/projects/${projectId}/tool-library`;
  const written = writtenToolsOf(services);

  const hosting = defaultHosting(services);
  const handle = await hosting.toolHost(principal, projectId, randomUUID());
  const sandboxHost = inProcessToolHost(handle.host);
  /** A runtime as the server builds one per turn: written tools, and the library loaded before the first call. */
  const runtimeOver = (
    host: ToolHostPort,
    replies: Parameters<typeof scriptedModel>[0],
    sandboxTest = isCodeSandboxHost,
  ) => {
    const model = scriptedModel(replies);
    const library = libraryToolsFor(services, principal, sandboxTest);
    const runtime = createRuntime(fakePorts({ model, toolHost: host, sessions, newId: randomUUID }), CODE_PROFILE, {
      jsonSchemaOf: () => ({ type: 'object' }),
      extraToolSets: [written.toolset],
      sessionTools: (id) => [...written.sessionTools(id), ...library.sessionTools(id)],
      sections: async (session) => {
        await library.prime(session);
        return [];
      },
    });
    written.setReserved(runtime.catalogue.tools.map((tool) => tool.name));
    return { runtime, model };
  };
  try {
    // 1: write it in a session.
    const writer = runtimeOver(sandboxHost, [
      [call('w1', 'write_tool', writeInput(1)), done('tool_use')],
      say('written'),
    ]);
    const session = await writer.runtime.createSession({
      projectId,
      title: 'writer',
      mode: 'acceptEdits',
      ceiling: CEILING,
    });
    await writer.runtime.runTurn(session.id, 'write a tool', io, signal);
    const before = (await api('GET', libraryPath)).json as ToolLibrary;
    const candidate = before.candidates.find((c) => c.sessionId === session.id && c.name === 'where_promoted');
    check(
      'candidate: the written tool is listed for review with its SHA-256',
      candidate?.script === script(1) && candidate.scriptSha256 === scriptSha256(script(1)),
      `${String(before.candidates.length)} candidates`,
    );

    // 2: a review of another script.
    const promote = (sha: string, scope: 'project' | 'org' = 'project') =>
      api('POST', libraryPath, {
        sessionId: session.id,
        name: 'where_promoted',
        scope,
        scriptSha256: sha,
        reviewNote: 'Read the script; it only writes in /tmp and prints where it ran.',
      });
    const stale = await promote(scriptSha256('something else'));
    check(
      'review: a SHA-256 of another script is refused (409)',
      stale.status === 409,
      `status ${String(stale.status)}`,
    );

    // 3: version 1, then the script changes and version 2.
    const v1 = await promote(scriptSha256(script(1)));
    const rewrite = runtimeOver(sandboxHost, [
      [call('w2', 'write_tool', writeInput(2)), done('tool_use')],
      say('rewritten'),
    ]);
    await rewrite.runtime.runTurn(session.id, 'improve the tool', io, signal);
    const staleAfterChange = await promote(scriptSha256(script(1)));
    const v2 = await promote(scriptSha256(script(2)));
    const library = (await api('GET', libraryPath)).json as ToolLibrary;
    const versions = library.tools.filter((tool) => tool.name === 'where_promoted' && tool.scope === 'project');
    check(
      'versions: promoting twice gives versions 1 and 2, each with the script as reviewed; the old SHA-256 no longer promotes',
      v1.status === 200 &&
        v2.status === 200 &&
        staleAfterChange.status === 409 &&
        (v1.json as LibraryTool).version === 1 &&
        (v2.json as LibraryTool).version === 2 &&
        versions.length === 2 &&
        versions.find((tool) => tool.version === 1)?.script === script(1) &&
        versions.find((tool) => tool.version === 2)?.script === script(2),
      `v1 ${String(v1.status)}, v2 ${String(v2.status)}, stale ${String(staleAfterChange.status)}, ${String(versions.length)} versions`,
    );

    // 4: a new session runs the newest version in the sandbox.
    const mark4 = `cc-promoted-${randomUUID()}`;
    // This machine's /tmp holds a marker the sandbox must not see.
    const host4 = join('/tmp', `${mark4}-host`);
    writeFileSync(host4, 'this machine');
    const user4 = runtimeOver(sandboxHost, [
      (request) =>
        request.tools.some((tool) => tool.name === 'where_promoted' && tool.description.includes('version 2'))
          ? [call('r4', 'where_promoted', { mark: mark4 }), done('tool_use')]
          : say('the promoted tool was not offered'),
      say('done'),
    ]);
    const fresh = await user4.runtime.createSession({
      projectId,
      title: 'user',
      mode: 'acceptEdits',
      ceiling: CEILING,
    });
    await user4.runtime.runTurn(fresh.id, 'use the library tool', io, signal);
    const ran4 = ranOn(lastResults(user4.model.requests), mark4);
    const seen4 = /^private-(\d+)$/.exec(ran4?.host ?? '');
    rmSync(host4, { force: true });
    check(
      "session: a new session is offered version 2 and runs it in the sandbox (this machine's /tmp marker invisible, its own marker not here, a real pid)",
      ran4 !== null && ran4.v === '2' && seen4 !== null && Number(seen4[1]) > 0 && !existsSync(join('/tmp', mark4)),
      `ran ${JSON.stringify(ran4)}`,
    );

    // 5: the organisation's library.
    const org = library.canPromote.org ? await promote(scriptSha256(script(2)), 'org') : null;
    check(
      "org: the organisation's library takes it as its own version 1",
      org?.status === 200 && (org.json as LibraryTool).scope === 'org' && (org.json as LibraryTool).version === 1,
      `canPromote.org ${String(library.canPromote.org)}, status ${String(org?.status)}`,
    );

    // 8: MUTANT — a review rule that accepts any SHA-256.
    const careless = await withTenant(
      services.db,
      { userId: principal.userId, orgId: principal.org?.id ?? null },
      (db) =>
        promoteTool(
          {
            base: db,
            services,
            principal,
            projectId,
            written: () => written.written(),
            reserved: () => written.reserved(),
            rules: { ...LIBRARY_RULES, reviewProblem: () => null },
          },
          {
            sessionId: session.id,
            name: 'where_promoted',
            scope: 'project',
            scriptSha256: scriptSha256('nobody read this'),
            reviewNote: 'Did not read it at all.',
          },
        ),
    ).then(
      () => true,
      () => false,
    );
    check(
      "MUTANT caught: a review rule that accepts any SHA-256 promotes an unread script (check 2's test fails)",
      careless,
      '',
    );
  } finally {
    await handle.dispose();
  }

  // 6 + 7: the hub's own process.
  const hubHost = inProcessToolHost(await createNodeToolHost({ root: hubFolder, git: false, enforce: false }));
  const mark6 = `cc-promoted-${randomUUID()}`;
  const onHub = runtimeOver(hubHost, [[call('r6', 'where_promoted', { mark: mark6 }), done('tool_use')], say('done')]);
  const s6 = await onHub.runtime.createSession({ projectId, title: 'hub', mode: 'acceptEdits', ceiling: CEILING });
  await onHub.runtime.runTurn(s6.id, 'use it here', io, signal);
  check(
    'hub: negative control — on an in-process host the promoted tool refuses and nothing runs',
    lastResults(onHub.model.requests).includes('not a sandbox') && !existsSync(join('/tmp', mark6)),
    lastResults(onHub.model.requests).slice(0, 200),
  );
  const mark7 = `cc-promoted-${randomUUID()}`;
  const mutant = runtimeOver(
    hubHost,
    [[call('r7', 'where_promoted', { mark: mark7 }), done('tool_use')], say('done')],
    () => true,
  );
  const s7 = await mutant.runtime.createSession({ projectId, title: 'mutant', mode: 'acceptEdits', ceiling: CEILING });
  await mutant.runtime.runTurn(s7.id, 'use it here', io, signal);
  check(
    "MUTANT caught: an always-yes sandbox test runs the promoted script in the hub's process (marker here, check 4's test fails)",
    existsSync(join('/tmp', mark7)),
    lastResults(mutant.model.requests).slice(0, 200),
  );
  rmSync(join('/tmp', mark7), { force: true });
  // The mutant's copy of the script, written to this machine's /tmp by the run it should never have had.
  for (const file of readdirSync('/tmp'))
    if (file.startsWith('.cc-tool-where_promoted-')) rmSync(join('/tmp', file), { force: true });
} finally {
  rmSync(hubFolder, { recursive: true, force: true });
  await stack.stop();
}

const failed = results.filter((result) => !result.ok);
process.stdout.write(
  `\nverify-tool-promotion: ${String(results.length - failed.length)}/${String(results.length)} passed\n`,
);
process.exit(failed.length === 0 ? 0 : 1);
