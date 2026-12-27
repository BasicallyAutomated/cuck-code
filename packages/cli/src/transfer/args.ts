/**
 * `{command} transfer` arguments (its own small grammar, like `import` and `worker`):
 *
 *   transfer [export] [<folder>] [--from-claude] [--project <path>] [--claude-home <dir>]
 *            [--include user-instructions,local-instructions] [--source <slug>]… [--all-sources]
 *            [--transcripts K] [--turns M] [--result-kb N] [--workflow-runs N]
 *            [--exclude <glob>]… [--no-plans | --plans-only] [--no-ledger] [--parent | --parent-item <id>…]
 *            [--no-parent-instructions] [--keep-history] [--no-uncommitted]
 *            [--out <file.zip> | --to <server>] [--pin <sha256>] [--password-stdin] [--project-id <id>] [--analysis]
 *            [--no-knowledge] [--continue] [--yes] [--json]
 *
 * Choosing what goes (D11–D14): `--exclude` (repeatable) drops the items whose id or short id matches the glob (a memory
 * file's or plan's name, a transcript's session id, a workflow run's id); `--no-plans` / `--no-ledger` turn a part off; `--plans-only` sends only the plans the newest chats name, to an
 * existing project (a refresh);
 * `--parent` packs every chat, note and run an ancestor folder's Claude Code folder holds for this repo, `--parent-item`
 * one of them by id; the ancestors' CLAUDE.md / AGENTS.md go by default (`--no-parent-instructions` skips them); a git
 * folder goes with its history unless the scan finds a secret in it (`--keep-history` carries it anyway), and its
 * uncommitted work on its own branch (`--no-uncommitted` leaves it behind).
 *
 * `export` (or `--out`) only writes the bundle; otherwise it is uploaded to `--to`, or the configured server. An
 * `https://` server is a served page (./served.ts): `--pin` names its certificate's fingerprint, `--password-stdin`
 * reads its password from stdin.
 */
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  CLAUDE_TRANSFER_MAX_BOUNDS,
  type ClaudeTransferBounds,
} from '../../../../src/api/contract/index.ts';
import { say } from '../copy.ts';
import { CliError, EXIT } from '../exit.ts';
import { normalizePin } from '../worker/pin.ts';

export interface TransferArgs {
  readonly help: boolean;
  /** `export` or `--out`: write the zip, upload nothing. */
  readonly exportOnly: boolean;
  readonly project: string | null;
  readonly claudeHome: string | null;
  readonly userInstructions: boolean;
  /** `--include local-instructions`: pack CLAUDE.local.md files too (private, so only on request). */
  readonly localInstructions: boolean;
  /** The repo's other Claude Code folders to pack (`--source <slug>`, repeatable; `--all-sources`); none by default. */
  readonly sources: 'all' | readonly string[];
  readonly bounds: ClaudeTransferBounds;
  /** `--exclude <glob>`, as given (D11). */
  readonly exclude: readonly string[];
  /** `--no-plans` / `--no-ledger`. */
  readonly plans: boolean;
  readonly ledger: boolean;
  /** `--plans-only`: the bundle holds only the plans the exported chats name (a refresh of an existing project). */
  readonly plansOnly: boolean;
  /** A parent folder's matching items (D12): none (default), all (`--parent`), or by id (`--parent-item`). */
  readonly parent: 'none' | 'all' | readonly string[];
  /** Ancestor CLAUDE.md / AGENTS.md (D13; default on). */
  readonly parentInstructions: boolean;
  /** `--keep-history`: carry the history although its scan found something (D14). */
  readonly keepHistory: boolean;
  /** Uncommitted work on its branch (D14; default on). */
  readonly uncommitted: boolean;
  readonly out: string | null;
  readonly to: string | null;
  /** `--pin`: the served page's certificate fingerprint, normalized (64 lowercase hex digits). */
  readonly pin: string | null;
  readonly passwordStdin: boolean;
  readonly projectId: string | null;
  readonly analysis: boolean;
  readonly indexKnowledge: boolean;
  readonly continueSession: boolean;
  readonly yes: boolean;
  readonly json: boolean;
}

const INCLUDES = ['user-instructions', 'local-instructions'] as const;
type BoundFlag = '--transcripts' | '--turns' | '--result-kb' | '--workflow-runs';
const BOUND_FLAGS: Readonly<Record<BoundFlag, { readonly key: keyof ClaudeTransferBounds; readonly unit: number }>> = {
  '--transcripts': { key: 'transcriptSessions', unit: 1 },
  '--turns': { key: 'turnsPerSession', unit: 1 },
  '--result-kb': { key: 'maxResultBytes', unit: 1024 },
  '--workflow-runs': { key: 'maxWorkflowRuns', unit: 1 },
};
const isBoundFlag = (flag: string): flag is BoundFlag => flag in BOUND_FLAGS;

