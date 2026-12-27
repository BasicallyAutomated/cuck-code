-- Each call's latency, error code and cached input (the Sample site review, 2026-11-25: "the ledger has no latency
-- column", a failed reviewer call said nothing about why, and the Claude Code engine recorded 18 input tokens for a
-- turn that read tens of thousands from the prompt cache).
--  - `latency_ms`: from the call's start to its last event (a vendor call), or the engine's own `duration_ms` (an
--    outside engine's turn); null when nothing was called (a parked or blocked row) and on rows written before.
--  - `error_code`: a short machine code on a row that did not answer (`timeout`, `rate_limited`, `server`,
--    `unavailable`, `mid-stream`, `blocked`, `no-account`, `no-capable-model`, …); null on an answer.
--  - `cache_read_tokens` / `cache_write_tokens`: the cached PARTS of `input_tokens`, which from here on is every input
--    token the model read (fresh + cache read + cache write). Rows written before keep 0 here and their old
--    `input_tokens` (an Anthropic row's then counted the fresh part only).
-- Additive, one column per statement (SQLite adds one at a time); both dialects.
alter table ai_ledger add column latency_ms integer check (latency_ms is null or latency_ms >= 0);
alter table ai_ledger add column error_code text;
alter table ai_ledger add column cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0);
alter table ai_ledger add column cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0);
