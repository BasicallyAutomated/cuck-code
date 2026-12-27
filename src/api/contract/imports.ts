/**
 * Legacy project import (DESIGN.md § Legacy project import; ledger A2d.1, A2d.2, A2d.5): bring projects that already
 * exist into the Code tab. One durable job imports one project or several (bulk), each from a source, into the scope
 * chosen for it:
 *
 *   folder       a folder from the browser: every file sent through the chunked uploads (`ApiClient.upload`), named
 *                here by its upload id and its path relative to the folder
 *   zip          one uploaded zip, unpacked on the server with every safety check (entries escaping the folder,
 *                symlinks, zip bombs: refused)
 *   git          an https URL, cloned with its full history (private and internal addresses refused)
 *   serverPath   a folder on the server, under a root the server allows (server admins only)
 *   harness      a project another coding app (OpenCode, Codex) keeps on this machine, with its chats
 *
 * `.gitignore` and a default list (dependencies, build output, caches) are left out; an existing `.git` keeps its
 * history. The job's budget caps files, bytes and time; each project counts against its scope's storage limit. The
 * job is read back with `getCodeImport` while it runs (its progress) and after (each project's inventory, built with
 * no AI). After the copy, the secret scan moves what it finds into the project's secret store (A2d.4), a project with
 * no `.git` gets one "Imported" commit (A2d.2), and the analysis subagents read it (A2d.6) for the import report
 * (A2d.7, ./imports-report.ts). A re-import into the same project proposes only what changed (A2d.8).
 */
import type { CodeImportHarnessResult, HarnessImportSourceId } from './chat-harnesses.ts';
import type { CodeProjectScope } from './code.ts';
import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import type { GovernanceBlockInput } from './data-trail.ts';
import type { LicenceClass } from './governance.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type {
  CodeImportAnalysis,
  CodeImportReport,
  CodeImportSecretFinding,
  CodeImportSectionKey,
  DecideCodeImportSectionRequest,
} from './imports-report.ts';

/** One file of a browser folder: its finished upload and where it goes. */
export interface CodeImportFolderFile {
  /** Relative to the folder: forward slashes, no `..`, never absolute. */
  readonly path: string;
  readonly uploadId: Id;
}

export type CodeImportSource =
  | { readonly kind: 'folder'; readonly files: readonly CodeImportFolderFile[] }
  | { readonly kind: 'zip'; readonly uploadId: Id }
  | { readonly kind: 'git'; readonly url: string }
  | { readonly kind: 'serverPath'; readonly path: string }
  /**
   * A folder on a paired machine (A2d.1's worker path): the importer holds a short Direct lease on it rooted at
   * `path` (the worker refuses a root its configuration does not allow) and reads the files through it.
   */
  | { readonly kind: 'workerPath'; readonly machineId: Id; readonly path: string }
  /**
   * Files the linked hub staged for this app (ledger P.14: a Network Drive folder, fetched DOWN over the link in pieces
   * of at most 8 MiB, each file's SHA-256 checked). Made only by the link itself (`imports.fromHub`), never by the
   * form or the request schema. `linkId`: the link of the hub that staged it (accounts phase 4b; absent before).
   */
  | { readonly kind: 'hub'; readonly importId: string; readonly linkId?: string }
  /**
   * A project another coding app keeps on this machine (./chat-harnesses.ts › `HarnessImportSource`; 2026-11-29:
   *): its files read in
   * place from the folder the app names, then its chats, instruction files and config applied as a transfer
   * (`CodeImportItem.harness`). `project` is the app's own key (`HarnessImportProject.key`).
   */
  | {
      readonly kind: 'harness';
      readonly harness: HarnessImportSourceId;
      readonly project: string;
      /** Only these of its chats (`HarnessImportChat.id`); absent: all of them (the newest 50). */
      readonly chats?: readonly string[];
    };

export type CodeImportSourceKind = CodeImportSource['kind'];

/** One project to import. */
export interface CodeImportProjectRequest {
  readonly name: string;
  /** Default: the current organisation's, or personal without one (as `createCodeProject`). */
  readonly scope?: CodeProjectScope;
  readonly source: CodeImportSource;
  /**
   * What the project is kept from (A2d.3): AI vendors, web search, domains, package registries, chosen on the form
   * BEFORE any AI runs. Saved as the project's own blocks (`updateCodeProjectBlocks`'s list, added to it) before the
   * job fetches a file, so no step of the import, and nothing after it, sends the project there. Absent: none.
   */
  readonly blocks?: readonly GovernanceBlockInput[];
  /**
   * Whether the AI analysis may run (it costs tokens). Default true: it runs when a model may read the project. False:
   * nothing calls a model, the analysis is `off` with the cause `not-asked` and the report holds what needs no AI (a
   * Claude Code transfer imports this way unless the person asks for the analysis).
   */
  readonly analysis?: boolean;
}

