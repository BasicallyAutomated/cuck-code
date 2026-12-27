-- The Spending tab's report (src/api/contract/spend.ts; server/features/ledger/report.ts): one index for the report's
-- scan, an organisation's rows in a period, with the columns its systems and projects are read from. The cache token
-- columns the report counts came with 0004 (`cache_read_tokens` / `cache_write_tokens`, the cached parts of
-- `input_tokens`). Both dialects.
create index ai_ledger_spend on ai_ledger (org_id, created_at, role, feature, project_id);
