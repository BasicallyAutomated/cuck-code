/**
 * The `previews` folder (A2c.1, A2c.3): `open_preview`, `publish_build` and `list_builds`, over a `PreviewAccess` the
 * HOST provides (the server's previews module: src/api/contract/previews.ts). They act on the session's own project
 * and as the person the session belongs to, so a share, a storage limit or the "works as a page" check refuses the
 * agent exactly as it refuses them. `open_preview` and `publish_build` are not reads: they go through the gate in the
 * person's mode (a sandbox is woken; a build is published, private until the person shares it). The registered
 * `toolset` is the folder's empty default: a host without previews offers none.
 */
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';

/** One published version, as the agent sees it. */
export interface BuildSummary {
  readonly version: number;
  readonly createdAt: string;
  readonly bytes: number;
  readonly files: number;
  readonly note: string | null;
}

export interface PageSummary {
  readonly pageId: string;
  readonly name: string;
  readonly currentVersion: number | null;
  readonly share: 'private' | 'people' | 'password' | 'public';
  readonly versions: readonly BuildSummary[];
}

/** A host's answer: a value, or why not (a refusal is the reason the person would see). */
export type PreviewAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'refused' | 'gap' | 'invalid' | 'failed'; readonly message: string };

/** What a host gives the previews tools: every call is for `projectId`, as the session's person. */
export interface PreviewAccess {
  /**
   * Wakes the project's live preview and answers a short-lived link to it (`/pv/…`), or why not. A project with no
   * live preview yet but a dev script has that set up first, and `setUp` says which.
   */
  openPreview(
    projectId: string,
    signal: AbortSignal,
  ): Promise<
    PreviewAnswer<{
      readonly url: string;
      readonly expiresAt: string;
      readonly setUp?: { readonly folder: string; readonly command: string; readonly port: number };
    }>
  >;
  /** Publishes a build folder (a new page, or a new version of `pageId`); refused when it needs a service or past a limit. */
  publishBuild(
    projectId: string,
    input: {
      readonly dir: string;
      readonly pageId: string | null;
      readonly name: string;
      readonly note: string | null;
    },
    signal: AbortSignal,
  ): Promise<PreviewAnswer<PageSummary>>;
  listBuilds(projectId: string, signal: AbortSignal): Promise<PreviewAnswer<readonly PageSummary[]>>;
  /**
   * Stops the project's live preview's dev server, or stops and wakes it again (the `preview_server` tool). The
   * answer carries the preview's state after the call. A host without this leaves it out and the tool is not offered.
   */
  controlLive?(
    projectId: string,
    action: 'stop' | 'restart',
    signal: AbortSignal,
  ): Promise<PreviewAnswer<{ readonly state: 'stopped' | 'starting' | 'running'; readonly port: number }>>;
  /**
   * Puts a choice to the session's person (A2c.6): options side by side on a Choices page; their pick comes back as
   * the session's next message. A host without choices leaves it out, and the tool is not offered.
   */
  proposeChoices?(
    projectId: string,
    sessionId: string,
    input: ChoiceProposal,
    signal: AbortSignal,
  ): Promise<PreviewAnswer<{ readonly choiceId: string; readonly link: string }>>;
}

/** One proposal: aligned lists (`details` and `pageIds` are per option, in order; an empty string means none). */
export interface ChoiceProposal {
  readonly question: string;
  readonly options: readonly string[];
  readonly details: readonly string[];
  readonly pageIds: readonly string[];
}

const openInput = object({});
const publishInput = object({
  dir: f.string('The build output folder, relative to the project (for example dist or build).', { min: 1, max: 400 }),
  pageId: f
    .string('Publish a NEW VERSION of this page (from list_builds); leave out for a new page.', { min: 36, max: 36 })
    .optional(),
  name: f.string('A new page’s name (ignored for a new version).', { min: 1, max: 80 }).optional(),
  note: f.string('What changed in this version, in a few words.', { max: 500 }).optional(),
});
const listInput = object({});
const choicesInput = object({
  question: f.string('What the person is choosing, one or two sentences.', { min: 1, max: 1000 }),
  options: f.strings('Two to eight short option titles (each up to 120 characters).', 8),
  details: f.strings('One short description per option, in the same order (an empty string for none).', 8).optional(),
  pageIds: f
    .strings(
      'Per option, in the same order: the id of a published page (from list_builds) the person can open to see it, or an empty string.',
      8,
    )
    .optional(),
});

const fail = (answer: { readonly reason: 'refused' | 'gap' | 'invalid' | 'failed'; readonly message: string }) =>
  ({ ok: false, reason: answer.reason, message: answer.message }) as const;

const serverInput = object({
  action: f.enum('What to do with the running dev server: "stop" it (the next visit wakes it again), or "restart" (stop and start it again in one call).', [
    'stop',
    'restart',
  ]),
});

