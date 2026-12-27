/**
 * One module's panel wherever a host shows it: its lazy code (one chunk per module, loaded once and kept), a spinner
 * while it arrives, and the panel told where it is (`placement`).
 */
import { createElement, lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { useCopy } from '../../copy/index.ts';
import { Spinner } from '@cuckcode/ui';
import type { PlacedWhere, WorkbenchModule, WorkbenchPanelProps } from './module.ts';

const PANELS = new WeakMap<WorkbenchModule, LazyExoticComponent<ComponentType<WorkbenchPanelProps>>>();

/** The module's lazy Panel, made once per module (never during render twice: React keeps one lazy component). */
function lazyPanel(module: WorkbenchModule): LazyExoticComponent<ComponentType<WorkbenchPanelProps>> {
  const known = PANELS.get(module);
  if (known !== undefined) return known;
  const made = lazy(() => module.load().then(({ Panel }) => ({ default: Panel })));
  PANELS.set(module, made);
  return made;
}

export interface WorkbenchPanelHostProps {
  readonly module: WorkbenchModule;
  readonly placement: PlacedWhere;
}

export function WorkbenchPanel({ module, placement }: WorkbenchPanelHostProps) {
  const t = useCopy();
  return (
    <Suspense fallback={<Spinner label={t('workbench.loading')} />}>
      {/* The same lazy component for a module on every render (cached above), so its state is never reset. */}
      {createElement(lazyPanel(module), { placement })}
    </Suspense>
  );
}
