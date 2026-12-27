-- A machine's own ceiling (L.8; LOCAL-ONLY-REPLAN.md § 1 "Other machines (standalone)"): in local mode there is one
-- person and no org or person rules, so the highest level the app may use a machine at is the machine's own setting,
-- none < sandbox < direct < full. Sandbox by default (sandboxed commands are on unless the person chooses Direct,
-- 2026-11-17). Server mode keeps its rules and does not read it.
alter table machines add column ceiling text not null default 'sandbox' check (ceiling in ('none', 'sandbox', 'direct', 'full'));
