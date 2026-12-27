-- The embedding queries (index/embed.ts › missingVectors, embeddedCount and each run's batch) ask, for a base's
-- embeddable chunks, which content hashes have a vector. With only (knowledge_base_id, embeddable) every chunk ROW was
-- read for its hash: 7–8 s of one synchronous statement on a 99,000-chunk base of a 6.5 GB database, four of them per
-- embedding run and one per counter refresh, the event loop stopped throughout. With the hash in the index they are
-- answered from the index alone (a row is read only for a chunk that still needs a vector). The old index stays: the
-- resident index pages a base in rowid order through it.
create index knowledge_index_chunks_embed_hash on knowledge_index_chunks (knowledge_base_id, embeddable, content_hash);
