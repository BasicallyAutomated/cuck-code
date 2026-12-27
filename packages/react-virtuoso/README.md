# @cuckcode/react-virtuoso

[react-virtuoso](https://virtuoso.dev) 4.18.16 (MIT, Petyo Ivanov) with ONE change: `VirtuosoHandle.cancelScrollToIndex()`.

Why: Virtuoso retries a `scrollToIndex` for up to 1.2 s, renewed by every size change. A user scrolling through rows that
are still being measured is pulled back to that row each time. `cancelScrollToIndex()` drops the retries; the list calls
it when the person takes over the scroller (`VirtualList`, `VirtualTree`, the chat timeline).

Why a package and not a `pnpm patch`: a published `@cuckcode/ui` or `@cuckcode/chat-ui` cannot carry a consumer-side
patch, so a bare host (AutoHUB) would get the unpatched library and a missing method. Here the fix travels with the kit.

How it is used: the workspace declares `"react-virtuoso": "workspace:@cuckcode/react-virtuoso@*"`, so every
`import ... from 'react-virtuoso'` resolves to this package, and `pnpm publish` rewrites it to
`npm:@cuckcode/react-virtuoso@<version>`.

`lib/` is upstream's built output with the patch applied (derived from `patches/react-virtuoso@4.18.16.patch`, which
this replaced). Re-check on every upstream bump: drop this package once upstream offers the same.
