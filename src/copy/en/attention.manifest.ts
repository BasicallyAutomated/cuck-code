/**
 * The attention feature's strings shown before its tab's catalog (./attention.ts) loads: the notification kinds
 * (the brief's and the inbox's). Part of the start-up catalog (./core.ts); same namespace, so the keys read
 * `attention.…` either way.
 */
export const attentionManifestCopy = {
  notifications: {
    item: 'Things waiting on you',
    brief: 'Morning brief',
  },
} as const;
