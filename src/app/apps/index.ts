/**
 * The app runtime glue (shared behaviour: the Apps tab and the chat both run hosted apps, and features never import
 * each other): the app's queries and keys, its server data for AppView, the code-app bridge, and HostedApp, which
 * puts them together. The visual parts are the UI library's (packages/ui/src/Apps).
 */
export { APP_RUNTIME_KEY, appQuery, appRecordsQuery, appRuntimeKeys } from './queries.ts';
export { useAppData, type AppData } from './use-app-data.ts';
export { APP_RUNTIME_URL, useAppBridgeHandlers } from './code-bridge.ts';
export { HostedApp, type HostedAppProps } from './HostedApp.tsx';
export { APP_MODELS, APP_REGISTRY, useAppModelLoader } from './registry.ts';
