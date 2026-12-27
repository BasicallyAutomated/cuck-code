-- Accounts phase 4b (2026-12-05): with several hubs paired, a hub that is not the primary stops and resumes only
-- its OWN hub's workers (its agents and their built-in workers), never another hub's and never "Accept workers" for
-- everyone (../hub-workers.ts › stopLink). One row per hub link that stopped its workers; resuming deletes it. Kept
-- here so a stop survives a relaunch. Both dialects (L.8).
create table machine_hub_worker_stops (
  link_id text primary key check (length(link_id) between 1 and 64),
  stopped_at timestamptz not null
);
