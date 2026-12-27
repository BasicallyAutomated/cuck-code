-- Memory areas (cc/areas, 2026-11-21): a monorepo stays ONE project, and each sub-project (plugins/<game>,
-- apps/*, packages/*) is an AREA of it with its own memory scope. `area` is a root-relative POSIX folder inside the
-- note's project anchor (`plugins/tabletop`), null for the whole project (and for every anchor that is not a project).
-- The engine validates and normalises it (packages/memory/src/write.ts › normalizeMemoryArea); storage only keeps it.
alter table memory_items add column area text;
create index memory_items_area on memory_items (org_id, anchor_kind, anchor_id, area) where area is not null;
