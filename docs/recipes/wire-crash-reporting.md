# Wire crash reporting

The app reports its own failures without any vendor in the code (capability `lifecycle.errorReporting`, on by
default). Everything ends in one place, `Platform.reportError` (`src/platform/types.ts`), as an `ErrorReport`:
where it came from (`uncaught`, `unhandledrejection`, `render`, `worker`, `native`), the error class, a scrubbed
message and stack, fatal or not, the last 30 breadcrumbs (pages visited), and the app version, platform, OS and page.

What feeds it (`src/app/lifecycle/errors/`):

- the window's `error` and `unhandledrejection` events, and React's root error hooks (`rootErrorOptions` in
  `src/main.tsx`);
- the route error boundaries (`src/app/shell/RouteErrorBoundary.tsx`; a 404 is a page, not an error);
- every web worker crash (`onWorkerCrash` in `src/workers/rpc/managed.ts`; the worker restarts as before);
- in the desktop app, Rust panics (`src-tauri/src/panic_report.rs`): logged, saved for the next start when the
  process dies, and handed to the page at once when it does not.

Before anything leaves `src/app/lifecycle/errors/scrub.ts`, emails, tokens, keys, ids, long numbers, URL queries and
user folder names are replaced by markers. The reporter sends each error once, the same message at most once every
5 seconds, and at most 25 reports per page load.

Out of the box the sink only writes one content-free log line (`error-report`) through `Platform.log`: nothing
leaves the device.

## Steps: send the reports to a service

1. **Pick the sink.** `src/platform/error-report.ts` has `createErrorReportSink`, which both the web and the desktop
   adapters use. Replace its body with your forwarder, and keep the log line.
2. **Forward without a vendor SDK on the main thread when you can.** Most services take a plain HTTPS `POST` of JSON
   (Sentry's envelope endpoint, Bugsnag's notify API, your own endpoint). Map the fields:

   | `ErrorReport`              | Sentry event                        |
   | -------------------------- | ----------------------------------- |
   | `name`, `message`, `stack` | `exception.values[0]` (type, value) |
   | `breadcrumbs`              | `breadcrumbs.values`                |
   | `context.appVersion`       | `release`                           |
   | `context.os`, `platform`   | `contexts.os`, `tags.platform`      |
   | `context.route`            | `transaction`                       |
   | `fatal`                    | `level: 'fatal'` (else `'error'`)   |

   Send it with `navigator.sendBeacon` or a `fetch` with `keepalive`, never awaited, never throwing. Add the
   service's origin to `API_ORIGINS` (`config/app.config.ts`, the CSP `connect-src`), or better, post to your own
   backend and forward from there (no third-party origin in the CSP, and the key stays on the server).

3. **If you must use a vendor SDK,** load it lazily inside the sink (a dynamic import the first time a report
   arrives), check its licence (permissive only), and turn off its own global handlers and its own PII capture: the
   reporter already did both.
4. **Add the data you need, not the data you have.** Add a rule to `SCRUB_RULES` for anything your product puts into
   error messages (order numbers, handles). Never put message text, drafts or file names into breadcrumbs.
5. **Desktop: symbolicate panics.** Release builds are stripped; keep each release's debug symbols if you want Rust
   stack traces (the report carries the panic's file and line).

## Turn it off

Set `CAPABILITIES.lifecycle.errorReporting` to `false`: no handlers, no reporter; render errors still show the error
pages and log one `route.error` line. Remove it for good: delete `src/app/lifecycle/errors/`, its uses in
`src/main.tsx`, `src/app/shell/RouteErrorBoundary.tsx` and `src/app/shell/essentials.tsx`, `reportError` from the
platform types and adapters with `src/platform/error-report.ts`, `src-tauri/src/panic_report.rs` and its lines in
`src-tauri/src/lib.rs`, and the `tests/unit/lifecycle/errors*` tests, then the switch.

## Tests to add

- A new scrub rule: a case in `tests/unit/lifecycle/errors.test.ts` (`scrubText`).
- A new sink: a unit test that it maps an `ErrorReport` and never throws when the network fails.

**Done when:** a thrown error in a dev build shows one `error-report` log line (or reaches your service), and
`pnpm verify` is green.
