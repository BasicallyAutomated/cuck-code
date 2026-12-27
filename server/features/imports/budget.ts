/**
 * How much one import may bring in: the built-in default, and this server's: the limits a server admin set in Settings ›
 * Projects & data › Uploads and imports, else its defaults (../storage/upload-limits.ts; 2026-12-10). Apart from ./runner.ts so the request
 * side (./service.ts, ./reimport-request.ts) reads it without a cycle.
 */
import type { CodeImportBudget, UploadLimitValues } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { uploadLimitsOf } from '../storage/upload-limits.ts';
import { zipLimitsFor, type ZipLimits } from './zip.ts';

export const DEFAULT_IMPORT_BUDGET: CodeImportBudget = {
  maxFiles: 200_000,
  maxBytes: 8 * 1024 ** 3,
  deadlineSeconds: 3600,
};

/** A cap of 0 is none: the importer compares against it, so none is the largest safe number. */
const capOf = (value: number): number => (value > 0 ? value : Number.MAX_SAFE_INTEGER);

/** An import's budget from the limits that apply now. */
export function importBudgetOf(limits: UploadLimitValues): CodeImportBudget {
  return {
    maxFiles: capOf(limits.importMaxFiles),
    maxBytes: capOf(limits.importMaxBytes),
    deadlineSeconds: limits.importDeadlineSeconds,
  };
}

/**
 * The deps with this server's budget, when they carry the built-in default (`DEFAULT_IMPORT_BUDGET`): deps that set
 * their own (tests' small budgets) keep it.
 */
export async function withConfiguredBudget<
  D extends { readonly budget: CodeImportBudget; readonly zipLimits: ZipLimits },
>(services: AppServices, deps: D): Promise<D> {
  if (deps.budget !== DEFAULT_IMPORT_BUDGET) return deps;
  const budget = importBudgetOf(await uploadLimitsOf(services));
  return { ...deps, budget, zipLimits: zipLimitsFor(budget) };
}
