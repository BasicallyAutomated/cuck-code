/**
 * The card of an update of this app's own deployment (D.7; self-update PLAN § 1.3): the `self_deploy` preview the
 * approval card draws (packages/ui/src/Approval/previews, its words in the UI catalog), and the one field it asks for
 * when the runner wants the person's authenticator code. Everything here is computed by the desk from the code
 * (./self-plan-rules.ts); the agent supplied only the commit.
 */
import { classifyDeploy } from '../../../deploy-runner/src/classify.ts';
import { plannedSnapshotName } from '../../../deploy-runner/src/executor.ts';
import type { ApprovalFieldsSchema } from '../../../src/api/contract/index.ts';
import type { ApprovalSelfDeployData } from '../../../src/api/contract/approval-requests.ts';
import type { DeployCard } from './desk.ts';
import type { SelfPlan } from './self-plan-rules.ts';

/** How long the runner's health gate gives a new version (the runner's config; said on the card). */
export const SELF_GATE_MINUTES = 5;
const SHORT_SHA = 8;
const CODE = /^\d{6}$/;

export interface SelfCardSettings {
  readonly name: string;
  readonly requireCode: boolean;
  readonly buildHost: string | null;
  readonly buildCaps: string | null;
}

export function selfDeployPreview(
  card: DeployCard,
  plan: SelfPlan,
  settings: SelfCardSettings,
): ApprovalSelfDeployData {
  return {
    target: settings.name,
    from: plan.from,
    to: plan.to,
    commits: plan.commits.map((c) => ({ sha: c.sha.slice(0, SHORT_SHA), subject: c.subject })),
    commitCount: plan.commitCount,
    migrations: [
      ...plan.migrations.map((m) => {
        const one = classifyDeploy({ schemaSql: m.sql });
        return { name: `${m.module}/${m.file}`, reversible: one.reversible, reasons: one.reasons.map((r) => r.what) };
      }),
      // A schema the code makes at boot, changed by these commits: never reversible by an image swap.
      ...plan.schemaOutsideMigrations.map((path) => ({
        name: path,
        reversible: false,
        reasons: ['a schema this app makes at start changed outside the migrations'],
      })),
    ],
    reversible: card.reversible,
    snapshot: card.reversible ? null : plannedSnapshotName(card.targetId, card.approvalId),
    buildHost: settings.buildHost,
    buildCaps: settings.buildCaps,
    gateMinutes: SELF_GATE_MINUTES,
    codeRequired: settings.requireCode,
  };
}

/** The approval's one editable field: the runner's authenticator code (absent when the runner asks for none). */
export function selfDeployFields(requireCode: boolean): ApprovalFieldsSchema | undefined {
  if (!requireCode) return undefined;
  return {
    type: 'object',
    properties: {
      code: {
        type: 'string',
        title: 'Authenticator code (deploy runner)',
        description: 'The six digits your authenticator shows for the deploy runner.',
        maxLength: 6,
      },
    },
    required: ['code'],
  };
}

/** The code the person typed, or null when it is not six digits (the runner then refuses: `code_required`). */
export function codeOf(args: unknown): string | null {
  if (typeof args !== 'object' || args === null) return null;
  const code = (args as Record<string, unknown>)['code'];
  return typeof code === 'string' && CODE.test(code.trim()) ? code.trim() : null;
}
