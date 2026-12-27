/**
 * SandboxFrame — untrusted HTML and scripts in the apps sandbox (the props' JSDoc in ../../types.ts says when to use it).
 * This file is the host half every sandbox bridge shares: the frame (scripts only, an opaque origin), the one message
 * listener (only this frame's window, only the opaque origin, only the sandbox channel), the lifecycle (starting →
 * running, or stopped: it never came up, or its document navigated away, after which nothing is answered), and the
 * port the host talks to the frame through. What a message may ASK is the caller's bridge (`onMessage`): the code-app
 * bridge (AppCodeFrame) and the plugin bridge (PluginFrame) each check it against their own permissions.
 *
 * Noticing a navigation is defence in depth and best effort (the runtime reports `pagehide`, a second `load` is
 * caught): whatever the frame goes to is still sandboxed; the boundary is the opaque origin and the bridges' checks.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { t } from '../../adapters/strings.ts';
import type { SandboxFailure, SandboxFrameProps, SandboxPort } from '../../types.ts';
import { appFrameDocument } from '../../Apps/AppCodeFrame/document.ts';
import { Button } from '../../Button/Button.tsx';
import { EmptyState } from '../../EmptyState/EmptyState.tsx';
import { Spinner } from '../../Spinner/Spinner.tsx';
import { sandboxAvailable, SANDBOX_TOKENS } from './availability.ts';
import { onSandboxChannel, parseSandboxLifecycle, SANDBOX_CHANNEL } from './lifecycle.ts';
import styles from './SandboxFrame.module.css';

/**
 * How long the runtime may take to report `ready` before the frame counts as not started (a runtime page that does not
 * load, a user-content origin that is down). Not a test wait: a product timeout with a Try again.
 */
const READY_TIMEOUT_MS = 15_000;

/** A sandboxed document without `allow-same-origin` always has an opaque origin, serialised as 'null'. */
const OPAQUE_ORIGIN = 'null';

type Phase = 'starting' | 'running' | SandboxFailure;

export function SandboxFrame(props: SandboxFrameProps) {
  const [attempt, setAttempt] = useState(0);
  const runtimeUrl = props.runtimeUrl ?? null;
  if (!sandboxAvailable(runtimeUrl)) {
    if (props.appearance === 'hidden') return null;
    return (
      <div className={styles['sandbox-frame']} data-ui="sandbox-frame" data-state="unavailable">
        <EmptyState
          icon={props.icon ?? 'appCode'}
          title={t('ui.sandboxFrame.unavailableTitle', { name: props.title })}
          description={props.unavailableDescription ?? t('ui.sandboxFrame.unavailable')}
        />
      </div>
    );
  }
  // A new attempt, or new content, starts a fresh frame (and a fresh bridge).
  return (
    <Frame
      key={`${String(attempt)}:${props.html}`}
      {...props}
      onRetry={() => {
        setAttempt((current) => current + 1);
      }}
    />
  );
}

