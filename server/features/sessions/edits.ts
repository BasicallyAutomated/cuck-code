/**
 * The session side of per-hunk review (./review.ts): an edit's card goes out on the reply's stream with a
 * `review_hunk` card for each of its hunks (an id that stays as it is decided), and waits in the live registry. The
 * person decides hunks one at a time (`reviewCodeHunk` on a hunk's card, or `decideCodeEdit` naming hunks) and/or the
 * rest at once (`decideCodeEdit`'s `decision`: Accept all / Reject all decide only the hunks still waiting). The edit
 * waits until every hunk is decided, then only the accepted ones are written. A stopped turn rejects what still waits
 * (nothing is written).
 */
import type { Mode } from '@cuckcode/agent-runtime';
import type {
  DecideCodeEditRequest,
  FileEditHunk,
  FileEditPart,
  HunkDecision,
  ReviewCodeHunkRequest,
  ReviewHunkPart,
  ReviewVerdictStatus,
} from '../../../src/api/contract/index.ts';
import { notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { liveTurnsOf, type EditWaiter, type LiveTurns } from './live.ts';
import type { EditDecision, EditReviewDeps } from './review.ts';
import { randomUUID } from 'node:crypto';

type Decided = Exclude<HunkDecision, 'pending'>;

/** A pending edit as it stands: its card and its hunks' cards (their notes with them). Changed as hunks are decided. */
interface EditUnderReview {
  edit: FileEditPart;
  cards: readonly ReviewHunkPart[];
}

const VERDICT: Readonly<Record<HunkDecision, ReviewVerdictStatus>> = {
  pending: 'pending',
  accepted: 'approved',
  rejected: 'changes_requested',
};

/** The id of the review card of an edit's hunk: the same however often the card goes out. */
export const hunkCardId = (editId: string, index: number): string => `${editId}.hunk-${String(index)}`;

/** Each hunk of `edit` as the person's review card: its verdict is the hunk's decision; `notes` by position. */
export function hunkCards(edit: FileEditPart, notes: readonly (string | null)[] = []): ReviewHunkPart[] {
  return edit.hunks.map(({ index, decision, oldStart, oldLines, newStart, newLines, lines }, position) => ({
    type: 'review_hunk',
    id: hunkCardId(edit.id, index),
    path: edit.path,
    hunk: { oldStart, oldLines, newStart, newLines, lines },
    by: 'person',
    verdict: VERDICT[decision],
    comment: notes[position] ?? null,
  }));
}

/**
 * `edit` with the `named` hunks decided as named and, given `rest`, every hunk still waiting decided so; an earlier
 * decision stands unless named again. Decided whole once no hunk waits: applied when any hunk is accepted.
 */
export function decideHunks(edit: FileEditPart, named: ReadonlyMap<number, Decided>, rest?: Decided): FileEditPart {
  const hunks = edit.hunks.map((hunk): FileEditHunk => ({
    ...hunk,
    decision: named.get(hunk.index) ?? (hunk.decision === 'pending' ? (rest ?? 'pending') : hunk.decision),
  }));
  const decisions = hunks.map((hunk) => hunk.decision);
  return {
    ...edit,
    hunks,
    status: decisions.includes('pending') ? 'pending' : decisions.includes('accepted') ? 'applied' : 'rejected',
  };
}

/** The person's notes on `review`'s hunks, by hunk index (what the agent is told with its write's answer). */
const notesOf = (review: EditUnderReview): ReadonlyMap<number, string> =>
  new Map(
    review.cards.flatMap((card, position) => {
      const index = review.edit.hunks[position]?.index;
      return card.comment === null || card.comment.trim() === '' || index === undefined
        ? []
        : [[index, card.comment.trim()] as const];
    }),
  );

const show = (live: LiveTurns, runKey: string, part: FileEditPart | ReviewHunkPart): void => {
  live.emit(runKey, { type: 'part', turnId: runKey, part });
};

/** The hunk cards that differ from how they last went out. */
const changedCards = (before: readonly ReviewHunkPart[], after: readonly ReviewHunkPart[]): ReviewHunkPart[] =>
  after.filter((card, position) => {
    const was = before[position];
    return was?.verdict !== card.verdict || was.comment !== card.comment;
  });

export function editReview(
  services: AppServices,
  runKey: string,
  sessionId: string,
  modeNow: () => Promise<Mode>,
): EditReviewDeps {
  const live = liveTurnsOf(services);
  // Each edit put up for review, until its decided card goes out (`update`).
  const reviews = new Map<string, EditUnderReview>();
  return {
    modeNow,
    newId: randomUUID,
    update(part) {
      // The edit decided (written, rejected, or stopped): its card, then its hunks' cards that changed with it.
      show(live, runKey, part);
      const before = reviews.get(part.id)?.cards ?? [];
      reviews.delete(part.id);
      const after = hunkCards(
        part,
        before.map((card) => card.comment),
      );
      for (const card of changedCards(before, after)) show(live, runKey, card);
    },
    propose(part, signal) {
      const review: EditUnderReview = { edit: part, cards: hunkCards(part) };
      reviews.set(part.id, review);
      show(live, runKey, part);
      for (const card of review.cards) show(live, runKey, card);
      return new Promise<EditDecision>((resolve) => {
        // A stop rejects what still waits, and the edit leaves the registry (a late decision finds none).
        const stop = (): void => {
          live.decideEdit(sessionId, part.id, new Set());
          resolve({ accepted: new Set(), notes: notesOf(review) });
        };
        signal.addEventListener('abort', stop, { once: true });
        live.waitEdit(part.id, {
          sessionId,
          runKey,
          review,
          hunkIds: review.cards.map((card) => card.id),
          // Called once `decide` has recorded the last decision (and its note) on `review`.
          resolve: (accepted) => {
            signal.removeEventListener('abort', stop);
            resolve({ accepted, notes: notesOf(review) });
          },
        });
      });
    },
  };
}

/**
 * Records decisions on a waiting edit: its changed hunk cards go out, and the edit's card while it still waits; once
 * every hunk is decided the edit is resolved with the accepted ones (its decided card goes out with the write).
 */
function decide(
  live: LiveTurns,
  target: { readonly sessionId: string; readonly editId: string; readonly waiter: EditWaiter },
  named: ReadonlyMap<number, Decided>,
  rest?: Decided,
  /** The person's notes given with these decisions, by hunk position (null: the note taken back). */
  notes: ReadonlyMap<number, string | null> = new Map(),
): EditUnderReview {
  const { sessionId, editId, waiter } = target;
  const review = waiter.review as EditUnderReview;
  const edit = decideHunks(review.edit, named, rest);
  const cards = hunkCards(
    edit,
    review.cards.map((card, position) => (notes.has(position) ? (notes.get(position) ?? null) : card.comment)),
  );
  const changed = changedCards(review.cards, cards);
  review.edit = edit;
  review.cards = cards;
  for (const card of changed) show(live, waiter.runKey, card);
  if (edit.status === 'pending') show(live, waiter.runKey, edit);
  else
    live.decideEdit(
      sessionId,
      editId,
      new Set(edit.hunks.filter((hunk) => hunk.decision === 'accepted').map((hunk) => hunk.index)),
    );
  return review;
}

/** `decideCodeEdit`: the card as decided so far (the write itself lands on the stream as the card's update). */
export function decideEdit(
  services: AppServices,
  sessionId: string,
  editId: string,
  request: DecideCodeEditRequest,
): FileEditPart {
  const live = liveTurnsOf(services);
  const waiter = live.pendingEdit(sessionId, editId);
  if (waiter === null) throw notFound('The edit');
  const named = new Map((request.hunks ?? []).map((hunk) => [hunk.index, hunk.decision]));
  const rest = request.decision === undefined ? undefined : request.decision === 'accept' ? 'accepted' : 'rejected';
  // A hunk named with the person's note (the edit card's Reject): kept on its card, and told to the agent.
  const { hunks } = (waiter.review as EditUnderReview).edit;
  const notes = new Map(
    (request.hunks ?? []).flatMap(({ index, comment }) => {
      const position = hunks.findIndex((hunk) => hunk.index === index);
      return comment === undefined || position < 0 ? [] : [[position, comment] as const];
    }),
  );
  return decide(live, { sessionId, editId, waiter }, named, rest, notes).edit;
}

/** `reviewCodeHunk`: one hunk of a waiting edit approved or sent back (with the person's note), by its card's id. */
export function reviewHunk(
  services: AppServices,
  sessionId: string,
  hunkId: string,
  request: ReviewCodeHunkRequest,
): ReviewHunkPart {
  const live = liveTurnsOf(services);
  const found = live.editOfHunk(sessionId, hunkId);
  const hunk = found === null ? undefined : (found.waiter.review as EditUnderReview).edit.hunks[found.position];
  if (found === null || hunk === undefined) throw notFound('The hunk');
  const { editId, position, waiter } = found;
  const decision: Decided = request.verdict === 'approved' ? 'accepted' : 'rejected';
  const review = decide(
    live,
    { sessionId, editId, waiter },
    new Map([[hunk.index, decision]]),
    undefined,
    new Map([[position, request.comment ?? null]]),
  );
  // The card as it now stands (`decide` changed it in place).
  const card = review.cards[position];
  if (card === undefined) throw notFound('The hunk');
  return card;
}
