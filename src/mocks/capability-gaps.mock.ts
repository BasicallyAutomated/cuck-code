/**
 * Stub data for missing-tool reports (GET /v1/capability-gaps). ALL capability-gaps mock data lives here.
 * `populated` is a small organisation's backlog with a weekly summary; `empty` has no gaps and no summary yet.
 */
import type { CapabilityGapsReport } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

const day = (n: number) => new Date(MOCK_EPOCH_MS - n * 86_400_000).toISOString();

export const getCapabilityGapsMock = {
  populated: {
    gaps: [
      {
        id: 'gap-001',
        wanted: 'A tool that lists the rows of a Postgres table.',
        blockedBy: 'Needed to check a migration; searched find_tools for "database" and "sql" and found nothing.',
        reports: 6,
        firstSeenAt: day(12),
        lastSeenAt: day(1),
      },
      {
        id: 'gap-002',
        wanted: 'A tool that resizes an image.',
        blockedBy: 'Could not shrink a screenshot before attaching it; only the image reader exists.',
        reports: 2,
        firstSeenAt: day(5),
        lastSeenAt: day(2),
      },
      {
        id: 'gap-003',
        wanted: 'A tool that reads a Figma file.',
        blockedBy: 'The design link could not be opened with the web tools.',
        reports: 1,
        firstSeenAt: day(3),
        lastSeenAt: day(3),
      },
    ],
    people: 3,
    summary: {
      weekStart: day(2).slice(0, 10),
      distinctGaps: 3,
      newGaps: 2,
      people: 3,
      reports: 9,
      top: [
        { wanted: 'A tool that lists the rows of a Postgres table.', reports: 6 },
        { wanted: 'A tool that resizes an image.', reports: 2 },
        { wanted: 'A tool that reads a Figma file.', reports: 1 },
      ],
    },
  },
  empty: { gaps: [], people: 0, summary: null },
  error: apiError('forbidden', 'Only an admin can read missing-tool reports.', 'mock-req-capability-gaps', false),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<CapabilityGapsReport>;

export function createCapabilityGapsMocks() {
  return {
    getCapabilityGaps: getCapabilityGapsMock,
    // @gen:mock-variants
  };
}
