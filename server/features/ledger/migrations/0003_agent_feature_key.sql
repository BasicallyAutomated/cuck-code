-- The ledger feature an agent's calls are filed under is a stable identifier, `agent` (server/features/engine/
-- model-port.ts › AGENT_FEATURE_KEY), never the brand: a rebrand keeps every row's feature. Earlier builds filed
-- them under the product's name. Every row with a context is an agent's call (only the runtime's model port sets
-- one, and it always named its feature), so this rewrites exactly those rows, on both dialects, once.
update ai_ledger set feature = 'agent' where context_kind is not null;
