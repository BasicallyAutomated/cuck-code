-- L.6: SQLite's half of 0002_canary_kind.sql. SQLite cannot drop or add a check constraint, so attention_items is
-- rebuilt with the kind check that allows 'canary' (its rows, columns and indexes as before). attention_batches refers
-- to the table by name, so its foreign key holds again once the new table takes the name.
create table attention_items_next (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  kind text not null check (
    kind in ('permission', 'question_batch', 'review', 'parked', 'supervisor', 'spend_tripwire', 'canary')),
  dedupe_key text not null,
  project_id text not null,
  source jsonb not null,
  title text not null check (char_length(title) between 1 and 300),
  part_id text,
  urgency text not null default 'normal' check (urgency in ('normal', 'high')),
  status text not null default 'open' check (status in ('open', 'done', 'dismissed')),
  read_at timestamptz,
  created_at timestamptz not null,
  resolved_at timestamptz
);
insert into attention_items_next
  select id, user_id, org_id, kind, dedupe_key, project_id, source, title, part_id, urgency, status, read_at,
    created_at, resolved_at
  from attention_items;
drop table attention_items;
alter table attention_items_next rename to attention_items;
create unique index attention_items_dedupe on attention_items (user_id, dedupe_key);
create index attention_items_person on attention_items (user_id, status, created_at desc, id);
