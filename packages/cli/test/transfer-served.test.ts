/**
 * `{command} transfer --to https://<served page>` (packages/cli/src/transfer/served.ts) against the REAL LAN gateway
 * (server/core/lan/gateway.ts) on the loopback, with a freshly generated certificate and a password, in front of a
 * fake engine that records what reaches it:
 *
 *  - one command: the certificate's fingerprint shown and asked about the first time, remembered per server; the
 *    password asked (never echoed, stored or printed), the session cookie used for every request; the folder imported
 *    from its LAST COMMIT with no AI analysis, then the bundle, then the continuing session;
 *  - for scripts: `--pin` and `--password-stdin` with `--yes`; with neither pin nor terminal, nothing is sent;
 *  - a changed certificate and a wrong `--pin` are refused before the password is asked or anything is sent;
 *  - a wrong password sends nothing;
 *  - the source zip is HEAD: no uncommitted change, no untracked file, no symlink.
 *
 * The gateway never asks a loopback peer for its password, so `isLoopbackPeer` is answered "no" here: this terminal
 * stands in for a computer on the network. The first case's raw request without the cookie is the control that the
 * gate is really on.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { createGateway, type Gateway } from '../../../server/core/lan/gateway.ts';
import { hashPassword } from '../../../server/core/lan/password.ts';
import { makeGatewayCertificate } from '../../../server/features/machines/certificate.ts';
import { DEFAULT_ZIP_LIMITS, extractZip } from '../../../server/features/imports/zip.ts';
import { SAMPLE_CLAUDE_TRANSFER } from '../../../src/mocks/claude-transfer.mock.ts';
import { SAMPLE_IMPORT_JOB } from '../../../src/mocks/imports.mock.ts';
import { fakeClaudeTree, fakeRepoFiles, writeFiles } from '../../../tests/unit/claude-transfer/fixture.ts';
import { envName } from '../src/brand.ts';
import { EXIT } from '../src/exit.ts';
import { cliPaths } from '../src/paths.ts';
import { pinFileOf, showFingerprint } from '../src/transfer/served.ts';
import { transferMain, type TransferIo, type TransferSeams } from '../src/transfer/index.ts';
import { zipFolder } from '../src/transfer/project.ts';
import { normalizePin, pinnedFetch } from '../src/worker/pin.ts';

vi.mock('../../../server/core/lan/network.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/core/lan/network.ts')>()),
  // This terminal stands in for a computer on the network: the page asks it for the password.
  isLoopbackPeer: () => false,
}));

const run = promisify(execFile);
const TOKEN = 'e'.repeat(64);
const PASSWORD = 'correct horse battery';
const COMMITTED = '# Acme Widgets\n\nUse pnpm. Run `pnpm test` before you commit.\n';

interface EngineCall {
  readonly method: string;
  readonly path: string;
  readonly authorization: string | null;
  readonly cookie: string | null;
  readonly body: Buffer;
}

const bodyOf = (req: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
  });

/** The engine behind the page: answers the transfer's endpoints (valid shapes) and records every request. */
function fakeEngine() {
  const calls: EngineCall[] = [];
  const uploads = new Map<string, Buffer[]>();
  const finished: Buffer[] = [];
  let next = 0;
  const now = new Date().toISOString();
  const server = createServer((req, res) => {
    void bodyOf(req).then((body) => {
      const url = req.url ?? '/';
      calls.push({
        method: req.method ?? '',
        path: url,
        authorization: req.headers.authorization ?? null,
        cookie: req.headers.cookie ?? null,
        body,
      });
      const json = (status: number, value: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(value));
      };
      let match: RegExpExecArray | null;
      if (req.method === 'POST' && url === '/v1/uploads') {
        next += 1;
        uploads.set(`u${String(next)}`, []);
        json(200, { uploadId: `u${String(next)}`, chunkSizeBytes: 64 * 1024 });
      } else if (req.method === 'PUT' && (match = /^\/v1\/uploads\/(\w+)\/chunks\/\d+$/.exec(url)) !== null) {
        uploads.get(match[1] ?? '')?.push(body);
        res.writeHead(204).end();
      } else if (req.method === 'POST' && (match = /^\/v1\/uploads\/(\w+)\/complete$/.exec(url)) !== null) {
        const bytes = Buffer.concat(uploads.get(match[1] ?? '') ?? []);
        finished.push(bytes);
        json(200, {
          id: `att-${match[1] ?? ''}`,
          name: 'upload.zip',
          mimeType: 'application/zip',
          sizeBytes: bytes.length,
          url: null,
          createdAt: now,
        });
      } else if (req.method === 'POST' && url === '/v1/code/imports') {
        const item = SAMPLE_IMPORT_JOB.items[0];
        json(200, { ...SAMPLE_IMPORT_JOB, status: 'done', items: [{ ...item, projectId: 'p-new', phase: 'done' }] });
      } else if (req.method === 'POST' && url === '/v1/code/projects/p-new/claude-transfers') {
        json(200, { ...SAMPLE_CLAUDE_TRANSFER, id: 't1', projectId: 'p-new', status: 'queued' });
      } else if (req.method === 'GET' && url === '/v1/code/projects/p-new/claude-transfers/t1') {
        json(200, { ...SAMPLE_CLAUDE_TRANSFER, id: 't1', projectId: 'p-new', status: 'done' });
      } else if (req.method === 'POST' && url === '/v1/code/projects/p-new/claude-transfers/t1/continue') {
        json(200, { sessionId: 's9', draftMessage: 'Continue where Claude Code stopped.', sections: [] });
      } else json(404, { code: 'not_found', message: 'no such route' });
    });
  });
  return { server, calls, finished };
}

