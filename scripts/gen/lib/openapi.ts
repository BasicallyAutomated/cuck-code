/**
 * After a generator changed the API contract (a feature or an endpoint added or removed), docs/openapi.json is
 * regenerated from it, as `pnpm contract:openapi` would, so the tree passes `check:openapi` as written. A later
 * hand edit of the contract still needs `pnpm contract:openapi` (check:static says so).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { OUTPUT, renderOpenApi } from '../../contract-openapi.ts';

export async function refreshOpenApi(root: string, log: (line: string) => void): Promise<void> {
  const file = path.join(root, OUTPUT);
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const next = await renderOpenApi(root);
  if (next === current) return;
  writeFileSync(file, next);
  log(`Regenerated ${OUTPUT} from the contract (pnpm contract:openapi).`);
}
