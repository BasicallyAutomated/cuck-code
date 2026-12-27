# Add a tour

Tours are coach marks (capability `tours.enabled`): the library's `Tour` steps through `TourAnchor`s on the page,
one popup at a time. The shell has a first-run tour (`src/app/tours/shell-tour.ts`); a feature declares its own in
its manifest (`tours`). `TourHost` (`src/app/tours/TourHost.tsx`) runs each once per user, on its page, when its
flag is on and its first anchor has rendered; the shell's runs first. Finished or skipped tours are remembered on
the device per user (`app.v1.tours`). Dev and e2e builds run tours only with `?tours` in the URL; the Lab's
Platform view resets them.

## Steps

1. **Mark the anchors:** wrap each control a step explains in `TourAnchor` with an id `<area>.<thing>`:

   ```tsx
   <TourAnchor id="tasks.newTask">
     <Button icon="plus" onClick={create}>
       {t('tasks.new')}
     </Button>
   </TourAnchor>
   ```

   It adds no box and nothing a user can see or reach. Mark controls that are on the page when it opens; a step
   whose anchor is missing (a switched-off capability, another layout) is left out.

2. **Write the copy:** a short title and one or two sentences per step under `tasks.tour.*` in the feature's copy
   module (and its translations), plus a `label` for the tour.
3. **Declare the tour** in the manifest (`src/features/<id>/feature.ts`):

   ```ts
   tours: [
     {
       id: 'tasks.firstVisit',
       route: 'tasks',
       flag: 'tours.tasks', // optional: config/flags.ts
       labelKey: 'tasks.tour.label',
       steps: [
         { id: 'new', anchor: 'tasks.newTask', titleKey: 'tasks.tour.new.title', bodyKey: 'tasks.tour.new.body' },
       ],
     },
   ],
   ```

   At most five steps. `side` (`top`, `bottom`, `inline-start`, `inline-end`) says where the popup prefers to sit.

4. **Look at it:** `pnpm dev`, open the page with `?tours`, then the Lab's Platform view › Reset tours to see it
   again.

Across devices: `src/app/tours/seen.ts` keeps who saw what on the device. To keep it with the account, store the
ids in the user's server settings instead (a settings field and the same two functions).

## Remove tours

Set `tours.enabled` to `false` (no tour runs; the anchors stay inert). To delete them: `src/app/tours/`, the
`TourHost` line in `src/app/shell/essentials.tsx`, every `TourAnchor` (the shell's in AppShell, the essentials and
AccountControl; the chat's in its sidebar and composer), `tours` in `src/app/features/manifest.ts` and in each
manifest, the `tours.*` flags and copy, `tests/unit/tours/`, `tests/e2e/shell/tours.spec.ts`, the `tours` storage
key, then the `tours` group. The library's `Tour`, `TourStepCard` and `TourAnchor` can stay (or
`pnpm component:remove` each).

## Tests to add

- A unit test that the tour runs once on its page and is remembered, like `tests/unit/tours/tour-host.test.tsx`.
- An e2e step through it with the keyboard (`?tours`), like `tests/e2e/shell/tours.spec.ts`.

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
