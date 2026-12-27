# Add a server module

The engine ([the engine](../backend/README.md)) has one module per feature in `server/features/<id>/`, mirroring
the client's `src/features/<id>/`. A module serves contract endpoints that already exist (add them first:
[add-an-endpoint](add-an-endpoint.md)), and brings its tables and jobs. The engine runs on SQLite for the app's one
person. `server/features/flags/module.ts` is a small example; `server/features/settings/` a module with tables.

## Steps

1. **Make the folder** `server/features/<id>/` with a `module.ts`:

   ```ts
   import { defineModule } from '../../core/module.ts';
   import { tasksRoutes } from './routes.ts';

   export const tasksModule = defineModule({
     id: 'tasks', // the client feature id; also its migrations' namespace
     migrations: new URL('./migrations/', import.meta.url),
     routes: tasksRoutes,
   });
   ```

   Then add it to `LOCAL_MODULES` in `server/features/index.ts`: its import at `// @gen:server-module-imports`, its
   entry after every module whose tables it references.

2. **Write its tables** in `server/features/<id>/migrations/0001_<what>.sql`. Migrations are up-only and run once
   each, in order; an applied file must never change (the runner refuses a changed checksum), so a fix is the next
   file, `0002_…`. Write plain SQLite: defaults as `(expression)`, now() and gen_random_uuid() where you need them,
   `timestamptz`, `jsonb` and `boolean` as declared types (the driver reads them back as a Date, parsed JSON and a
   boolean). A table that belongs to the person keeps an `org_id` column for the app's one hidden organisation
   (`LOCAL_ORG_ID`), like the existing ones.

3. **Type them** in `server/features/<id>/repo.ts`: a `type` (not an interface) per the migration, and a handle
   that widens the core one:

   ```ts
   export type TasksTables = { tasks: { id: Generated<string>; org_id: string; title: string } };
   export const tasksDb = (db: Kysely<CoreTables>) => db.$extendTables<TasksTables>();
   ```

4. **Serve the endpoints** in `routes.ts`, one `routes.add` per contract endpoint id, with the client's own schemas
   from `src/api/worker/http/<id>.ts` for the body, query and answer:

   ```ts
   export function tasksRoutes(routes: Routes): void {
     routes.add('createTask', { body: createTaskRequestSchema, response: taskSchema }, async ({ body, ctx }) => {
       const principal = signedIn(ctx);
       requirePermission(principal, 'tasks.create');
       return tasksDb(ctx.db)
         .insertInto('tasks')
         .values({ org_id: principal.org!.id, title: body.title })
         .returningAll()
         .executeTakeFirstOrThrow();
     });
   }
   ```

   - The method, path and whether the endpoint needs a session come from the contract; validation, the error
     envelope, `Idempotency-Key` replay and the request's transaction come from core.
   - `ctx.db` is the request's lazy transaction: reads run on SQLite's readers, and its first write takes the one
     writer until the handler ends. So do the slow work (files, git, storage, a model call) BEFORE the first write;
     never inside a write transaction (docs/architecture/local-mode.md › One writer, several readers). Wrap a check
     and the write it decides in `transaction(ctx.db, …)`; the hang hunter (`server/core/http/hang-hunter.test.ts`)
     names a route that breaks the rule.
   - Check permissions with `requirePermission()` at the top of each handler; the client only hides UI.
   - Fail with the helpers in `server/core/errors.ts` (`notFound()`, `forbidden()`, `conflict()`, `validation()`):
     each becomes the contract's error envelope.
   - Writes that can be hammered get a route `rateLimit` (see `server/features/shadow/routes.ts`).

5. **Background work** (optional): `jobs: { '<id>.<what>': handler }` on the module, and `enqueue()` with the
   request's `ctx.db`, so the job exists only if the request commits. Handlers run at least once: make them
   idempotent.

6. **Hooks** (optional): `ModuleHooks` in `server/core/module.ts` are the points where modules meet (who a request
   is, what a principal carries, a realtime event published). A module that needs a new meeting point adds a hook
   there rather than importing another module's internals.

## Tests to add

- **Behaviour**, in `server/features/<id>/<id>.test.ts`, through HTTP with `testServer()` from
  `server/test/harness.ts` (a fresh SQLite database per server, the one person signed in): each endpoint's answer,
  that a mutation shows in later reads, and its error cases. `server/features/settings/settings.test.ts` shows the
  pattern.
- **The guard**: a request without the launch token gets 401 (`server/core/auth/verify-local-principal.test.ts`
  sweeps every registered route).
- **Conformance**: `pnpm check:backend --url <the engine> --token <launch token> --area <area>` (the fragment's
  `<area>Api` export in `src/api/contract`) passes with no real failures.

**Done when:** `pnpm server:test server/features/<id>` and the conformance run pass, and `pnpm verify` is green.