export interface CreateCodeImportRequest {
  /** One project, or several (bulk: at most 20). */
  readonly projects: readonly CodeImportProjectRequest[];
}

/** Where one project of the job is. */
export type CodeImportPhase =
  'queued' | 'fetching' | 'staging' | 'secrets' | 'history' | 'inventory' | 'analysis' | 'done' | 'failed';

/** The job as a whole: `partial` when some projects landed and some were refused. */
export type CodeImportStatus = 'queued' | 'running' | 'done' | 'partial' | 'failed';

export type CodeImportErrorCode =
  | 'unsafe_archive'
  | 'archive_bomb'
  | 'archive_too_large'
  | 'source_refused'
  | 'source_unavailable'
  | 'over_budget'
  | 'quota_exceeded'
  /**
   * The safety scan (A4b.8) found something the policy blocks (the organisation's, with the project's own licence
   * settings): the message names it; `licences` says when licences alone blocked it.
   */
  | 'safety_blocked'
  | 'failed';

export type CodeImportCommandKind = 'install' | 'build' | 'test' | 'run' | 'dev' | 'lint';

/** What a project is, read from its files with no AI. Every list is sorted. */
export interface CodeImportInventory {
  readonly languages: readonly { readonly name: string; readonly files: number; readonly bytes: number }[];
  /** A framework and the manifest that names it. */
  readonly frameworks: readonly { readonly name: string; readonly source: string }[];
  readonly manifests: readonly string[];
  readonly commands: readonly {
    readonly kind: CodeImportCommandKind;
    readonly command: string;
    readonly source: string;
  }[];
  readonly entryPoints: readonly string[];
  readonly size: { readonly files: number; readonly bytes: number; readonly lines: number };
  /** Null: not a git repository. */
  readonly git: {
    readonly commits: number;
    readonly firstCommitAt: IsoTimestamp | null;
    readonly lastCommitAt: IsoTimestamp | null;
    readonly branches: number;
    /** Names and commit counts only, most commits first (at most 50). */
    readonly contributors: readonly { readonly name: string; readonly commits: number }[];
  } | null;
  readonly ci: readonly string[];
  readonly docker: readonly string[];
  /** Variable NAMES from `.env.example` files: a value is never read. */
  readonly envVarNames: readonly { readonly name: string; readonly source: string }[];
  readonly licence: {
    /** Recognised from the licence file's text (`MIT`, `Apache-2.0`…); null when none or unrecognised. */
    readonly spdx: string | null;
    readonly files: readonly string[];
    /** What a manifest declares (package.json `license`…), as written. */
    readonly declared: string | null;
  };
  /** Other agents' and tools' files (CLAUDE.md, AGENTS.md, Cursor rules…), kept for the AI steps. */
  readonly otherTools: readonly { readonly tool: string; readonly path: string }[];
}

export interface CodeImportItem {
  readonly id: Id;
  readonly name: string;
  readonly scope: CodeProjectScope;
  readonly sourceKind: CodeImportSourceKind;
  /** The source in a few words (the URL, the zip's name, "142 files"). */
  readonly sourceLabel: string;
  /** The project it lands in; null once a refused import dropped its empty project. */
  readonly projectId: Id | null;
  readonly phase: CodeImportPhase;
  readonly filesDone: number;
  readonly filesTotal: number | null;
  readonly bytesDone: number;
  readonly bytesTotal: number | null;
  /** Files and folders left out by `.gitignore` and the default list. */
  readonly ignored: number;
  /**
   * `kept`: it had a `.git`, imported with its history. `imported`: it had none, and the git service made its one
   * "Imported" commit. `pending`: it had none and the commit is not made yet (or could not be: `historyNote` says
   * why). Null until the copy is done.
   */
  readonly history: CodeImportHistory | null;
  /** Why the "Imported" commit is still pending, when it is; null otherwise. */
  readonly historyNote: string | null;
  readonly error: CodeImportItemError | null;
  readonly inventory: CodeImportInventory | null;
  /** What the secret scan found (null until it ran): names and places, never a value. */
  readonly secrets: readonly CodeImportSecretFinding[] | null;
  readonly analysis: CodeImportAnalysis | null;
  /** The earlier import item of the same project this one re-imports, or null. */
  readonly reimportOf: Id | null;
  /** The blocks chosen for it on the form (A2d.3), saved as the project's before any AI step; absent: none chosen. */
  readonly blocks?: readonly GovernanceBlockInput[];
  /** A `harness` source: what it brought besides the files (its chats, instructions, config). Absent otherwise. */
  readonly harness?: CodeImportHarnessResult;
}

