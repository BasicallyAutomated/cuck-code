/**
 * Parent by request on Claude Code (A5.62, A5.64; 2026-11-23, then).
 *
 * A Claude Code run of a session (the owner's subscription) is a parent like this app's own agent: it is lent the
 * crew's tools (./engine-run-tools.ts), and where the person has models to name from those include `start_subagent`'s
 * `model` and `escalate` and `message_subagent` (./worker-models.ts › `workerToolsFor`). A worker it names runs on
 * this app's own agent on that model (./crew-on-claude-code.ts never sends one to the Claude account), in the session's
 * tree, in a mode never above the session's, its actions asked as the session's cards, on its crew card with its
 * model, rounds, escalations and spend.
 *
 * A worker's agent is `start_subagent`'s `harness` (2026-11-29), which the pointer names: `cuck-code` runs it on
 * this app's agent on its `model` or the project's default worker model, `claude-code` as Claude Code on the
 * project's account; without it, as before (a named model on this app's agent, none on Claude Code).
 *
 * There is no switch: the person just asks. The procedure is ONE text, the built-in `parent-by-request` skill
 * (@cuckcode/agent-runtime/subagents), which a Claude Code run loads through this app's lent `use_skill` (so a
 * project's or organisation's own version replaces it there too). A run lent the worker tools gets:
 *
 *  - the POINTER, appended to its `--append-system-prompt` (./service.ts › `engineRunToolsFor` sets it as the run's
 *    `prompt`): when to direct a worker, and that the workers and the procedure are this app's, not Claude Code's own
 *    Task and Skill tools;
 *  - on a person's plain request for one, or their `/parent-by-request qwen 3.8`, a line after
 *    their words in the turn's message that names the worker they asked for and says to load the procedure first. A
 *    `/parent-by-request` message is reworded, so Claude Code never reads it as one of its own slash commands.
 *
 * A run without those tools (a crew member's, which has no crew of its own, or a session whose host names no worker)
 * gets neither.
 */
import { knownCatalogue } from '@cuckcode/model-routing';
import { parseSlash } from '@cuckcode/agent-runtime/skills';
import { matchWorkerModel, PARENT_BY_REQUEST, PARENT_BY_REQUEST_SKILL } from '@cuckcode/agent-runtime/subagents';

/** The lent tool only a crew with a worker resolver offers: the sign that the run may direct workers. */
const WORKER_FOLLOW_UP = 'message_subagent';

/** What a Claude Code parent is told in its system prompt (see the header). Plain words a model reads. */
export const CLAUDE_PARENT_POINTER = [
  '## Parent by request',
  `${PARENT_BY_REQUEST_SKILL.description} The workers are this app's crew (list_models for what each reachable model is ` +
    'good for and how best to use it, ' +
    'start_subagent with model, wait_for_subagent, message_subagent), not your own Task tool; the procedure is this app’s use_skill ' +
    `${PARENT_BY_REQUEST}, not your own Skill tool: load it before you start a worker, and follow it.`,
  'For any other request, do the work yourself as usual: no worker unless one is asked for.',
  'Which agent runs a worker is start_subagent’s `harness`, whatever its model: `harness: "cuck-code"` runs it on this ' +
    'app’s own agent (not your Claude plan), on `model` or, with none, the project’s default worker model ' +
    '(list_models marks it); `harness: "claude-code"` runs it as Claude Code on the project’s Claude account, on ' +
    '`model` if you give a Claude Code one (fable, opus, sonnet, haiku, opusplan or a claude-… id). Without `harness`, ' +
    'a worker you name a model for runs on this app’s agent, and one you name none for runs as Claude Code.',
].join('\n');

/** The pointer for a run lent `toolNames`, or null when the run cannot direct workers (no worker resolver, no crew). */
export function claudeParentPrompt(toolNames: readonly string[]): string | null {
  return toolNames.includes(WORKER_FOLLOW_UP) ? CLAUDE_PARENT_POINTER : null;
}

/** What follows the person's words when they asked for a worker, and whether they typed the command. */
export interface ParentRequest {
  readonly line: string;
  /** The person typed `/parent-by-request …`: the message is reworded rather than sent as a slash command. */
  readonly slash: boolean;
}

/** No worker named after `/parent-by-request`: the skill's own words for one ("a cheaper model", no name). */
const UNNAMED = 'a cheaper model';

/** What the person asked for: `/parent-by-request <words>`, or a plain request the skill's trigger reads. */
function askedOf(content: string): { readonly asked: string; readonly slash: boolean } | null {
  const slash = parseSlash(content);
  if (slash?.name === PARENT_BY_REQUEST) return { asked: slash.args === '' ? UNNAMED : slash.args, slash: true };
  const asked = PARENT_BY_REQUEST_SKILL.trigger?.(content) ?? null;
  return asked === null ? null : { asked, slash: false };
}

/**
 * The request line for one reply's run, from the person's message and the names of the tools it is lent: null when
 * the run cannot direct workers, or the person asked for none.
 */
export function parentRequestFor(content: string, lentToolNames: readonly string[]): ParentRequest | null {
  if (!lentToolNames.includes(WORKER_FOLLOW_UP)) return null;
  const found = askedOf(content);
  if (found === null) return null;
  return {
    slash: found.slash,
    line:
      `(This asks you to direct a worker: ${found.asked}. Before you start, load this app's skill ` +
      `${PARENT_BY_REQUEST} with its use_skill tool, arguments "${found.asked}", and follow it.)`,
  };
}

/**
 * The person's words with the request line after them (unchanged when they asked for no worker). A
 * `/parent-by-request` message is said in words instead, since Claude Code would take it for its own command.
 */
export function withParentRequest(content: string, request: ParentRequest | null): string {
  if (request === null) return content;
  const said = request.slash ? `The person typed this app's ${PARENT_BY_REQUEST} command.` : content;
  return `${said}\n\n${request.line}`;
}

/** The shipped catalogue's Claude models, as the matcher reads them (every one "reachable": this only names). */
const CLAUDE_MODELS = knownCatalogue()
  .filter((entry) => entry.vendor === 'anthropic')
  .map((entry) => ({ modelId: entry.id, displayName: entry.displayName, tier: entry.tier, reachable: true }));

/**
 * The catalogue id of the model a Claude Code parent runs on: what its `init` said (`claude-opus-5-5`, maybe with a
 * context suffix such as `[1m]`), else what the person picked (`opus`, `claude-sonnet-5-5`), through the one forgiving
 * matcher (an alias is its family's newest); null when neither names a Claude model this app prices.
 */
export function claudeParentModelId(name: string | null): string | null {
  const bare = name?.replace(/\[[^\]]*\]$/, '').trim() ?? '';
  if (bare === '') return null;
  const match = matchWorkerModel(bare, CLAUDE_MODELS);
  return match.ok ? match.model.modelId : null;
}
