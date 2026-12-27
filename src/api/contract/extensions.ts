/**
 * A code project's extensions (Claude Code parity, A5.1, A5.2, A5.6; DESIGN § One agent runtime › tier 4, § Legacy
 * project import): its SKILLS (reusable procedures at project, organisation and personal level, run as `/name` or
 * chosen by the agent from their description), its HOOKS (commands run in the project's sandbox at PreToolUse,
 * PostToolUse, Stop, SessionStart and UserPromptSubmit), and its TOOL LIBRARY (tools an agent wrote for itself,
 * promoted after a person reviewed them).
 *
 * Rules the server enforces (the client only hides buttons):
 *  - a project skill is written by whoever may change the project, an organisation skill by `org.manage`, a personal
 *    one by its owner only; another organisation's skills are never listed;
 *  - a hook runs only in the project's sandbox, never on the server; an IMPORTED hook is off and unreviewed, and it
 *    cannot be turned on until a person reviews the exact command (`reviewCodeHook` names its SHA-256);
 *  - a tool is promoted only with the SHA-256 of the script the reviewer read; promoting a name again adds a version.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { HookEvent, HookRun, HookSpec } from './hooks.ts';

// ── skills ───────────────────────────────────────────────────────────────────────────────────────────

export type SkillLevel = 'project' | 'org' | 'personal';

export interface CodeSkill {
  readonly id: Id;
  readonly level: SkillLevel;
  /** Lower-case letters, digits and hyphens: what a person types after `/`. */
  readonly name: string;
  readonly description: string;
  /** The instructions (Markdown; `$ARGUMENTS` is what follows `/name`). */
  readonly body: string;
  readonly argumentHint: string | null;
  readonly allowedTools: readonly string[];
  /** Only a person's `/name` runs it. */
  readonly disableModelInvocation: boolean;
  /** Shown in the `/` menu. */
  readonly userInvocable: boolean;
  readonly version: number;
  readonly source: 'manual' | 'import';
  readonly updatedAt: IsoTimestamp;
}

export interface CodeSkillList {
  /** Every skill this person sees in the project, every level (a shadowed one too, marked). */
  readonly skills: readonly CodeSkill[];
  /** Skills a higher level replaces in sessions (the organisation's wins, then the person's, then the project's). */
  readonly shadowed: readonly { readonly id: Id; readonly by: SkillLevel }[];
  /** Which levels this person may write here. */
  readonly canWrite: Readonly<Record<SkillLevel, boolean>>;
}

export interface SaveCodeSkillRequest {
  readonly level: SkillLevel;
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly argumentHint?: string | null;
  readonly allowedTools?: readonly string[];
  readonly disableModelInvocation?: boolean;
  readonly userInvocable?: boolean;
}

/** A `SKILL.md` as a file (front matter + instructions), saved at a level. */
export interface ImportCodeSkillRequest {
  readonly level: SkillLevel;
  readonly skillMd: string;
}

// ── hooks ────────────────────────────────────────────────────────────────────────────────────────────

export interface CodeHook extends HookSpec {
  readonly enabled: boolean;
  /** `import`: came from an imported project's settings (it starts off and unreviewed). */
  readonly source: 'manual' | 'import';
  /** Where an imported hook came from (`.claude/settings.json`); null for one made here. */
  readonly importedFrom: string | null;
  /** Who reviewed the CURRENT command, and when; null until someone has (an unreviewed hook cannot be on). */
  readonly reviewedBy: string | null;
  readonly reviewedAt: IsoTimestamp | null;
  /** SHA-256 (hex) of the command: what a review names. */
  readonly commandSha256: string;
  readonly updatedAt: IsoTimestamp;
}

export interface CodeHookList {
  readonly hooks: readonly CodeHook[];
  /** The latest runs, newest first. */
  readonly runs: readonly HookRun[];
  readonly canManage: boolean;
}

export interface SaveCodeHookRequest {
  readonly event: HookEvent;
  readonly matcher: string | null;
  readonly command: string;
  readonly timeoutMs: number;
  readonly required: boolean;
  /** A hook made here is reviewed by its maker, so it may start on. */
  readonly enabled: boolean;
}

/** Changing the event, matcher or command makes the editor its reviewer; `enabled: true` needs a reviewed hook. */
export interface CodeHookPatch {
  readonly event?: HookEvent;
  readonly matcher?: string | null;
  readonly command?: string;
  readonly timeoutMs?: number;
  readonly required?: boolean;
  readonly enabled?: boolean;
}

export interface ReviewCodeHookRequest {
  /** The SHA-256 of the command the reviewer read; refused when the command has changed since. */
  readonly commandSha256: string;
  readonly enable: boolean;
}

/** Claude Code's settings (`.claude/settings.json`): its `hooks` block becomes hooks that are off and unreviewed. */
export interface ImportCodeHooksRequest {
  readonly settingsJson: string;
  readonly source: string;
}

// ── the tool library ─────────────────────────────────────────────────────────────────────────────────

export type ToolLibraryScope = 'project' | 'org';
export type WrittenToolLanguage = 'node' | 'python' | 'sh';

/** A tool an agent wrote in one of the project's sessions, still only that session's. */
export interface WrittenToolCandidate {
  readonly sessionId: Id;
  readonly name: string;
  readonly description: string;
  readonly language: WrittenToolLanguage;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly script: string;
  readonly scriptSha256: string;
}