export function createPreviewToolSet(access: PreviewAccess): ToolSet {
  const proposeChoices = access.proposeChoices?.bind(access);
  const controlLive = access.controlLive?.bind(access);
  return defineToolSet('previews', () => [
    ...(controlLive === undefined
      ? []
      : [
          defineTool({
            name: 'preview_server',
            description:
              "Stops or restarts the project's LIVE preview's dev server. 'stop' ends it on purpose (the port stops answering; the next visit or open_preview wakes it again); 'restart' stops and wakes it in one call, so no visit slips between. Use it when you changed something the dev server must pick up (a port, a start command, a config it read at boot) or to leave a preview quiet. A project with no live preview is refused, as it is in the panel.",
            input: serverInput.schema,
            inputJsonSchema: serverInput.json,
            readOnly: false,
            effect: 'execute',
            tier: 1,
            target: (input) => `live preview: ${input.action}`,
            async execute(context, input): Promise<AgentToolResult<unknown>> {
              const answer = await controlLive(context.session.projectId, input.action, context.signal);
              return answer.ok ? { ok: true, value: answer.value } : fail(answer);
            },
          }),
        ]),
    ...(proposeChoices === undefined
      ? []
      : [
          defineTool({
            name: 'propose_choices',
            description:
              'Puts a choice to the person as a Choices page: two to eight options side by side, each with a short ' +
              'title, an optional description and optionally a published page (publish each variant first, then pass its ' +
              'page id) they can open to look at it. Use it when there are several good ways forward and the person should ' +
              'decide. The turn ENDS here: their pick arrives as your next message, so do not continue the task after ' +
              'calling it and do not guess which they will pick. Tell them where the page is (the link in the result).',
            input: choicesInput.schema,
            inputJsonSchema: choicesInput.json,
            readOnly: false,
            effect: 'memory',
            tier: 1,
            target: (input) => `choices: ${input.question.slice(0, 60)}`,
            async execute(context, input): Promise<AgentToolResult<unknown>> {
              const answer = await proposeChoices(
                context.session.projectId,
                context.session.id,
                {
                  question: input.question,
                  options: input.options,
                  details: input.details ?? [],
                  pageIds: input.pageIds ?? [],
                },
                context.signal,
              );
              return answer.ok
                ? {
                    ok: true,
                    value: {
                      parked: true,
                      ...answer.value,
                      note: 'The turn is waiting for the person; their pick will be your next message.',
                    },
                  }
                : fail(answer);
            },
          }),
        ]),
    defineTool({
      name: 'open_preview',
      description:
        'Opens the project’s LIVE preview: wakes its sandbox, starts the dev server when the preview has a start command, ' +
        'and answers a link that works for about two hours. A project with no preview set up yet but a package.json dev ' +
        'script (a monorepo’s web app too) gets that dev server set up and started (`setUp` in the result names it); ' +
        'otherwise it is set up in the Code tab’s Previews panel (port and command), and without one it says so. ' +
        'The page is served under a per-viewer link path (/pv/<project>/c/<token>/), NOT at the site root, and the ' +
        'page’s own text is not rewritten: root-absolute URLs (/assets/x.js, /src/main.ts, Vite’s /@vite/client, a ' +
        '<base href="/">) miss it and 404. Use page-relative URLs (base \'./\', "homepage": "." in Create React App). ' +
        '`next dev` cannot work in a preview, nor can any dev server that writes root-absolute URLs: build a static ' +
        'export with page-relative URLs and preview or publish that instead. Do not register a service worker in a ' +
        'previewed page: the page runs at an opaque origin where registration is refused (and a guard that expects one ' +
        'breaks); the preview already revalidates its files on every load. The link is for the person; it is not a ' +
        'share (they share from the panel). It does not take a screenshot or read the page.',
      input: openInput.schema,
      inputJsonSchema: openInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 1,
      target: () => 'live preview',
      async execute(context): Promise<AgentToolResult<unknown>> {
        const answer = await access.openPreview(context.session.projectId, context.signal);
        return answer.ok ? { ok: true, value: answer.value } : fail(answer);
      },
    }),
    defineTool({
      name: 'publish_build',
      description:
        'Publishes a build folder as a page (a static site or a browser game), or as a new version of an existing page. ' +
        'Build the project first; the folder must hold an index.html and use relative paths. It is checked first: a build ' +
        'that needs a service (workers loaded from a URL, SharedArrayBuffer, IndexedDB) is refused with the reasons, and ' +
        'so is one past the storage limit (the refusal names whose limit). A new page is PRIVATE: only the person shares it. ' +
        'Rolling back is the person’s, in the publish dialog.',
      input: publishInput.schema,
      inputJsonSchema: publishInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 2,
      target: (input) =>
        input.pageId === undefined ? `publish ${input.dir}` : `publish ${input.dir} → ${input.pageId}`,
      async execute(context, input): Promise<AgentToolResult<unknown>> {
        const answer = await access.publishBuild(
          context.session.projectId,
          { dir: input.dir, pageId: input.pageId ?? null, name: input.name ?? input.dir, note: input.note ?? null },
          context.signal,
        );
        return answer.ok ? { ok: true, value: answer.value } : fail(answer);
      },
    }),
    defineTool({
      name: 'list_builds',
      description:
        'Lists the project’s published pages: each page’s id, name, how it is shared, the version a visit gets, and its ' +
        'versions (newest first, with size and note). An empty list means nothing is published yet.',
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: () => 'published pages',
      async execute(context): Promise<AgentToolResult<unknown>> {
        const answer = await access.listBuilds(context.session.projectId, context.signal);
        return answer.ok ? { ok: true, value: { pages: answer.value } } : fail(answer);
      },
    }),
  ]);
}

export const toolset: ToolSet = defineToolSet('previews', () => []);
