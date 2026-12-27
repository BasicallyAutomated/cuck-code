/**
 * The `lanes` folder (A2.21): `list_lanes`, the lanes view for the model, and `mark_lane_ready` (merge back). Over the host's lane service
 * (server/features/lanes on the hub), attached as `LANES`.
 */
import { defineTool, defineToolSet, type AgentToolResult } from '../types.ts';
import { hostExtension, hostExtensionOf, objectInput } from '../agents/extension.ts';

export interface LaneListing {
  readonly id: string;
  readonly title: string;
  readonly branch: string;
  readonly base: string;
  readonly status: string;
  /** Commits ahead of / behind the base; null when git could not say. */
  readonly ahead: number | null;
  readonly behind: number | null;
  readonly claims: readonly string[];
  readonly overlaps: readonly { readonly laneId: string; readonly title: string; readonly paths: readonly string[] }[];
  readonly testState: string | null;
  readonly mergeReady: boolean;
  readonly workers: readonly string[];
  /** Where its merge back stands (working, ready, checking, waiting, conflict, failed, merged), and why. */
  readonly merge?: {
    readonly state: string;
    readonly reason: string | null;
    readonly files: readonly string[];
    readonly commit: string | null;
  };
}

export interface LanesToolPort {
  list(projectId: string): Promise<readonly LaneListing[]>;
  /**
   * Merge back: the lane `sessionId` works in joins the project's merge queue (its committed work, gated, onto its
   * base). Absent: the host has no merge queue, and `mark_lane_ready` is not offered.
   */
  markReady?(
    sessionId: string,
  ): Promise<{ readonly ok: true; readonly lane: LaneListing } | { readonly ok: false; readonly reason: string }>;
}

export const LANES = hostExtension<LanesToolPort>('lanes');

const input = objectInput(
  { includeClosed: { type: 'boolean', description: 'Also list merged and abandoned lanes (default false).' } },
  [],
);

const readyInput = objectInput({}, []);

export const toolset = defineToolSet('lanes', (context) => {
  const port = hostExtensionOf(context.ports, LANES);
  if (port === null) return [];
  return [
    defineTool({
      name: 'list_lanes',
      description:
        'Lists this project’s lanes (a branch, its own working tree and who works it): each lane’s branch and base, status, commits ahead of and behind its base, the paths it claims, which other lanes claim the same paths (claims warn, they never block), its last background test state and whether it is ready to merge. Merged and abandoned lanes only with includeClosed.',
      input: input.schema,
      inputJsonSchema: input.json,
      readOnly: true,
      effect: 'vcs',
      tier: 1,
      target: () => 'lanes',
      async execute(run, args): Promise<AgentToolResult<readonly LaneListing[]>> {
        const lanes = await port.list(run.session.projectId);
        const open =
          args.includeClosed === true
            ? lanes
            : lanes.filter((lane) => lane.status !== 'merged' && lane.status !== 'abandoned');
        return { ok: true, value: open };
      },
    }),
    ...(port.markReady === undefined
      ? []
      : [
          defineTool({
            name: 'mark_lane_ready',
            description:
              'Merge back: puts YOUR lane in the project’s merge queue, so its branch goes back to its base (usually main). Call it once your work is committed on the lane’s branch and checked, as your last step. It merges what is committed (uncommitted changes refuse it) and only on the project’s checks passing for the merged result; the base moves only while the project folder is clean and nobody’s turn runs there (meanwhile the lane waits, and says why). A conflict comes back to you with the files: merge or rebase the base into your branch, resolve, check again, and call this again. Answers the lane with its merge state.',
            input: readyInput.schema,
            inputJsonSchema: readyInput.json,
            readOnly: false,
            effect: 'vcs',
            tier: 1,
            target: () => 'merge back',
            async execute(run): Promise<AgentToolResult<LaneListing>> {
              const marked = await port.markReady?.(run.session.id);
              if (marked === undefined) return { ok: false, reason: 'gap', message: 'no merge queue here' };
              return marked.ok
                ? { ok: true, value: marked.lane }
                : { ok: false, reason: 'refused', message: marked.reason };
            },
          }),
        ]),
  ];
});
