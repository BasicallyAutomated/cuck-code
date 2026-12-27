/**
 * The `capability-gaps` folder (A5.14, DESIGN § Harness ideas 19: missing-tool reports): `report_missing_tool` files
 * the tool an agent needed and did not have, so a weekly summary shows an admin what to build next. It is the
 * existing capability-gap pattern: a LAST resort, honest that it does nothing for the person right now, and honest
 * when the report could not be recorded.
 *
 * Like `web`, the tool exists only where a host supplies the sink (`createCapabilityGapsToolSet`, passed in
 * `extraToolSets`: the server's capability-gaps store); the registered `toolset` is the folder's empty default, and
 * no surface profile lists the folder, so the tool is never offered first: an agent reaches it through `find_tools`
 * (which says it is "not offered") only after it searched for the tool it needs and found nothing.
 *
 * `report_issue` (2026-12-03) rides in the same folder when the host gives an `IssueSink`: an agent logs buggy,
 * odd or unexpected behaviour it hit (a tool failing, a hang, wrong output, a confusing refusal) and carries on. Unlike
 * `report_missing_tool` it IS offered in every session that has the folder (the host's extra sets), and as far as the
 * gate is concerned it only reads (`readOnly`), so no mode asks first: Plan, Ask and Auto alike. Every model is told
 * about it each turn (`REPORT_ISSUE_NOTE`: ../../loop/prepare.ts, and the engine runs' appended prompt).
 */
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';

export const REPORT_MISSING_TOOL = 'report_missing_tool';
/** The folder's name: no profile's `toolFolders` may list it (tests/unit/capability-gaps/registry.test.ts). */
export const CAPABILITY_GAPS_FOLDER = 'capability-gaps';

/** What the host answers: recorded (a new report, or one more of a known gap), or why not. */
export type GapReceipt =
  | { readonly recorded: true; readonly repeat: boolean }
  | { readonly recorded: false; readonly why: 'limit' | 'unavailable' };

/** What a host gives the tool. The host redacts, dedups per person and caps the day; the tool only asks. */
export interface CapabilityGapSink {
  report(
    gap: { readonly wanted: string; readonly blockedBy: string },
    options: { readonly sessionId: string; readonly projectId: string; readonly signal: AbortSignal },
  ): Promise<GapReceipt>;
}

const input = object({
  wanted: f.string(
    'The tool or capability you needed, in one sentence a maintainer can act on ("a tool that lists the rows of a ' +
      'Postgres table"). Describe the capability, not this conversation. No names, secrets or file contents.',
    { min: 8, max: 400 },
  ),
  blockedBy: f.string(
    'What you could not do without it, and what you tried first (the tools you searched with find_tools).',
    { min: 8, max: 600 },
  ),
});

/** The description is the whole interface (§ Tools): it says twice that the tool does not do the thing asked. */
export const REPORT_MISSING_TOOL_DESCRIPTION =
  'LAST RESORT: use this only after you searched with find_tools and tried the tools you have, and none can do ' +
  'what the person asked. It records that a tool was missing, for the people who maintain this system. It does NOT ' +
  'provide the tool, it does NOT do the task, and it does not make anything happen for the person now: so tell the ' +
  'person plainly what you could not do, and do not say you have asked for it or that it is coming. Recording a ' +
  'report is not a promise to build anything. Never reach for it first: a model that files a gap for a tool it ' +
  'simply did not look for fills the report with noise. The same gap is counted once per person, and a person ' +
  'can only file a few different gaps a day. If the answer says recorded: false, the report was NOT saved: say so ' +
  'and never claim it was.';

export const REPORT_ISSUE = 'report_issue';
/** What every model's system prompt says while `report_issue` is offered (kept short: it is sent each turn). */
export const REPORT_ISSUE_NOTE =
  'If you hit buggy, odd or unexpected behaviour in Cuck Code or its tools (a tool failing, a hang, wrong output, a ' +
  'confusing refusal), call report_issue with what happened, then work around it and carry on.';

export type IssueSeverity = 'low' | 'medium' | 'high';

/** One report of odd behaviour (the host formats and files it). */
export interface IssueReport {
  readonly what: string;
  readonly expected: string | null;
  readonly area: string | null;
  readonly severity: IssueSeverity;
  readonly workaround: string | null;
}

/** What the host answers: the report's id and where it went, or why it was not saved. */
export type IssueReceipt =
  | { readonly recorded: true; readonly id: string; readonly where: string }
  | { readonly recorded: false; readonly why: 'limit' | 'unavailable' };

/** What a host gives `report_issue` (the server posts the report in the coordination room). */
export interface IssueSink {
  report(
    issue: IssueReport,
    options: {
      readonly sessionId: string;
      readonly sessionTitle: string;
      readonly projectId: string;
      readonly signal: AbortSignal;
    },
  ): Promise<IssueReceipt>;
}

