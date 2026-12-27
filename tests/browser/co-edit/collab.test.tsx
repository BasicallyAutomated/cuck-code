/**
 * Two CodeEditors on one shared copy, in a real browser engine (A4g.10): each has a `Collab` over a fake hub that keeps
 * the copy with the server's own text rules (`SharedText`: edits rebased by characters), tells every editor when it
 * changes (the realtime hint) and keeps people's cursors and one agent's claim. What it shows:
 *  - the text typed in one editor appears in the other, and a cursor flag with the person's name follows the caret;
 *  - two people typing on the SAME line at the same time end with the same text in both editors, as both meant it;
 *  - typing inside the agent's claimed region is refused (the text does not change and the person is told), while
 *    typing right beside it is not.
 */
import 'virtual:brand-tokens.css';
import '../../../packages/ui/src/styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../src/copy/index.ts';
import { Collab } from '../../../packages/ui/src/Code/CodeEditor/collab.ts';
import type {
  CollabAnswer,
  CollabApi,
  CollabPerson,
  CollabSnapshot,
} from '../../../packages/ui/src/Code/CodeEditor/collab-types.ts';
import { CodeEditor } from '../../../packages/ui/src/Code/CodeEditor/CodeEditor.tsx';
import { SharedText } from '../../../server/features/co-editing/text.ts';

afterEach(async () => {
  await cleanup();
});

const BASE = ['function price() {', '  return base;', '}', '', 'function tax() {', '  return 1.2;', '}', ''].join('\n');
const TICK = { sendDelayMs: 5, cursorDelayMs: 20, heartbeatMs: 60_000 } as const;

/** The server's side: one copy, the people on it, one claim, and the hints. */
function hub(initial: string) {
  const text = new SharedText(initial);
  const people = new Map<
    string,
    { id: string; name: string; slot: number; cursor: { anchor: number; head: number } | null }
  >();
  const hints = new Set<() => void>();
  let claim: { start: number; end: number } | null = null;
  const nudge = (): void => {
    for (const hint of hints) hint();
  };
  const wait = (ms = 15): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  return {
    text,
    claim: (start: number, end: number): void => {
      claim = { start, end };
      nudge();
    },
    apiFor(id: string, name: string): { api: CollabApi; hints: (listener: () => void) => () => void } {
      return {
        hints: (listener) => {
          hints.add(listener);
          return () => hints.delete(listener);
        },
        api: {
          async sync(request): Promise<CollabAnswer> {
            await wait();
            const me = people.get(id) ?? { id, name, slot: people.size, cursor: null };
            if (request.cursor !== null) {
              const at = (p: number): number =>
                text.rebase({ from: p, to: p, insert: '' }, request.cursor?.revision ?? 0).from;
              me.cursor = { anchor: at(request.cursor.anchor), head: at(request.cursor.head) };
              nudge();
            }
            if (!people.has(id)) {
              people.set(id, me);
              nudge();
            }
            const fresh = request.since === null;
            return {
              revision: text.revision,
              text: fresh ? text.text : null,
              ops: request.since === null ? [] : text.since(request.since).map((op) => ({ ...op })),
              you: id,
              people: [...people.values()] as CollabPerson[],
              claims: claim === null ? [] : [{ id: 'c1', start: claim.start, end: claim.end, label: 'Ada: tax' }],
              extra: null,
            };
          },
          async edit(send): Promise<void> {
            await wait();
            const rebased = send.edits.map((edit) => text.rebase(edit, send.revision));
            for (const op of rebased) {
              if (claim !== null && op.from < claim.end && op.to > claim.start) throw new Error('held: inside a claim');
            }
            for (const op of [...rebased].sort((a, b) => b.from - a.from)) text.apply(op, id);
            nudge();
          },
        },
      };
    },
  };
}

function Pair(props: { readonly left: Collab; readonly right: Collab }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', blockSize: '20rem' }}>
      <CodeEditor label={t('gallery.codingEditor.codeEditor.label')} value="" collab={props.left} />
      <CodeEditor label={t('gallery.codingEditor.codeEditor.label')} value="" collab={props.right} />
    </div>
  );
}

function setup(initial = BASE) {
  const server = hub(initial);
  const snapshots: Record<'ann' | 'bo', CollabSnapshot | null> = { ann: null, bo: null };
  const make = (id: 'ann' | 'bo', name: string): Collab => {
    const { api, hints } = server.apiFor(id, name);
    return new Collab({
      api,
      hints,
      onSnapshot: (snapshot) => {
        snapshots[id] = snapshot;
      },
      claimedMessage: 'held',
      timing: TICK,
    });
  };
  return { server, snapshots, ann: make('ann', 'Ann'), bo: make('bo', 'Bo') };
}

