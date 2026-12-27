/**
 * A code app's sandbox (capability `apps.code`; HostedApp loads this chunk only in builds that run code apps): the
 * library's AppCodeFrame on the user-content origin's runtime page (or `srcdoc` without one), its bridge served by
 * the apps API for this one app.
 */
import type { CodeAppDocument, Id } from '../../api/contract/index.ts';
import type { CopyText } from '../../copy/index.ts';
import { AppCodeFrame } from '@cuckcode/ui';
import { APP_RUNTIME_URL, useAppBridgeHandlers } from './code-bridge.ts';

export interface CodeAppProps {
  readonly appId: Id;
  readonly document: CodeAppDocument;
  readonly title: CopyText;
}

export function CodeApp({ appId, document, title }: CodeAppProps) {
  const handlers = useAppBridgeHandlers(appId);
  return <AppCodeFrame document={document} title={title} handlers={handlers} runtimeUrl={APP_RUNTIME_URL} />;
}
