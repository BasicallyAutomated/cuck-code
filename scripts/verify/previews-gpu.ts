/**
 * verify-previews-gpu (ledger A2c.3): launches the check, which lives beside the code it proves in
 * server/features/previews/verify-gpu.ts. Run it on a rig with a GPU:
 *
 *   rq run --class linux-gpu --tier T1 --mem 6 --name <lane> -- node scripts/verify/previews-gpu.ts
 */
await import(new URL('../../server/features/previews/verify-gpu.ts', import.meta.url).href);