const listen = (server: Server): Promise<number> =>
  new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
    });
  });

const certificate = makeGatewayCertificate('served-page-test', new Date());
const otherCertificate = makeGatewayCertificate('someone-else', new Date());
const fingerprint = normalizePin(certificate.fingerprint) ?? '';
const otherFingerprint = normalizePin(otherCertificate.fingerprint) ?? '';

let engine: ReturnType<typeof fakeEngine>;
let gateway: Gateway;
let pageUrl = '';

beforeAll(async () => {
  engine = fakeEngine();
  const enginePort = await listen(engine.server);
  const hash = await hashPassword(PASSWORD);
  gateway = createGateway({
    engineUrl: `http://127.0.0.1:${String(enginePort)}`,
    engineToken: TOKEN,
    passwordHash: () => hash,
    appName: 'App',
    tls: { ...certificate, source: 'app' },
  });
  pageUrl = `https://127.0.0.1:${String(await gateway.listen('127.0.0.1', 0))}`;
});

afterAll(async () => {
  await gateway.close();
  await new Promise<void>((resolve) =>
    engine.server.close(() => {
      resolve();
    }),
  );
});

const temps: string[] = [];
afterEach(async () => {
  engine.calls.length = 0;
  engine.finished.length = 0;
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
  });

/** A git repository with one commit, then an edit and an untracked file that must stay behind. */
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc-transfer-served-'));
  temps.push(root);
  const repo = path.join(root, 'repo');
  const home = path.join(root, 'claude-home');
  await writeFiles(repo, fakeRepoFiles());
  await writeFiles(home, fakeClaudeTree(repo));
  await git(repo, 'init', '--quiet', '--initial-branch=main');
  await symlink('README.md', path.join(repo, 'readme-link'));
  await git(repo, 'add', '--all');
  await git(repo, 'commit', '--quiet', '-m', 'first');
  await writeFile(path.join(repo, 'CLAUDE.md'), `${COMMITTED}\nAn edit nobody committed.\n`);
  await writeFile(path.join(repo, 'scratch.txt'), 'untracked');
  const env = {
    HOME: root,
    [envName('CONFIG_DIR')]: path.join(root, 'config'),
    [envName('STATE_DIR')]: path.join(root, 'state'),
  };
  return { root, repo, home, env };
}

function io(
  cwd: string,
  env: Record<string, string>,
  stdin: string[] = [],
): TransferIo & { readonly all: () => string; readonly err: () => string } {
  let out = '';
  let err = '';
  return {
    env,
    cwd,
    stdin: Object.assign(Readable.from(stdin), { isTTY: false }),
    stdout: { write: (text: string) => (out += text) },
    stderr: { write: (text: string) => (err += text) },
    all: () => out + err,
    err: () => err,
  };
}

function recordingSeams(password = PASSWORD) {
  const asked: string[] = [];
  const prompted: string[] = [];
  const seams: TransferSeams = {
    exporter: 'cuck 0.0.0-test',
    ask: (question) => {
      asked.push(question);
      return Promise.resolve(true);
    },
    password: (question) => {
      prompted.push(question);
      return Promise.resolve(password);
    },
    sleep: () => Promise.resolve(),
  };
  return { asked, prompted, seams };
}

