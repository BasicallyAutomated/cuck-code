/**
 * Slash commands in the interactive session: /help, /clear, /model, /effort, /mode, /resume, /config,
 * /checkpoint, /init, /exit. Each prints its answer as a line in the transcript (`print`) and changes the runtime (the session, the
 * model, the permission mode) through it.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NamingStyle } from '@cuckcode/ui/commands';
import { commands, resolveNamingStyle } from '@cuckcode/ui/commands';
import { CLI_COMMANDS, describeCommand, slashName } from './registry.ts';
import { brand } from '../brand.ts';
import type { PermissionMode } from '../../../tool-host/src/protocol/permissions.ts';
import { isPermissionMode } from '../../../tool-host/src/protocol/permissions.ts';
import { formatSetting, isSettingKey, setSetting, SETTING_KEYS } from '../config.ts';
import { openSession, toCliError } from '../connect.ts';
import { cliModels, findModel, modelListLine } from '../models.ts';
import { say } from '../copy.ts';
import { createPainter } from '../terminal/colors.ts';
import { renderMarkdown } from '../terminal/markdown.ts';
import { CliError } from '../exit.ts';
import type { Runtime } from '../runtime.ts';
import type { TranscriptEntry } from '../sessions.ts';
import { CODE_EFFORTS, type CodeEffort } from '../../../../src/api/contract/index.ts';
import { feedbackFacts, runSideQuestion } from '../features/commands.ts';
import { readChangelog, latestReleases, saveFeedback } from '../features/feedback.ts';
import { grantedPort, parseInitCommand, runInitCommand, sessionRunner, type InitPorts } from '../features/init.ts';
import { PROJECT_DIR } from '../brand.ts';
import { findStyle } from '../features/standing.ts';
import { VERSION_LABEL } from '../features/version.ts';

export { CLI_COMMANDS, describeCommand, slashNames } from './registry.ts';
export type { SlashCommand } from './registry.ts';

export function parseSlash(line: string): { readonly name: string; readonly args: readonly string[] } | null {
  const match = /^\/(\S*)\s*([\s\S]*)$/.exec(line.trim());
  if (!match) return null;
  const rest = (match[2] ?? '').trim();
  return { name: match[1] ?? '', args: rest === '' ? [] : rest.split(/\s+/) };
}

/** The style the person's setting resolves to, else the brand pack's default (the one resolver the app uses too). */
export function styleOf(runtime: Runtime): NamingStyle {
  return resolveNamingStyle({
    person: runtime.namingStyle,
    brandDefault: (brand.personalization as { readonly namingStyle?: 'cuck' | 'standard' }).namingStyle ?? null,
    languageStyles: ['cuck', 'standard'],
  });
}

/** `/help`: one command per line, its name in a column (a comma-joined paragraph was hard to scan). */
export function slashHelp(style: NamingStyle): string {
  const rows = CLI_COMMANDS.map((definition) => {
    const name = `/${definition.aliases[style]}`;
    return { name, text: describeCommand(definition.id, name) };
  });
  const column = Math.max(...rows.map((row) => row.name.length)) + 2;
  const list = rows.map((row) => `  ${row.name.padEnd(column)}${row.text}`).join('\n');
  return say('slash.help', { list });
}

export interface CommandContext {
  readonly runtime: Runtime;
  /** A line in the transcript. */
  print(text: string): void;
  /** Clears the screen and the transcript. */
  clear(): void;
  /** Shows an earlier session's transcript. */
  showTranscript(entries: readonly TranscriptEntry[]): void;
  /** Re-renders the status line (mode, model, session). */
  refresh(): void;
  exit(): void;
  readonly signal: AbortSignal;
}

const MODE_LABEL = (mode: PermissionMode): string => say(`modes.${mode}`);

async function setMode(ctx: CommandContext, mode: PermissionMode): Promise<void> {
  const { runtime } = ctx;
  try {
    runtime.local.setMode(mode);
  } catch {
    ctx.print(say('slash.modeBypassRefused'));
    return;
  }
  // The server's agent reads the mode too (plan mode: it stops before changing anything).
  await runtime.connection.client.api.updateCodeSession(runtime.session.session.id, { permissionMode: mode });
  ctx.print(say('slash.modeSet', { mode: MODE_LABEL(mode) }));
  ctx.refresh();
}

