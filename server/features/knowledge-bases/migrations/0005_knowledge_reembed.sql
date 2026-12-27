-- A change of embedder (docs/architecture/knowledge-index.md › Re-embedding): the base's vectors are remade with the
-- new one at its next embedding runs. Until every chunk has one, `reembed_from_*` names the embedder whose vectors the
-- base had (vendor + model id, and dimensions), and search compares that base by words and symbols only: never two
-- embedders' vectors in one similarity query, and never a half-made set ranked as if it were whole. Cleared when the
-- last chunk is embedded.
alter table knowledge_index_state add column reembed_from_model text;
alter table knowledge_index_state add column reembed_from_dims integer;
