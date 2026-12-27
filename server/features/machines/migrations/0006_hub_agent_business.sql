-- Where AutoHUB keeps each agent (L.20, cc232): the organization it is paired to, as the hub's `hubMachines` entry
-- says (`businessId`). Kept so it survives a relaunch, and refreshed by the next offer; null until a hub says.
-- Both dialects (L.8).
alter table machine_hub_agents add column business_id text check (business_id is null or length(business_id) between 1 and 128);