/** Why a project of the job was refused. */
export interface CodeImportItemError {
  readonly code: CodeImportErrorCode;
  readonly message: string;
  /**
   * `safety_blocked` by licences alone (2026-11-30): the licence classes that blocked it. The project is kept,
   * empty, and its starter may import it anyway (`importCodeProjectAnyway`), which sets these classes to `warn` in
   * the project's own licence settings and runs the import again. Absent: no licence-only block (a secret or an
   * advisory blocked it, or another refusal), so there is no "import anyway".
   */
  readonly licences?: readonly LicenceClass[];
}

export type CodeImportHistory = 'kept' | 'imported' | 'pending';

/** Runs the import again into the same project (A2d.8): the report proposes only what is new or changed. */
export interface ReimportCodeProjectRequest {
  readonly source: CodeImportSource;
}

export interface CodeImportBudget {
  readonly maxFiles: number;
  readonly maxBytes: number;
  readonly deadlineSeconds: number;
}

export interface CodeImportJob {
  readonly id: Id;
  readonly status: CodeImportStatus;
  readonly budget: CodeImportBudget;
  readonly items: readonly CodeImportItem[];
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  readonly finishedAt: IsoTimestamp | null;
}

export const importsApi = defineApi({
  endpoints: {
    createCodeImport: endpoint.post('/v1/code/imports').body<CreateCodeImportRequest>().returns<CodeImportJob>(),
    /** The job with its live progress, and each project's inventory once it has one. Only its starter sees it. */
    getCodeImport: endpoint.get('/v1/code/imports/:importId').returns<CodeImportJob>(),
    listCodeImports: endpoint.get('/v1/code/imports').query<PageQuery>().returns<CursorPage<CodeImportJob>>(),
    /** One project's import report, once its analysis is done. Only the import's starter reads it. */
    getCodeImportReport: endpoint.get('/v1/code/imports/:importId/items/:itemId/report').returns<CodeImportReport>(),
    /** Accepts (optionally editing or leaving entries out) or drops one section of the report. */
    decideCodeImportSection: endpoint
      .post('/v1/code/imports/:importId/items/:itemId/report/:section')
      .body<DecideCodeImportSectionRequest>()
      .returns<CodeImportReport>(),
    /** Imports a project again from an updated source, as a difference (a new job with one item). */
    reimportCodeProject: endpoint
      .post('/v1/code/imports/:importId/items/:itemId/reimport')
      .body<ReimportCodeProjectRequest>()
      .returns<CodeImportJob>(),
    /**
     * "Import anyway for this project" (2026-11-30): for a project refused by its licences alone (its error's
     * `licences`), sets those classes to `warn` in the project's own licence settings (`CodeProjectSettings.licences`,
     * as the person: they must be allowed to change the project) and runs the import again. Only the import's starter,
     * once the job has finished; a person's decision, so no AI tool calls it.
     */
    importCodeProjectAnyway: endpoint
      .post('/v1/code/imports/:importId/items/:itemId/import-anyway')
      .returns<CodeImportJob>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    createCodeImport: (body: CreateCodeImportRequest, options?: RequestOptions) =>
      request('createCodeImport', { body }, options),
    getCodeImport: (importId: Id, options?: RequestOptions) =>
      request('getCodeImport', { path: { importId } }, options),
    listCodeImports: (query: PageQuery, options?: RequestOptions) => request('listCodeImports', { query }, options),
    getCodeImportReport: (importId: Id, itemId: Id, options?: RequestOptions) =>
      request('getCodeImportReport', { path: { importId, itemId } }, options),
    decideCodeImportSection: (
      importId: Id,
      itemId: Id,
      section: CodeImportSectionKey,
      body: DecideCodeImportSectionRequest,
      options?: RequestOptions,
    ) => request('decideCodeImportSection', { path: { importId, itemId, section }, body }, options),
    reimportCodeProject: (importId: Id, itemId: Id, body: ReimportCodeProjectRequest, options?: RequestOptions) =>
      request('reimportCodeProject', { path: { importId, itemId }, body }, options),
    importCodeProjectAnyway: (importId: Id, itemId: Id, options?: RequestOptions) =>
      request('importCodeProjectAnyway', { path: { importId, itemId } }, options),
    // @gen:client
  }),
});