/** What reached the engine, upload ids and chunk numbers generalized, a run of chunks as one line. */
const routes = (): string[] => {
  const out: string[] = [];
  for (const call of engine.calls) {
    const route = `${call.method} ${call.path.replace(/\/uploads\/u\d+/, '/uploads/U').replace(/\/chunks\/\d+$/, '/chunks/n')}`;
    if (out.at(-1) !== route || !route.endsWith('/chunks/n')) out.push(route);
  }
  return out;
};

async function unzip(root: string, zip: Buffer): Promise<string> {
  const file = path.join(root, `z-${String(Math.random()).slice(2)}.zip`);
  const out = `${file}.out`;
  await writeFile(file, zip);
  await extractZip(file, out, DEFAULT_ZIP_LIMITS);
  return out;
}

describe('cuck transfer to a served page', () => {
  it('in one command: pins the certificate on a yes, signs in, imports HEAD with no AI, sends, continues', async () => {
    const { root, repo, home, env } = await fixture();
    // Control: the gate is on for this peer; with no cookie the page refuses /v1 before the engine sees it.
    const refused = await pinnedFetch(fingerprint)(`${pageUrl}/v1/`, { headers: { accept: 'application/json' } });
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: 'password-required' });
    expect(engine.calls).toEqual([]);

    const recorded = recordingSeams();
    const terminal = io(root, env);
    const code = await transferMain(
      ['--to', pageUrl, '--project', repo, '--claude-home', home, '--continue'],
      terminal,
      recorded.seams,
    );
    expect(terminal.err()).toBe('');
    expect(code).toBe(EXIT.ok);
    // The certificate: shown, asked about, remembered for this server only.
    expect(terminal.all()).toContain(showFingerprint(fingerprint));
    expect(recorded.asked[0]).toContain('Trust this certificate');
    const saved = JSON.parse(await readFile(pinFileOf(cliPaths(env)), 'utf8')) as { pins: Record<string, string> };
    expect(saved.pins).toEqual({ [pageUrl]: fingerprint });
    // The password: asked once, never printed or stored.
    expect(recorded.prompted).toEqual([`Password for ${pageUrl}: `]);
    expect(terminal.all()).not.toContain(PASSWORD);
    expect(await readFile(pinFileOf(cliPaths(env)), 'utf8')).not.toContain(PASSWORD);
    // The order: the source as a new project (no analysis), then the bundle, then the apply and the continue.
    expect(routes()).toEqual([
      'POST /v1/uploads',
      'PUT /v1/uploads/U/chunks/n',
      'POST /v1/uploads/U/complete',
      'POST /v1/code/imports',
      'POST /v1/uploads',
      'PUT /v1/uploads/U/chunks/n',
      'POST /v1/uploads/U/complete',
      'POST /v1/code/projects/p-new/claude-transfers',
      'GET /v1/code/projects/p-new/claude-transfers/t1',
      'POST /v1/code/projects/p-new/claude-transfers/t1/continue',
    ]);
    const body = (route: string) =>
      JSON.parse(engine.calls.find((call) => `${call.method} ${call.path}` === route)?.body.toString() ?? '{}') as {
        projects?: { analysis: boolean; source: { uploadId: string } }[];
        analysis?: boolean;
        uploadId?: string;
      };
    const imported = body('POST /v1/code/imports').projects?.[0];
    const transferred = body('POST /v1/code/projects/p-new/claude-transfers');
    expect(imported?.analysis).toBe(false);
    expect(transferred.analysis).toBe(false);
    expect(imported?.source.uploadId).toMatch(/^att-u\d+$/);
    expect(transferred.uploadId).toMatch(/^att-u\d+$/);
    expect(transferred.uploadId).not.toBe(imported?.source.uploadId);
    // Every request reached the engine through the page: the launch token added, the terminal's cookie stripped.
    expect(engine.calls.every((call) => call.authorization === `Bearer ${TOKEN}` && call.cookie === null)).toBe(true);
    // The source is HEAD: the committed CLAUDE.md, no untracked file, no symlink; and the person was told.
    const source = await unzip(root, engine.finished[0] ?? Buffer.alloc(0));
    expect(await readFile(path.join(source, 'CLAUDE.md'), 'utf8')).toBe(COMMITTED);
    expect(await readdir(source)).not.toContain('scratch.txt');
    expect(await readdir(source)).not.toContain('readme-link');
    expect(await readdir(source)).not.toContain('.git');
    // The uncommitted work no longer stays behind (D14): it rides the git bundle on its own branch, and is told.
    expect(await readdir(source)).toContain('.cuck-import');
    expect(terminal.all()).toContain('carried on the branch claude-transfer/uncommitted');
    expect(terminal.all()).toContain('with its git history');
    expect(engine.finished[1]?.subarray(0, 2).toString()).toBe('PK');
    expect(terminal.all()).toContain('Continue where Claude Code stopped.');
  });

  it('for scripts: --pin and --password-stdin with --yes; with no pin and no terminal it sends nothing', async () => {
    const { root, repo, home, env } = await fixture();
    const blind = io(root, env, [`${PASSWORD}\n`]);
    const args = ['--to', pageUrl, '--project', repo, '--claude-home', home, '--yes', '--password-stdin'];
    expect(await transferMain(args, blind, { exporter: 'cuck 0.0.0-test' })).toBe(EXIT.usage);
    expect(blind.err()).toContain(showFingerprint(fingerprint));
    expect(blind.err()).toContain('--pin');
    expect(engine.calls).toEqual([]);

    const scripted = io(root, env, [`${PASSWORD}\n`]);
    const code = await transferMain([...args, '--pin', showFingerprint(fingerprint)], scripted, {
      exporter: 'cuck 0.0.0-test',
      sleep: () => Promise.resolve(),
    });
    expect(scripted.err()).toBe('');
    expect(code).toBe(EXIT.ok);
    expect(routes()).toContain('POST /v1/code/projects/p-new/claude-transfers');
    expect(scripted.all()).not.toContain(PASSWORD);
    const saved = JSON.parse(await readFile(pinFileOf(cliPaths(env)), 'utf8')) as { pins: Record<string, string> };
    expect(saved.pins[pageUrl]).toBe(fingerprint);
  });

  it('refuses a changed certificate, or one --pin does not name, before asking the password or sending', async () => {
    const { root, repo, home, env } = await fixture();
    const file = pinFileOf(cliPaths(env));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ version: 1, pins: { [pageUrl]: otherFingerprint } }));
    const recorded = recordingSeams();
    const changed = io(root, env);
    const args = ['--to', pageUrl, '--project', repo, '--claude-home', home, '--yes'];
    expect(await transferMain(args, changed, recorded.seams)).toBe(EXIT.failed);
    expect(changed.err()).toContain('different certificate');
    expect(changed.err()).toContain(showFingerprint(otherFingerprint));
    expect(recorded.prompted).toEqual([]);
    expect(recorded.asked).toEqual([]);
    expect(engine.calls).toEqual([]);
    // The remembered pin is left as it was.
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ version: 1, pins: { [pageUrl]: otherFingerprint } });

    const wrongPin = io(root, env);
    expect(await transferMain([...args, '--pin', otherFingerprint], wrongPin, recorded.seams)).toBe(EXIT.failed);
    expect(wrongPin.err()).toContain('not the one --pin names');
    expect(recorded.prompted).toEqual([]);
    expect(engine.calls).toEqual([]);
  });

  it('sends nothing on a wrong password', async () => {
    const { root, repo, home, env } = await fixture();
    const recorded = recordingSeams('not the password');
    const terminal = io(root, env);
    const args = ['--to', pageUrl, '--project', repo, '--claude-home', home, '--yes', '--pin', fingerprint];
    expect(await transferMain(args, terminal, recorded.seams)).toBe(EXIT.auth);
    expect(terminal.err()).toContain('That password is not right');
    expect(recorded.prompted).toHaveLength(1);
    expect(engine.calls).toEqual([]);
  });

  it('a folder that is no git repository is still zipped as the import walks it', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'cc-transfer-walk-'));
    temps.push(root);
    await writeFiles(root, fakeRepoFiles());
    await writeFile(path.join(root, 'scratch.txt'), 'kept: there is no commit to go by');
    const folder = await zipFolder(root);
    expect(folder.from).toBe('folder');
    expect(await readdir(await unzip(root, folder.zip))).toContain('scratch.txt');
  });
});
