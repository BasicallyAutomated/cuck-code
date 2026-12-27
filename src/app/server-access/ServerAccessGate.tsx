/**
 * The app's sign-in state (capability `code.localMode`; ./server-access.ts says when). It stands instead of the shell,
 * as "Update required" does, once a request shows the server this app works on refused it:
 *  - signed out: "Signed out of <server>" and Sign in again. In a desktop window linked to a server that is the
 *    password step of Settings › Where this window works (the pinned certificate kept; the window reloads once
 *    signed in). In a browser on the LAN page it reloads the page, which the gateway answers with its sign-in form.
 *    On the hub page (the hub build, `Platform.hub`) it asks the hub's page to renew its sign-in, then fetches again
 *    in place; no reload (a reload would land on the hub's frame door, not on a sign-in form).
 *  - the certificate changed (a desktop window only): "<server> presented a different certificate" and Check the new
 *    certificate, the connect dialog at the address step with the server's address typed in.
 * Every panel's own error state stays as it is underneath: this only stops them all saying "temporarily
 * unavailable" about a sign-in that ended.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { t } from '../../copy/index.ts';
import type { PlatformHub, PlatformRemoteServer } from '../../platform/index.ts';
import { Banner, BlockingScreen } from '@cuckcode/ui';
import { useEngineReconnecting } from './engine-reconnect.ts';
import { useServices } from '../services.ts';
import { useServerAccessState, type ServerAccessProblem } from './server-access.ts';

const ConnectDialog = lazy(() =>
  import('../code/local/ServerSection.tsx').then((module) => ({ default: module.ConnectDialog })),
);

/** Reloads the page (the default; a test hands in its own). */
const reloadPage = (): void => {
  window.location.reload();
};

export function ServerAccessGate({ children, reload }: { readonly children: ReactNode; readonly reload?: () => void }) {
  const { problem, clear } = useServerAccessState();
  const reconnecting = useEngineReconnecting();
  // One fixed shape (the banner slot, then the children), so the app below never remounts when the banner comes or goes.
  if (problem === null) {
    return (
      <>
        {reconnecting ? (
          <Banner
            tone="warning"
            title={t('localMode.server.access.reconnecting.title')}
            description={t('localMode.server.access.reconnecting.description')}
          />
        ) : null}
        {children}
      </>
    );
  }
  return <ServerAccess problem={problem} reload={reload ?? reloadPage} clear={clear} />;
}

function ServerAccess({
  problem,
  reload,
  clear,
}: {
  readonly problem: ServerAccessProblem;
  readonly reload: () => void;
  readonly clear: () => void;
}) {
  const { platform } = useServices();
  if (platform.hub !== undefined) return <HubSignedOut hub={platform.hub} clear={clear} />;
  const server = platform.localEngine?.server;
  if (server === undefined) return <PageSignedOut reload={reload} />;
  return <WindowAccess server={server} problem={problem} reload={reload} />;
}

/** A browser on the LAN page: the gateway's sign-in form is one reload away. */
function PageSignedOut({ reload }: { readonly reload: () => void }) {
  return (
    <BlockingScreen
      title={t('localMode.server.access.signedOut.title', { server: window.location.host })}
      description={t('localMode.server.access.signedOut.page')}
      action={{ label: t('localMode.server.access.signedOut.action'), onClick: reload }}
    />
  );
}

/** The hub page: the hub's page renews its sign-in (its bridge), then everything that failed is fetched again. */
function HubSignedOut({ hub, clear }: { readonly hub: PlatformHub; readonly clear: () => void }) {
  const [state, setState] = useState<'idle' | 'renewing' | 'refused'>('idle');
  return (
    <BlockingScreen
      title={t('localMode.server.access.hub.title')}
      description={t(
        state === 'refused' ? 'localMode.server.access.hub.refused' : 'localMode.server.access.hub.description',
      )}
      action={{
        label: t('localMode.server.access.hub.action'),
        loading: state === 'renewing',
        onClick: () => {
          setState('renewing');
          void hub.refreshSession({ manual: true }).then((renewed) => {
            if (renewed) clear();
            else setState('refused');
          });
        },
      }}
    />
  );
}

/** A desktop window working on a server: sign in again (or check the new certificate) without leaving this screen. */
function WindowAccess({
  server,
  problem,
  reload,
}: {
  readonly server: PlatformRemoteServer;
  readonly problem: ServerAccessProblem;
  readonly reload: () => void;
}) {
  const [open, setOpen] = useState(false);
  const status = useQuery({ queryKey: ['server-access', 'status'], queryFn: () => server.status(), retry: false });
  const current = status.data?.mode === 'server' ? status.data : null;
  const key = problem === 'signed-out' ? 'signedOut' : 'certificateChanged';
  const title =
    current === null
      ? t(`localMode.server.access.${key}.titleUnnamed`)
      : t(`localMode.server.access.${key}.title`, { server: current.url });
  return (
    <>
      <BlockingScreen
        title={title}
        description={t(`localMode.server.access.${key}.description`)}
        action={{
          label: t(`localMode.server.access.${key}.action`),
          loading: status.isPending,
          // No server to sign in to (the window went back to this computer meanwhile): a reload shows its work.
          onClick:
            current === null
              ? reload
              : () => {
                  setOpen(true);
                },
        }}
      />
      {open && current !== null ? (
        <Suspense fallback={null}>
          <ConnectDialog
            server={server}
            start={
              problem === 'signed-out'
                ? { step: 'password', probe: { url: current.url, fingerprint: current.fingerprint } }
                : { step: 'address', address: current.url }
            }
            onClose={() => {
              setOpen(false);
            }}
            onConnected={reload}
          />
        </Suspense>
      ) : null}
    </>
  );
}
