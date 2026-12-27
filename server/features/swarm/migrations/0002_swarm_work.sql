-- The swarm's work queue (L.23 part 1; server/features/swarm/coordination-queue.ts): work an agent or a person posts
-- on THIS instance for any session in the swarm to take. Each instance keeps its own items; another instance's
-- session reaches them only through the paired coordination channel, and takes one with ONE conditional update
-- (`state = 'queued'`, or a claim whose lease ran out), so an item is never held twice. Local mode; the subset both
-- dialects share.
create table swarm_work_items (
  id text primary key check (length(id) between 8 and 60),
  title text not null check (length(title) between 1 and 200),
  detail text not null default '' check (length(detail) <= 4000),
  -- Who posted it, as the queue shows them ("coder @ Alpha", or the person), and from which instance.
  posted_by text not null check (length(posted_by) between 1 and 200),
  posted_from text not null check (length(posted_from) between 8 and 80),
  state text not null default 'queued' check (state in ('queued', 'claimed', 'done')),
  -- `<instanceId>/<sessionId>` of the session that holds it, and its name; null while queued.
  holder text check (length(holder) <= 200),
  holder_name text check (length(holder_name) <= 200),
  lease_expires_at timestamptz,
  claims integer not null default 0,
  result text check (length(result) <= 4000),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  constraint swarm_work_items_held check ((state = 'queued') = (holder is null))
);
create index swarm_work_items_ready on swarm_work_items (state, created_at);