/** The left editor is Ann's, the right one Bo's. */
const contentOf = (container: HTMLElement, who: string): HTMLElement => {
  const found = container.querySelectorAll<HTMLElement>('.cm-content')[who === 'Ann' ? 0 : 1];
  if (found === undefined) throw new Error(`editor ${who} not mounted`);
  return found;
};

const textOf = (el: HTMLElement): string => el.innerText.replace(/\u00a0/g, ' ').replace(/\n\n+/g, '\n');

async function mountPair(world: ReturnType<typeof setup>) {
  const screen = await render(<Pair left={world.ann} right={world.bo} />);
  const container = screen.container;
  await expect.poll(() => container.querySelectorAll('.cm-content').length, { timeout: 15_000 }).toBe(2);
  await expect.poll(() => textOf(contentOf(container, 'Ann')), { timeout: 5_000 }).toContain('function price()');
  await expect.poll(() => textOf(contentOf(container, 'Bo')), { timeout: 5_000 }).toContain('function price()');
  return container;
}

describe('co-editing in CodeEditor (A4g.10)', () => {
  it('shows what one person types to the other, with a cursor flag carrying their name', async () => {
    const world = setup();
    const container = await mountPair(world);
    const ann = contentOf(container, 'Ann');
    // Focus the editor directly rather than clicking it: a click on `.cm-content` resolves through a locator built from
    // its whole text, and the other person's cursor flag (a widget carrying their name at the caret, position 0 before
    // anyone moves) lands in that text a few ms after mount, so the locator can stop matching before it resolves (T3,
    // 2026-11-17: `locator.click` timed out waiting for the flag-less text). The typing below is still real keys.
    ann.focus();
    await expect.poll(() => ann.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard('{Control>}{Home}{/Control}// hello{Enter}');
    await expect.poll(() => world.server.text.text.startsWith('// hello\n'), { timeout: 5_000 }).toBe(true);
    await expect.poll(() => textOf(contentOf(container, 'Bo')), { timeout: 5_000 }).toContain('// hello');
    await expect
      .poll(() => [...container.querySelectorAll('.cc-collab-flag')].map((flag) => flag.textContent), {
        timeout: 5_000,
      })
      .toContain('Ann');
  });

  it('converges when two people type on the same line at the same time', async () => {
    const world = setup();
    const container = await mountPair(world);
    const viewOf = (who: string): EditorView => {
      const found = EditorView.findFromDOM(contentOf(container, who).closest<HTMLElement>('.cm-editor') ?? container);
      if (found === null) throw new Error(`no view for ${who}`);
      return found;
    };
    const at = (who: string, needle: string): number => viewOf(who).state.doc.toString().indexOf(needle);
    // Both write against the same revision, one before the other's text on the SAME line, before any answer arrives.
    const ann = viewOf('Ann');
    const bo = viewOf('Bo');
    ann.dispatch({ changes: { from: at('Ann', 'return base;'), insert: '/*a*/ ' }, userEvent: 'input.type' });
    bo.dispatch({ changes: { from: at('Bo', 'base;'), insert: '/*b*/ ' }, userEvent: 'input.type' });
    const meant = BASE.replace('  return base;', '  /*a*/ return /*b*/ base;');
    await expect.poll(() => world.server.text.text, { timeout: 8_000 }).toBe(meant);
    await expect.poll(() => viewOf('Ann').state.doc.toString(), { timeout: 8_000 }).toBe(meant);
    await expect.poll(() => viewOf('Bo').state.doc.toString(), { timeout: 8_000 }).toBe(meant);
  });

  it('refuses typing inside an agent’s claim and tells the person, and lets them type beside it', async () => {
    const world = setup();
    const container = await mountPair(world);
    const start = BASE.indexOf('  return 1.2;');
    world.server.claim(start, start + '  return 1.2;'.length);
    await expect
      .poll(() => container.querySelectorAll('.cc-collab-claim').length, { timeout: 5_000 })
      .toBeGreaterThan(0);
    const line = [...contentOf(container, 'Ann').querySelectorAll('.cm-line')].find((each) =>
      each.textContent.includes('return 1.2;'),
    );
    if (line === undefined) throw new Error('line missing');
    await userEvent.click(line);
    await userEvent.keyboard('{End}{ArrowLeft}{ArrowLeft}9');
    await expect.poll(() => world.snapshots.ann?.refused, { timeout: 3_000 }).toBe('held');
    expect(world.server.text.text).toBe(BASE);
    // Right after the closing brace is outside the claim: allowed.
    const close = [...contentOf(container, 'Ann').querySelectorAll('.cm-line')]
      .filter((each) => each.textContent === '}')
      .at(-1);
    if (close === undefined) throw new Error('brace missing');
    await userEvent.click(close);
    await userEvent.keyboard('{End}!');
    await expect.poll(() => world.server.text.text.includes('}!'), { timeout: 5_000 }).toBe(true);
  });
});
