-- The Codex harness. A ledger row Codex reported names it in `reported_by` (its own token counts; it reports no
-- price). SQLite cannot change the column's check, so the column is replaced as accounts' 0008 replaces `kind`: a
-- new column with the wider check takes each row's value, the old one is dropped, the new one takes its name (no
-- index, view or trigger names it). A session's Codex thread per account is the shared harness table's
-- (`engine_harness_sessions`, sessions 0022, harness `codex`).
alter table ai_ledger add column reported_by_next text
  check (reported_by_next in ('claude-code', 'opencode', 'codex'));
update ai_ledger set reported_by_next = reported_by;
alter table ai_ledger drop column reported_by;
alter table ai_ledger rename column reported_by_next to reported_by;
