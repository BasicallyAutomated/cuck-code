/**
 * Choices (ledger A2c.6; DESIGN § Front Pages › Layouts › Choices): a session proposes N options (variants, each
 * optionally a published page of the project), the person it belongs to looks them over and picks one, and the pick
 * goes back to that session as its next input, the way `ask_user`'s answer does.
 *
 * Who may do what, decided here and nowhere else:
 *   propose  the session's own person, working in the session's own project
 *   read     anyone who can see the project (the page opens for them; `canPick` says whether they may pick)
 *   pick     the session's own person only; the first pick wins (a compare-and-set on the row); a pick that could
 *            not reach the session is undone, so the choice stays open to try again
 *
 * The pick reaches the session through the sessions service (`reply`: the same door the person's own messages take,
 * so the session's mode, ceiling and busy checks apply), under a run key derived from the choice, so a repeated
 * delivery re-attaches to the turn instead of starting a second one.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { ChoiceOption, ChoicePickPart, ChoiceSet } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, HttpError, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { reply, sessionFor } from '../sessions/service.ts';
import { pickMessage } from './choice-text.ts';
import { previewsDb, type ChoiceRow, type PreviewsDb } from './repo.ts';

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 8;
const MAX_TITLE = 120;
const MAX_DETAIL = 1000;
const MAX_QUESTION = 1000;

/** What a proposal names for one option. */
export interface OptionDraft {
  readonly title: string;
  readonly description: string | null;
  readonly pageId: string | null;
}

function optionsOf(json: string): readonly ChoiceOption[] {
  return JSON.parse(json) as readonly ChoiceOption[];
}

/** The pick as the part its turn carries (A2c.6). */
function pickPart(row: ChoiceRow, option: ChoiceOption): ChoicePickPart {
  return {
    type: 'choice_pick',
    id: `choice-pick-${row.id}`,
    choiceId: row.id,
    question: row.question,
    option: { id: option.id, title: option.title, description: option.description },
    optionCount: optionsOf(row.options_json).length,
    pickedAt: (row.picked_at ?? new Date(0)).toISOString(),
  };
}

export class ChoiceService {
  readonly #app: AppServices;

  /**
   * Every method that takes a `db` runs its own queries on it (a root-handle query inside the caller's transaction
   * waits for itself on the one SQLite connection). The session reads (`sessionFor`, `reply`) are on the app's
   * handle, so callers hand the system handle (the routes' `db: 'system'`, ./access-port.ts).
   */
  constructor(app: AppServices) {
    this.#app = app;
  }

  /** Whether `principal` is the person the session belongs to (the one who may pick). */
  protected async isParticipant(principal: Principal, sessionId: string): Promise<boolean> {
    try {
      await sessionFor(this.#app, principal, sessionId);
      return true;
    } catch (error) {
      if (error instanceof HttpError && (error.code === 'not_found' || error.code === 'forbidden')) return false;
      throw error;
    }
  }

  /**
   * Delivers the pick to the session as its next input (the text the model reads), and as a `choice_pick` part the
   * turn carries from its start (`part`); throws when the session cannot take it now.
   */
  protected async deliver(principal: Principal, row: ChoiceRow, text: string, part?: ChoicePickPart): Promise<void> {
    const stop = new AbortController();
    const opening = part === undefined ? [] : [part];
    // The turn runs on the server and survives us leaving: read until the reply has started, then let go.
    for await (const event of reply(
      this.#app,
      principal,
      row.session_id,
      `choice-${row.id}`,
      text,
      stop.signal,
      0,
      {},
      opening,
    )) {
      if (event.type === 'message.created') break;
    }
    stop.abort();
  }

  #view(row: ChoiceRow, canPick: boolean): ChoiceSet {
    return {
      id: row.id,
      projectId: row.project_id,
      sessionId: row.session_id,
      question: row.question,
      options: optionsOf(row.options_json),
      status: row.status,
      pickedOptionId: row.picked_option,
      pickedAt: row.picked_at === null ? null : row.picked_at.toISOString(),
      createdAt: row.created_at.toISOString(),
      canPick: canPick && row.status === 'open',
    };
  }

