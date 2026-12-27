-- The old per-document passages, reached by their document (docs/architecture/knowledge-index.md › Legacy content).
-- `knowledge_chunks.document_id` had no index of its own (0001's index leads with the base), so every document
-- deleted cascaded through a scan of the whole table: retiring a transferred project's 9,600 per-file documents
-- over 71,000 passages held the one connection about 10 s per batch of 500. With it, a document's passages are a
-- lookup.
create index knowledge_chunks_document on knowledge_chunks (document_id);
