/**
 * The Starters gallery's mock fragment (A5.8): serves the variants in src/mocks/starters.mock.ts and keeps what the
 * person publishes, so the gallery reads it back. Filters by level, kind and search like the server; only a `project`
 * starter starts a project (made in the code workspace, so the project list shows it).
 */
import { codeApi } from '../../contract/code.ts';
import type { CodeStarterSummary, startersApi } from '../../contract/index.ts';
import { createStartersMocks, MOCK_INSTRUCTIONS_PATH } from '../../../mocks/starters.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

const ORDER: Readonly<Record<CodeStarterSummary['level'], number>> = { personal: 0, org: 1, hub: 2 };

export const createStartersMock: MockFeature<typeof startersApi> = (mock) => {
  const data = mock.data.endpoints;
  const published: CodeStarterSummary[] = [];
  const all = (): readonly CodeStarterSummary[] => [...published, ...data.listCodeStarters.populated.starters];
  return {
    listCodeStarters: ({ query }, ctx) => {
      const variants = data.listCodeStarters;
      return mock.query('listCodeStarters', undefined, query, ctx, variants, (mode) => {
        if (mode === 'empty') return variants.empty;
        const needle = (query.search ?? '').trim().toLowerCase();
        const starters = all()
          .filter((s) => query.level === undefined || s.level === query.level)
          .filter((s) => query.kind === undefined || s.kind === query.kind)
          .filter(
            (s) => needle === '' || `${s.title} ${s.description} ${s.tags.join(' ')}`.toLowerCase().includes(needle),
          )
          .toSorted((a, b) => ORDER[a.level] - ORDER[b.level] || a.title.localeCompare(b.title));
        return { ...variants.populated, starters };
      });
    },
    publishCodeStarter: ({ body }, ctx) => {
      const variants = data.publishCodeStarter;
      return mock.mutation('publishCodeStarter', { level: body.level, title: body.title }, ctx, variants, () => {
        if (!data.listCodeStarters.populated.canPublish[body.level]) throw new ApiFailure(variants.error.error);
        const starter: CodeStarterSummary = {
          id: mock.newId(),
          level: body.level,
          kind: body.kind,
          title: body.title,
          description: body.description,
          tags: body.tags,
          paths: body.files.map((file) => file.path),
          hasInstructions: body.instructions !== '',
          builtIn: false,
          updatedAt: mock.iso(),
        };
        published.unshift(starter);
        return starter;
      });
    },
    startFromCodeStarter: ({ path, body }, ctx) => {
      const variants = data.startFromCodeStarter;
      return mock.mutation('startFromCodeStarter', { starterId: path.starterId }, ctx, variants, () => {
        const starter = all().find((s) => s.id === path.starterId);
        if (starter?.kind !== 'project') throw new ApiFailure(variants.error.error);
        const project = mock.code?.createProject({ name: body.name, source: { kind: 'empty' } });
        const files = starter.hasInstructions ? [...starter.paths, MOCK_INSTRUCTIONS_PATH] : starter.paths;
        return { projectId: project?.id ?? variants.success.projectId, files };
      });
    },
    // @gen:handlers
  };
};

/** The Starters gallery's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const startersMockFragment: MockFragment<typeof startersApi> = {
  // Starting a project makes it in the code workspace.
  needs: [codeApi],
  data: createStartersMocks,
  handlers: createStartersMock,
};
