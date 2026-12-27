#!/usr/bin/env bash
# The knowledge reranker's mutants (A5.40; DESIGN § 12.5 lane C): each one must make its proof fail. The files are
# restored after each run, whatever happens. Run from anywhere, through the memory gate:
#   HEAVY_LEAD=1 heavy --mem 8 --name 'kc-rerank-mutants' -- bash server/features/knowledge-bases/rerank/verify-knowledge-rerank-mutants.sh
#   1. read-results        the Fireworks adapter reads `results[]` instead of `data[]`              (unit)
#   2. extra-field         the Fireworks body sends a field its schema does not declare            (unit)
#   3. no-batching         every document goes in one request, past maxDocsPerCall                 (unit)
#   4. throw-on-error      a failed rerank throws to the caller instead of keeping the fused order (server)
#   5. skip-vendorRefusal  the knowledge gate never asks the blocks or the AI policy               (server)
#   6. no-ledger           a rerank call writes no ledger row                                      (server)
#   7. identity-order      the stage keeps the order it was given whatever the scores              (server)
#   8. cache-ignored       cached scores are never read, so every query is sent again              (server)
#   9. cap-ignored         the daily spend cap is never checked                                    (server)
#  10. vault-key-ignored   a Fireworks key saved as an AI account is never used                    (server)
#  11. cooldown-ignored    a refused account (401/402/403/412) is asked again on every search      (server)
#  12. project-block-ignored    a block on the work's project is never read                       (server)
#  13. policy-models-ignored    the AI policy's model list is never read                          (server)
#  14. ceiling-ignored          the AI policy's monthly ceiling is never read                     (server)
#  15. vendor-as-openai         every destination is filed as `openai`, whatever host it goes to  (server)
#  16. background-unledgered    work for no person (an index job) names nobody: no ledger row     (server)
#  17. partial-uncached         batches that answered are not cached when another one failed      (server)
#  18. no-deadline              the stage has no deadline of its own: a hung vendor stalls search (server)
#  19. embed-pause-unshared     an embedder's refused account does not pause the key              (server)
#  20. scope-db-ignored         the stage uses the bare handle, not the caller's transaction      (server)
#  21. cache-before-governance  cached scores are served while the vendor is blocked              (server)
#  22. over-150-cut             more than 150 candidates go out instead of being refused          (server)
set -u
cd "$(dirname "$0")/../../../.."
UNIT=tests/unit/memory/rerank.test.ts
SERVER=server/features/knowledge-bases/rerank/verify-knowledge-rerank.test.ts
LOGS="${TMPDIR:-/tmp}"
run() { # name, project, test
  pnpm exec vitest run --project "$2" "$3" >"$LOGS/knowledge-rerank-mutant-$1.log" 2>&1
}
caught=0
total=0
mutate() { # name, file, old, new, project, test
  local name=$1 file=$2 old=$3 new=$4 project=$5 test=$6
  total=$((total + 1))
  cp "$file" "$file.orig"
  OLD="$old" NEW="$new" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
  if run "$name" "$project" "$test"; then echo "MUTANT SURVIVED: $name (log $LOGS/knowledge-rerank-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
R=packages/memory/src/rerank.ts
G=server/features/knowledge-bases/rerank/governed.ts
GATES=server/features/governance/gates.ts
AI=server/features/knowledge-bases/ai.ts
mutate read-results "$R" \
  "      results: resultsUnder(json, 'data'),
      inputTokens: usage === null ? null : tokenCount(usage['prompt_tokens'] ?? usage['total_tokens'])," \
  "      results: resultsUnder(json, 'results'),
      inputTokens: usage === null ? null : tokenCount(usage['prompt_tokens'] ?? usage['total_tokens'])," unit "$UNIT"
mutate extra-field "$R" \
  "      return_documents: false," \
  "      return_documents: false,
      truncate: true," unit "$UNIT"
mutate no-batching "$R" \
  "    this.maxDocsPerCall = Math.max(1, config.maxDocsPerCall ?? DEFAULT_MAX_DOCS_PER_CALL);" \
  "    this.maxDocsPerCall = 1_000_000;" unit "$UNIT"
mutate throw-on-error "$G" \
  "        const note = timedOut ? NOTES.timeout : error instanceof RerankError ? NOTES[error.kind] : 'reranking failed';" \
  "        throw error;" server "$SERVER"
mutate skip-vendorRefusal "$GATES" \
  "  if (!(await governancePresent(db))) return null;
  const projectId = work.projectId !== null && isUuid(work.projectId) ? work.projectId : null;" \
  "  if (db !== null) return null;
  const projectId = work.projectId !== null && isUuid(work.projectId) ? work.projectId : null;" server "$SERVER"
mutate no-ledger server/features/knowledge-bases/rerank/spend.ts \
  "  if (call.userId === null || !isUuid(call.userId) || !isUuid(call.orgId)) {" \
  "  if (call.feature === 'knowledge.rerank') {" server "$SERVER"
mutate identity-order "$G" \
  "      .sort((a, b) => b.score - a.score || a.index - b.index);
    return { ok: true," \
  "      ;
    return { ok: true," server "$SERVER"
mutate cache-ignored server/features/knowledge-bases/rerank/cache.ts \
  "  if (contentHashes.length === 0) return out;" \
  "  if (contentHashes.length >= 0) return out;" server "$SERVER"
mutate cap-ignored "$G" \
  "      if ((await daySpendUsd(deps.db, orgId, 'knowledge.rerank', now)) >= deps.dailyUsd)" \
  "      if (orgId === 'never' && (await daySpendUsd(deps.db, orgId, 'knowledge.rerank', now)) >= deps.dailyUsd)" server "$SERVER"
mutate vault-key-ignored server/features/accounts/vendor-key.ts \
  "  for (const row of rows) {" \
  "  for (const row of rows.filter(() => false)) {" server "$SERVER"
mutate cooldown-ignored "$G" \
  "      if (pausedAccount !== null) return no(" \
  "      if (pausedAccount === undefined) return no(" server "$SERVER"
mutate project-block-ignored "$GATES" \
  "    loadBlocks(db, { orgId: actor.orgId, projectId })," \
  "    loadBlocks(db, { orgId: actor.orgId, projectId: null })," server "$SERVER"
mutate policy-models-ignored "$GATES" \
  "    policyRefusal(stored.policy, { id: destination.modelId, vendor: destination.vendor, tier: 'fast' }) ??" \
  "    policyRefusal({ ...stored.policy, allowedModels: null }, { id: destination.modelId, vendor: destination.vendor, tier: 'fast' }) ??" server "$SERVER"
mutate ceiling-ignored "$GATES" \
  "    ceilingRefusal(stored.policy, spent);" \
  "    ceilingRefusal(stored.policy, 0);" server "$SERVER"
mutate vendor-as-openai "$AI" \
  "  return KNOWN_HOSTS[host] ?? host;" \
  "  return 'openai';" server "$SERVER"
mutate background-unledgered "$AI" \
  "  if (scope.userId !== null && isUuid(scope.userId)) return scope.userId;" \
  "  if (scope.userId === null) return null;
  if (isUuid(scope.userId)) return scope.userId;" server "$SERVER"
mutate partial-uncached "$G" \
  "      await storeScores(deps.db, key, fresh, now).catch(" \
  "      if (settled.every((r) => r.status === 'fulfilled')) await storeScores(deps.db, key, fresh, now).catch(" server "$SERVER"
mutate no-deadline "$G" \
  "      const deadline = AbortSignal.timeout(deps.deadlineMs ?? RERANK_DEADLINE_MS);" \
  "      const deadline = AbortSignal.timeout(600_000);" server "$SERVER"
mutate embed-pause-unshared "$AI" \
  "          noteAccountRefusal(fingerprint, error.status, now().getTime());" \
  "          void fingerprint;" server "$SERVER"
mutate scope-db-ignored server/features/knowledge-bases/rerank-stage.ts \
  "  const db = scope.db ?? services.db;" \
  "  const db = services.db;" server "$SERVER"
mutate cache-before-governance "$G" \
  "    if (refused !== null) return no(" \
  "    if (refused === 'never') return no(" server "$SERVER"
mutate over-150-cut "$G" \
  "    if (candidates.length > RERANK_MAX_CANDIDATES)" \
  "    if (candidates.length > 1_000_000)" server "$SERVER"
echo "knowledge-rerank mutants: $caught/$total caught"
[ "$caught" -eq "$total" ]
