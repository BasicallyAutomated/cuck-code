-- A change of embedder that the person has not re-indexed after (2026-11-26). While a row is here, the organisation's knowledge and memory vectors keep
-- the id they were made under (`vector_id`): nothing re-embeds by itself, the existing vectors stay in use, and new or
-- changed text is embedded by the new model under that id. Lab › Models shows with Re-index everything, which deletes the row and re-embeds under the new model's own id.
create table knowledge_embedder_keep (
  org_id uuid primary key,
  vector_id text not null,
  changed_at timestamptz not null
);
