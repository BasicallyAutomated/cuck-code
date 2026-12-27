-- The coordination room (A2.41; server/features/coordination/room.ts): one channel per organisation (`org:<id>`) and
-- one per project (`project:<id>`), read and posted to by agent sessions and people. Two tables:
--
--   coordination_room_posts  every post: free text, a need, a block, a hand-off, a claim or an allocation (with its
--                            resource, its expiry and who holds it), a release (naming the claim it ended), and the
--                            system's notices. A claim is active until it is released or expires; `seq` orders a room
--   coordination_room_leads  the lead agent a person named for a room (it may allocate and release anyone's claim)
--
-- Who sees what: an organisation room's posts are its members'; a project room's are whoever can see the project
-- (`app_code_project_visible`). A machine's claims and allocations are also visible across the organisation, because
-- a machine is shared by its projects: two sessions of different projects that want vega must see each other's claim.

create table coordination_room_leads (
  room_key text primary key,
  org_id uuid references orgs (id) on delete cascade,
  project_id uuid references code_projects (id) on delete cascade,
  lead_session_id text not null,
  lead_name text not null,
  set_by uuid references users (id) on delete set null,
  updated_at timestamptz not null
);
