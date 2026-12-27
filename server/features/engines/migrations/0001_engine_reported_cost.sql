-- Outside engines' costs on the ledger (A4e.4, A4e.9; design § Keeping the spend separate). A row an outside engine
-- reported names the engine in `reported_by` (its own figure, never measured by this server); null on every row the
-- server measured itself. `billed` is false on a Claude subscription's run: its cost is the equivalent cost, not
-- billed, since a subscription is a flat price. Additive: old rows are measured and billed, as they always were.
alter table ai_ledger add column reported_by text check (reported_by in ('claude-code', 'opencode'));
alter table ai_ledger add column billed boolean not null default true;
