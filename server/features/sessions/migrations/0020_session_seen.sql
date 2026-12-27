-- The Code tab's chat strip (2026-11-29; src/api/contract/code.ts › CodeChatStripEntry, ../chat-strip.ts). Two columns on the session, so the
-- strip is built from session rows alone and never reads a turn (a session can hold 200 MB of them):
--  - `activity_at`: when the session's newest reply ended. Kept by the triggers below from each turn's own save: a turn
--    saved in an ended state (done, stopped, failed, interrupted) moves it to that save's time. Started turns, rewinds
--    and renames leave it alone.
--  - `seen_at`: when the person last opened the session (`markCodeSessionSeen`). A session is its person's, so this is
--    theirs, on every device.
-- A session is unseen while `activity_at` is after `seen_at` (or it has activity and was never seen). Sessions that
-- exist now count as seen (no dot on every old chat the day this lands); their activity starts at their last change.
alter table agent_sessions add column activity_at timestamptz;
alter table agent_sessions add column seen_at timestamptz;
update agent_sessions set activity_at = updated_at, seen_at = now();

create trigger agent_turns_activity_insert after insert on agent_turns
  when new.status <> 'running'
begin
  update agent_sessions set activity_at = new.updated_at where id = new.session_id;
end;

create trigger agent_turns_activity_update after update of status, turn on agent_turns
  when new.status <> 'running'
begin
  update agent_sessions set activity_at = new.updated_at where id = new.session_id;
end;
