/**
 * The starting command vocabulary (A1.15; docs/design/DESIGN.md § Naming styles): every command with its stable id
 * and one alias per naming style. Both aliases always work. The owner edits the final list; an edit here is the
 * whole change (ids are never renamed, aliases may be).
 *
 * `surfaces` says where a command may be OFFERED; each host binds what it does (`commands.bind`). A command with a
 * surface nobody has bound yet simply is not run there.
 */
import { createCommandRegistry } from './registry.ts';
import type { CommandDefinition, CommandId, CommandRegistry } from './types.ts';

const ALL = ['composer', 'chat', 'cli', 'palette'] as const;
const WORK = ['composer', 'cli', 'palette'] as const;

function define(
  id: CommandId,
  cuck: string,
  standard: string,
  surfaces: CommandDefinition['surfaces'],
  args: CommandDefinition['args'] = { kind: 'none' },
): CommandDefinition {
  return {
    id,
    aliases: { cuck, standard },
    titleKey: `${id}.title`,
    descriptionKey: `${id}.description`,
    surfaces,
    args,
  };
}

const TEXT = { kind: 'text', optional: true } as const;
const TEXT_REQUIRED = { kind: 'text', optional: false } as const;

export const COMMAND_DEFINITIONS: readonly CommandDefinition[] = [
  define('help.show', 'help', 'help', ALL),
  define('session.new', 'invite', 'new', ALL),
  define('session.resume', 'callback', 'resume', WORK, TEXT),
  define('session.compact', 'squeeze', 'compact', WORK, TEXT),
  // Clear (design notes 2026-12-02 § C): a fresh conversation in the same chat. The cuck alias is the owner's to pick.
  define('session.clear', 'clear', 'clear', ['composer', 'palette']),
  define('session.watch', 'watch', 'live', ['composer', 'palette']),
  define('model.select', 'bulls', 'model', ALL, TEXT),
  define('model.effort', 'stamina', 'effort', WORK, TEXT),
  define('mode.select', 'rules', 'mode', WORK, TEXT),
  define('run.stop', 'safeword', 'stop', ['composer', 'chat', 'palette']),
  define('checkpoint.manage', 'aftercare', 'checkpoint', WORK, TEXT),
  define('memory.remember', 'pillow-talk', 'memory', ['composer', 'chat', 'palette'], TEXT_REQUIRED),
  define('agents.list', 'boys', 'subagents', ['composer', 'palette']),
  define('machines.list', 'neighbourhood', 'machines', ['composer', 'palette']),
  define('review.run', 'chaperone', 'review', ['composer', 'palette'], TEXT),
  define('project.init', 'firstdate', 'init', WORK, TEXT),
  define('plan.start', 'foreplay', 'plan', ['composer', 'palette'], TEXT),
  // Closes the session's plan (finished, or set aside to move on): `/plan done` and `/plan close` do the same.
  define('plan.close', 'afterglow', 'plan-done', ['composer', 'palette']),
  define('loop.run', 'edging', 'loop', ['composer', 'palette'], TEXT_REQUIRED),
  // A saved prompt in the field (one-chat step 7, D3: "/" is one command menu; the prompts are its rows too).
  define('prompt.insert', 'pickup-line', 'prompt', ['composer'], TEXT),
  define('directory.add', 'add-dir', 'add-dir', ['cli'], TEXT),
  define('directory.change', 'cd', 'cd', ['cli'], TEXT),
  define('style.select', 'costume', 'output-style', ['cli'], TEXT),
  define('side.ask', 'btw', 'btw', ['cli'], TEXT_REQUIRED),
  define('feedback.send', 'feedback', 'feedback', ['cli'], TEXT_REQUIRED),
  define('release.notes', 'news', 'release-notes', ['cli']),
  define('config.edit', 'config', 'config', ['cli', 'palette'], TEXT),
  define('app.exit', 'leave', 'exit', ['cli']),
];

export const COMMAND_IDS: readonly CommandId[] = COMMAND_DEFINITIONS.map((definition) => definition.id);

/** THE registry: the composer, LLM Chat and the CLI all import this one instance (and bind their own handlers). */
export const commands: CommandRegistry = createCommandRegistry(COMMAND_DEFINITIONS);