async function checkpoints(ctx: CommandContext, args: readonly string[]): Promise<void> {
  const { host } = ctx.runtime.local;
  const [action, ...rest] = args;
  if (action === 'save') {
    const result = await host.call({
      id: crypto.randomUUID(),
      tool: 'checkpoint.create',
      input: { label: rest.join(' ') || 'manual' },
    });
    if (!result.ok) ctx.print(say('errors.request', { code: result.error.code, message: result.error.message }));
    else {
      const output = result.output as { checkpointId: string; files: readonly unknown[] };
      ctx.print(say('slash.checkpointSaved', { id: output.checkpointId, count: output.files.length }));
    }
    return;
  }
  if (action === 'restore') {
    const id = rest[0] ?? '';
    // The user typed it: their consent for exactly this call (confinement and the deny list still apply).
    const result = await host.call(
      { id: crypto.randomUUID(), tool: 'checkpoint.restore', input: { checkpointId: id } },
      { grant: true },
    );
    if (!result.ok) ctx.print(say('errors.request', { code: result.error.code, message: result.error.message }));
    else {
      const output = result.output as { restored: readonly string[]; deleted: readonly string[] };
      ctx.print(
        say('slash.checkpointRestored', { id, restored: output.restored.length, deleted: output.deleted.length }),
      );
    }
    return;
  }
  const result = await host.call({ id: crypto.randomUUID(), tool: 'checkpoint.list', input: {} });
  const list = result.ok
    ? (result.output as { checkpoints: readonly { checkpointId: string; label: string }[] }).checkpoints
    : [];
  ctx.print(
    list.length === 0
      ? say('slash.noCheckpoints')
      : say('slash.checkpoints', {
          list: list.map((checkpoint) => `${checkpoint.checkpointId} "${checkpoint.label}"`).join(', '),
        }),
  );
}

/**
 * Words other coding CLIs use for a command here, taken as that command in the terminal (`/clear` was "Unknown
 * command", overnight 2026-11-19). Never offered in completion or help: the registry's two aliases are the names.
 */
const HABITS: Readonly<Record<string, string>> = { clear: 'new' };

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** "Resumed "…" (n earlier messages)." with the count's plural right. */
export function resumedLine(title: string, count: number): string {
  return count === 1 ? say('tui.resumedOne', { title }) : say('tui.resumed', { title, count });
}

async function resume(ctx: CommandContext, id: string | undefined): Promise<void> {
  const { runtime } = ctx;
  const records = (await runtime.store.list()).filter((record) => record.server === runtime.connection.server);
  if (id === undefined) {
    ctx.print(
      records.length === 0
        ? say('slash.noSessions')
        : say('slash.sessions', {
            name: slashName('session.resume', styleOf(runtime)),
            // One per line with when it was last used (it was one wrapped comma line, overnight 2026-11-19).
            list: records
              .slice(0, 10)
              .map((record) =>
                say('slash.sessionRow', {
                  id: record.id,
                  when: WHEN.format(new Date(record.updatedAt)),
                  title: record.title === '' ? '—' : `"${record.title}"`,
                }),
              )
              .join('\n'),
          }),
    );
    return;
  }
  const opened = await openSession({
    connection: runtime.connection,
    store: runtime.store,
    root: runtime.projectRoot,
    mode: runtime.local.mode,
    toolsets: runtime.local.rules.toolsets,
    choice: { continue: false, resume: id },
    prompt: null,
  });
  runtime.session = opened;
  ctx.clear();
  ctx.showTranscript(opened.record.transcript);
  ctx.print(resumedLine(opened.record.title, opened.record.transcript.length));
  if (opened.notice !== null) ctx.print(opened.notice);
  ctx.refresh();
}

async function config(ctx: CommandContext, args: readonly string[]): Promise<void> {
  const { runtime } = ctx;
  const [key, ...value] = args;
  if (key === undefined) {
    const { settings, sources } = runtime.config;
    ctx.print(
      say('slash.configList', {
        list: SETTING_KEYS.map((name) => `${name}=${formatSetting(settings[name])} (${sources[name]})`).join(', '),
      }),
    );
    return;
  }
  if (!isSettingKey(key)) {
    ctx.print(say('config.unknownKey', { key, keys: SETTING_KEYS.join(', ') }));
    return;
  }
  const saved = await setSetting(runtime.paths, runtime.root, key, value.join(' '));
  ctx.print(say('config.set', { key, value: formatSetting(saved.value), file: saved.file }));
}

