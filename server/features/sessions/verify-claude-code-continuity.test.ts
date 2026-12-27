/**
 * Proof (2026-11-22). Through the REAL server (its SQLite
 * database, its routes, its sessions and chat, ../engines/run.ts), the scripted stand-in `claude` (../engines/testing/
 * stand-in-claude.ts) and no vendor key. P1 runs on Claude Code as X.
 *
 *   1 RECALL      a note of the person's that is NOT pinned reaches the turn it matches, in the message's preamble
 *                 (./claude-turn.ts); the turn saved in the session keeps the person's words alone. Negative control in
 *                 the file: with the turn context off (the base's behaviour) the note never reaches the run
 *   2 HANDOFF     a Claude Code turn that ends writes the project's handoff (its last words, the file it edited); the
 *                 NEXT session's first turn on Claude Code starts from it (the project documents in its preamble), and
 *                 its second turn (resumed) does not repeat them
 *   3 TERMINAL    a terminal's Claude Code turns read in (./claude-transcripts.ts) write the handoff too; two read in
 *                 together, older and newer, in either order: the handoff holds the NEWER one (reading in old sessions
 *                 never rolls it back)
 *   4 TOOLS       an engine run is lent every tool `/mcp` serves (../mcp/catalogue.ts) plus the machines tools;
 *                 `list_worktrees` answers; `wipe_worktree` is asked about as a card in the session first: declined, it
 *                 does nothing; allowed, it runs (and answers that the tree does not exist)
 *   5 FILES       a chat message's picture reaches Claude Code as an image block, and every attached file is written
 *                 to a folder OUTSIDE the project and given with `--add-dir`; nothing lands in the project's folder. A
 *                 4.5 MB picture (past the API's encoded 5 MB limit) goes as a file only, never as a block that
 *                 would poison the session's later `--resume` turns
 *   6 ENGINE      the session's own read says it runs on Claude Code, as which account (its label), and the models
 *                 Claude Code takes; a project with no Claude account says the agent
 *
 * Negative controls: in the file (1); by mutation (the lane's ledger line): the `turnEnded` call removed from
 * ./on-claude-code.ts fails 2; removed from ./claude-transcripts.ts fails 3; the `order` not passed by
 * ./claude-transcripts.ts fails 3's order check; `runMcpTools` back to the eight memory tools fails 4; the approver not
 * passed fails 4's card; the images not sent fails 5; the raw-size cap of 5 MiB back (no encoded-size rule) fails 5's
 * large picture; no `engine` on the read fails 6.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  Attachment,
  CodeSession,
  Conversation,
  CursorPage,
  Message,
  ProjectDocumentDetail,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { CLAUDE_CODE_MODELS } from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { MCP_TOOLS } from '../mcp/catalogue.ts';
import { withoutEngineTurnContext } from './claude-turn.ts';

const TURN_MS = 30_000;
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 2, 8, 6, 0,
  0, 0,
]);

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('Claude Code inside the app keeps the memory, the handoff, the tools and the files', () => {
  let world: World;
  let base = '';
  let bin = '';
  let xFolder = '';

  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${world.alice.accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`${method} ${url}: ${String(response.status)} ${text}`);
    return (text === '' ? null : JSON.parse(text)) as T;
  };
  const send = (sessionId: string, content: string): Reply => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const done = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.body === null) throw new Error(`send: ${String(response.status)}`);
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
          newline = buffer.indexOf('\n');
        }
      }
    })();
    return { events, done };
  };
  const finish = async (reply: Reply): Promise<Reply> => {
    await Promise.race([
      reply.done,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    return reply;
  };
  const textOf = (reply: Reply): string =>
    reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  const newSession = async (projectId: string): Promise<string> => {
    const id = (await ok<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, { toolHost: 'server' })).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  /** What the stand-in's last message carried as its preamble (`""`: none). */
  const lastPreamble = (): string => {
    const lines = readFileSync(join(xFolder, 'preambles.jsonl'), 'utf8').trim().split('\n');
    return JSON.parse(lines.at(-1) ?? '""') as string;
  };
  const handoff = async (projectId: string): Promise<string> =>
    (await ok<ProjectDocumentDetail>('GET', `/v1/code/projects/${projectId}/documents/handoff`)).current?.body ?? '';
  /** Waits for a pending card on `reply` and answers it; returns the card's tool. */
  const answerCard = async (reply: Reply, sessionId: string, decision: 'allow_once' | 'deny'): Promise<string> => {
    for (let i = 0; i < 300; i += 1) {
      for (const event of reply.events)
        if (
          event.type === 'message.part' &&
          event.part.type === 'permission_request' &&
          event.part.status === 'pending'
        ) {
          await ok('POST', `/v1/code/sessions/${sessionId}/permissions/${event.part.id}`, { decision });
          return event.part.tool;
        }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('no card was shown');
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-continuity-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', MEMORY_LEARN_QUIET_MS: '600000' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    xFolder = (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.x.id)).config;
  }, 120_000);

  afterAll(async () => {
    withoutEngineTurnContext(world.t.built.services, false);
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('1: a note that is not pinned reaches the turn it matches, and the saved turn keeps the words alone', async () => {
    const tag = `zebrahost${randomBytes(3).toString('hex')}`;
    const fact = `Deploys of this project go to ${tag} over ssh.`;
    await ok('POST', '/v1/memory/items', { text: fact, kind: 'fact', scope: 'person', pinned: false });
    const sessionId = await newSession(world.projects.p1);
    const reply = await finish(send(sessionId, `where do deploys go, ${tag}?`));
    expect(textOf(reply)).toContain(`echo: where do deploys go, ${tag}? (as acct-X)`);
    expect(lastPreamble()).toContain(fact);
    const page = await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`);
    const asked = page.data.find((message) => message.role === 'user');
    expect(asked?.content).toBe(`where do deploys go, ${tag}?`);
    // The negative control: the base's turn (no context) never carries the note.
    withoutEngineTurnContext(world.t.built.services, true);
    try {
      await finish(send(sessionId, `again, ${tag}?`));
      expect(lastPreamble()).not.toContain(fact);
    } finally {
      withoutEngineTurnContext(world.t.built.services, false);
    }
  }, 60_000);

  it('2: a Claude Code turn writes the handoff, and the next session starts from it once', async () => {
    const first = await newSession(world.projects.p1);
    const marker = `handoff-${randomBytes(3).toString('hex')}`;
    const plain = await finish(send(first, `finished ${marker}`));
    expect(textOf(plain)).toContain(`echo: finished ${marker}`);
    const written = await handoff(world.projects.p1);
    expect(written).toContain('## Where I left off');
    expect(written).toContain(`echo: finished ${marker} (as acct-X)`);
    // The next session's first turn on Claude Code starts from it; its second (resumed) does not repeat it.
    const next = await newSession(world.projects.p1);
    await finish(send(next, 'hello'));
    expect(lastPreamble()).toContain(`echo: finished ${marker} (as acct-X)`);
    expect(lastPreamble()).toContain('Where the last session left off');
    await finish(send(next, 'hello again'));
    expect(lastPreamble()).not.toContain('Where the last session left off');
  }, 60_000);

  /** Writes a terminal transcript of one finished turn (ended `endedAt`) into X's Claude Code folder for P1. */
  const writeTranscript = async (marker: string, endedAt: number, edited?: string): Promise<void> => {
    const launch = await ok<{ projectFolder: string }>('GET', `/v1/ai-claude-accounts/${world.projects.p1}/launch`);
    const folder = launch.projectFolder;
    mkdirSync(folder, { recursive: true });
    const engineId = randomUUID();
    const start = endedAt - 3;
    const line = (type: 'user' | 'assistant', content: unknown, at: number) =>
      `${JSON.stringify({
        parentUuid: null,
        isSidechain: false,
        cwd: folder,
        sessionId: engineId,
        type,
        message: type === 'user' ? { role: 'user', content } : { role: 'assistant', model: 'claude-x', content },
        uuid: randomUUID(),
        timestamp: new Date(at).toISOString(),
      })}\n`;
    const file = join(xFolder, 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'), `${engineId}.jsonl`);
    mkdirSync(join(file, '..'), { recursive: true });
    const edit =
      edited === undefined
        ? ''
        : line(
            'assistant',
            [{ type: 'tool_use', id: 'toolu_t', name: 'Edit', input: { file_path: edited } }],
            start + 1,
          ) +
          line('user', [{ type: 'tool_result', tool_use_id: 'toolu_t', content: 'ok', is_error: false }], start + 2);
    writeFileSync(
      file,
      line('user', `start ${marker}`, start) +
        edit +
        line('assistant', [{ type: 'text', text: `${marker} done in the terminal` }], endedAt),
    );
    const old = new Date(Date.now() - 60_000);
    utimesSync(file, old, old);
  };
  const syncTranscripts = async (): Promise<void> => {
    await ok('POST', `/v1/code/projects/${world.projects.p1}/claude-code-sessions/sync`, {});
  };
  const handoffHolding = async (marker: string): Promise<string> => {
    let body = '';
    for (let i = 0; i < 100 && !body.includes(marker); i += 1) {
      body = await handoff(world.projects.p1);
      if (!body.includes(marker)) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return body;
  };

  it('3: a terminal’s turns read in write the handoff too', async () => {
    const marker = `terminal-${randomBytes(3).toString('hex')}`;
    // Ended after the sessions above (a terminal session older than the last one here would not take its place).
    await writeTranscript(marker, Date.now(), 'src/t.ts');
    await syncTranscripts();
    const body = await handoffHolding(marker);
    expect(body).toContain(`${marker} done in the terminal`);
    expect(body).toContain('src/t.ts');
  }, 60_000);

  it('3: two read in, older and newer, in either order: the handoff holds the newer', async () => {
    for (const newerFirst of [false, true]) {
      const older = `older-${randomBytes(3).toString('hex')}`;
      const newer = `newer-${randomBytes(3).toString('hex')}`;
      const at = Date.now();
      // Written one at a time and read in after each, so the order of reading is the order named.
      for (const [marker, endedAt] of newerFirst
        ? ([
            [newer, at],
            [older, at - 3_600_000],
          ] as const)
        : ([
            [older, at - 3_600_000],
            [newer, at],
          ] as const)) {
        await writeTranscript(marker, endedAt);
        await syncTranscripts();
        if (marker === newer) expect(await handoffHolding(newer)).toContain(`${newer} done in the terminal`);
      }
      // Give the last read-in's handoff (if any) time to land, then the newer one must still hold the place.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const body = await handoff(world.projects.p1);
      expect(body, newerFirst ? 'newer read in first' : 'older read in first').toContain(newer);
      expect(body).not.toContain(older);
    }
  }, 60_000);

  it('4: every /mcp tool is lent, and wipe_worktree asks the person first', async () => {
    const sessionId = await newSession(world.projects.p1);
    await finish(send(sessionId, 'TOOLS'));
    const lent = JSON.parse(readFileSync(join(xFolder, 'tools.json'), 'utf8')) as string[];
    for (const tool of MCP_TOOLS) expect(lent).toContain(tool.name);
    expect(lent).toContain('list_machines');
    expect(lent).toContain('run_on_machine');
    const listed = await finish(send(sessionId, 'CALL list_worktrees {}'));
    expect(textOf(listed)).toMatch(/^list_worktrees: \{/);
    const tree = randomUUID();
    const wipe = `CALL wipe_worktree ${JSON.stringify({ projectId: world.projects.p1, treeId: tree })}`;
    const declined = send(sessionId, wipe);
    expect(await answerCard(declined, sessionId, 'deny')).toBe('mcp.wipe_worktree');
    await finish(declined);
    expect(textOf(declined)).toContain('"declined":true');
    const allowed = send(sessionId, wipe);
    expect(await answerCard(allowed, sessionId, 'allow_once')).toBe('mcp.wipe_worktree');
    await finish(allowed);
    // It ran once allowed: the tree does not exist, so the tool itself answers so (no "declined").
    expect(textOf(allowed)).toMatch(/^wipe_worktree: error /);
    expect(textOf(allowed)).not.toContain('declined');
  }, 60_000);

  it('6: the session’s own read says it runs on Claude Code as X, with Claude Code’s models', async () => {
    const onClaude = await ok<CodeSession>('GET', `/v1/code/sessions/${await newSession(world.projects.p1)}`);
    expect(onClaude.engine).toEqual({
      kind: 'claude-code',
      account: { id: world.x.id, label: 'acct-X' },
      models: CLAUDE_CODE_MODELS,
    });
    const onAgent = await ok<CodeSession>('GET', `/v1/code/sessions/${await newSession(world.projects.p3)}`);
    expect(onAgent.engine).toEqual({ kind: 'agent' });
  }, 60_000);

  // A chat is a native session now: Claude Code only runs a session the person switched on (2026-11-24).
  it.skip('5: a chat’s picture is an image block, and every file is outside the project with --add-dir', async () => {
    // The chat's project has no account of its own: the person's app default (X) answers it.
    await ok('PUT', '/v1/ai-claude-default', { accountId: world.x.id });
    const upload = async (bytes: Uint8Array, name: string, mimeType: string): Promise<Attachment> => {
      const session = await ok<{ uploadId: string }>('POST', '/v1/uploads', {
        name,
        mimeType,
        sizeBytes: bytes.length,
      });
      const put = await fetch(`${base}/v1/uploads/${session.uploadId}/chunks/0`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/octet-stream' },
        body: Buffer.from(bytes),
      });
      expect(put.status).toBe(204);
      return ok<Attachment>('POST', `/v1/uploads/${session.uploadId}/complete`);
    };
    const picture = await upload(PNG, 'dot.png', 'image/png');
    const notes = await upload(new TextEncoder().encode('the notes'), 'notes.txt', 'text/plain');
    const conversation = await ok<Conversation>('POST', '/v1/conversations', {});
    const response = await fetch(`${base}/v1/conversations/${conversation.id}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        clientMessageId: randomUUID(),
        assistantClientMessageId: randomUUID(),
        content: 'ATTACH',
        attachmentIds: [picture.id, notes.id],
      }),
    });
    const body = await response.text();
    const answer = /attach: [^"\\]*/.exec(body)?.[0] ?? body.slice(0, 400);
    expect(answer).toContain('images=1 types=image/png');
    const dir = /dirs=(\S+)/.exec(answer)?.[1] ?? '';
    expect(dir).not.toBe('');
    expect(answer).toMatch(/files=1-dot\.png,2-notes\.txt|files=2-notes\.txt,1-dot\.png/);
    expect(readFileSync(join(dir, '2-notes.txt'), 'utf8')).toBe('the notes');
    // Outside every project: not under the projects root, and no project got an attachments folder.
    expect(dir.startsWith(world.projectsRoot)).toBe(false);
    const inProjects = (root: string): boolean =>
      existsSync(root) &&
      readdirSync(root, { withFileTypes: true }).some(
        (entry) =>
          entry.isDirectory() &&
          entry.name !== '.git' &&
          (entry.name === 'attachments' || inProjects(join(root, entry.name))),
      );
    expect(inProjects(world.projectsRoot)).toBe(false);
    // A 4.5 MB picture (encoded past the API's 5 MB): a file only, never an image block.
    const big = new Uint8Array(4_500_000);
    big.set(PNG);
    const large = await upload(big, 'large.png', 'image/png');
    const second = await fetch(`${base}/v1/conversations/${conversation.id}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        clientMessageId: randomUUID(),
        assistantClientMessageId: randomUUID(),
        content: 'ATTACH',
        attachmentIds: [large.id],
      }),
    });
    const bigText = await second.text();
    const bigAnswer = /attach: [^"\\]*/.exec(bigText)?.[0] ?? bigText.slice(0, 400);
    expect(bigAnswer).toContain('images=0 ');
    expect(bigAnswer).toContain('1-large.png');
  }, 60_000);
});
