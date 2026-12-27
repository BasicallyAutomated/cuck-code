-- A streaming reply's heartbeat: the runner (stream.ts) refreshes it every few seconds while it streams. A reply still
-- `streaming` whose heartbeat stopped was orphaned (its process crashed, was killed, or failed before storing it):
-- the sweep (stream.ts `recoverStaleStreams`) ends it as `error` (`stream_interrupted`), or `stopped` when a cancel
-- was asked, so the conversation takes new messages again. Null on every other message.
alter table chat_messages add column stream_seen_at timestamptz;
update chat_messages set stream_seen_at = created_at where status = 'streaming';
