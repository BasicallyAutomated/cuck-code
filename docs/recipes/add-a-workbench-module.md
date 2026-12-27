# Add a workbench module

A **workbench module** is one surface for setting up, testing, watching or governing the AI: assistants, prompts,
memory, evals, traces. The feature that owns it contributes it (its manifest's `workbench` list), and
`config/workbench.ts` says where it shows: a section of the Lab (the default), a view of its owner's page, its own
tab, a settings section, an admin console section, or nowhere. The module never knows where it is shown, so moving it
later is one line. The types are in `src/app/workbench/module.ts`; the pattern is in the design bible
([10-patterns › The AI workbench](../design-bible/10-patterns.md#the-ai-workbench-the-lab)).

## Steps

1. **Place it** in `config/workbench.ts`: one entry above the `@gen:workbench-modules` line, with a JSDoc that says
   what it is and names its owner. `pnpm check:docs` fails without either.

   ```ts
   /** Routing rules: which model answers which kind of request. @feature agents */
   routing: 'lab' as WorkbenchPlacement,
   ```

   The order here is the order inside its Lab group.

2. **Write the panel** as a component of the owning feature (`src/features/<owner>/views/<Name>View.tsx`). It takes
   `WorkbenchPanelProps` (`placement`: where it is shown) and renders one section:
   - library components only (`packages/ui/src`), with its own `StateView` for loading, empty and error;
   - headings step down from h2: the host gives the module its h2 and description;
   - no page chrome (no `ShellPage`, no `ShellSidebar`), so the same panel works in every host;
   - its state in search params of its own (a sheet's `?rule=`, a "new" flag), never `view`, `section` or
     `settings`, which belong to the hosts.

   Examples to copy:
   - `src/features/agents/views/PromptsView.tsx`: a list with a sheet and a "new" dialog. <!-- feature: agents -->
   - `src/features/lab/TestView.tsx`: mutations with pending state. <!-- feature: lab -->

3. **Contribute it** in the owner's module list (`src/features/<owner>/modules.ts`, which the manifest passes as
   `workbench`). Use `defineModule()` or `as const satisfies WorkbenchModule`, behind the module's switches, so a
   module that is switched off or placed `'off'` leaves no route, command, request or chunk:

   ```ts
   ...(CAPABILITIES.agents.routing && WORKBENCH.routing !== 'off'
     ? [
         {
           id: 'routing',
           titleKey: 'agents.views.routing',
           descriptionKey: 'agents.viewDescriptions.routing',
           icon: 'route',
           group: 'models',
           load: () => import('./views/RoutingView.tsx').then((module) => ({ Panel: module.RoutingView })),
           params: ['rule'],
         } as const satisfies WorkbenchModule,
       ]
     : []),
   ```

   - `group`: its group in the Lab's navigation (`WORKBENCH_GROUPS` in `src/app/workbench/groups.ts`). A new group
     is an entry there and its title in `src/copy/en/workbench.ts`.
   - Optional: `commands` (palette entries that open it wherever it lives, with `params` set on arrival),
     `prefetch` (warms its first query), `legacyViews` (old `?view=` names that mean it), `devOnly`, `help`, and the
     `aiTools` and `permissions` slots for the AI tool and permission layer.

4. **Name it** in the owner's start-up catalog `src/copy/en/<owner>.manifest.ts` (the title and the one-line
   description: the palette, a promoted tab and other hosts show them before the owner's catalog loads). Put the
   panel's own words in the owner's catalog (`src/copy/en/<owner>.ts`). Run `pnpm check:locales`.
5. **Needs data?** [Add an endpoint](add-an-endpoint.md) to the owning feature (`pnpm new:endpoint <owner> …`), then
   `pnpm contract:openapi`.
6. **Document it:** `pnpm docs:gen` adds its row to the design bible's table of modules.
7. **Look at it:** `pnpm dev`, open `/lab/<id>`, then each placement with `?workbench=<id>:tab` (and `settings`,
   `owner`, `admin`), with `?mock=empty` and `?mock=error` too.

## Move a module

Moving a module is a placement change, never a code edit:

```sh
pnpm workbench:place memory settings   # lab | owner | tab | settings | admin | off
```

It rewrites the module's line in `config/workbench.ts` (and the bible's table) and says where the module lives now.

- `'lab'`: a section of the Lab, `/lab/<id>`.
- `'owner'`: a view of its owner's page, `/<owner>?view=<id>`.
- `'tab'`: its own tab at `/<id>`, with a rail entry and a "Go to" command.
- `'settings'`: a section of the settings dialog, `?settings=workbench-<id>`.
- `'admin'`: a section of the admin console, `/admin?section=<id>`, for organisation-wide setup.
- `'off'`: not built. Its code, chunks and requests drop out of the bundle.

Old addresses keep working: `/<id>`, the owner's `?view=<id>` and `/lab/<id>` all redirect to where the module lives
now, with its own params. A page that gave a module away links to it under. If the Lab or the admin
console does not ship, its modules show on their owners' pages; `pnpm feature:remove` rewrites those lines for you.
To try a placement without editing anything, dev and e2e builds take `?workbench=<id>:<placement>` for one page
load.

## Backend checklist

- Each endpoint the panel calls exists on your backend and fits the contract ([verify-your-backend](verify-your-backend.md)).
- The Lab and admin-placed modules are guarded by the organisation permission `lab.access`: your backend's roles
  must grant it (every built-in role does) or the Lab disappears for that role.

<!-- feature: lab -->

The Lab's own modules (Traces, Experiments, Evals) read `src/api/contract/lab.ts`; the reference backend does not
serve it yet. What a real backend does behind it:

- [ ] **Traces**: recorded by the assistant's request path (or read from a tracing service): one per request, with
      its model, latency, token count and outcome (`slow` past a threshold the server sets, `error` on a failure).
      `investigate.traces` is the most recent ones, newest first; `latency` is a series the server aggregates.
- [ ] **Access**: Traces show what other people asked, so only people with `lab.access` see them (`forbidden` for
      everyone else); trace titles are summaries, never whole prompts or personal data.
- [ ] **Experiments**: stored with their status, rollout and owner; `updateLabExperiment` toggles `enabled`, takes
      effect on the next request the experiment would route, and is an audit event. A `complete` experiment cannot
      be enabled again (`conflict`).
- [ ] **Suites**: `runLabSuite` runs every case of the suite (against the evaluation service the server uses) and
      answers the finished `LabRun`; a run that would take long is a job, and the snapshot's `lastRun` shows it when
      done. Rate-limit runs (`rate_limited`) and refuse a second run of a suite still running (`conflict`).
- [ ] **Stats**: the headline `stats` are computed by the server from the same records, over a window it states in
      each widget.

<!-- /feature -->

## Tests to add

- Unit tests for the panel's interactions, under `tests/unit/features/<owner>/`.
- A host test if the owner's page hosts it. The model: `tests/unit/features/agents/workbench.test.tsx`. <!-- feature: agents -->
- `pnpm test` already checks that every shipped module has one line in `config/workbench.ts` and keeps its state in
  params of its own (`tests/unit/workbench/placement.test.ts`).

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
