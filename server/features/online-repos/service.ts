/**
 * Online repositories (./module.ts): the connections of a project, and the four things a person does with one: check
 * it, merge from it, push to it, remove it.
 *
 *  - The way out is the push's (../git/push.ts): https only, a public address that git is pinned to, the credential a
 *    project secret through the environment, everything git prints scrubbed of it. There is no other way to a host.
 *  - git runs with nothing of the repository's executed (hooks, drivers): the commits came from somewhere else.
 *  - One thing at a time per project, so two people pressing Merge never run two merges in one folder.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import { EnvPolicy } from '../../../packages/tool-host/src/policy/env.ts';
import type {
  CreateOnlineRepoRequest,
  OnlineRepo,
  OnlineRepoMergeResult,
  OnlineReposData,
} from '../../../src/api/contract/online-repos.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { GitServiceError } from '../git/errors.ts';
import { checkRemote, PushRefusal, remoteCall, type PushRemotePolicy, type RemoteCredential } from '../git/push.ts';
import { localGitRunner, type GitRunner } from '../git/runner.ts';
import { secretEnvFor } from '../project-secrets/resolver.ts';
import { commitOf, distanceTo, mergeInto, unsavedInTheWay } from './compare.ts';

export const MAX_REPOS = 10;
const FETCH_TIMEOUT_MS = 10 * 60_000;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type OnlineRepoTables = {
  code_online_repos: {
    id: string;
    project_id: string;
    name: string;
    url: string;
    branch: string;
    credential_secret: string | null;
    created_by: string | null;
    created_at: Date;
    checked_at: Date | null;
  };
};
type Row = OnlineRepoTables['code_online_repos'];

/** Tests reach a server on this machine; the app itself never does. */
export type RemoteRules = Pick<PushRemotePolicy, 'allowHttp' | 'allowPrivate' | 'resolve'>;

const refOf = (row: Pick<Row, 'id' | 'branch'>): string => `refs/remotes/online-${row.id.slice(0, 8)}/${row.branch}`;

/** What the person reads when the other side, or git, said no. */
function answer(error: unknown): never {
  if (error instanceof PushRefusal) {
    throw new HttpError(error.code === 'push_failed' ? 'conflict' : 'validation', error.message);
  }
  if (error instanceof GitServiceError) throw new HttpError('conflict', error.message);
  throw error;
}

const lastLines = (text: string): string => text.trim().split('\n').slice(-3).join(' ').slice(0, 400);

/** Writes one connection. The caller has checked its address and the person's right to the project. */
export async function connectOnlineRepo(
  db: Kysely<CoreTables>,
  repo: {
    readonly projectId: string;
    readonly userId: string;
    readonly name: string;
    readonly url: string;
    readonly branch: string;
    readonly credentialSecret: string | null;
    readonly now: Date;
  },
): Promise<Row> {
  const row: Row = {
    id: randomUUID(),
    project_id: repo.projectId,
    name: repo.name,
    url: repo.url,
    branch: repo.branch,
    credential_secret: repo.credentialSecret,
    created_by: repo.userId,
    created_at: repo.now,
    checked_at: null,
  };
  await db.$extendTables<OnlineRepoTables>().insertInto('code_online_repos').values(row).execute();
  return row;
}

export class OnlineRepos {
  readonly #app: AppServices;
  readonly #db: Kysely<CoreTables & OnlineRepoTables>;
  readonly #rules: RemoteRules;
  readonly #busy = new Map<string, Promise<unknown>>();

  constructor(app: AppServices, rules: RemoteRules = {}) {
    this.#app = app;
    this.#db = app.db.$extendTables<OnlineRepoTables>();
    this.#rules = rules;
  }

  #open(principal: Principal, projectId: string, need: 'read' | 'work'): Promise<OpenProject> {
    return withTenant(this.#app.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
      openForCode(db, this.#app, principal, projectId, need),
    );
  }

