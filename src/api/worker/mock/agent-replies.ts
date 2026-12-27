/**
 * What the agent and tools API changes about the mock's chat replies:
 * knowledge: a send in a conversation with a knowledge base on (its context, or its assistant's) gets the knowledge
 * reply (src/mocks/agents.mock.ts › KNOWLEDGE_REPLY), whose template citations are bound to the first ready
 * documents of those knowledge bases. (Token use, the other change, is ./usage.ts: every reply goes through it.)
 */
import type { MessagePart, SendMessageRequest } from '../../contract/index.ts';
import { AGENTS_LINKS, KNOWLEDGE_TEMPLATE_IDS, knowledgeReplyStream } from '../../../mocks/agents.mock.ts';
import type { MockStreamVariants } from '../../../mocks/types.ts';
import type { MockContext } from './context.ts';

export interface KnowledgeReply {
  readonly script: MockStreamVariants;
  bind(part: MessagePart): MessagePart;
}

/** The knowledge reply a send gets, or null when its conversation searches no knowledge base. */
export function planKnowledgeReply(
  mock: MockContext,
  conversationId: string,
  _request: SendMessageRequest,
): KnowledgeReply | null {
  const conversation = mock.chat.conversations.get(conversationId);
  if (conversation === undefined) return null;
  const documents = mock.agents
    .activeKnowledge(conversation)
    .flatMap((base) => base.documents.filter((document) => document.status === 'ready'));
  if (documents.length === 0) return null;
  return {
    script: knowledgeReplyStream,
    bind(part) {
      if (part.type !== 'citation') return part;
      const index = (KNOWLEDGE_TEMPLATE_IDS as readonly string[]).indexOf(part.id);
      if (index < 0) return part;
      const document = documents[Math.min(index, documents.length - 1)];
      if (document === undefined) return part;
      return {
        ...part,
        id: AGENTS_LINKS.citationId(document.id),
        title: document.name,
        url: AGENTS_LINKS.documentUrl(document.id),
      };
    },
  };
}