export interface LibraryTool {
  readonly id: Id;
  readonly scope: ToolLibraryScope;
  readonly name: string;
  readonly version: number;
  readonly description: string;
  readonly language: WrittenToolLanguage;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly script: string;
  readonly scriptSha256: string;
  readonly reviewedBy: string;
  readonly reviewNote: string;
  readonly promotedFromSession: Id | null;
  readonly createdAt: IsoTimestamp;
}

export interface ToolLibrary {
  /** Every version, newest first per name; sessions are offered the newest of each name. */
  readonly tools: readonly LibraryTool[];
  readonly candidates: readonly WrittenToolCandidate[];
  readonly canPromote: Readonly<Record<ToolLibraryScope, boolean>>;
}

export interface PromoteWrittenToolRequest {
  readonly sessionId: Id;
  readonly name: string;
  readonly scope: ToolLibraryScope;
  /** The SHA-256 of the script the reviewer read; refused when the session's tool has changed since. */
  readonly scriptSha256: string;
  /** What the reviewer checked (its code, a test run): kept with the version. */
  readonly reviewNote: string;
}

export interface ExtensionGone {
  readonly id: Id;
  readonly deleted: true;
}

export const extensionsApi = defineApi({
  endpoints: {
    listCodeSkills: endpoint.get('/v1/code/projects/:projectId/skills').returns<CodeSkillList>(),
    saveCodeSkill: endpoint
      .post('/v1/code/projects/:projectId/skills')
      .body<SaveCodeSkillRequest>()
      .returns<CodeSkill>(),
    importCodeSkill: endpoint
      .post('/v1/code/projects/:projectId/skills/import')
      .body<ImportCodeSkillRequest>()
      .returns<CodeSkill>(),
    deleteCodeSkill: endpoint.delete('/v1/code/projects/:projectId/skills/:skillId').returns<ExtensionGone>(),
    listCodeHooks: endpoint.get('/v1/code/projects/:projectId/hooks').returns<CodeHookList>(),
    createCodeHook: endpoint.post('/v1/code/projects/:projectId/hooks').body<SaveCodeHookRequest>().returns<CodeHook>(),
    updateCodeHook: endpoint
      .patch('/v1/code/projects/:projectId/hooks/:hookId')
      .body<CodeHookPatch>()
      .returns<CodeHook>(),
    reviewCodeHook: endpoint
      .post('/v1/code/projects/:projectId/hooks/:hookId/review')
      .body<ReviewCodeHookRequest>()
      .returns<CodeHook>(),
    importCodeHooks: endpoint
      .post('/v1/code/projects/:projectId/hooks/import')
      .body<ImportCodeHooksRequest>()
      .returns<CodeHookList>(),
    deleteCodeHook: endpoint.delete('/v1/code/projects/:projectId/hooks/:hookId').returns<ExtensionGone>(),
    getToolLibrary: endpoint.get('/v1/code/projects/:projectId/tool-library').returns<ToolLibrary>(),
    promoteWrittenTool: endpoint
      .post('/v1/code/projects/:projectId/tool-library')
      .body<PromoteWrittenToolRequest>()
      .returns<LibraryTool>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listCodeSkills: (projectId: Id, options?: RequestOptions) =>
      request('listCodeSkills', { path: { projectId } }, options),
    saveCodeSkill: (projectId: Id, body: SaveCodeSkillRequest, options?: RequestOptions) =>
      request('saveCodeSkill', { path: { projectId }, body }, options),
    importCodeSkill: (projectId: Id, body: ImportCodeSkillRequest, options?: RequestOptions) =>
      request('importCodeSkill', { path: { projectId }, body }, options),
    deleteCodeSkill: (projectId: Id, skillId: Id, options?: RequestOptions) =>
      request('deleteCodeSkill', { path: { projectId, skillId } }, options),
    listCodeHooks: (projectId: Id, options?: RequestOptions) =>
      request('listCodeHooks', { path: { projectId } }, options),
    createCodeHook: (projectId: Id, body: SaveCodeHookRequest, options?: RequestOptions) =>
      request('createCodeHook', { path: { projectId }, body }, options),
    updateCodeHook: (projectId: Id, hookId: Id, body: CodeHookPatch, options?: RequestOptions) =>
      request('updateCodeHook', { path: { projectId, hookId }, body }, options),
    reviewCodeHook: (projectId: Id, hookId: Id, body: ReviewCodeHookRequest, options?: RequestOptions) =>
      request('reviewCodeHook', { path: { projectId, hookId }, body }, options),
    importCodeHooks: (projectId: Id, body: ImportCodeHooksRequest, options?: RequestOptions) =>
      request('importCodeHooks', { path: { projectId }, body }, options),
    deleteCodeHook: (projectId: Id, hookId: Id, options?: RequestOptions) =>
      request('deleteCodeHook', { path: { projectId, hookId } }, options),
    getToolLibrary: (projectId: Id, options?: RequestOptions) =>
      request('getToolLibrary', { path: { projectId } }, options),
    promoteWrittenTool: (projectId: Id, body: PromoteWrittenToolRequest, options?: RequestOptions) =>
      request('promoteWrittenTool', { path: { projectId }, body }, options),
    // @gen:client
  }),
});