async function model(ctx: CommandContext, id: string | undefined): Promise<void> {
  const { runtime } = ctx;
  // The routing catalogue a code session is answered from (../models.ts), not the chat picker's list.
  const listed = await cliModels(runtime.connection.client, runtime.connection.mock);
  const names = modelListLine(listed, say('slash.modelNoKey'));
  if (id === undefined) {
    ctx.print(say('slash.models', { list: names, current: runtime.model ?? say('slash.effortDefault') }));
    return;
  }
  const found = findModel(listed, id);
  if (found === null) {
    ctx.print(say('slash.modelUnknown', { model: id, list: names }));
    return;
  }
  runtime.model = found.id;
  ctx.print(
    say('slash.modelSet', { model: found.available ? found.name : `${found.name} (${say('slash.modelNoKey')})` }),
  );
  ctx.refresh();
}

/** `/effort`: shows it, or sets it for the next messages (`default`: the router's choice). */
function effort(ctx: CommandContext, value: string | undefined): void {
  const { runtime } = ctx;
  const label = (effort: string | null): string => effort ?? say('slash.effortDefault');
  if (value === undefined) {
    ctx.print(say('slash.effort', { effort: label(runtime.effort) }));
    return;
  }
  const wanted = value.toLowerCase();
  if (wanted === 'default') runtime.effort = null;
  else if ((CODE_EFFORTS as readonly string[]).includes(wanted)) runtime.effort = wanted as CodeEffort;
  else {
    ctx.print(say('slash.effortInvalid'));
    return;
  }
  ctx.print(say('slash.effortSet', { effort: label(runtime.effort) }));
  ctx.refresh();
}

async function directoryAdd(ctx: CommandContext, folder: string): Promise<void> {
  const { local } = ctx.runtime;
  if (folder === '') {
    ctx.print(say('slash.dirs', { list: local.directories.join(', '), cwd: local.cwd }));
    return;
  }
  const added = await local.add(folder);
  if (added.ok) ctx.print(say('slash.dirAdded', { path: added.root }));
  else
    ctx.print(say(added.failure === 'already-added' ? 'slash.dirAlready' : 'slash.dirNotFolder', { path: added.root }));
}

async function directoryChange(ctx: CommandContext, folder: string): Promise<void> {
  const { local } = ctx.runtime;
  if (folder === '') {
    ctx.print(say('slash.cwd', { cwd: local.cwd }));
    return;
  }
  const moved = await local.cd(folder);
  ctx.print(moved.ok ? say('slash.cwdSet', { cwd: moved.root }) : say('slash.cwdOutside', { path: moved.root }));
}

function outputStyle(ctx: CommandContext, name: string): void {
  const { extras } = ctx.runtime;
  const list = extras.styles.map((style) => style.name).join(', ');
  if (name === '') {
    ctx.print(say('slash.styles', { list, current: extras.style?.name ?? 'default' }));
    return;
  }
  const found = findStyle(extras.styles, name);
  if (found === null) {
    ctx.print(say('slash.styleUnknown', { name, list }));
    return;
  }
  extras.style = found;
  ctx.print(say('slash.styleSet', { name: found.name }));
}

async function feedback(ctx: CommandContext, text: string): Promise<void> {
  const { runtime } = ctx;
  try {
    const file = await saveFeedback(runtime.paths.stateDir, text, feedbackFacts(runtime, VERSION_LABEL));
    ctx.print(say('slash.feedbackSaved', { path: file }));
  } catch (error) {
    ctx.print(say('slash.feedbackFailed', { reason: error instanceof Error ? error.message : String(error) }));
  }
}

async function releaseNotes(ctx: CommandContext): Promise<void> {
  const notes = latestReleases((await readChangelog(path.dirname(fileURLToPath(import.meta.url)))) ?? '');
  // Rendered, not the raw markdown (it printed "## 0.1.0 …" and "### New features", overnight 2026-11-19).
  ctx.print(notes === null ? say('slash.noReleaseNotes') : renderMarkdown(notes, createPainter({ level: 0 })));
}

/** `/init` on the folder the tools run in (./features/init.ts): reads through the folder's host, commands as the agent's. */
async function init(ctx: CommandContext, args: readonly string[]): Promise<void> {
  const { runtime } = ctx;
  const ports: InitPorts = {
    files: grantedPort(runtime.local.host),
    runner: sessionRunner((input, signal) =>
      runtime.local.tools.call({ id: crypto.randomUUID(), tool: 'cmd.run', input }, { signal }),
    ),
    dataFolder: PROJECT_DIR,
    projectId: runtime.session.record.projectId,
    projectName: path.basename(runtime.projectRoot) || runtime.projectRoot,
    draftsDir: path.join(runtime.paths.stateDir, 'init-drafts'),
    now: () => Date.now(),
  };
  if (parseInitCommand(args).action === 'propose') ctx.print(say('init.working'));
  ctx.print(await runInitCommand(runtime, ports, args, ctx.signal));
}

