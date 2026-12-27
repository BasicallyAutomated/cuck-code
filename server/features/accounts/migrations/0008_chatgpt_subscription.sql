-- ChatGPT plans (the Codex harness): an account may be a person's own ChatGPT plan, signed in through Codex's own
-- `codex login` under the account's own CODEX_HOME, holding no secret (like a Claude subscription). SQLite cannot change
-- a check constraint, and rebuilding ai_accounts would cascade-delete the rows other modules keep per account
-- (foreign keys are on), so only its `kind` column is replaced: a new column with the wider check takes each row's
-- value, the old one is dropped and the new one takes its name. No index, view or trigger names `kind`.
alter table ai_accounts add column kind_next text not null default 'api-key'
  check (kind_next in ('api-key', 'claude-subscription', 'chatgpt-subscription'));
update ai_accounts set kind_next = kind;
alter table ai_accounts drop column kind;
alter table ai_accounts rename column kind_next to kind;
