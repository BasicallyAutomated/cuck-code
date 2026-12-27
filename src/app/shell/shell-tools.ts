/**
 * The enabled features' buttons beside the bell (FeatureShellTool, src/app/features/manifest.ts: the approvals inbox
 * with `approvals.inbox`), in config order. Each is lazy-loaded once and shows when it arrives. The rail lists them
 * one item each (PrimaryNav); the compact page header through FeatureShellTools (./essentials.tsx).
 */
import { createElement, lazy, Suspense, type ComponentType } from 'react';
import type { FeatureShellToolProps } from '../features/manifest.ts';
import { APP_FEATURES } from '../features/registry.ts';

export interface ShellTool {
  readonly featureId: string;
  readonly Tool: ComponentType<FeatureShellToolProps>;
}

export const SHELL_TOOLS: readonly ShellTool[] = APP_FEATURES.shellTools.map(({ featureId, load }) => {
  const Lazy = lazy(() => load().then(({ Tool }) => ({ default: Tool })));
  const Tool = (props: FeatureShellToolProps) =>
    createElement(Suspense, { fallback: null }, createElement(Lazy, props));
  return { featureId, Tool };
});
