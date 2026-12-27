-- A project index's status is read from its counters, never counted on a request (index/status.ts). The status
-- counted every file, chunk, symbol and edge of the base per request: on AutoHUB (18,858 files, 99,468 chunks,
-- 138,851 symbols, 921,491 edges) one `GET /v1/knowledge-bases/:id` held the synchronous driver, and so the whole
-- engine, for 159 s. These are the counts the state lacked; `refreshCounters` writes them in bounded slices after
-- each run, embedding run and tagging, and `counted_at` says whether they were ever written (null: a refresh is
-- queued, and the status shows what the state holds meanwhile).
alter table knowledge_index_state add column files_lexical_only integer not null default 0;
alter table knowledge_index_state add column files_fallback integer not null default 0;
alter table knowledge_index_state add column files_untagged integer not null default 0;
-- JSON array of at most 1,000 root-relative paths (the truncated files, by path).
alter table knowledge_index_state add column truncated_json text not null default '[]';
alter table knowledge_index_state add column counted_at timestamptz;
