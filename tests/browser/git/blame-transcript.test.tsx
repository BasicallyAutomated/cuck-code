/**
 * A2.30's walk: "Who wrote it" over the open file. A line an agent committed names its session (the `Cuck-Session`
 * trailer, which server/features/lanes/lanes.test.ts proves the hub reads back over HTTP); "Open the transcript"
 * loads THAT session's conversation and shows it read-only. A line a person wrote offers no transcript; a line not
 * committed says so; a transcript that fails to load says so and retries. The panel follows the editor's caret: the
 * line the caret rests on is looked up by itself, and an older answer never replaces a newer one.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import type { CodeBlame, Id, Message } from '../../../src/api/contract/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { BlamePanel, FOLLOW_DELAY_MS } from '../../../src/features/code/views/git/BlamePanel.tsx';

afterEach(async () => {
  await cleanup();
});

const copy = en.code.blame;
const PATH = 'src/format.ts';
const AGENT_SESSION = 'session-wrote-line-3';
const OTHER_SESSION = 'session-other';

const blameOf = (line: number, over: Partial<CodeBlame> = {}): CodeBlame => ({
  path: PATH,
  line,
  commit: '9c1e4b2a7f00d3e5b6a8c9d0e1f2a3b4c5d6e7f8',
  sessionId: AGENT_SESSION,
  model: 'model-strong',
  reviewer: 'allow',
  laneId: 'lane-format',
  coAuthors: [{ name: 'Ada Person', email: 'ada@example.com' }],
  ...over,
});

const message = (sessionId: Id, position: number, role: Message['role'], content: string): Message => ({
  id: `${sessionId}-m${String(position)}`,
  conversationId: sessionId,
  role,
  content,
  status: 'complete',
  position,
  createdAt: '2026-11-13T10:00:00.000Z',
  parts: [],
});

const TRANSCRIPTS: Readonly<Record<Id, readonly Message[]>> = {
  [AGENT_SESSION]: [
    message(AGENT_SESSION, 1, 'user', 'Pad the totals to two places'),
    message(AGENT_SESSION, 2, 'assistant', 'Changed formatTotal to pad to two decimal places.'),
  ],
  [OTHER_SESSION]: [message(OTHER_SESSION, 1, 'user', 'Something else entirely')],
};

function harness(
  answers: Readonly<Record<number, CodeBlame>>,
  failFirstLoad = false,
  slow: Readonly<Record<number, number>> = {},
) {
  const asked: number[] = [];
  const loaded: Id[] = [];
  let failures = failFirstLoad ? 1 : 0;
  return {
    asked,
    loaded,
    lookUp: (line: number): Promise<CodeBlame> => {
      asked.push(line);
      const answer = answers[line];
      if (answer === undefined) return Promise.reject(new Error('no such line'));
      const delay = slow[line] ?? 0;
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve(answer);
        }, delay);
      });
    },
    loadTranscript: (sessionId: Id): Promise<readonly Message[]> => {
      loaded.push(sessionId);
      if (failures > 0) {
        failures -= 1;
        return Promise.reject(new Error('the hub is away'));
      }
      return Promise.resolve(TRANSCRIPTS[sessionId] ?? []);
    },
  };
}

async function lookUpLine(line: number): Promise<void> {
  const field = page.getByRole('textbox', { name: copy.line });
  await userEvent.clear(field);
  await userEvent.type(field, String(line));
  await userEvent.click(page.getByRole('button', { name: copy.lookUp }));
}

describe('blame opens the transcript of the session that wrote the line (A2.30)', () => {
  it("opens exactly the commit's session, read-only", async () => {
    const h = harness({ 3: blameOf(3) });
    await render(<BlamePanel path={PATH} lookUp={h.lookUp} loadTranscript={h.loadTranscript} />);
    await lookUpLine(3);
    await expect.element(page.getByText(copy.byAgent)).toBeVisible();
    await expect.element(page.getByText('Commit 9c1e4b2')).toBeVisible();
    await expect.element(page.getByText('Model: model-strong')).toBeVisible();
    await expect.element(page.getByText('With: Ada Person')).toBeVisible();
    expect(h.asked).toEqual([3]);

    await userEvent.click(page.getByRole('button', { name: copy.openTranscript }));
    const dialog = page.getByRole('dialog', { name: copy.transcript.title });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByText('Pad the totals to two places')).toBeVisible();
    await expect.element(dialog.getByText('Changed formatTotal to pad to two decimal places.')).toBeVisible();
    expect(h.loaded).toEqual([AGENT_SESSION]);
    expect(dialog.element().textContent).not.toContain('Something else entirely');
    // The record, not the session: no composer, nothing to send.
    expect(dialog.element().querySelector('textarea')).toBeNull();

    await userEvent.keyboard('{Escape}');
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it('a line a person wrote has no transcript; an uncommitted line says so', async () => {
    const h = harness({
      4: blameOf(4, { sessionId: null, model: null, reviewer: null, laneId: null }),
      5: blameOf(5, { commit: null, sessionId: null, model: null, reviewer: null, laneId: null, coAuthors: [] }),
    });
    await render(<BlamePanel path={PATH} lookUp={h.lookUp} loadTranscript={h.loadTranscript} />);
    await lookUpLine(4);
    await expect.element(page.getByText(copy.byPerson)).toBeVisible();
    expect(page.getByRole('button', { name: copy.openTranscript }).elements()).toHaveLength(0);
    await lookUpLine(5);
    await expect.element(page.getByText(copy.notCommitted)).toBeVisible();
    expect(h.loaded).toEqual([]);
  });

  it('a transcript that fails to load says so, and retry loads it', async () => {
    const h = harness({ 3: blameOf(3) }, true);
    await render(<BlamePanel path={PATH} lookUp={h.lookUp} loadTranscript={h.loadTranscript} />);
    await lookUpLine(3);
    await userEvent.click(page.getByRole('button', { name: copy.openTranscript }));
    const dialog = page.getByRole('dialog', { name: copy.transcript.title });
    await expect.element(dialog.getByText(copy.transcript.errorTitle)).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: en.errors.retry }));
    await expect.element(dialog.getByText('Pad the totals to two places')).toBeVisible();
    expect(h.loaded).toEqual([AGENT_SESSION, AGENT_SESSION]);
  });

  it('with no file open it asks for one', async () => {
    const h = harness({});
    await render(<BlamePanel path={null} lookUp={h.lookUp} loadTranscript={h.loadTranscript} />);
    await expect.element(page.getByText(copy.noFile.title)).toBeVisible();
    expect(h.asked).toEqual([]);
  });

  it("follows the editor's caret: the line it rests on is looked up, and an older answer never replaces a newer one", async () => {
    const wait = (ms: number) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      });
    const person = { sessionId: null, model: null, reviewer: null, laneId: null };
    const h = harness(
      {
        3: blameOf(3),
        4: blameOf(4, person),
        5: blameOf(5),
        6: blameOf(6, { commit: null, ...person, coAuthors: [] }),
        8: blameOf(8, person),
      },
      false,
      { 5: FOLLOW_DELAY_MS + 400 },
    );
    const panel = (cursorLine: number) => (
      <BlamePanel path={PATH} cursorLine={cursorLine} lookUp={h.lookUp} loadTranscript={h.loadTranscript} />
    );
    const screen = await render(panel(3));
    await expect.element(page.getByText(copy.byAgent)).toBeVisible();
    await expect.element(page.getByRole('textbox', { name: copy.line })).toHaveValue('3');
    await screen.rerender(panel(4));
    await expect.element(page.getByText(copy.byPerson)).toBeVisible();
    await expect.element(page.getByRole('textbox', { name: copy.line })).toHaveValue('4');
    // Line 5 answers slowly; the caret moves on to 6, whose answer comes first: 5's must not replace it.
    await screen.rerender(panel(5));
    await wait(FOLLOW_DELAY_MS + 100);
    await screen.rerender(panel(6));
    await expect.element(page.getByText(copy.notCommitted)).toBeVisible();
    await wait(600);
    await expect.element(page.getByText(copy.notCommitted)).toBeVisible();
    expect(page.getByText(copy.byAgent).elements()).toHaveLength(0);
    // A caret that only passes through a line (7) does not look it up.
    await screen.rerender(panel(7));
    await screen.rerender(panel(8));
    await expect.element(page.getByText(copy.byPerson)).toBeVisible();
    expect(h.asked).toEqual([3, 4, 5, 6, 8]);
  });
});
