/**
 * Claude Code's hooks, read from its settings (`.claude/settings.json`, `.claude/settings.local.json`):
 *
 *   { "hooks": { "PreToolUse": [ { "matcher": "Bash", "hooks": [ { "type": "command", "command": "…", "timeout": 60 } ] } ] } }
 *
 * Only `command` handlers of the five events this server runs become hooks; the rest (another handler type, another
 * event) are counted in `skipped` and named, never dropped silently. `timeout` is in seconds there. What comes back is
 * DATA for a review: the caller stores it off and unreviewed.
 */
import { HOOK_EVENTS, type HookEvent } from '@cuckcode/agent-runtime/hooks';

export interface ImportedHook {
  readonly event: HookEvent;
  readonly matcher: string | null;
  readonly command: string;
  readonly timeoutMs: number;
}

export type ClaudeHooksParse =
  | { readonly ok: true; readonly hooks: readonly ImportedHook[]; readonly skipped: readonly string[] }
  | { readonly ok: false; readonly problem: string };

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_HOOKS = 50;

const record = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

export function parseClaudeHooks(settingsJson: string): ClaudeHooksParse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(settingsJson);
  } catch {
    return { ok: false, problem: 'The settings are not JSON.' };
  }
  const block = record(record(parsed)?.['hooks']);
  if (block === null) return { ok: false, problem: 'The settings have no hooks block.' };
  const hooks: ImportedHook[] = [];
  const skipped: string[] = [];
  for (const [event, groups] of Object.entries(block)) {
    if (!(HOOK_EVENTS as readonly string[]).includes(event)) {
      skipped.push(`${event}: this server does not run that event`);
      continue;
    }
    for (const group of Array.isArray(groups) ? groups : []) {
      const entry = record(group);
      const raw = entry?.['matcher'];
      const matcher = typeof raw === 'string' && raw.trim() !== '' && raw.trim() !== '*' ? raw.trim() : null;
      for (const handler of Array.isArray(entry?.['hooks']) ? (entry['hooks'] as unknown[]) : []) {
        const spec = record(handler);
        const command = spec?.['command'];
        if (spec?.['type'] !== 'command' || typeof command !== 'string' || command.trim() === '') {
          const type = spec?.['type'];
          skipped.push(`${event}: a ${typeof type === 'string' ? type : 'unknown'} handler is not a command`);
          continue;
        }
        const seconds = spec['timeout'];
        const timeoutMs =
          typeof seconds === 'number' && seconds > 0
            ? Math.min(600_000, Math.max(100, seconds * 1000))
            : DEFAULT_TIMEOUT_MS;
        hooks.push({ event: event as HookEvent, matcher, command: command.slice(0, 4000), timeoutMs });
      }
    }
  }
  if (hooks.length === 0)
    return { ok: false, problem: `No hook here can run on this server (${skipped.join('; ') || 'empty'}).` };
  if (hooks.length > MAX_HOOKS) return { ok: false, problem: `At most ${String(MAX_HOOKS)} hooks in one import.` };
  return { ok: true, hooks, skipped };
}
