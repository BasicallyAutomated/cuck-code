# Add an endpoint

Every endpoint lives in four per-feature fragments (contract, HTTP schema, mock handler, mock data). One generator
writes all four with placeholder types that compile; you then make them real. Background:
[api-contract › Composed API](../api-contract.md#composed-api-one-fragment-per-feature).

## Steps

1. **Run the generator** for an existing feature (one `pnpm new:feature` created, so its files have the `@gen`
   anchors):

   ```sh
   pnpm new:endpoint <feature> <name> --method GET|POST|PATCH|DELETE --path /v1/...
   ```

   - `<name>` is camelCase and becomes the endpoint id, the client method and the `?mock=` key: `listTasks`,
     `createTask`, `updateTask`.
   - The path is `/v1` then segments of letters and hyphens; `:name` segments are path parameters
     (`/v1/tasks/:taskId`).

2. **Make the types real** in `src/api/contract/<feature>.ts`: replace the TODO `…Result` interface (and the
   `…Request` one for POST and PATCH) with the real fields. Ids are `Id`, timestamps `IsoTimestamp`.
3. **Mirror them in zod** in `src/api/worker/http/<feature>.ts`, field for field. The generated line in
   `tests/unit/features/<feature>/schemas.test.ts` fails typecheck until schema and type match.
4. **Make the mock behave** in `src/api/worker/mock/<feature>.ts`: a GET answers from the mock data; a mutation
   applies the change to the fragment's in-memory state, then answers it. Nothing to register: the fragment tables
   route the endpoint by its feature's contract API, so it loads with the feature's fragment (on the feature's first
   request, unless the feature is on the boot path). A handler that reads another feature's lent state
   (`mock.apps`, `mock.agents`, `mock.documents`, `mock.images`, `mock.code`) awaits `mock.need(<thatApi>)` first,
   or the fragment lists it in `needs`.
5. **Write the mock data** in `src/mocks/<feature>.mock.ts`: the populated and empty variants (GET), or success and
   error (mutations). Mock data lives only in `src/mocks`.
6. **Check the doc row** the generator added to the endpoint table in `docs/api-contract.md`; add a sentence of
   prose under the feature's heading if the endpoint has rules (limits, ordering, errors).
7. **Refresh the OpenAPI file:** `pnpm contract:openapi`. The generator wrote it for the placeholder types; your
   edits change it, and `pnpm check:static` fails while it is stale.
8. **Use it** from the feature, through `useServices()`:
   - a read: a TanStack Query hook in `src/features/<feature>/use-<feature>.ts` with a query key the feature
     owns, rendered through `StateView` (all four states);
   - a write: a mutation that writes its answer into the cache and shows pending values with
     `useMutationState`, like `src/features/settings/use-settings.ts`
     ([coding standards › Stability](../coding-standards.md#stability)).
9. **See every state:** `?mock=<name>:empty`, `?mock=<name>:error`, `?mock=<name>:loading`, `?mock=<name>:slow`
   ([the mock grammar](../api-contract.md#mock-variants-and-the-mock-grammar)).

To change an endpoint by hand instead, follow the five numbered steps in
[api-contract › Composed API](../api-contract.md#composed-api-one-fragment-per-feature).

## Tests to add

- **Mock behaviour:** in `tests/unit/features/<feature>/api.test.ts`, what the handler answers, and that a
  mutation's change shows in later reads. Use `tests/unit/api/mock-harness.ts` (a `MockBackend` per test) and
  `tests/unit/api/http-harness.ts` (checks the HTTP request's method, path and body against `HttpBackend`); the
  shipped features' `api.test.ts` files show the pattern.
- **UI:** a unit test for each state the endpoint drives (loading, error with retry, empty, populated), and for a
  mutation its pending and failed states.
- `tests/unit/api/schemas.test.ts` and `tests/unit/api/composition.test.ts` cover the new endpoint by themselves
  (mock data validates against the schema; ids and client methods are unique).

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
