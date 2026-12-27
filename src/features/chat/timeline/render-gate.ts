/**
 * The timeline's render gate, bound to the app's markdown render store. The gate itself lives with the chat kit's
 * transcript engine (packages/chat-ui/src/ChatTranscript/render-gate.ts, one-chat step 13a).
 */
import { RenderGate as KitRenderGate } from '@cuckcode/chat-ui/internal/ChatTranscript/render-gate.ts';
import type { RenderedMessage, RowKey } from '../../../app/markdown/index.ts';

export { ACTIVITY_HOLD_MS, RELEASE_DELAY_MS } from '@cuckcode/chat-ui/internal/ChatTranscript/render-gate.ts';

/** Holds a streaming row's render while the reader scrolls up (see the kit's gate). */
export class RenderGate extends KitRenderGate<RowKey, RenderedMessage> {}
