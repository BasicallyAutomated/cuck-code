/**
 * `InstallAccess` for the agent runtime's `installs` tools (A2.8): the toolbox catalogue and the layer planner come in
 * as parameters (they live in the runner, a separate process the server does not import), and the one thing that really
 * downloads, `runLayerBuild`, is the runner-side job that exists only with the egress proxy (A4b.3, wave 4). Without it
 * every install that needs a network is REFUSED, with the planner's reason; nothing opens the sandbox's network.
 */
import type { InstallAccess, InstallManager, ToolboxImageInfo } from '@cuckcode/agent-runtime/tools';

export interface InstallPlanner {
  plan(
    steps: readonly { readonly command: string }[],
    options: { readonly egressProxy: boolean },
  ): { readonly place: 'sandbox' | 'runner' | 'refused'; readonly reason: string };
}

export interface InstallAccessDeps {
  readonly images: () => readonly ToolboxImageInfo[];
  readonly planner: InstallPlanner;
  /** The runner-side build through the egress proxy; null while there is no proxy (wave 4). */
  readonly runLayerBuild:
    | ((
        request: {
          readonly sessionId: string;
          readonly steps: readonly { readonly command: string }[];
          readonly baseImage: string | null;
        },
        signal: AbortSignal,
      ) => Promise<{ readonly rememberedAs: string }>)
    | null;
}

const COMMAND: Readonly<Record<InstallManager, (packages: readonly string[]) => string>> = {
  npm: (p) => `npm install --no-audit --no-fund ${p.join(' ')}`,
  pip: (p) => `pip install ${p.join(' ')}`,
  apt: (p) => `apt-get install -y ${p.join(' ')}`,
  cargo: (p) => `cargo install ${p.join(' ')}`,
};

export function createInstallAccess(deps: InstallAccessDeps): InstallAccess {
  return {
    images: deps.images,
    async install(request, signal) {
      const steps = [{ command: COMMAND[request.manager](request.packages) }];
      const plan = deps.planner.plan(steps, { egressProxy: deps.runLayerBuild !== null });
      if (plan.place === 'refused' || deps.runLayerBuild === null) return { status: 'refused', reason: plan.reason };
      if (plan.place === 'sandbox')
        return {
          status: 'refused',
          reason: 'an install always needs a download; the planner found none, so nothing was run',
        };
      const built = await deps.runLayerBuild(
        { sessionId: request.sessionId, steps, baseImage: request.baseImage },
        signal,
      );
      return { status: 'installed', packages: request.packages, rememberedAs: built.rememberedAs };
    },
  };
}
