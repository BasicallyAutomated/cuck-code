/**
 * `{command} transfer` (packages/cli/src/transfer/index.ts) over the SYNTHETIC Claude Code project only: saving the
 * bundle, the summary before anything is sent (redactions by place, never the value), the yes/no question (no on a
 * "no", a refusal with no terminal and no --yes), the upload → import → wait → continue order against a fake target,
 * and a server that has no transfer endpoint yet. Plus its arguments and bounds.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  type ClaudeTransfer,
  type ImportClaudeTransferRequest,
} from '../../../src/api/contract/index.ts';
import { createClient, mockTransport } from '../../sdk/src/index.ts';
import {
  fakeClaudeTree,
  fakeRepoFiles,
  PLANTED_TOKEN,
  writeFiles,
} from '../../../tests/unit/claude-transfer/fixture.ts';
import { EXIT } from '../src/exit.ts';
import { DEFAULT_ZIP_LIMITS, extractZip } from '../../../server/features/imports/zip.ts';
import { parseTransferArgs } from '../src/transfer/args.ts';
import { transferMain, type TransferIo, type TransferSeams } from '../src/transfer/index.ts';
import { zipFolder } from '../src/transfer/project.ts';
import { clientTarget, sendBundle, type TransferTarget } from '../src/transfer/send.ts';

const temps: string[] = [];
afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc-transfer-cmd-'));
  temps.push(root);
  const repo = path.join(root, 'repo');
  const home = path.join(root, 'claude-home');
  await writeFiles(repo, fakeRepoFiles());
  await writeFiles(home, fakeClaudeTree(repo));
  return { root, repo, home };
}

function io(cwd: string): TransferIo & { readonly out: () => string; readonly err: () => string } {
  let out = '';
  let err = '';
  return {
    env: { HOME: cwd },
    cwd,
    stdin: Object.assign(Readable.from([]), { isTTY: false }),
    stdout: { write: (text: string) => (out += text) },
    stderr: { write: (text: string) => (err += text) },
    out: () => out,
    err: () => err,
  };
}

const transfer = (id: string, status: ClaudeTransfer['status']): ClaudeTransfer =>
  ({ id, projectId: 'p1', status }) as unknown as ClaudeTransfer;

/** A target that records what reaches it; the apply settles after one poll. */
function fakeTarget() {
  const calls: string[] = [];
  const uploads: Buffer[] = [];
  const requests: ImportClaudeTransferRequest[] = [];
  const target: TransferTarget = {
    server: 'https://hub.example.test',
    upload: (zip) => {
      calls.push('upload');
      uploads.push(zip);
      return Promise.resolve('upload-1');
    },
    endpoints: {
      importClaudeTransfer: (_projectId, body) => {
        calls.push('import');
        requests.push(body);
        return Promise.resolve(transfer('t1', 'queued'));
      },
      getClaudeTransfer: () => {
        calls.push('get');
        return Promise.resolve(transfer('t1', 'done'));
      },
      continueFromClaude: () => {
        calls.push('continue');
        return Promise.resolve({ sessionId: 's9', draftMessage: 'Continue where Claude Code stopped.', sections: [] });
      },
    },
  };
  const seams: TransferSeams = {
    exporter: 'cuck 0.0.0-test',
    target: () => Promise.resolve({ target, projectId: 'p1', dispose: () => undefined }),
    sleep: () => Promise.resolve(),
  };
  return { calls, uploads, requests, seams };
}

