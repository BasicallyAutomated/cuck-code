/**
 * A Front Pages publish STAGED at the hub (hub API 2.3, `stagedPublish`): the same pipeline as Publish to AutoHUB
 * (../transfers/publish.ts: build, zip, one chunked transfer), but the request is opened with `stage: true` and the
 * hub keeps the build staged (not served, not listed) until the person's Publish press on the card.
 *
 * A hub that does not answer `stage: true` for the request it opened (an older plugin that would publish LIVE) is
 * never sent the build: the request is closed as failed at once and the tool says the hub cannot stage. No network
 * opt-in: a staged build installs nothing from the network.
 */
import type { AppLinkStagedBuild } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import { AppLinkError } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { assertVisible } from '../remote.ts';
import { hubCardSeams } from './seams.ts';
import { BuildRefusal } from '../transfers/build.ts';
import { moveClientOf, primaryLinkId } from '../transfers/client.ts';
import { beginPublish, forgetPublish, setPublishFailed } from '../transfers/outcomes.ts';
import { BUILD_MAX_ZIP_BYTES, reportFailure, sendBuild } from '../transfers/publish.ts';

/** How long the session's tool waits for the build to be staged (a big build can take minutes). */
export const PUBLISH_WAIT_MS = 15 * 60_000;

/** Why nothing was staged (said to the session; the hub's own refusals stay `AppLinkError`). */
export class StageRefusal extends Error {
  readonly code: 'not-linked' | 'not-staged' | 'not-visible' | 'timed-out';
  constructor(code: StageRefusal['code'], message: string) {
    super(message);
    this.code = code;
  }
}

const codeOf = (error: unknown): string =>
  error instanceof BuildRefusal ? error.code : error instanceof AppLinkError ? error.code : 'failed';

/**
 * Builds the project and stages it at the hub of the link `linkId` (none: the primary link's); throws `StageRefusal`,
 * `BuildRefusal` or the hub's `AppLinkError`.
 */
export async function stageBuild(
  services: AppServices,
  request: {
    readonly projectId: string;
    readonly title: string;
    readonly businessId?: string;
    readonly linkId?: string;
  },
): Promise<AppLinkStagedBuild> {
  await assertVisible(services, [request.projectId]).catch(() => {
    throw new StageRefusal('not-visible', 'This project is hidden from the hub.');
  });
  const linkId = request.linkId ?? (await primaryLinkId(services));
  const moves = linkId === null ? null : await moveClientOf(services, linkId);
  if (linkId === null || moves === null) throw new StageRefusal('not-linked', 'This app is not linked to a hub.');
  const requested = await moves.requestBuild({
    projectId: request.projectId,
    title: request.title,
    stage: true,
    ...(request.businessId === undefined ? {} : { businessId: request.businessId }),
  });
  const { publishId } = requested;
  if (hubCardSeams.refuseLiveRequest() && requested.stage !== true) {
    // The hub opened a LIVE publish request: nothing is built or sent, and it hears why at once.
    await moves
      .failBuild(publishId, { code: 'not-staged', message: 'this app asked to stage, and the hub cannot' })
      .catch(() => undefined);
    throw new StageRefusal('not-staged', 'The hub cannot stage a publish (it would have gone live); nothing was sent.');
  }
  const at = services.now();
  await beginPublish(services.db, { linkId, publishId, projectId: request.projectId, title: request.title, at });
  try {
    const staged = await sendBuild(
      services,
      {
        linkId,
        publishId,
        projectId: request.projectId,
        title: request.title,
        maxBytes: BUILD_MAX_ZIP_BYTES,
        pieceBytes: 8 * 1024 * 1024,
      },
      (client, transferId) => client.deliverStagedBuild(publishId, transferId),
    );
    // Staged at the hub, not live: the row (live publishes' status) goes; the hub card holds it from here.
    await forgetPublish(services.db, linkId, publishId);
    return staged;
  } catch (error) {
    const failure = { code: codeOf(error), message: error instanceof Error ? error.message : 'the stage failed' };
    await setPublishFailed(services.db, linkId, publishId, services.now(), failure);
    await reportFailure(services, linkId, publishId, failure);
    throw error;
  }
}

/**
 * Builds still running after the tool stopped waiting, by session and title: a later call with the same title picks
 * the same build up (its card then shows), and `onLate` hears it when it is staged with nobody waiting.
 */
const late = new Map<string, Promise<AppLinkStagedBuild>>();

export interface StageWait {
  readonly sessionId: string;
  /** How long the tool waits (default PUBLISH_WAIT_MS). */
  readonly waitMs?: number;
  /** A build staged after the tool stopped waiting (its card is kept and the session told: ./access.ts). */
  readonly onLate?: (staged: AppLinkStagedBuild) => Promise<void>;
}

/**
 * `stageBuild`, waited for at most `waitMs`. A build that takes longer goes on: when it is staged, `onLate` keeps its
 * card and tells the session, and calling again with the same title shows that card (no second build). The hub
 * expires what is never confirmed.
 */
export async function stageWithin(
  services: AppServices,
  request: Parameters<typeof stageBuild>[1],
  wait: StageWait,
): Promise<AppLinkStagedBuild> {
  const key = `${wait.sessionId}\u0000${request.title}`;
  const running = late.get(key) ?? stageBuild(services, request);
  late.delete(key);
  running.catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<'timed-out'>((resolve) => {
    timer = setTimeout(() => {
      resolve('timed-out');
    }, wait.waitMs ?? PUBLISH_WAIT_MS);
    timer.unref();
  });
  try {
    const first = await Promise.race([running, timedOut]);
    if (first !== 'timed-out') return first;
  } finally {
    clearTimeout(timer);
  }
  late.set(key, running);
  running
    .then(
      async (staged) => {
        if (late.get(key) !== running) return; // picked up by a later call
        await wait.onLate?.(staged);
      },
      () => {
        if (late.get(key) === running) late.delete(key);
      },
    )
    .catch((error: unknown) => {
      services.log.warn({ err: error, sessionId: wait.sessionId }, 'app-link: a late staged build was not kept');
    });
  throw new StageRefusal(
    'timed-out',
    'The build is still running; nothing is staged yet. You are told when it is staged: then call ' +
      'autohub_stage_front_page again with the same title to show its Publish card.',
  );
}
