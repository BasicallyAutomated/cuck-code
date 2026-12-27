-- Pinned notes (cc/memlane, 2026-11-20): a note the person asked to ALWAYS keep in mind rides the fixed block of
-- every turn (within its budget) instead of waiting to be retrieved. Machine notes need no column: `anchor_kind` is
-- text and `machine` is one more kind (the machine's id in `anchor_id`).
alter table memory_items add column pinned boolean not null default false;
