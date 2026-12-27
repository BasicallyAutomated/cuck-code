/**
 * `@cuckcode/sdk/hub`: what a hub's plugin needs to pair with this server and talk to it (ledger P.1). Published
 * on its own (package.json `publishConfig.exports`): it imports nothing outside ./hub, unlike the rest of the SDK,
 * which is built on the app's source tree.
 */
export * from './wire.ts';
export * from './version.ts';
export * from './spend.ts';
export * from './insight.ts';
// Hub API 2.0: the person's local app linked to a hub by device key (L.19). The 1.x surface above is the archived
// server-mode link (L.11 removes it).
export * from './app-link/index.ts';
