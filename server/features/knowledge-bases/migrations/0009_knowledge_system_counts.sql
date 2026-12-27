-- A system's files, symbols and chunks are stored on it (systems/catalogue.ts › refreshSystemCounts, after every
-- tagging), never counted on a request: on AutoHUB the systems list counted every assignment joined to its symbols
-- and chunks for 5.7 s of one synchronous statement per list (2026-12-01), the engine stopped throughout.
alter table knowledge_systems add column files_count integer not null default 0;
alter table knowledge_systems add column symbols_count integer not null default 0;
alter table knowledge_systems add column chunks_count integer not null default 0;
