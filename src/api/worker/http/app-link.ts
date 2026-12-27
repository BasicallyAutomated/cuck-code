/**
 * Connections › AutoHUB over HTTP (contract: src/api/contract/app-link.ts): the zod schemas the app validates answers
 * with, and the request schemas the server (server/features/app-link) reads bodies with.
 */
import * as z from 'zod';
import { hubApprovalPartSchema, hubCardSchema, hubPublishPartSchema } from './hub-cards.ts';
import {
  APP_LINK_PROBLEMS,
  APP_LINK_PUBLISH_PHASES,
  APP_LINK_STATES,
  type appLinkApi,
} from '../../contract/app-link.ts';
import { APP_LINK_CAPABILITIES } from '../../../../packages/sdk/src/hub/app-link/wire.ts';
import { id, knownNames, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const MAX_APP_LINK_URL = 2000;
export const MAX_APP_LINK_CODE = 64;
export const MAX_APP_LINK_NAME = 80;

const apiVersionString = z.templateLiteral([z.number(), '.', z.number()]);

export const appLinkHubSummarySchema = z
  .object({
    name: z.string(),
    url: z.string(),
    ownerName: z.string(),
    version: z.string(),
    apiVersion: z.string(),
  })
  .readonly();

export const appLinkStatusSchema = z
  .object({
    // Accounts phase 4b: an older engine does not say (one link, unnamed).
    linkId: z.string().min(1).max(64).nullable().default(null),
    state: z.enum(APP_LINK_STATES),
    problem: z.enum(APP_LINK_PROBLEMS).nullable(),
    hub: appLinkHubSummarySchema.nullable(),
    pairedAt: timestamp.nullable(),
    lastContactAt: timestamp.nullable(),
    capabilities: knownNames(APP_LINK_CAPABILITIES),
    pendingRows: z.number().int().nonnegative(),
    visibleProjects: z.number().int().nonnegative(),
    handedOffWork: z
      .object({
        running: z.number().int().nonnegative(),
        reporting: z.number().int().nonnegative(),
        reported: z.number().int().nonnegative(),
      })
      .readonly(),
    apiVersion: apiVersionString,
    // 2.8: an older engine does not say; the UI then reads the default (on) rather than refusing the whole answer.
    hostedUi: z.boolean().default(true),
  })
  .readonly();

export const appLinksSchema = z.object({ links: z.array(appLinkStatusSchema).readonly() }).readonly();

export const setAppLinkHostedUiRequestSchema = z.object({ enabled: z.boolean() }).strict().readonly();

export const pairAppLinkRequestSchema = z
  .object({
    hubUrl: z.url({ protocol: /^https?$/ }).max(MAX_APP_LINK_URL),
    code: z
      .string()
      .trim()
      .min(4)
      .max(MAX_APP_LINK_CODE)
      .regex(/^[A-Za-z0-9-]+$/),
    name: z.string().trim().min(1).max(MAX_APP_LINK_NAME).optional(),
  })
  .strict()
  .readonly();

export const appLinkProjectsSchema = z
  .object({
    projects: z.array(z.object({ projectId: id, name: z.string(), visible: z.boolean() }).readonly()).readonly(),
  })
  .readonly();

export const setAppLinkProjectRequestSchema = z.object({ visible: z.boolean() }).strict().readonly();

// ── P.5: the Launch Site picker ──

const hubId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);

export const appLinkHubJobSchema = z
  .object({
    id: hubId,
    businessId: hubId,
    businessName: z.string(),
    title: z.string(),
    code: z.string(),
    phase: z.string(),
    status: z.string(),
    archived: z.boolean(),
    projectManager: z.object({ id: z.string(), displayName: z.string() }).readonly().nullable(),
  })
  .readonly();

export const appLinkJobsQuerySchema = z.object({ search: z.string().max(100).optional() }).readonly();

export const appLinkJobsSchema = z.object({ jobs: z.array(appLinkHubJobSchema).readonly() }).readonly();

const linkedJobSchema = z
  .object({ projectId: z.string(), launchSiteJobId: z.string(), businessId: z.string(), linkedAt: timestamp })
  .readonly();

const jobOfSchema = z.union([
  z.object({ linked: z.literal(false) }).readonly(),
  z.object({ linked: z.literal(true), withheld: z.string() }).readonly(),
  z.object({ linked: z.literal(true), frozen: z.boolean(), job: appLinkHubJobSchema }).readonly(),
]);

