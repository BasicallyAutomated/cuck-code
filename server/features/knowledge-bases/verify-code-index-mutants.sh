#!/usr/bin/env bash
# The project index's mutants (lane A, docs/architecture/knowledge-index.md): each must make its proof fail. The files
# are restored after each run, whatever happens. Run from anywhere, through the memory gate:
#   HEAVY_LEAD=1 heavy --mem 12 --name knowledge-mutants -- bash server/features/knowledge-bases/verify-code-index-mutants.sh
#   1. drop-large-files      files over 256 KB skipped again (today's cap): the 70 MB file and the 1 MB data vanish
#   2. reindex-everything    every file re-analyzed on every run: the incremental run rewrites more than the change
#   3. re-embed-everything   embedding ignores the vectors already stored by content hash
#   4. swap-and-or           a system scope's any-of and all-of swapped
#   5. oversample-10         the resident coarse pass keeps 10 candidates: the overlap with the exact top 150 drops
#   6. skip-legacy-conversion uploaded documents' JSON vectors not converted (words only after the move)
#   7. rrf-normalized-sum    fusion by a normalized-score sum instead of reciprocal ranks (the unit golden case)
# and the safety proof's (verify-code-index-safety.test.ts):
#   8. follow-symlinks       a link is lstat'ed as a regular file: an untracked link to a folder is not under `symlink`
#   9. hash-batch-abort      git's hash batch failing on one file is not retried path by path
#  10. unreadable-fails-run  no readability check and no retry: one unreadable file fails the whole run
#  11. drop-failed-file      a file whose read fails mid-run is dropped (in neither total nor skipped)
#  12. never-remove          deleted and renamed files stay in the index
#  13. skip-dirty-rehash     an uncommitted edit of a tracked file is not hashed from the working tree
#  14. stale-head-only       staleness compares HEAD only: an uncommitted edit is never stale
#  15. rewrite-one-symbol    a systems rewrite keeps only the chunk's first symbol in the FTS `symbols` column
#  16. guard-first-only      the spend guard checks only a base with no vector at all
#  17. guard-unknown-price-proceeds  an unknown price never waits
#  18. approve-client-number the OK records the client's number, not the server's estimate
#  19. model-null-compares   a query vector of no model is compared with the base's vectors
#  20. rerank-sends-refused  a refused base's candidates are sent to the reranker
#  21. resident-sync-reload  a large resident index is reloaded in the search's path
#  22. no-fts-trigger        the chunks' delete trigger is gone: a deleted base leaves its words behind
#  23. scope-drops-open-bases a system scope over several bases drops the bases it did not resolve in (unit)
#  24. system-token-lossy    system keys that differ only in a separator share one token (unit)
set -u
cd "$(dirname "$0")/../../.."
PROOF=server/features/knowledge-bases/verify-code-index.test.ts
SAFE=server/features/knowledge-bases/verify-code-index-safety.test.ts
UNIT=tests/unit/knowledge-index/fusion.test.ts
TERMS=tests/unit/knowledge-index/query-terms.test.ts
KB=server/features/knowledge-bases
caught=0
total=0
mutate() {
  local name=$1 project=$2 test=$3 file=$4
  shift 4
  total=$((total + 1))
  cp "$file" "$file.orig"
  python3 - "$file" "$@" <<'PY'
import sys
p = sys.argv[1]; pairs = sys.argv[2:]; s = open(p).read()
for old, new in zip(pairs[0::2], pairs[1::2]):
    assert s.count(old) == 1, f'mutant anchor not found once in {p}: {old!r}'
    s = s.replace(old, new)
open(p, 'w').write(s)
PY
  if pnpm exec vitest run --project "$project" "$test" >"/tmp/knowledge-mutant-$name.log" 2>&1; then
    echo "MUTANT SURVIVED: $name (log /tmp/knowledge-mutant-$name.log)"
  else
    echo "caught: $name"
    caught=$((caught + 1))
  fi
  mv "$file.orig" "$file"
}
mutate drop-large-files server "$PROOF" "$KB/index/classify.ts" \
  '  if (looksBinary(head)) return skip(path, '"'binary'"', '"'other'"');' \
  '  if (looksBinary(head) || facts.size > 256 * 1024) return skip(path, '"'binary'"', '"'other'"');'
mutate reindex-everything server "$PROOF" "$KB/index/run.ts" \
  '      if (known !== file.sha) return true;' \
  '      if (known !== file.sha || before !== null) return true;'
mutate re-embed-everything server "$PROOF" "$KB/index/embed.ts" \
  '      group by c.content_hash limit ${EMBED_BATCH * EMBED_IN_FLIGHT}`.execute(db);' \
  '      or c.knowledge_base_id = ${options.baseId} group by c.content_hash limit ${EMBED_BATCH * EMBED_IN_FLIGHT}`.execute(db);'
mutate swap-and-or server "$PROOF" "$KB/search/query-terms.ts" \
  "  return match === 'all' ? tokens.join(' AND ') : \`(\${tokens.join(' OR ')})\`;" \
  "  return match === 'all' ? \`(\${tokens.join(' OR ')})\` : tokens.join(' AND ');"
