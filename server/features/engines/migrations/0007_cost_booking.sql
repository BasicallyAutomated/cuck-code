-- A Claude Code reply booked as it runs (spend tripwire research 2026-12-02): one ledger row per model message as it
-- lands (`step`, priced from the catalogue), then one per result (`settle`: what the CLI states, less the steps; it
-- may be negative, with no tokens, which the steps hold). Null: a whole call, as every row before. The hub's spend
-- gets one row per settle, with the result's whole figure.
alter table ai_ledger add column booking text check (booking in ('step', 'settle'));