  async propose(
    db: Kysely<CoreTables>,
    principal: Principal,
    input: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly question: string;
      readonly options: readonly OptionDraft[];
    },
  ): Promise<ChoiceSet> {
    const question = input.question.trim();
    if (question === '' || question.length > MAX_QUESTION) throw validation('Give the choice a question.');
    if (input.options.length < MIN_OPTIONS || input.options.length > MAX_OPTIONS) {
      throw validation(`A choice has ${String(MIN_OPTIONS)} to ${String(MAX_OPTIONS)} options.`);
    }
    const pdb = previewsDb(db);
    await openForCode(db, this.#app, principal, input.projectId, 'work');
    let session;
    try {
      session = await sessionFor(this.#app, principal, input.sessionId);
    } catch {
      throw forbidden('Only the session’s own person can put a choice to it.');
    }
    if (session.projectId !== input.projectId) throw forbidden('That session works on another project.');
    const options: ChoiceOption[] = [];
    for (const [index, draft] of input.options.entries()) {
      const title = draft.title.trim();
      if (title === '' || title.length > MAX_TITLE)
        throw validation(`Option ${String(index + 1)} needs a short title.`);
      if (draft.description !== null && draft.description.length > MAX_DETAIL) {
        throw validation(`Option ${String(index + 1)}'s description is too long.`);
      }
      if (draft.pageId !== null) await this.#assertPage(input.projectId, draft.pageId, index + 1, pdb);
      options.push({ id: `o${String(index + 1)}`, title, description: draft.description, pageId: draft.pageId });
    }
    const id = randomUUID();
    const row = await pdb
      .insertInto('preview_choices')
      .values({
        id,
        project_id: input.projectId,
        session_id: input.sessionId,
        asked_by: principal.userId,
        question,
        options_json: JSON.stringify(options),
        status: 'open',
        picked_option: null,
        picked_by: null,
        picked_at: null,
        created_at: this.#app.now(),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return this.#view(row, true);
  }

  async #assertPage(projectId: string, pageId: string, position: number, db: PreviewsDb): Promise<void> {
    const page = isUuid(pageId)
      ? await db.selectFrom('preview_pages').select('project_id').where('id', '=', pageId).executeTakeFirst()
      : undefined;
    if (page?.project_id !== projectId) {
      throw validation(`Option ${String(position)} names a page that is not one of this project’s.`);
    }
  }

  async #row(choiceId: string, db: PreviewsDb): Promise<ChoiceRow | undefined> {
    if (!isUuid(choiceId)) return undefined;
    return db.selectFrom('preview_choices').selectAll().where('id', '=', choiceId).executeTakeFirst();
  }

  /** The choice, for anyone who can see its project (others get "not found", never a hint it exists). */
  async get(db: Kysely<CoreTables>, principal: Principal, choiceId: string): Promise<ChoiceSet> {
    const row = await this.#row(choiceId, previewsDb(db));
    if (row === undefined) throw notFound('The choice');
    await openForCode(db, this.#app, principal, row.project_id, 'read');
    return this.#view(row, await this.isParticipant(principal, row.session_id));
  }

  async pick(db: Kysely<CoreTables>, principal: Principal, choiceId: string, optionId: string): Promise<ChoiceSet> {
    const pdb = previewsDb(db);
    const row = await this.#row(choiceId, pdb);
    if (row === undefined) throw notFound('The choice');
    await openForCode(db, this.#app, principal, row.project_id, 'read');
    if (!(await this.isParticipant(principal, row.session_id))) {
      throw forbidden('Only the person this session belongs to can pick.');
    }
    const option = optionsOf(row.options_json).find((candidate) => candidate.id === optionId);
    if (option === undefined) throw validation('That is not one of the options.');
    if (row.status === 'picked') {
      if (row.picked_option === optionId && row.picked_by === principal.userId) return this.#view(row, false);
      throw validation('This choice was already picked.');
    }
    const claimed = await pdb
      .updateTable('preview_choices')
      .set({ status: 'picked', picked_option: optionId, picked_by: principal.userId, picked_at: this.#app.now() })
      .where('id', '=', choiceId)
      .where('status', '=', 'open')
      .returningAll()
      .executeTakeFirst();
    if (claimed === undefined) throw validation('This choice was already picked.');
    try {
      await this.deliver(principal, claimed, pickMessage(row.question, option), pickPart(claimed, option));
    } catch (error) {
      await pdb
        .updateTable('preview_choices')
        .set({ status: 'open', picked_option: null, picked_by: null, picked_at: null })
        .where('id', '=', choiceId)
        .execute();
      throw error;
    }
    return this.#view(claimed, false);
  }
}
