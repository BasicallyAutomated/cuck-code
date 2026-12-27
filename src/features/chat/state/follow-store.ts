/**
 * The timeline's follow flag: the one follow store now lives with the chat kit's transcript engine
 * (packages/chat-ui/src/ChatTranscript/follow-store.ts), shared by every chat surface (one-chat step 13a).
 */
export { createFollowStore, type FollowStore } from '@cuckcode/chat-ui/internal/ChatTranscript/follow-store.ts';
