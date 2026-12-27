/**
 * The print view's route definition (capability `export.pdf`), routed by src/app/router.tsx beside the shell:
 * `/print/:kind/:id`. Off: no route, and no print view chunk in the build (the import below is folded away).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { RouteDef } from '../routes.ts';
import { PRINT_SEGMENT } from '../route-paths.ts';

export const PRINT_ROUTE_ID = 'print';
/** `kind` and `id` are PrintView's PRINT_KIND_PARAM and PRINT_ID_PARAM. */
export const PRINT_ROUTE_PATH = `${PRINT_SEGMENT}/:kind/:id`;

/** The print view's lazy module, or null when the capability is off. */
export function printViewModule(): RouteDef['load'] | null {
  return CAPABILITIES.export.pdf ? () => import('./PrintView.tsx') : null;
}
