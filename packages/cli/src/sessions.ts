/**
 * The sessions started in each folder, on this machine (`--continue`, `--resume <id>`, `/resume`), and the server
 * project each folder maps to. The server keeps the conversation itself (the model's context); this file keeps what
 * the terminal shows when a session is resumed: its title and a short transcript (the prompts and the replies'
 * text, capped). `--mock` sessions are recorded too, but the in-process mock server forgets them at exit, so
 * resuming one starts a new mock session after the saved transcript.
 *
 * The file is the user's (state folder, 0600). It never holds tokens, file contents or tool output.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface TranscriptEntry {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export interface SessionRecord {
  /** What `--resume` takes: the server's session id (`mock-…` for a mock session, whose server id is per run). */
  readonly id: string;
  /** The session on the server now (a resumed mock session gets a new one). */
  readonly serverSessionId: string;
  /** The server origin, or `mock`. */
  readonly server: string;
  readonly projectId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly transcript: readonly TranscriptEntry[];
}

interface FolderRecord {
  /** Server origin (or `mock`) → the project id this folder is on that server. */
  readonly projects: Readonly<Record<string, string>>;
  /** Newest first. */
  readonly sessions: readonly SessionRecord[];
}

interface StoreFile {
  readonly version: 1;
  readonly folders: Readonly<Record<string, FolderRecord>>;
}

const MAX_SESSIONS = 50;
const MAX_TRANSCRIPT = 40;
const MAX_ENTRY_CHARS = 4_000;

const EMPTY: FolderRecord = { projects: {}, sessions: [] };

export class SessionStore {
  readonly #file: string;
  readonly #root: string;
  /** Writes in order (a turn's end and an exit may race). */
  #writing: Promise<void> = Promise.resolve();

  constructor(file: string, root: string) {
    this.#file = file;
    this.#root = root;
  }

  async #read(): Promise<StoreFile> {
    try {
      const value = JSON.parse(await readFile(this.#file, 'utf8')) as Partial<StoreFile>;
      if (value.version === 1 && typeof value.folders === 'object') return value as StoreFile;
    } catch {
      // Missing or damaged: start again (it only holds conveniences).
    }
    return { version: 1, folders: {} };
  }

  async #update(change: (folder: FolderRecord) => FolderRecord): Promise<void> {
    const write = this.#writing.then(async () => {
      const store = await this.#read();
      const folder = change(store.folders[this.#root] ?? EMPTY);
      const next: StoreFile = { version: 1, folders: { ...store.folders, [this.#root]: folder } };
      await mkdir(path.dirname(this.#file), { recursive: true, mode: 0o700 });
      const temp = `${this.#file}.${String(process.pid)}.tmp`;
      await writeFile(temp, `${JSON.stringify(next)}\n`, { mode: 0o600 });
      await rename(temp, this.#file);
    });
    this.#writing = write.catch(() => undefined);
    return write;
  }

  async folder(): Promise<FolderRecord> {
    return (await this.#read()).folders[this.#root] ?? EMPTY;
  }

  async projectId(server: string): Promise<string | null> {
    return (await this.folder()).projects[server] ?? null;
  }

  /**
   * Every folder linked to a project on `server`, across the whole file (not only this folder's): what the link
   * resolver (./link.ts) walks for an ancestor or a worktree's main checkout.
   */
  async links(server: string): Promise<readonly { readonly folder: string; readonly projectId: string }[]> {
    const store = await this.#read();
    const out: { folder: string; projectId: string }[] = [];
    for (const [folder, record] of Object.entries(store.folders)) {
      const projectId = record.projects[server];
      if (typeof projectId === 'string' && projectId !== '') out.push({ folder, projectId });
    }
    return out;
  }

  async setProjectId(server: string, projectId: string): Promise<void> {
    await this.#update((folder) => ({ ...folder, projects: { ...folder.projects, [server]: projectId } }));
  }

  /** This folder's sessions, newest first (on any server; the caller filters). */
  async list(): Promise<readonly SessionRecord[]> {
    return (await this.folder()).sessions;
  }

  async find(id: string): Promise<SessionRecord | null> {
    return (await this.list()).find((record) => record.id === id || record.id.startsWith(id)) ?? null;
  }

  /** Adds or replaces a record (moved to the front). */
  async save(record: SessionRecord): Promise<void> {
    const capped: SessionRecord = {
      ...record,
      transcript: record.transcript
        .slice(-MAX_TRANSCRIPT)
        .map((entry) => ({ role: entry.role, text: entry.text.slice(0, MAX_ENTRY_CHARS) })),
    };
    await this.#update((folder) => ({
      ...folder,
      sessions: [capped, ...folder.sessions.filter((other) => other.id !== record.id)].slice(0, MAX_SESSIONS),
    }));
  }
}
