-- The model Claude Code said it ran on (its `init` event; 2026-11-28): an alias such as `opus` or Claude Code's default runs whatever is newest, and the session
-- shows what that was (src/api/contract/code.ts › CodeSessionEngine.reportedModel). Null: it did not say.
alter table engine_claude_sessions add column model_id text check (model_id is null or length(model_id) between 1 and 200);