/** `/compact [focus]`: the engine summarises the conversation now (the app's composer command does the same). */
async function compact(ctx: CommandContext, focus: string): Promise<void> {
  const { runtime } = ctx;
  ctx.print(say('slash.compactWorking'));
  try {
    const done = await runtime.connection.client.api.compactCodeSession(
      runtime.session.session.id,
      focus.trim() === '' ? {} : { focus: focus.trim().slice(0, 500) },
    );
    ctx.print(
      done.compacted
        ? say('slash.compacted', {
            turns: done.summarisedTurns,
            before: done.tokensBefore.toLocaleString(),
            after: done.tokensAfter.toLocaleString(),
          })
        : say('slash.compactNothing'),
    );
  } catch (error) {
    ctx.print(say('slash.compactFailed', { reason: error instanceof Error ? error.message : String(error) }));
  }
}

/** Runs one slash command line; failures print as a line (the session goes on). */
export async function runSlash(line: string, ctx: CommandContext): Promise<void> {
  const parsed = parseSlash(line);
  if (parsed === null) return;
  const { name, args } = parsed;
  const definition = CLI_COMMANDS.find(
    (candidate) => candidate === commands.resolve(HABITS[name.toLowerCase()] ?? name),
  );
  try {
    switch (definition?.id) {
      case 'help.show':
        ctx.print(slashHelp(styleOf(ctx.runtime)));
        return;
      case 'session.new': {
        const { runtime } = ctx;
        runtime.session = await openSession({
          connection: runtime.connection,
          store: runtime.store,
          root: runtime.projectRoot,
          mode: runtime.local.mode,
          toolsets: runtime.local.rules.toolsets,
          choice: { continue: false, resume: null },
          prompt: null,
        });
        ctx.clear();
        ctx.print(say('slash.cleared'));
        ctx.refresh();
        return;
      }
      case 'model.select':
        await model(ctx, args[0]);
        return;
      case 'model.effort':
        effort(ctx, args[0]);
        return;
      case 'mode.select': {
        const mode = args[0];
        if (mode === undefined) ctx.print(say('slash.mode', { mode: MODE_LABEL(ctx.runtime.local.mode) }));
        // `auto` needs the agent runtime's reviewer, which the CLI does not run yet: it would only be `ask`.
        else if (!isPermissionMode(mode) || mode === 'auto')
          ctx.print(say('errors.badChoice', { flag: '/mode', choices: 'ask, acceptEdits, plan, bypass', value: mode }));
        else await setMode(ctx, mode);
        return;
      }
      case 'session.resume':
        await resume(ctx, args[0]);
        return;
      case 'session.compact':
        await compact(ctx, args.join(' '));
        return;
      case 'config.edit':
        await config(ctx, args);
        return;
      case 'checkpoint.manage':
        await checkpoints(ctx, args);
        return;
      case 'directory.add':
        await directoryAdd(ctx, args.join(' '));
        return;
      case 'directory.change':
        await directoryChange(ctx, args.join(' '));
        return;
      case 'style.select':
        outputStyle(ctx, args.join(' '));
        return;
      case 'side.ask': {
        ctx.print(say('slash.sideWorking'));
        const outcome = await runSideQuestion(ctx.runtime, args.join(' '));
        ctx.print(
          outcome.kind === 'answer'
            ? say('slash.sideAnswer', { text: outcome.text })
            : say('slash.sideFailed', { reason: outcome.reason }),
        );
        return;
      }
      case 'feedback.send':
        await feedback(ctx, args.join(' '));
        return;
      case 'release.notes':
        await releaseNotes(ctx);
        return;
      case 'project.init':
        await init(ctx, args);
        return;
      case 'app.exit':
        ctx.exit();
        return;
      default:
        ctx.print(say('slash.unknown', { name: `/${name}` }));
    }
  } catch (error) {
    const failure = error instanceof CliError ? error : toCliError(error, ctx.runtime.connection.server);
    ctx.print(failure.message);
  }
}
