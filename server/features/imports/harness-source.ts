/**
 * The `harness` import source (src/api/contract/imports.ts; 2026-11-29): a project another coding app (OpenCode; Codex from its lane)
 * keeps on this machine, found through that app's `HarnessImportProvider` (../chat-harnesses/registry.ts).
 *
 *  - Its FILES come the way a server path's do: read in place from the folder the app names for the project (never a
 *    path the request gives), the projects' own storage refused, then the usual steps (secrets, history, inventory).
 *  - Its CHATS, instruction files and config come once the files are in (`applyHarnessImport`, after the copy's own
 *    steps): the provider's transfer bundle (format v1 of src/api/contract/claude-transfer.ts), checked by
 *    `parseBundleFiles` and applied by the Claude Code transfer's own writer, so they are indexed the same way (rules,
 *    memory documents, the project's knowledge, its chats as read-only history, "Continue from …").
 *  - A failure of that second half is the item's `harness.error` (the files stay imported); it never fails the item.
 */
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CodeImportHarnessResult, CodeImportSource } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { harnessImportProvider } from '../chat-harnesses/registry.ts';
import { applyClaudeTransfer } from '../claude-transfer/apply.ts';
import { parseBundleFiles, TransferRefusal } from '../claude-transfer/bundle.ts';
import { principalForRun } from '../work-queue/principal.ts';
import { ImportRefusal } from './refusal.ts';

type HarnessSource = Extract<CodeImportSource, { kind: 'harness' }>;

const within = (parent: string, child: string) => child === parent || child.startsWith(parent + path.sep);

/** The item's result before the files are in. */
export const waitingHarness = (source: HarnessSource): CodeImportHarnessResult => ({
  source: source.harness,
  project: source.project,
  state: 'waiting',
  transferId: null,
  chats: 0,
  messages: 0,
  instructionFiles: 0,
  configFiles: 0,
  error: null,
});

/** The real folder the app names for the project; an ImportRefusal (`source_refused`) saying why not. */
export async function harnessFolderOf(
  services: AppServices,
  source: HarnessSource,
  projectsRoot: string | null,
): Promise<string> {
  const provider = harnessImportProvider(source.harness);
  if (provider === null)
    throw new ImportRefusal('source_refused', `Importing from ${source.harness} is not in this build.`);
  const named = await provider.folderOf(services, source.project);
  let real: string;
  try {
    real = await realpath(named);
  } catch {
    throw new ImportRefusal('source_refused', `${provider.name} names a folder for it that is not on this machine.`);
  }
  if (!(await stat(real)).isDirectory())
    throw new ImportRefusal('source_refused', `${provider.name} names a folder for it that is not a folder.`);
  // The projects' own storage is never a source: it would copy other projects.
  if (projectsRoot !== null && (within(projectsRoot, real) || within(real, projectsRoot)))
    throw new ImportRefusal('source_refused', "That project's folder holds this app's own projects.");
  return real;
}

/**
 * After the files: the app's chats, instruction files and config, as a transfer of the project. Never throws: what
 * fails is the result's `error` (`write` keeps it on the item).
 */
export async function applyHarnessImport(
  services: AppServices,
  source: HarnessSource,
  job: { readonly orgId: string | null; readonly createdBy: string; readonly itemId: string },
  project: { readonly id: string; readonly dir: string },
): Promise<CodeImportHarnessResult> {
  const base = waitingHarness(source);
  const provider = harnessImportProvider(source.harness);
  if (provider === null)
    return { ...base, state: 'failed', error: `Importing from ${source.harness} is not in this build.` };
  if (!moduleRuns(services, 'claude-transfer'))
    return { ...base, state: 'failed', error: 'The chats were not imported: the transfer module is off here.' };
  try {
    const bundle = await provider.bundleOf(services, source.project, project.dir, source.chats);
    const checked = parseBundleFiles(bundle.files);
    const principal = await principalForRun(
      services,
      { userId: job.createdBy, orgId: job.orgId },
      `import:${job.itemId}`,
    );
    const transfer = await applyClaudeTransfer(services, principal, project.id, checked, { analysis: false });
    return {
      ...base,
      state: transfer.status === 'failed' ? 'failed' : 'done',
      transferId: transfer.id,
      chats: bundle.chats,
      messages: bundle.messages,
      instructionFiles: bundle.instructionFiles,
      configFiles: bundle.configFiles,
      error: transfer.error?.message ?? (transfer.warnings.length > 0 ? transfer.warnings.join(' ') : null),
    };
  } catch (error) {
    const message =
      error instanceof TransferRefusal || error instanceof ImportRefusal || error instanceof Error
        ? error.message
        : 'the chats could not be read';
    services.log.warn({ err: error, project: project.id }, 'imports: a harness import’s chats were not applied');
    return { ...base, state: 'failed', error: message.slice(0, 500) };
  }
}
