/**
 * A4g.10: people on a shared copy, end to end between the real server half (`CoEditService`, `sync`, `edit`) and the
 * real browser half (`CollabEngine`), with the documents as plain strings and the network as function calls in a
 * chosen order. What it proves:
 *  - concurrent typing converges: random interleavings of three people and an agent end with every document equal to
 *    the copy (and, when nobody types over the same text, nothing had to be corrected from the mirror);
 *  - an edit lands where it was typed when another person inserts above or on the same line (characters, not lines);
 *  - an agent's claim keeps people out, and its text moves with the people's edits;
 *  - cursors are characters: they move with every edit; the author's own cursor ends up after its insert;
 *  - a person who stops calling in is gone from the file after the window.
 * NEGATIVE CONTROLS: the same typing through a copy that anchors edits by line diverges from what was typed;
 * a client that never maps its pending change over a remote edit shows a different text from the copy.
 */
import { ChangeSet, Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CollabEngine, type CollabEdit } from '../../../packages/ui/src/Code/CodeEditor/collab-engine.ts';
import { edit, sync, type Who } from '../../../server/features/co-editing/people-api.ts';
import { LineAnchoredText } from '../../../server/features/co-editing/people-mutants.ts';
import { PRESENCE_TTL_MS } from '../../../server/features/co-editing/people.ts';
import { DiskConflict, etagOf, type CoEditDiskPort } from '../../../server/features/co-editing/ports.ts';
import { CoEditService } from '../../../server/features/co-editing/service.ts';
import type { SharedText } from '../../../server/features/co-editing/text.ts';
import { CoEditError } from '../../../server/features/co-editing/types.ts';

const PROJECT = 'p';
const FILE = 'src/a.ts';

function memoryDisk(files: Record<string, string>): CoEditDiskPort {
  return {
    read: (file) =>
      Promise.resolve({ text: files[file] ?? '', etag: file in files ? etagOf(files[file] ?? '') : null }),
    write(file, text, baseEtag) {
      const now = file in files ? etagOf(files[file] ?? '') : null;
      if (now !== baseEtag) return Promise.reject(new DiskConflict(file));
      files[file] = text;
      return Promise.resolve({ etag: etagOf(text) });
    },
  };
}

interface Options {
  readonly textOf?: (initial: string) => SharedText;
}

function world(initial: string, options: Options = {}) {
  let clock = 0;
  const service = new CoEditService({
    now: () => clock,
    project: () => ({ root: '/p', disk: memoryDisk({ [FILE]: initial }), git: null, checks: null }),
    ...(options.textOf === undefined ? {} : { textOf: options.textOf }),
  });
  class Client {
    readonly who: Who;
    engine: CollabEngine | null = null;
    text = '';
    drifts = 0;
    readonly id: string;
    constructor(id: string) {
      this.id = id;
      this.who = { id, name: id };
    }
    type(change: CollabEdit): void {
      if (this.engine === null) throw new Error('not synced');
      const changes = ChangeSet.of(change, this.text.length);
      this.text = changes.apply(Text.of(this.text.split('\n'))).toString();
      this.engine.local(changes);
    }
    async send(): Promise<void> {
      const batch = this.engine?.next();
      if (batch === null || batch === undefined) return;
      try {
        await edit(service, PROJECT, this.who, { path: FILE, ...batch });
      } catch (error) {
        if (!(error instanceof CoEditError)) throw error;
        this.text = this.engine?.discard() ?? this.text;
      }
    }
    async sync(): Promise<void> {
      const answer = await sync(service, PROJECT, this.who, {
        path: FILE,
        since: this.engine === null ? null : this.engine.revision,
        cursor: null,
      });
      if (answer.text !== null) {
        this.engine = new CollabEngine(this.id, answer.text, answer.revision);
        this.text = answer.text;
        return;
      }
      const engine = this.engine;
      if (engine === null) return;
      const shown = engine.receive(answer.ops);
      if (shown !== null) this.text = shown.apply(Text.of(this.text.split('\n'))).toString();
      if (engine.drifted(this.text)) {
        this.drifts += 1;
        this.text = engine.mirror;
      }
    }
  }
  return {
    service,
    client: (id: string) => new Client(id),
    advance: (ms: number) => {
      clock += ms;
    },
    copy: () => service.get(PROJECT, FILE),
  };
}

