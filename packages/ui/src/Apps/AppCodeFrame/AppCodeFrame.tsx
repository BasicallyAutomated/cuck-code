/**
 * AppCodeFrame — a code app in its sandbox (the props' JSDoc in ../../types.ts says when to use it): a SandboxFrame
 * (the frame, its lifecycle, the source and origin checks) speaking the code-app bridge. Every request a frame sends is
 * read and answered by ./protocol.ts (parsed, checked against the app's declared permissions BEFORE a handler runs,
 * capped in flight, answered with a code, never a message); what runs in the frame is the runtime script in
 * ./frame-document.html.
 */
import { t } from '../../adapters/strings.ts';
import type { AppCodeFrameProps } from '../../types.ts';
import { SandboxFrame } from '../../Sandbox/SandboxFrame/SandboxFrame.tsx';
import { answerBridgeMessage, parseBridgeMessage } from './protocol.ts';

export function AppCodeFrame({ document: app, title, handlers, runtimeUrl = null, onError }: AppCodeFrameProps) {
  return (
    <SandboxFrame
      html={app.html}
      title={title}
      runtimeUrl={runtimeUrl}
      icon="appCode"
      unavailableDescription={t('ui.appCodeFrame.unavailable')}
      {...(onError === undefined ? {} : { onError })}
      onMessage={(data, inFlight) => {
        const message = parseBridgeMessage(data);
        if (message.kind !== 'request' && message.kind !== 'invalid') return null;
        return answerBridgeMessage(message, { permissions: app.permissions, handlers, inFlight });
      }}
    />
  );
}