describe('cuck transfer', () => {
  it('saves the bundle with --out and shows what it holds, secrets by place only', async () => {
    const { root, repo, home } = await fixture();
    const terminal = io(root);
    const out = path.join(root, 'bundle.zip');
    const code = await transferMain(['export', '--project', repo, '--claude-home', home, '--out', out], terminal);
    expect(code).toBe(EXIT.ok);
    expect((await readFile(out)).subarray(0, 2).toString()).toBe('PK');
    const text = terminal.out();
    expect(text).toContain('memory/feedback_tests_first.md:8 (github-token)');
    expect(text).toContain('turns[2].text (github-token)');
    expect(text).toContain('Memory: 4 notes');
    expect(text).toContain('Ledger: 3 done, 2 in progress, 3 not started');
    expect(text).toContain('(running: 1, never started: 1)');
    expect(text + terminal.err()).not.toContain(PLANTED_TOKEN);
  });

  it('uploads, imports, waits for the apply, then continues, in that order, after --yes', async () => {
    const { root, repo, home } = await fixture();
    const fake = fakeTarget();
    const terminal = io(root);
    const code = await transferMain(
      ['--project', repo, '--claude-home', home, '--yes', '--continue'],
      terminal,
      fake.seams,
    );
    expect(code).toBe(EXIT.ok);
    expect(fake.calls).toEqual(['upload', 'import', 'get', 'continue']);
    expect(fake.requests).toEqual([{ uploadId: 'upload-1', indexKnowledge: true, analysis: false }]);
    expect(fake.uploads[0]?.includes(Buffer.from(PLANTED_TOKEN))).toBe(false);
    expect(terminal.out()).toContain('Continue where Claude Code stopped.');
  });

  it('--plans-only refreshes an existing project with just the plans, and never creates a project', async () => {
    const { root, repo, home } = await fixture();
    const fake = fakeTarget();
    const terminal = io(root);
    const argv = ['--project', repo, '--claude-home', home, '--project-id', 'p1', '--plans-only', '--yes'];
    expect(await transferMain(argv, terminal, fake.seams)).toBe(EXIT.ok);
    expect(fake.calls).toEqual(['upload', 'import', 'get']);
    const names = (fake.uploads[0]?.toString('latin1') ?? '').match(/(?:plans|memory|transcripts)\/[\w.-]+/g) ?? [];
    expect(new Set(names.filter((name) => !name.startsWith('plans/')))).toEqual(new Set());
    expect(names.some((name) => name.startsWith('plans/'))).toBe(true);
    // No project to refresh (the folder is not linked): refused before anything is sent.
    const none = fakeTarget();
    const unlinked: TransferSeams = {
      ...none.seams,
      target: async () => {
        const opened = await none.seams.target?.('x');
        if (opened === undefined) throw new Error('no target');
        return { ...opened, projectId: null, importProject: () => Promise.resolve('p-new') };
      },
    };
    const bare = ['--project', repo, '--claude-home', home, '--plans-only', '--yes'];
    expect(await transferMain(bare, io(root), unlinked)).toBe(EXIT.usage);
    expect(none.calls).toEqual([]);
  });

  it('imports a folder that is no project there yet, only after the yes, before anything else is sent', async () => {
    const { root, repo, home } = await fixture();
    const fake = fakeTarget();
    const withImport = (calls: string[]): TransferSeams => ({
      ...fake.seams,
      target: async () => {
        const opened = await fake.seams.target?.('x');
        if (opened === undefined) throw new Error('no target');
        return {
          ...opened,
          projectId: null,
          importProject: () => {
            calls.push('importFolder');
            return Promise.resolve('p-new');
          },
        };
      },
    });
    const asked: string[] = [];
    const declined = io(root);
    const code = await transferMain(['--project', repo, '--claude-home', home], declined, {
      ...withImport(fake.calls),
      ask: (question) => {
        asked.push(question);
        return Promise.resolve(false);
      },
    });
    expect(code).toBe(EXIT.ok);
    expect(asked[0]).toContain('new project');
    expect(fake.calls).toEqual([]);

    const terminal = io(root);
    expect(
      await transferMain(['--project', repo, '--claude-home', home, '--yes'], terminal, withImport(fake.calls)),
    ).toBe(EXIT.ok);
    expect(fake.calls).toEqual(['importFolder', 'upload', 'import', 'get']);
    expect(terminal.out()).toContain('project p-new');
  });

  it('zips the folder as the import walks it: no .git, no ignored folders', async () => {
    const { root, repo } = await fixture();
    await mkdir(path.join(repo, '.git'), { recursive: true });
    await writeFile(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await mkdir(path.join(repo, 'node_modules', 'left'), { recursive: true });
    await writeFile(path.join(repo, 'node_modules', 'left', 'index.js'), 'left out');
    const { zip, files } = await zipFolder(repo);
    const out = path.join(root, 'unzipped');
    await writeFile(path.join(root, 'f.zip'), zip);
    await extractZip(path.join(root, 'f.zip'), out, DEFAULT_ZIP_LIMITS);
    const top = await readdir(out);
    expect(top).toContain('CLAUDE.md');
    expect(top).toContain('src');
    expect(top).not.toContain('.git');
    expect(top).not.toContain('node_modules');
    expect(files).toBe(Object.keys(fakeRepoFiles()).filter((name) => !name.startsWith('.git/')).length);
    // Negative control: the fixture really holds the folders the walk left out.
    expect(await readdir(repo)).toEqual(expect.arrayContaining(['.git', 'node_modules']));
  });

  it('sends nothing on a "no", and refuses to guess with no terminal and no --yes', async () => {
    const { root, repo, home } = await fixture();
    const declined = fakeTarget();
    const terminal = io(root);
    const asked: string[] = [];
    const code = await transferMain(['--project', repo, '--claude-home', home], terminal, {
      ...declined.seams,
      ask: (question) => {
        asked.push(question);
        return Promise.resolve(false);
      },
    });
    expect(code).toBe(EXIT.ok);
    expect(asked[0]).toContain('https://hub.example.test');
    expect(declined.calls).toEqual([]);
    expect(terminal.out()).toContain('Nothing was sent.');

    const blind = fakeTarget();
    const noTty = io(root);
    expect(await transferMain(['--project', repo, '--claude-home', home], noTty, blind.seams)).toBe(EXIT.usage);
    expect(noTty.err()).toContain('--yes');
    expect(blind.calls).toEqual([]);
  });

  it('tells the person to update a server that has no transfer endpoint, before uploading anything', async () => {
    const client = createClient(mockTransport());
    try {
      // A client built before the engine had the endpoints: the method is missing from its api.
      const { importClaudeTransfer: _absent, ...olderApi } = client.api;
      const target = clientTarget({ ...client, api: olderApi as typeof client.api }, 'mock');
      expect(target.endpoints.importClaudeTransfer).toBeUndefined();
      const send = sendBundle(target, {
        projectId: 'p1',
        zip: Buffer.from('PK'),
        fileName: 'b.zip',
        request: {},
        continueSession: false,
      });
      await expect(send).rejects.toThrow(/cannot take a Claude Code transfer yet/);
      // Negative control: today's client has all three methods, and they are picked up.
      const current = clientTarget(client, 'mock');
      expect(typeof current.endpoints.importClaudeTransfer).toBe('function');
      expect(typeof current.endpoints.getClaudeTransfer).toBe('function');
      expect(typeof current.endpoints.continueFromClaude).toBe('function');
    } finally {
      client.dispose();
    }
  });
});

describe('transfer arguments', () => {
  it('reads the bounds, the opt-in and the destination', () => {
    const args = parseTransferArgs([
      '--transcripts',
      '1',
      '--turns',
      '50',
      '--result-kb',
      '4',
      '--include',
      'user-instructions',
      '--to',
      'https://h',
    ]);
    expect(args.bounds).toEqual({
      ...CLAUDE_TRANSFER_DEFAULT_BOUNDS,
      transcriptSessions: 1,
      turnsPerSession: 50,
      maxResultBytes: 4096,
    });
    expect(args).toMatchObject({ userInstructions: true, to: 'https://h', exportOnly: false });
    expect(parseTransferArgs(['--out', 'x.zip']).exportOnly).toBe(true);
  });

  it('refuses a bound past the maximum, an unknown include, and --out with --to', () => {
    expect(() => parseTransferArgs(['--turns', '999999'])).toThrow(/--turns takes a whole number/);
    expect(() => parseTransferArgs(['--transcripts', '-1'])).toThrow();
    expect(() => parseTransferArgs(['--include', 'everything'])).toThrow(/user-instructions/);
    expect(() => parseTransferArgs(['--out', 'a.zip', '--to', 'https://h'])).toThrow(/not both/);
    expect(() => parseTransferArgs(['export', '--continue'])).toThrow(/need a server/);
  });
});