export function parseTransferArgs(argv: readonly string[]): TransferArgs {
  const bounds: Record<keyof ClaudeTransferBounds, number> = { ...CLAUDE_TRANSFER_DEFAULT_BOUNDS };
  let help = false;
  let exportWord = false;
  let project: string | null = null;
  let claudeHome: string | null = null;
  let userInstructions = false;
  let localInstructions = false;
  let allSources = false;
  const sourceSlugs: string[] = [];
  const exclude: string[] = [];
  let plans = true;
  let ledger = true;
  let plansOnly = false;
  let parentAll = false;
  const parentItems: string[] = [];
  let parentInstructions = true;
  let keepHistory = false;
  let uncommitted = true;
  let out: string | null = null;
  let to: string | null = null;
  let pin: string | null = null;
  let passwordStdin = false;
  let projectId: string | null = null;
  let analysis = false;
  let indexKnowledge = true;
  let continueSession = false;
  let yes = false;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i] ?? '';
    const value = (): string => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--'))
        throw new CliError(EXIT.usage, say('transfer.missingValue', { flag }));
      i += 1;
      return next;
    };
    if (flag === '--help' || flag === '-h') help = true;
    else if (flag === '--from-claude') continue;
    else if (flag === '--project') project = value();
    else if (flag === '--claude-home' || flag === '--claude-dir') claudeHome = value();
    else if (flag === '--include') {
      for (const part of value().split(',')) {
        if (!INCLUDES.some((known) => known === part))
          throw new CliError(EXIT.usage, say('transfer.unknownInclude', { part }));
        if (part === 'local-instructions') localInstructions = true;
        else userInstructions = true;
      }
    } else if (flag === '--user-instructions') userInstructions = true;
    else if (flag === '--source') sourceSlugs.push(value());
    else if (flag === '--all-sources') allSources = true;
    else if (flag === '--exclude') exclude.push(value());
    else if (flag === '--no-plans') plans = false;
    else if (flag === '--plans-only') plansOnly = true;
    else if (flag === '--no-ledger') ledger = false;
    else if (flag === '--parent') parentAll = true;
    else if (flag === '--parent-item') parentItems.push(value());
    else if (flag === '--no-parent-instructions') parentInstructions = false;
    else if (flag === '--keep-history') keepHistory = true;
    else if (flag === '--no-uncommitted') uncommitted = false;
    else if (isBoundFlag(flag)) {
      const raw = value();
      const { key, unit } = BOUND_FLAGS[flag];
      const number = Number(raw);
      const max = CLAUDE_TRANSFER_MAX_BOUNDS[key] / unit;
      if (!Number.isInteger(number) || number < 0 || number > max)
        throw new CliError(EXIT.usage, say('transfer.badBound', { flag, max }));
      bounds[key] = number * unit;
    } else if (flag === '--out') out = value();
    else if (flag === '--to') to = value();
    else if (flag === '--pin') {
      pin = normalizePin(value());
      if (pin === null) throw new CliError(EXIT.usage, say('transfer.badPin'));
    } else if (flag === '--password-stdin') passwordStdin = true;
    else if (flag === '--project-id') projectId = value();
    else if (flag === '--analysis') analysis = true;
    else if (flag === '--no-knowledge') indexKnowledge = false;
    else if (flag === '--continue') continueSession = true;
    else if (flag === '--yes' || flag === '-y') yes = true;
    else if (flag === '--json') json = true;
    else if (flag === 'export' && i === 0) exportWord = true;
    else if (flag.startsWith('-')) throw new CliError(EXIT.usage, say('transfer.unknownFlag', { flag }));
    else if (project === null) project = flag;
    else throw new CliError(EXIT.usage, say('transfer.unknownFlag', { flag }));
  }
  if (plansOnly && !plans) throw new CliError(EXIT.usage, say('transfer.plansOnlyConflict'));
  if (out !== null && to !== null) throw new CliError(EXIT.usage, say('transfer.outAndTo'));
  const exportOnly = exportWord || out !== null;
  if (exportOnly && (continueSession || projectId !== null || analysis || pin !== null || passwordStdin))
    throw new CliError(EXIT.usage, say('transfer.exportNoServer'));
  return {
    help,
    exportOnly,
    project,
    claudeHome,
    userInstructions,
    localInstructions,
    sources: allSources ? 'all' : sourceSlugs,
    bounds,
    exclude,
    plans,
    ledger,
    plansOnly,
    parent: parentAll ? 'all' : parentItems.length > 0 ? parentItems : 'none',
    parentInstructions,
    keepHistory,
    uncommitted,
    out,
    to,
    pin,
    passwordStdin,
    projectId,
    analysis,
    indexKnowledge,
    continueSession,
    yes,
    json,
  };
}
