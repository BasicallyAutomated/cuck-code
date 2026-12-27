-- The audit log's append-only rule in local mode (SQLite, L.7): no UPDATE, and DELETE only while the organisation
-- itself is going (its cascade), the same rule 0001's Postgres triggers keep. Postgres records this file and runs
-- nothing of it. SQLite has no TRUNCATE. The hash chain still shows anything a person with the file did around this.
create trigger audit_events_no_update before update on audit_events
begin
  select raise(abort, 'audit_events is append-only');
end;

create trigger audit_events_no_delete before delete on audit_events
  when exists (select 1 from orgs where id = old.org_id)
begin
  select raise(abort, 'audit_events is append-only');
end;
