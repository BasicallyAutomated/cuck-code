/**
 * The context budget's inert default (lane CONTEXT, A5.47): a model call is sent the history as it is, with no
 * trailer. The real port is `compaction/index.ts › contextShapePort` (masking: compaction/mask.ts; the recitation
 * trailer: compaction/recite.ts), which a host plugs in (server/features/quality/lanes/context.ts). This stub stays
 * a no-op so a bundle with nothing of its own (`inertQualityHooks`) is the code before round two at every arm.
 */
import type { ContextShapePort } from '../ports.ts';

export const contextShape: ContextShapePort = {
  mask: (messages) => messages,
  trailer: () => Promise.resolve(null),
};
