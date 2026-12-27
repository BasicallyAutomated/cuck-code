/**
 * What the conformance kit sends to the endpoints it cannot probe by convention alone. Everything else is generic:
 *  - every GET gets `?limit=20` (servers ignore a query key they do not know) and its path parameters from the
 *    collection above it (`/v1/conversations/:conversationId` takes the first id `GET /v1/conversations` lists), or
 *    from `--fixtures <file.json>` (`{ "conversationId": "…" }`);
 *  - every non-GET with path parameters is sent to an id that does not exist and must answer the error envelope;
 *  - the core flows (auth, streams, uploads, realtime) have their own checks (./checks.ts).
 *
 * Add a probe here when you add an endpoint that needs a specific query (a required filter), cannot be read by a
 * generic client (binary), or should be exercised with `--writes` (a create: its body, and how to clean up).
 *
 * One file per feature: add `./<feature>.ts` exporting `<feature>Probes` and one import + one spread line below
 * (anchors); `pnpm feature:remove <id>` removes both.
 */
import { appsProbes } from './apps.ts';
import { coreProbes } from './core.ts';
import { documentsProbes } from './documents.ts';
import { filesProbes } from './files.ts';
import { projectsProbes } from './projects.ts';
import { codeProbes } from './code.ts';
import { integrationsProbes } from './integrations.ts';

import { helpProbes } from './help.ts';
import { personalizeProbes } from './personalize.ts';
import { moderationProbes } from './moderation.ts';
import { approvalsProbes } from './approvals.ts';
import { billingProbes } from './billing.ts';
import { previewsProbes } from './previews.ts';
import { taskReviewProbes } from './task-review.ts';
import { runsProbes } from './runs.ts';
// @gen:probe-imports
import type { Probes } from './types.ts';

export { DEFAULT_QUERY, type Probe } from './types.ts';

export const PROBES: Probes = {
  ...coreProbes,
  ...documentsProbes,
  ...filesProbes,
  ...codeProbes,
  ...appsProbes,
  ...helpProbes,
  ...personalizeProbes,
  ...moderationProbes,
  ...projectsProbes,
  ...integrationsProbes,
  ...approvalsProbes,
  ...billingProbes,
  ...previewsProbes,
  ...taskReviewProbes,
  ...runsProbes,
  // @gen:probes
};