function Frame({
  html,
  title,
  runtimeUrl = null,
  onMessage,
  onReady,
  onError,
  appearance = 'framed',
  onRetry,
}: SandboxFrameProps & { readonly onRetry: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [phase, setPhase] = useState<Phase>('starting');
  const [height, setHeight] = useState<number | null>(null);
  // Read by the listener, which lives as long as the frame.
  const latest = useRef({ html, onMessage, onReady, onError });
  useEffect(() => {
    latest.current = { html, onMessage, onReady, onError };
  });

  useEffect(() => {
    let stopped = false;
    let started = false;
    let delivered = false;
    let loads = 0;
    let inFlight = 0;
    const target = frame.current;
    const stop = (reason: SandboxFailure): void => {
      if (stopped) return;
      stopped = true;
      setPhase(reason);
      latest.current.onError?.(reason);
    };
    const onLoad = (): void => {
      loads += 1;
      // One document per frame: a second load is the content navigating its frame elsewhere. Nothing it loads may use
      // the bridge.
      if (loads > 1) stop('navigated');
    };
    const onWindowMessage = (event: MessageEvent): void => {
      const source = target?.contentWindow;
      if (stopped || source === null || source === undefined) return;
      if (event.source !== source || event.origin !== OPAQUE_ORIGIN || !onSandboxChannel(event.data)) return;
      const lifecycle = parseSandboxLifecycle(event.data);
      if (lifecycle.kind === 'ready') {
        if (runtimeUrl !== null && !delivered) {
          delivered = true;
          source.postMessage({ channel: SANDBOX_CHANNEL, type: 'load', html: latest.current.html }, '*');
        }
        if (!started) {
          started = true;
          setPhase((current) => (current === 'starting' ? 'running' : current));
          // The port posts to this frame's window only (its opaque origin can be named by no targetOrigin), and goes
          // quiet once the frame stops.
          const port: SandboxPort = {
            post: (message) => {
              if (!stopped) source.postMessage({ ...message, channel: SANDBOX_CHANNEL }, '*');
            },
          };
          latest.current.onReady?.(port);
        }
        return;
      }
      if (lifecycle.kind === 'leaving') {
        stop('navigated');
        return;
      }
      if (lifecycle.kind === 'resize') {
        setHeight(lifecycle.height);
        return;
      }
      const answer = latest.current.onMessage(event.data, inFlight);
      if (answer === null) return;
      inFlight += 1;
      void answer.then(
        (reply) => {
          inFlight -= 1;
          if (reply !== null && !stopped) source.postMessage(reply, '*');
        },
        () => {
          inFlight -= 1;
        },
      );
    };
    target?.addEventListener('load', onLoad);
    window.addEventListener('message', onWindowMessage);
    const timer = window.setTimeout(() => {
      if (!started) stop('timeout');
    }, READY_TIMEOUT_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      target?.removeEventListener('load', onLoad);
      window.removeEventListener('message', onWindowMessage);
    };
  }, [runtimeUrl]);

  if (phase === 'timeout' || phase === 'navigated') {
    if (appearance === 'hidden') return null;
    return (
      <div className={styles['sandbox-frame']} data-ui="sandbox-frame" data-state="stopped">
        <EmptyState
          icon="warning"
          title={t('ui.sandboxFrame.stoppedTitle', { name: title })}
          description={t(`ui.sandboxFrame.${phase}`)}
          action={
            <Button variant="secondary" onClick={onRetry}>
              {t('ui.sandboxFrame.retry')}
            </Button>
          }
        />
      </div>
    );
  }

  const starting = phase === 'starting';
  const hidden = appearance === 'hidden';
  const sized = height === null ? undefined : ({ '--_height': `${String(height)}px` } as CSSProperties);
  return (
    <div
      className={styles['sandbox-frame']}
      data-ui="sandbox-frame"
      data-state={phase}
      data-appearance={appearance}
      aria-busy={hidden ? undefined : starting}
      {...(hidden ? { 'aria-hidden': true } : {})}
      {...(starting && !hidden ? { 'aria-label': t('ui.sandboxFrame.starting', { name: title }), role: 'region' } : {})}
    >
      {starting && !hidden ? (
        <div className={styles['spinner']}>
          <Spinner size="lg" />
        </div>
      ) : null}
      <iframe
        ref={frame}
        className={styles['frame']}
        title={title}
        sandbox={SANDBOX_TOKENS}
        referrerPolicy="no-referrer"
        style={sized}
        tabIndex={hidden ? -1 : undefined}
        src={runtimeUrl ?? undefined}
        // eslint-disable-next-line restrict/xss-sinks -- the template's one sanctioned HTML sink: sandboxed content (a code app, a plugin) rendered ONLY in this opaque-origin frame (allow-scripts alone) under its own strict CSP (no network), reachable only through a validated bridge.
        srcDoc={runtimeUrl === null ? appFrameDocument(html) : undefined}
      />
    </div>
  );
}
