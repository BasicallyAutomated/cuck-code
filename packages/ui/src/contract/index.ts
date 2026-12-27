/**
 * The slice of the app's API contract the kit reads at RUNTIME: an app's document and its validator, the block
 * specs, the quotas, and the search-query grammar. Pure and dependency-free, so the kit carries them instead of
 * importing the app (A1.11); `src/api/contract/*` re-exports each, so the contract stays one definition.
 */
export * from './app-document.ts';
export * from './app-expression.ts';
export * from './app-quotas.ts';
export * from './app-validate.ts';
export * from './search-query.ts';
export * from './app-collections.ts';
export * from './approval-requests.ts';
export * from './approval-validate.ts';
export * from './events.ts';
export * from './plugin-quotas.ts';
