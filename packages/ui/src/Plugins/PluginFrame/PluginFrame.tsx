/**
 * PluginFrame — one plugin in the apps sandbox (the props' JSDoc in ../../types.ts says when to use it): a SandboxFrame
 * running the plugin runtime and the plugin's bundle, speaking the plugin bridge (./protocol.ts). Requests from the
 * frame are checked against the manifest's permissions before a handler runs; invocations the host makes are checked
 * against the manifest's contributions and stripped of what the plugin may not read before they are sent. While
 * running it keeps the plugin's theme current (the page's tokens, resolved here).
 */
import { useEffect, useRef } from 'react';
import { t } from '../../adapters/strings.ts';
import type { PluginConnection, PluginFrameProps, PluginInvocationPoint, SandboxPort } from '../../types.ts';
import { SandboxFrame } from '../../Sandbox/SandboxFrame/SandboxFrame.tsx';
import { pluginContent, pluginTheme } from './document.ts';
import {
  answerPluginRequest,
  invocationMessage,
  parsePluginMessage,
  PLUGIN_BRIDGE_LIMITS,
  scopeInvocation,
} from './protocol.ts';

interface Pending {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export function PluginFrame({
  manifest,
  source,
  handlers,
  title,
  view,
  runtimeUrl = null,
  onConnect,
  onError,
}: PluginFrameProps) {
  const pending = useRef(new Map<number, Pending>());
  const nextInvocation = useRef(1);
  const port = useRef<SandboxPort | null>(null);
  const latest = useRef({ manifest, handlers, onConnect, view });
  useEffect(() => {
    latest.current = { manifest, handlers, onConnect, view };
  });

  // Whatever was pending fails when the frame goes; the host learns there is no connection.
  useEffect(() => {
    const waiting = pending.current;
    return () => {
      port.current = null;
      for (const entry of waiting.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('stopped'));
      }
      waiting.clear();
      latest.current.onConnect?.(null);
    };
  }, []);

  // The page's theme can change while the plugin runs: send it again.
  useEffect(() => {
    const observer = new MutationObserver(() => {
      port.current?.post({ type: 'theme', ...pluginTheme() });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      observer.disconnect();
    };
  }, []);

  const invoke = (point: PluginInvocationPoint, id: string, payload: unknown): Promise<unknown> => {
    const scoped = scopeInvocation(latest.current.manifest, point, id, payload);
    const target = port.current;
    if (scoped === null) return Promise.reject(new Error('not_declared'));
    if (target === null) return Promise.reject(new Error('stopped'));
    const invocation = nextInvocation.current;
    nextInvocation.current += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.current.delete(invocation);
        reject(new Error('timeout'));
      }, PLUGIN_BRIDGE_LIMITS.invocationMs);
      pending.current.set(invocation, { resolve, reject, timer });
      target.post(invocationMessage(invocation, point, id, scoped.payload));
    });
  };

  return (
    <SandboxFrame
      html={pluginContent(source)}
      title={title}
      runtimeUrl={runtimeUrl}
      icon="plugin"
      appearance={view === undefined ? 'hidden' : 'plain'}
      unavailableDescription={t('ui.pluginFrame.unavailable')}
      onReady={(ready) => {
        port.current = ready;
        ready.post({ type: 'theme', ...pluginTheme() });
        const shown = latest.current.view;
        if (shown !== undefined) ready.post({ type: 'mount', view: shown.kind, id: shown.id });
        const connection: PluginConnection = { invoke };
        latest.current.onConnect?.(connection);
      }}
      onError={(reason) => {
        port.current = null;
        latest.current.onConnect?.(null);
        onError?.(reason);
      }}
      onMessage={(data, inFlight) => {
        const message = parsePluginMessage(data);
        if (message.kind === 'ignore') return null;
        if (message.kind === 'result') {
          const entry = pending.current.get(message.invocation);
          if (entry !== undefined) {
            pending.current.delete(message.invocation);
            clearTimeout(entry.timer);
            if (message.ok) entry.resolve(message.value);
            else entry.reject(new Error('failed'));
          }
          return null;
        }
        return answerPluginRequest(message, {
          manifest: latest.current.manifest,
          handlers: latest.current.handlers,
          inFlight,
        });
      }}
    />
  );
}