  #runner(): GitRunner {
    return localGitRunner({ env: new EnvPolicy().build(process.env), neutral: true });
  }

  async #row(projectId: string, repoId: string): Promise<Row> {
    const row = await this.#db
      .selectFrom('code_online_repos')
      .selectAll()
      .where('id', '=', repoId)
      .where('project_id', '=', projectId)
      .executeTakeFirst();
    if (row === undefined) throw notFound('The repository');
    return row;
  }

  /** Runs `work` once the project's earlier work here is done. */
  async #inTurn<T>(projectId: string, work: () => Promise<T>): Promise<T> {
    const before = this.#busy.get(projectId) ?? Promise.resolve();
    const mine = before.then(work, work);
    const settled = mine.catch(() => undefined);
    this.#busy.set(projectId, settled);
    try {
      return await mine;
    } catch (error) {
      return answer(error);
    } finally {
      if (this.#busy.get(projectId) === settled) this.#busy.delete(projectId);
    }
  }

  async #view(project: OpenProject, row: Row): Promise<OnlineRepo> {
    const runner = this.#runner();
    const ref = refOf(row);
    const theirs = row.checked_at === null ? null : await commitOf(runner, project.dir, ref);
    const ours = theirs === null ? null : await commitOf(runner, project.dir, 'HEAD');
    const distance = theirs === null || ours === null ? null : await distanceTo(runner, project.dir, theirs);
    return {
      id: row.id,
      name: row.name,
      url: row.url,
      branch: row.branch,
      credentialSecret: row.credential_secret,
      checkedAt: row.checked_at?.toISOString() ?? null,
      ref,
      incoming: distance?.incoming ?? null,
      outgoing: distance?.outgoing ?? null,
      commits: distance?.commits ?? [],
      conflicts: distance?.conflicts ?? [],
      unrelated: distance?.unrelated ?? false,
    };
  }

  async list(principal: Principal, projectId: string): Promise<OnlineReposData> {
    const project = await this.#open(principal, projectId, 'read');
    const rows = await this.#db
      .selectFrom('code_online_repos')
      .selectAll()
      .where('project_id', '=', projectId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    const runner = this.#runner();
    const head = await runner.run(project.dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
    const born = (await commitOf(runner, project.dir, 'HEAD')) !== null;
    const repos: OnlineRepo[] = [];
    for (const row of rows) repos.push(await this.#view(project, row));
    return { repos, branch: born && head.code === 0 ? head.stdout.trim() : null };
  }

  async create(principal: Principal, projectId: string, request: CreateOnlineRepoRequest): Promise<OnlineRepo> {
    const project = await this.#open(principal, projectId, 'work');
    // Parsed and written back, so one address has one spelling.
    const { url } = await checkRemote(request.url, { ...this.#rules, allowed: [request.url] }).catch(answer);
    const address = url.href.replace(/\/+$/, '');
    if (request.credentialSecret !== null) await this.#credential(principal, projectId, request.credentialSecret);
    const existing = await this.#db
      .selectFrom('code_online_repos')
      .select(['url', 'branch'])
      .where('project_id', '=', projectId)
      .execute();
    if (existing.length >= MAX_REPOS) throw validation(`A project has at most ${String(MAX_REPOS)} repositories.`);
    if (existing.some((row) => row.url === address && row.branch === request.branch))
      throw validation('That branch of that repository is already here.');
    const row = await connectOnlineRepo(this.#app.db, {
      projectId,
      userId: principal.userId,
      name: request.name,
      url: address,
      branch: request.branch,
      credentialSecret: request.credentialSecret,
      now: this.#app.now(),
    });
    return this.#view(project, row);
  }

  async remove(principal: Principal, projectId: string, repoId: string): Promise<void> {
    const project = await this.#open(principal, projectId, 'work');
    const row = await this.#row(projectId, repoId);
    await this.#inTurn(projectId, async () => {
      await this.#db.deleteFrom('code_online_repos').where('id', '=', row.id).execute();
      // Only the fetched pointer goes: what was merged is the project's own by now.
      await this.#runner().run(project.dir, ['update-ref', '-d', refOf(row)]);
    });
  }

  async #credential(principal: Principal, projectId: string, name: string): Promise<RemoteCredential> {
    const secret = (await secretEnvFor(this.#app, principal, projectId).resolve()).get(name);
    if (secret === undefined) throw validation(`This project has no secret named ${name}.`);
    return { name, user: 'git', secret };
  }

  /** One git call to the row's host, checked, pinned and scrubbed. */
  async #talk(
    principal: Principal,
    project: OpenProject,
    row: Row,
    command: (remote: string) => readonly string[],
  ): Promise<{ readonly ok: boolean; readonly output: string }> {
    const checked = await checkRemote(row.url, { ...this.#rules, allowed: [row.url] });
    const credential =
      row.credential_secret === null ? null : await this.#credential(principal, project.id, row.credential_secret);
    const { remote, config, env, registry } = remoteCall(checked, credential);
    const run = await this.#runner().run(project.dir, [...config, ...command(remote)], {
      env,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return { ok: run.code === 0, output: registry.scrub(`${run.stdout}${run.stderr}`) };
  }

  async #fetch(principal: Principal, project: OpenProject, row: Row): Promise<Row> {
    const refspec = `+refs/heads/${row.branch}:${refOf(row)}`;
    const { ok, output } = await this.#talk(principal, project, row, (remote) => [
      'fetch',
      '-q',
      '--no-tags',
      '--no-recurse-submodules',
      '--no-write-fetch-head',
      remote,
      refspec,
    ]);
    if (!ok) {
      if (/couldn't find remote ref/i.test(output)) throw validation(`${row.name} has no branch named ${row.branch}.`);
      if (/could not read Username|Authentication failed|\b40[134]\b|not found/i.test(output))
        throw validation(
          row.credential_secret === null
            ? `${row.name} did not answer as a public repository. Check its address, or give it a secret to sign in with.`
            : `${row.name} refused the secret ${row.credential_secret}, or there is no repository at that address.`,
        );
      throw new HttpError('unavailable', `${row.name} could not be fetched: ${lastLines(output)}`);
    }
    const checked_at = this.#app.now();
    await this.#db.updateTable('code_online_repos').set({ checked_at }).where('id', '=', row.id).execute();
    return { ...row, checked_at };
  }

  async check(principal: Principal, projectId: string, repoId: string): Promise<OnlineRepo> {
    const project = await this.#open(principal, projectId, 'work');
    const row = await this.#row(projectId, repoId);
    return this.#inTurn(projectId, async () => this.#view(project, await this.#fetch(principal, project, row)));
  }

  async merge(principal: Principal, projectId: string, repoId: string): Promise<OnlineRepoMergeResult> {
    const project = await this.#open(principal, projectId, 'work');
    const row = await this.#row(projectId, repoId);
    return this.#inTurn(projectId, async () => {
      const runner = this.#runner();
      const fresh = await this.#fetch(principal, project, row);
      const repo = await this.#view(project, fresh);
      const theirs = await commitOf(runner, project.dir, refOf(row));
      if (theirs === null || repo.incoming === null) throw validation('This project has no commit to merge into yet.');
      if (repo.unrelated)
        throw validation(`This project shares no history with ${row.name}, so git cannot merge the two.`);
      if (repo.incoming === 0) return { outcome: 'up-to-date', files: [], repo };
      if ((await commitOf(runner, project.dir, 'MERGE_HEAD')) !== null)
        throw validation('Another merge is unfinished in this project. Finish it first.');
      if (repo.conflicts.length > 0) return { outcome: 'conflicts', files: repo.conflicts, repo };
      const unsaved = await unsavedInTheWay(runner, project.dir, theirs);
      if (unsaved.length > 0) return { outcome: 'unsaved', files: unsaved, repo };
      await mergeInto(runner, project.dir, theirs, `Merge ${row.branch} of ${row.name}`, {
        name: principal.displayName,
        // Never the person's own address: the commit may go to a public host.
        email: `${principal.userId}@users.cuck.invalid`,
      });
      return { outcome: 'merged', files: [], repo: await this.#view(project, fresh) };
    });
  }

  async push(principal: Principal, projectId: string, repoId: string): Promise<OnlineRepo> {
    const project = await this.#open(principal, projectId, 'work');
    const row = await this.#row(projectId, repoId);
    return this.#inTurn(projectId, async () => {
      if (row.credential_secret === null)
        throw validation(`${row.name} has no secret to sign in with, so it can only be read.`);
      const head = await commitOf(this.#runner(), project.dir, 'HEAD');
      if (head === null) throw validation('This project has no commit to push yet.');
      const { ok, output } = await this.#talk(principal, project, row, (remote) => [
        'push',
        '--porcelain',
        '--no-verify',
        remote,
        `${head}:refs/heads/${row.branch}`,
      ]);
      if (!ok) {
        if (/non-fast-forward|fetch first|\[rejected\]/i.test(output))
          throw new HttpError(
            'conflict',
            `${row.name} has commits this project does not. Merge them first, then push.`,
          );
        throw new HttpError('conflict', `${row.name} did not take the push: ${lastLines(output)}`);
      }
      return this.#view(project, await this.#fetch(principal, project, row));
    });
  }
}