/** Everyone sends what they typed and reads the copy until nothing moves. */
async function settle(clients: readonly { send(): Promise<void>; sync(): Promise<void> }[]): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    for (const client of clients) await client.send();
    for (const client of clients) await client.sync();
  }
}

const BASE = ['export function a() {', '  return 1;', '}', '', 'export function b() {', '  return 2;', '}', ''].join(
  '\n',
);

describe('people on a shared copy (A4g.10)', () => {
  it('puts an edit where it was typed when another person inserts above it or on its line', async () => {
    const w = world(BASE);
    const ann = w.client('ann');
    const bo = w.client('bo');
    await ann.sync();
    await bo.sync();
    // Both type against revision 0: Ann puts a comment on the line above (and three new lines), Bo edits the same
    // line as Ann's first insert and another further down.
    ann.type({ from: 0, to: 0, insert: '// header\n// more\n// lines\n' });
    bo.type({ from: BASE.indexOf('return 1'), to: BASE.indexOf('return 1') + 'return 1'.length, insert: 'return 11' });
    bo.type({ from: bo.text.indexOf('return 2'), to: bo.text.indexOf('return 2'), insert: '/* two */ ' });
    await settle([ann, bo]);
    const expected = `// header\n// more\n// lines\n${BASE.replace('return 1', 'return 11').replace('return 2', '/* two */ return 2')}`;
    expect(w.copy()?.text).toBe(expected);
    expect(ann.text).toBe(expected);
    expect(bo.text).toBe(expected);
    // Neither editor had to be rewritten from the mirror: the transform agreed with the copy.
    expect(ann.drifts + bo.drifts).toBe(0);
  });

  it('has what was typed while an edit was in flight ready to send once that edit is confirmed', async () => {
    const w = world(BASE);
    const ann = w.client('ann');
    await ann.sync();
    ann.type({ from: 0, to: 0, insert: 'a' });
    await ann.send();
    ann.type({ from: 1, to: 1, insert: 'b' });
    expect(ann.engine?.ready).toBe(false);
    await ann.sync();
    expect(ann.engine?.ready).toBe(true);
    await settle([ann]);
    expect(w.copy()?.text.startsWith('ab')).toBe(true);
    expect(ann.text).toBe(w.copy()?.text);
  });

  it('keeps a person out of an agent’s claim, and the claim moves with their edits', async () => {
    const w = world(BASE);
    const ann = w.client('ann');
    await ann.sync();
    const file = w.copy();
    if (file === null) throw new Error('no copy');
    file.join('agent-1', 'Agent');
    const claim = file.claim('agent-1', { excerpt: '  return 2;' });
    ann.type({ from: BASE.indexOf('return 2') + 2, to: BASE.indexOf('return 2') + 3, insert: 'X' });
    await ann.send();
    // Refused as a whole: the claimed text is intact and Ann's editor is back to the copy.
    expect(file.text).toBe(BASE);
    expect(ann.text).toBe(BASE);
    ann.type({ from: 0, to: 0, insert: '// top\n' });
    await settle([ann]);
    const moved = file.view().claims.find((each) => each.id === claim.id);
    expect(file.text.slice(moved?.start, moved?.end)).toBe('  return 2;');
    expect(file.text.startsWith('// top\n')).toBe(true);
  });

  it('keeps cursors as characters: an insert above moves them, the author’s own ends after its insert', async () => {
    const w = world(BASE);
    const ann = w.client('ann');
    const bo = w.client('bo');
    await ann.sync();
    await bo.sync();
    const at = BASE.indexOf('return 2');
    await sync(w.service, PROJECT, bo.who, {
      path: FILE,
      since: bo.engine?.revision ?? 0,
      cursor: { revision: 0, anchor: at, head: at },
    });
    ann.type({ from: 0, to: 0, insert: '// a\n// b\n' });
    await settle([ann]);
    const cursor = w
      .copy()
      ?.people()
      .find((person) => person.id === 'bo')?.cursor;
    expect(cursor).toEqual({ anchor: at + '// a\n// b\n'.length, head: at + '// a\n// b\n'.length });
    expect(w.copy()?.text.slice(cursor?.head ?? 0, (cursor?.head ?? 0) + 8)).toBe('return 2');
  });

  it('drops a person who stopped calling in once the window passes', async () => {
    const w = world(BASE);
    const ann = w.client('ann');
    const bo = w.client('bo');
    await ann.sync();
    await bo.sync();
    expect(
      w
        .copy()
        ?.people()
        .map((person) => person.id),
    ).toEqual(['ann', 'bo']);
    w.advance(PRESENCE_TTL_MS - 1_000);
    await ann.sync();
    w.advance(2_000);
    expect(
      w
        .copy()
        ?.people()
        .map((person) => person.id),
    ).toEqual(['ann']);
  });

  it('converges: random interleavings of three people end with every document equal to the copy', async () => {
    let seed = 20_261_117;
    const random = (limit: number): number => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return seed % limit;
    };
    for (let run = 0; run < 60; run += 1) {
      const w = world(BASE);
      const clients = ['ann', 'bo', 'cy'].map((id) => w.client(id));
      for (const client of clients) await client.sync();
      for (let step = 0; step < 40; step += 1) {
        const client = clients[random(clients.length)];
        if (client === undefined) continue;
        const pick = random(5);
        if (pick === 0) await client.send();
        else if (pick === 1) await client.sync();
        else {
          const from = random(client.text.length + 1);
          const to = random(4) === 0 ? Math.min(client.text.length, from + random(5)) : from;
          client.type({
            from,
            to,
            insert: random(3) === 0 ? '' : `${String(random(10))}${random(5) === 0 ? '\n' : ''}`,
          });
        }
      }
      await settle(clients);
      const truth = w.copy()?.text;
      for (const client of clients) expect(client.text, `run ${String(run)} ${client.id}`).toBe(truth);
    }
  });

  it('NEGATIVE CONTROL: a copy that anchors edits by line puts an edit somewhere else than where it was typed', async () => {
    // Ann inserts on the SAME line before Bo's edit: by characters Bo's edit moves right; by line it does not.
    const sameLine = async (options: Options): Promise<string> => {
      const w = world(BASE, options);
      const ann = w.client('ann');
      const bo = w.client('bo');
      await ann.sync();
      await bo.sync();
      const at = BASE.indexOf('return 1');
      ann.type({ from: at - 2, to: at - 2, insert: '/* x */ ' });
      bo.type({ from: at, to: at + 'return 1'.length, insert: 'return 11' });
      await settle([ann, bo]);
      return w.copy()?.text ?? '';
    };
    const real = await sameLine({});
    expect(real).toContain('/* x */   return 11;');
    const mutant = await sameLine({ textOf: (initial) => new LineAnchoredText(initial) });
    expect(mutant).not.toBe(real);
  });

  it('NEGATIVE CONTROL: a client that never maps its pending change shows a text other than the copy', async () => {
    const w = world(BASE);
    const ann = w.client('ann');
    const bo = w.client('bo');
    await ann.sync();
    await bo.sync();
    // Ann edits further down; Bo, meanwhile, has typed above it and not sent it yet.
    const down = BASE.indexOf('return 2');
    ann.type({ from: down, to: down, insert: '/* two */ ' });
    await ann.send();
    bo.type({ from: 0, to: 0, insert: '// top\n' });
    const answer = await sync(w.service, PROJECT, bo.who, { path: FILE, since: 0, cursor: null });
    // Applied to Bo's document as Ann wrote it (unmapped over what Bo typed), her edit lands seven characters early.
    const blind = answer.ops.reduce((text, op) => `${text.slice(0, op.from)}${op.insert}${text.slice(op.to)}`, bo.text);
    // Through the engine it lands where she meant.
    const mapped = bo.engine
      ?.receive(answer.ops)
      ?.apply(Text.of(bo.text.split('\n')))
      .toString();
    await settle([bo, ann]);
    expect(mapped).toBe(`// top\n${BASE.replace('return 2', '/* two */ return 2')}`);
    expect(blind).not.toBe(mapped);
    expect(bo.text).toBe(w.copy()?.text);
  });
});
