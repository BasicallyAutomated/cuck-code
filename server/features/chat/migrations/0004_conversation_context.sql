-- What one assistant chat may use besides the model (src/api/contract/agents.ts `ConversationContext`): memory (on
-- unless the chat turned it off; the account's Personalization switch is over it) and the knowledge bases it searches.
alter table chat_conversations add column use_memory boolean not null default true;
alter table chat_conversations add column knowledge_base_ids jsonb not null default '[]';
