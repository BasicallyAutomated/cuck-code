-- What a `harness` source brought besides the files (2026-11-29; src/api/contract/chat-harnesses.ts › CodeImportHarnessResult): its chats,
-- instruction files and config, applied as a transfer once the files are in (../harness-source.ts). Null for every
-- other source.
alter table code_import_items add column harness jsonb;