const issueInput = object({
  what: f.string('What happened, plainly: the tool or command, what it did, any error text. No secrets.', {
    min: 4,
    max: 2000,
  }),
  expected: f.string('What you expected instead.', { max: 800 }).optional(),
  area: f.string('The tool or area involved (a tool name, a screen, a command).', { max: 200 }).optional(),
  severity: f
    .enum('How much it got in the way: low, medium (the default) or high (it blocked you).', ['low', 'medium', 'high'])
    .optional(),
  workaround: f.string('The workaround you used, if any.', { max: 800 }).optional(),
});

export const REPORT_ISSUE_DESCRIPTION =
  'Logs buggy, odd or unexpected behaviour you ran into in this app or its tools (a tool failing, a hang, wrong ' +
  'output, a confusing refusal) for the people who maintain it. It runs at once in every mode, needs no approval and ' +
  'answers a short id. It fixes nothing: after it, work around the problem and carry on. If it answers recorded: ' +
  'false, the report was not saved.';

function reportIssueTool(sink: IssueSink) {
  return defineTool({
    name: REPORT_ISSUE,
    description: REPORT_ISSUE_DESCRIPTION,
    input: issueInput.schema,
    inputJsonSchema: issueInput.json,
    // A note for the maintainers, not a change to the project: it never asks in any mode (Plan included), or the
    // report of a hang would itself wait on a card.
    readOnly: true,
    effect: 'memory',
    tier: 1,
    target: () => 'issue report',
    async execute(context, value): Promise<AgentToolResult<unknown>> {
      let receipt: IssueReceipt;
      try {
        receipt = await sink.report(
          {
            what: value.what,
            expected: value.expected ?? null,
            area: value.area ?? null,
            severity: value.severity ?? 'medium',
            workaround: value.workaround ?? null,
          },
          {
            sessionId: context.session.id,
            sessionTitle: context.session.title,
            projectId: context.session.projectId,
            signal: context.signal,
          },
        );
      } catch {
        receipt = { recorded: false, why: 'unavailable' };
      }
      if (!receipt.recorded)
        return {
          ok: false,
          reason: receipt.why === 'limit' ? 'refused' : 'failed',
          message: `recorded: false. The report was not saved (${receipt.why === 'limit' ? 'too many room posts without progress' : 'it could not be recorded'}); carry on with your work.`,
        };
      return { ok: true, value: { recorded: true, id: receipt.id, where: receipt.where, note: 'Thanks. Carry on.' } };
    },
  });
}

/** `issues`: the host's sink for `report_issue` (none: the folder has only `report_missing_tool`). */
export function createCapabilityGapsToolSet(sink: CapabilityGapSink, issues: IssueSink | null = null): ToolSet {
  return defineToolSet(CAPABILITY_GAPS_FOLDER, () => [
    ...(issues === null ? [] : [reportIssueTool(issues)]),
    defineTool({
      name: REPORT_MISSING_TOOL,
      description: REPORT_MISSING_TOOL_DESCRIPTION,
      input: input.schema,
      inputJsonSchema: input.json,
      // Telemetry only: it writes one row to a table nothing treats as business truth, so it never asks in any mode
      // (plan mode included). A report that waited for a permission prompt would never be filed.
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'missing-tool report',
      async execute(context, value): Promise<AgentToolResult<unknown>> {
        let receipt: GapReceipt;
        try {
          receipt = await sink.report(
            { wanted: value.wanted, blockedBy: value.blockedBy },
            { sessionId: context.session.id, projectId: context.session.projectId, signal: context.signal },
          );
        } catch {
          return {
            ok: false,
            reason: 'failed',
            message: 'The report could not be recorded (recorded: false). Tell the person you could not do this.',
          };
        }
        if (!receipt.recorded) {
          return {
            ok: false,
            reason: receipt.why === 'limit' ? 'refused' : 'failed',
            message:
              receipt.why === 'limit'
                ? 'recorded: false. Not saved: too many different missing-tool reports today. Tell the person what you could not do; do not say it was filed.'
                : 'recorded: false. Not saved: the report could not be recorded. Tell the person what you could not do; do not say it was filed.',
          };
        }
        return {
          ok: true,
          value: {
            recorded: true,
            note:
              (receipt.repeat ? 'This gap was already on file; it was counted again. ' : '') +
              'Recorded for the maintainers. This does not provide the tool and nothing will happen for the person now: ' +
              'tell them what you could not do.',
          },
        };
      },
    }),
  ]);
}

export const toolset: ToolSet = defineToolSet(CAPABILITY_GAPS_FOLDER, () => []);
