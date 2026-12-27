/**
 * The Tauri config overlay that gives E2E builds their own identity, derived from the active brand
 * (BRAND_FILE honoured), so neither this file nor src-tauri/tauri.e2e.conf.json holds a brand literal:
 *
 *   identifier   `<identifier>.e2e`  its own webview data, window-state and log directories — an E2E run
 *                                    never reads or writes a real user profile on the machine it runs on
 *   productName  `<appName> E2E`     distinguishable in process lists
 *
 * The binary name (mainBinaryName) and the window title stay the brand's: specs assert the title.
 *
 *   pnpm tauri build --debug --no-bundle --features e2e \
 *     --config src-tauri/tauri.e2e.conf.json --config "$(node tests/native/e2e-identity.ts)"
 */
import { brandNames } from '../../scripts/lib/brand-names.ts';
import { loadBrand } from '../../scripts/lib/load-brand.ts';

export const E2E_IDENTIFIER_SUFFIX = '.e2e';
export const E2E_PRODUCT_SUFFIX = ' E2E';

export interface E2eIdentity {
  readonly identifier: string;
  readonly productName: string;
}

export function e2eIdentity(identifier: string, appName: string): E2eIdentity {
  return { identifier: `${identifier}${E2E_IDENTIFIER_SUFFIX}`, productName: `${appName}${E2E_PRODUCT_SUFFIX}` };
}

if (import.meta.main) {
  const names = brandNames((await loadBrand()).brand);
  process.stdout.write(`${JSON.stringify(e2eIdentity(names.identifier, names.appName))}\n`);
}