export const appLinkProjectJobSchema = z
  .object({
    projectId: id,
    linked: linkedJobSchema.nullable(),
    hub: jobOfSchema.nullable(),
    hubError: z.string().nullable(),
    projectFolder: z.string(),
  })
  .readonly();

export const linkAppLinkProjectJobRequestSchema = z
  .object({ launchSiteJobId: hubId, businessId: hubId })
  .strict()
  .readonly();

export const publishAppLinkProjectRequestSchema = z
  .object({
    title: z.string().min(1).max(200),
    network: z.boolean().exactOptional(),
    businessId: hubId.exactOptional(),
  })
  .strict()
  .readonly();

export const appLinkPublishedSchema = z
  .object({ projectId: id, publishId: z.string(), buildId: z.string(), version: z.number().int(), url: z.string() })
  .readonly();

export const sendAppLinkProjectFileRequestSchema = z
  .object({ path: z.string().min(1).max(1000), offer: z.boolean().exactOptional() })
  .strict()
  .readonly();

export const appLinkJobFileSentSchema = z.union([
  z
    .object({
      projectId: id,
      path: z.string(),
      sent: z.literal(true),
      fileId: z.string(),
      launchSiteJobId: z.string(),
      placement: z.enum(['placed', 'offered']),
      offerId: z.string().exactOptional(),
    })
    .readonly(),
  z.object({ projectId: id, path: z.string(), sent: z.literal(false), refusal: z.string() }).readonly(),
]);

export const appLinkPublishStateSchema = z
  .object({
    publish: z
      .object({
        projectId: id,
        publishId: z.string(),
        state: z.enum(['building', 'delivered', 'failed']),
        phase: z.enum(APP_LINK_PUBLISH_PHASES),
        piecesSent: z.number().int().min(0),
        piecesTotal: z.number().int().min(0),
        code: z.string().nullable(),
        message: z.string().nullable(),
        organizations: z
          .array(z.object({ id: z.string(), name: z.string() }).readonly())
          .readonly()
          .exactOptional(),
      })
      .readonly()
      .nullable(),
  })
  .readonly();

export const appLinkPluginPackagesSchema = z
  .object({
    projectId: id,
    packages: z
      .array(
        z
          .object({
            path: z.string(),
            bytes: z.number().int().min(0),
            modifiedAt: z.string(),
            stageable: z.boolean(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const stageAppLinkPluginRequestSchema = z
  .object({ path: z.string().min(1).max(1000) })
  .strict()
  .readonly();

export const appLinkPluginStagedSchema = z.union([
  z
    .object({
      state: z.literal('staged'),
      projectId: id,
      path: z.string(),
      pluginId: z.string(),
      version: z.string(),
      action: z.string(),
      warnings: z.array(z.string()).readonly(),
      next: z.string(),
    })
    .readonly(),
  z
    .object({
      state: z.literal('refused'),
      projectId: id,
      path: z.string(),
      code: z.string(),
      why: z.string(),
      errors: z.array(z.string()).readonly(),
    })
    .readonly(),
  z.object({ state: z.literal('app-offline'), projectId: id, path: z.string(), why: z.string() }).readonly(),
]);

export const appLinkHttp = {
  getAppLink: appLinkStatusSchema,
  pairAppLink: appLinkStatusSchema,
  unlinkApp: appLinkStatusSchema,
  setAppLinkHostedUi: appLinkStatusSchema,
  listAppLinkProjects: appLinkProjectsSchema,
  setAppLinkProject: appLinkProjectsSchema,
  listAppLinkJobs: appLinkJobsSchema,
  getAppLinkProjectJob: appLinkProjectJobSchema,
  linkAppLinkProjectJob: appLinkProjectJobSchema,
  unlinkAppLinkProjectJob: appLinkProjectJobSchema,
  publishAppLinkProject: appLinkPublishedSchema,
  sendAppLinkProjectFile: appLinkJobFileSentSchema,
  getAppLinkPublish: appLinkPublishStateSchema,
  listAppLinkPluginPackages: appLinkPluginPackagesSchema,
  stageAppLinkPlugin: appLinkPluginStagedSchema,
  decideHubApproval: hubApprovalPartSchema,
  decideHubPublish: hubPublishPartSchema,
  getHubCard: hubCardSchema,
  listAppLinks: appLinksSchema,
  unlinkAppLinkById: appLinkStatusSchema,
  setAppLinkHostedUiById: appLinkStatusSchema,
} satisfies HttpRoutesFor<typeof appLinkApi>;
