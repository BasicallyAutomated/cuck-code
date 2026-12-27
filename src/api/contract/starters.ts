/**
 * Starters and galleries (A5.8; DESIGN.md § Further ideas 6): templates a person starts a code project from, at three
 * levels: the HUB's (everyone's, built in or published by a server admin), the ORGANISATION's (its members'; its
 * `projects.manage` holders publish) and a person's own (PERSONAL). A starter of another organisation or another
 * person is never listed and reads as `not_found`, exactly as a missing one does.
 *
 *  - The gallery is the caller's: personal first, then the organisation's, then the hub's, each by title.
 *  - Starting a project from one (`kind: 'project'` only) makes a new project in the caller's organisation (or their
 *    personal space without one) holding the starter's files plus `AGENTS.md` written from its instructions.
 *  - `automation` and `front-page` starters are listed, but nothing starts from them yet (`conflict`
 *    `not_a_project`): their consumers are not built.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export const CODE_STARTER_LEVELS = ['hub', 'org', 'personal'] as const;
export type CodeStarterLevel = (typeof CODE_STARTER_LEVELS)[number];

export const CODE_STARTER_KINDS = ['project', 'automation', 'front-page'] as const;
export type CodeStarterKind = (typeof CODE_STARTER_KINDS)[number];

export interface CodeStarterFile {
  /** Relative to the project root, forward slashes, never `..`, absolute or inside `.git`. */
  readonly path: string;
  readonly content: string;
}

/** A gallery entry (its files are named, not sent). */
export interface CodeStarterSummary {
  readonly id: Id;
  readonly level: CodeStarterLevel;
  readonly kind: CodeStarterKind;
  readonly title: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly paths: readonly string[];
  /** Whether it writes an `AGENTS.md` from its instructions. */
  readonly hasInstructions: boolean;
  /** Built into the server (a hub starter nobody published). */
  readonly builtIn: boolean;
  readonly updatedAt: IsoTimestamp;
}

export interface CodeStarterGallery {
  readonly starters: readonly CodeStarterSummary[];
  /** The levels the caller may publish at. */
  readonly canPublish: Readonly<Record<CodeStarterLevel, boolean>>;
}

export interface CodeStarterGalleryQuery {
  readonly level?: CodeStarterLevel;
  readonly kind?: CodeStarterKind;
  readonly search?: string;
}

export interface PublishCodeStarterRequest {
  readonly level: CodeStarterLevel;
  readonly kind: CodeStarterKind;
  readonly title: string;
  readonly description: string;
  readonly instructions: string;
  readonly files: readonly CodeStarterFile[];
  readonly tags: readonly string[];
}

export interface StartFromCodeStarterRequest {
  /** The new project's name. */
  readonly name: string;
}

export interface CodeStarterStarted {
  readonly projectId: Id;
  /** Every file written, `AGENTS.md` included. */
  readonly files: readonly string[];
}

// @gen:types

export const startersApi = defineApi({
  endpoints: {
    listCodeStarters: endpoint.get('/v1/code/starters').query<CodeStarterGalleryQuery>().returns<CodeStarterGallery>(),
    publishCodeStarter: endpoint
      .post('/v1/code/starters')
      .body<PublishCodeStarterRequest>()
      .returns<CodeStarterSummary>(),
    startFromCodeStarter: endpoint
      .post('/v1/code/starters/:starterId/projects')
      .body<StartFromCodeStarterRequest>()
      .returns<CodeStarterStarted>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listCodeStarters: (query: CodeStarterGalleryQuery = {}, options?: RequestOptions) =>
      request('listCodeStarters', { query }, options),
    publishCodeStarter: (body: PublishCodeStarterRequest, options?: RequestOptions) =>
      request('publishCodeStarter', { body }, options),
    startFromCodeStarter: (starterId: Id, body: StartFromCodeStarterRequest, options?: RequestOptions) =>
      request('startFromCodeStarter', { path: { starterId }, body }, options),
    // @gen:client
  }),
});
