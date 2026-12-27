/**
 * ReportFlow, loaded the first time a report opens (the dialog, its form kit and the reasons stay out of the pages
 * that offer Report until someone uses it), then kept mounted so the dialog closes with its own transition.
 */
import { lazy, Suspense, useState } from 'react';
import type { ReportFlowProps } from './ReportFlow.tsx';

const ReportFlowChunk = lazy(() => import('./ReportFlow.tsx').then((module) => ({ default: module.ReportFlow })));

export function LazyReportFlow(props: ReportFlowProps) {
  const [wanted, setWanted] = useState(false);
  if (props.target !== null && !wanted) setWanted(true);
  return wanted ? (
    <Suspense fallback={null}>
      <ReportFlowChunk {...props} />
    </Suspense>
  ) : null;
}
