/**
 * Starters and galleries (A5.8; DESIGN.md § Further ideas 6): the gallery of hub, organisation and personal starters,
 * publishing one, and starting a code project from one. The rules: ./rules.ts and ./service.ts; the
 * database and the projects service: ./store.ts; the built-in hub starters: ./hub.ts.
 *
 *   listCodeStarters       the caller's gallery (personal, then the organisation's, then the hub's), filtered
 *   publishCodeStarter     a starter at a level the caller may publish at (hub: a server admin; org: projects.manage)
 *   startFromCodeStarter   a new project with the starter's files and its AGENTS.md
 *
 * Another organisation's or person's starter is `not_found`, exactly as a missing one. Proof: ./starters.test.ts
 * (through the HTTP worker), tests/node/work-together/starters.test.ts (the rules).
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { CodeStarterSummary } from '../../../src/api/contract/index.ts';
import {
  codeStarterGalleryQuerySchema,
  codeStarterGallerySchema,
  codeStarterStartedSchema,
  codeStarterSummarySchema,
  publishCodeStarterRequestSchema,
  startFromCodeStarterRequestSchema,
} from '../../../src/api/worker/http/starters.ts';
import { can, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { galleryOf, type Viewer } from './rules.ts';
import { startersCore } from './seams.ts';
import { publishStarter, type MayPublish } from './service.ts';
import { codeProjectsPort, pgStarterStore, type StoredStarter } from './store.ts';
import type { Starter, StarterLevel } from './types.ts';

const writeLimit = { bucket: 'code.starters.write', limit: 60, windowSeconds: 3600 } as const;

const viewerOf = (principal: Principal): Viewer => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

const canPublishAt = (principal: Principal): Readonly<Record<StarterLevel, boolean>> => ({
  // Nobody is a server admin (L.12): one person.
  hub: false,
  org: principal.org !== null && can(principal, 'projects.manage'),
  personal: true,
});

/** Who may publish at a level: the hub's admins, an organisation's `projects.manage` holders, anyone their own. */
const mayPublishAs =
  (principal: Principal): MayPublish =>
  (level) =>
    Promise.resolve(canPublishAt(principal)[level]);

const summaryOf = (starter: StoredStarter): CodeStarterSummary => ({
  id: starter.id,
  level: starter.level,
  kind: starter.kind,
  title: starter.title,
  description: starter.description,
  tags: starter.tags,
  paths: starter.files.map((file) => file.path),
  hasInstructions: starter.instructions !== '',
  builtIn: starter.builtIn,
  updatedAt: starter.updatedAt.toISOString(),
});

async function startFrom(
  services: AppServices,
  db: Kysely<CoreTables>,
  principal: Principal,
  starterId: string,
  name: string,
) {
  const outcome = await startersCore(services).createFromStarter(
    pgStarterStore(db, services, principal),
    codeProjectsPort(db, services, principal),
    viewerOf(principal),
    starterId,
    name,
  );
  if (outcome.ok) return { projectId: outcome.projectId, files: outcome.files };
  if (outcome.reason === 'no_starter') throw notFound('The starter');
  throw conflict(outcome.reason);
}

export const startersModule = defineModule({
  id: 'starters',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    // SQLite has one connection: no request transaction, so a handler's reads on the app's own handle
    // never wait behind it (L.7).
    const local = { db: 'system' } as const;
    routes.add(
      'listCodeStarters',
      { ...local, query: codeStarterGalleryQuerySchema, response: codeStarterGallerySchema },
      async ({ query, ctx }) => {
        const principal = signedIn(ctx);
        const all = await pgStarterStore(ctx.db, services, principal).all();
        return {
          starters: galleryOf(all, viewerOf(principal), query).map(summaryOf),
          canPublish: canPublishAt(principal),
        };
      },
    );
    routes.add(
      'publishCodeStarter',
      { ...local, body: publishCodeStarterRequestSchema, response: codeStarterSummarySchema, rateLimit: writeLimit },
      async ({ body, ctx }) => {
        const principal = signedIn(ctx);
        const starter: Starter = {
          id: randomUUID(),
          level: body.level,
          kind: body.kind,
          orgId: body.level === 'org' ? (principal.org?.id ?? null) : null,
          ownerUserId: body.level === 'personal' ? principal.userId : null,
          title: body.title,
          description: body.description,
          instructions: body.instructions,
          files: body.files,
          tags: body.tags,
        };
        // A hub starter is everyone's, so no tenant may write one: a server admin's goes through the system handle.
        const db = body.level === 'hub' ? services.db : ctx.db;
        const store = pgStarterStore(db, services, principal);
        const outcome = await publishStarter(store, mayPublishAs(principal), viewerOf(principal), starter);
        if (!outcome.ok) {
          if (outcome.reason === 'forbidden') throw forbidden('That starter is not yours to publish.');
          throw validation(`The starter is not valid: ${outcome.problems.join(', ')}.`);
        }
        const saved = await store.get(starter.id);
        if (saved === null) throw notFound('The starter');
        return summaryOf(saved);
      },
    );
    routes.add(
      'startFromCodeStarter',
      { ...local, body: startFromCodeStarterRequestSchema, response: codeStarterStartedSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => startFrom(services, ctx.db, signedIn(ctx), path.starterId, body.name),
    );
  },
});