mutate oversample-10 server "$PROOF" "$KB/search/resident.ts" \
  'export const OVERSAMPLE = 4_000;' \
  'export const OVERSAMPLE = 10;'
mutate skip-legacy-conversion server "$PROOF" "$KB/index/documents.ts" \
  '        dims > 0 ? { model: modelId, values } : null,' \
  '        null,'
mutate rrf-normalized-sum unit "$UNIT" "$KB/search/fusion.ts" \
  '      entry.score += weight / (k + rank);' \
  '      entry.score += weight * (1 - index / ids.length) + 0 * k;'
mutate follow-symlinks server "$SAFE" "$KB/index/enumerate.ts" \
  '        if (info.isSymbolicLink()) return { size: info.size, link: true, readable: false };' \
  '        if (info.isSymbolicLink()) return { size: info.size, link: false, readable: true };'
mutate hash-batch-abort server "$SAFE" "$KB/index/enumerate.ts" \
  '    return out;
  } catch {
    for (let i = 0; i < paths.length; i += 16) {' \
  '    return out;
  } catch (error) {
    if (paths.length > 0) throw error;
    for (let i = 0; i < paths.length; i += 16) {'
mutate unreadable-fails-run server "$SAFE" "$KB/index/enumerate.ts" \
  '    return out;
  } catch {
    for (let i = 0; i < paths.length; i += 16) {' \
  '    return out;
  } catch (error) {
    if (paths.length > 0) throw error;
    for (let i = 0; i < paths.length; i += 16) {' \
  '      seen.get(rel)?.readable === true,' \
  '      true,'
mutate drop-failed-file server "$SAFE" "$KB/index/run.ts" \
  '      return recordFailure(services, options, file);' \
  '      return null;'
mutate never-remove server "$SAFE" "$KB/index/run.ts" \
  '  const gone = known.filter((row) => !present.has(row.path)).map((row) => row.id);' \
  '  const gone: string[] = [];'
mutate skip-dirty-rehash server "$SAFE" "$KB/index/enumerate.ts" \
  '  const rehash = [...new Set([...untracked, ...dirty])].filter(' \
  '  const rehash = [...new Set([...untracked])].filter('
mutate stale-head-only server "$SAFE" "$KB/service.ts" \
  "  const stale = checkout.head !== state.head_commit || checkout.dirty !== (state.dirty_hash ?? '');" \
  '  const stale = checkout.head !== state.head_commit;'
mutate rewrite-one-symbol server "$SAFE" "$KB/index/write.ts" \
  '          symbolNames: chunk.symbol_names,' \
  "          symbolNames: chunk.symbol_names.split(' ')[0] ?? '',"
mutate guard-first-only server "$SAFE" "$KB/index/embed.ts" \
  '  if (missing.hashes > 0 && mustWait(missingTokens - approvedTokens, price, options.unpricedTokens)) {' \
  '  if (missing.hashes > 0 && (await embeddedCount(db, options.baseId, model, dims)) === 0 && mustWait(missingTokens - approvedTokens, price, options.unpricedTokens)) {'
mutate guard-unknown-price-proceeds server "$SAFE" "$KB/index/embed.ts" \
  '  if (usdPerMillionTokens === null) return tokens > unpricedTokens;' \
  '  if (usdPerMillionTokens === null) return false;'
mutate approve-client-number server "$SAFE" "$KB/service.ts" \
  '    .set({ embed_approved_usd: usd, embed_approved_tokens: tokens, updated_at: services.now() })' \
  '    .set({ embed_approved_usd: body.estimateUsd, embed_approved_tokens: Math.ceil(body.estimateUsd * 1e6), updated_at: services.now() })'
mutate model-null-compares server "$SAFE" "$KB/search/vector.ts" \
  'const modelFor = (_base: VectorBase, vector: QueryVector): string | null => vector.model;' \
  'const modelFor = (_base: VectorBase, vector: QueryVector): string | null => vector.model ?? _base.model;'
mutate rerank-sends-refused server "$SAFE" "$KB/search/pipeline.ts" \
  '    const sendable = ranked.filter((entry) => !refusals.has(entry.row.base_id));' \
  '    const sendable = ranked;'
mutate resident-sync-reload server "$SAFE" "$KB/search/resident.ts" \
  '  if (hit === undefined || hit.ids.length < (options.syncReloadMax ?? SYNC_RELOAD_MAX)) {' \
  '  if (hit === undefined || hit.ids.length >= 0) {'
mutate no-fts-trigger server "$SAFE" "$KB/migrations/0003_code_index.sql" \
  'create trigger knowledge_index_chunks_fts_delete after delete on knowledge_index_chunks begin
  delete from knowledge_index_fts where rowid = old.rowid_;
end;' \
  ''
mutate scope-drops-open-bases unit "$TERMS" "$KB/search/query-terms.ts" \
  '  if (open.length > 0) clauses.push(anyBase(open));' \
  ''
mutate system-token-lossy unit "$TERMS" "$KB/index/header.ts" \
  '    out += /[a-z0-9]/.test(char) ? char : `_${(char.codePointAt(0) ?? 0).toString(16)}_`;' \
  "    out += /[a-z0-9]/.test(char) ? char : '_';"
echo "mutants caught: $caught/$total"
[ "$caught" -eq "$total" ]
