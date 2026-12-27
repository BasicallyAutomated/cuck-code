/**
 * The app's own source as a project (`CreateCodeProjectRequest.source: appSource`): a person changes their own version
 * of this app inside it. Every packaged build carries the published source as a git bundle beside the engine
 * (scripts/public-source.ts makes it), with the published history, so the project works offline and later versions
 * merge into it: the same history is served at SOURCE_REPO, which the project gets as an online repository
 * (../online-repos). A build without the bundle (a checkout, the server image) clones SOURCE_REPO instead.
 */
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Kysely } from 'kysely';
import { brand } from '../../../brand/brand.config.ts';
import { EnvPolicy } from '../../../packages/tool-host/src/policy/env.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { localGitRunner } from '../git/runner.ts';
import { connectOnlineRepo } from '../online-repos/service.ts';

/** The published source's file name at the engine's root, and the branch every version is a commit of. */
export const SOURCE_BUNDLE = 'source.bundle';
export const SOURCE_BRANCH = 'main';
export const SOURCE_REPO = `${brand.app.homepage.replace(/\/+$/, '')}/source.git`;

const CLONE_TIMEOUT_MS = 10 * 60_000;

export interface AppSource {
  readonly bundle: string;
  readonly repo: string;
}
const SHIPPED: AppSource = {
  bundle: fileURLToPath(new URL(`../../../${SOURCE_BUNDLE}`, import.meta.url)),
  repo: SOURCE_REPO,
};
const others = new WeakMap<AppServices, AppSource>();

/** Tests: another bundle and address than the build's own. */
export function setAppSource(services: AppServices, source: AppSource): void {
  others.set(services, source);
}

/** Fills a new project's empty folder with the app's source and its history; answers the branch. */
export async function cloneAppSource(services: AppServices, dir: string): Promise<string> {
  const { bundle, repo } = others.get(services) ?? SHIPPED;
  const carried = await stat(bundle).then(
    (found) => found.isFile(),
    () => false,
  );
  // The build's own bundle or the app's own site, never an address someone typed; nothing in it is executed.
  const git = localGitRunner({ env: new EnvPolicy().build(process.env), neutral: true });
  const cloned = await git.run(
    dir,
    ['clone', '--quiet', '--template=', '--no-recurse-submodules', '-b', SOURCE_BRANCH, carried ? bundle : repo, '.'],
    { signal: AbortSignal.timeout(CLONE_TIMEOUT_MS) },
  );
  if (cloned.code !== 0) {
    services.log.warn({ carried, stderr: cloned.stderr.slice(-2000) }, 'code: the app’s source could not be cloned');
    throw new HttpError(
      'unavailable',
      carried ? 'The source this build carries could not be read.' : `The source could not be fetched from ${repo}.`,
    );
  }
  // Where it came from is this build's folder, which the next update replaces: the online repository is the way on.
  await git.run(dir, ['remote', 'remove', 'origin']);
  return SOURCE_BRANCH;
}

/** Gives the new project the published source as an online repository, so the next version can be merged. */
export async function connectAppSource(
  db: Kysely<CoreTables>,
  services: AppServices,
  projectId: string,
  userId: string,
): Promise<void> {
  await connectOnlineRepo(db, {
    projectId,
    userId,
    name: brand.app.name,
    url: (others.get(services) ?? SHIPPED).repo,
    branch: SOURCE_BRANCH,
    credentialSecret: null,
    now: services.now(),
  });
}
