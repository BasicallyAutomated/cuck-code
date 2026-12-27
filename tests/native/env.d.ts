// Ambient types for the native WebdriverIO suite (tests/native), which shares tsconfig.e2e.json with the
// Playwright specs. Loaded here instead of in tsconfig `types` so the Playwright lane's config stays as is:
//  - webdriverio: the Browser/Element command signatures behind `$`, `$$` and `browser`;
//  - @wdio/globals/types: expect-webdriverio matchers (`expect` is still imported from '@wdio/globals');
//  - @wdio/mocha-framework: describe/it/before (the runner provides them as globals);
//  - @wdio/tauri-service: `browser.tauri.*` and the Tauri service options.
/// <reference types="webdriverio" />
/// <reference types="@wdio/globals/types" />
/// <reference types="@wdio/mocha-framework" />
/// <reference types="@wdio/tauri-service" />
