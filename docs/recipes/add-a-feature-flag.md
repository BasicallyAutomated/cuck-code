# Add a feature flag

## Capability or flag?

|            | Capability (`config/capabilities.ts`)          | Remote flag (`config/flags.ts`)                                     |
| ---------- | ---------------------------------------------- | ------------------------------------------------------------------- |
| Decides    | what is **built**                              | what of the build is **shown**, to whom                             |
| When       | build time: an off branch is not in the bundle | run time: the server answers `GET /v1/flags` per user or workspace  |
| Changed by | a commit and a release                         | the backend (a rollout, an allowlist, an experiment, a kill switch) |
| Read as    | `CAPABILITIES.group.key` (folded by the build) | `useFlag('area.name')` (`src/app/flags/use-flag.ts`)                |
| Off means  | no UI, no requests, no code                    | the built UI stays hidden; its code still ships                     |
| Use it for | optional behaviour a team keeps or strips      | rolling out, testing or switching off what is built                 |

A flag can only narrow a capability: read `CAPABILITIES.x.y && useFlag('x.thing')`, never a flag alone for a
capability's UI. Both off-states must leave no holes (the same rule as capabilities).

## How flags resolve

`useFlag(name)` answers, first that has a value: a dev override (the Lab's Platform view; dev and e2e builds
only) → the server's answer → the last answer remembered on the device (`app.v1.flags`) → the default in
`config/flags.ts`. So a first start offline uses the defaults, and later offline starts the last known values.
With capability `flags.remote` off there is no request: defaults (and dev overrides) only.

## Steps

1. **Add the flag** above `// @gen:flags` in `config/flags.ts`: `'area.name': { default, description }`. The
   default is what ships when the server is silent: the safe, current behaviour.
2. **Read it** where the behaviour is: `const annual = useFlag('billing.annualPlans');`, then branch on it.
3. **Serve it:** the backend includes it in `GET /v1/flags` (`FlagValues.flags`), evaluated for the signed-in user
   and workspace. A server that does not know it yet leaves the default; a name the app does not know is ignored,
   so either side can ship first.
4. **Try both values** in the Lab's Platform view (`/lab?view=platform`, dev surfaces): Default / On / Off.

## Backend checklist

- Evaluate per request from the session (user id, workspace id, plan, locale): rollouts by a stable hash of the
  user id, allowlists, kill switches. Any flag service works behind `GET /v1/flags` (Unleash, Flagsmith,
  GrowthBook, LaunchDarkly, or a table).
- Answer quickly and allow caching for a few minutes; the app asks once per session and again when stale (5 min).
- Never put secrets or per-user data in flag values: they are booleans the client sees.
- Retire flags: once a flag is on for everyone, delete the flag and its branch (both sides).

## Remove a flag

Delete its entry in `config/flags.ts`; the compiler lists every `useFlag` of it; keep the branch you ship.

## Remove remote flags

Set `flags.remote` to `false` (defaults only, no request). To delete the mechanism: `src/app/flags/`, the
`useFlagsWarmup` mount in `src/app/shell/essentials.tsx`, the flags API (`src/api/contract/flags.ts`, its HTTP, mock,
mock data and aggregator lines), the flags part of the Lab's Platform view, `tests/unit/flags/`, the two storage
keys (`flags`, `flagOverrides`), then replace each `useFlag(...)` with its default and delete `config/flags.ts`.
`pnpm contract:openapi`.

## Tests to add

- A unit test of the flagged behaviour with the flag on and off: render with a fake `getFlags` answer (like
  `tests/unit/flags/flags.test.tsx`), or set a dev override with `setFlagOverride`.

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
