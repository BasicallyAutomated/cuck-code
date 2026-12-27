/**
 * The library's FieldsDialog as a lazy component: the views that create or edit with it (spaces, knowledge bases,
 * memories) load its form kit only when the dialog first opens. `./fields-dialog.tsx` wraps it, so that chunk holds
 * the dialog and nothing else of the library.
 */
import { lazy } from 'react';
import type { FieldsDialog as FieldsDialogComponent } from '@cuckcode/ui';

export const LazyFieldsDialog = lazy(() =>
  import('./fields-dialog.tsx').then((module) => ({ default: module.AgentFieldsDialog })),
) as unknown as typeof FieldsDialogComponent;
