/**
 * The `installs` folder (A2.8, tier 2): software the agent installs in its sandbox, and the toolbox images it can start
 * from. The runtime holds no package manager and no network code: both tools go through an `InstallAccess` the HOST
 * supplies (the server's `server/features/tools`, over the runner's toolbox catalogue and layer planner).
 *
 * `install_packages` asks for npm, pip, apt or cargo packages; the answer is one of `installed` (the egress proxy
 * downloaded them, each recorded in the data trail), `refused` (a rule, an allowlist or the lack of a proxy) or `queued`.
 * Until the egress proxy exists (wave 4) a network-needing install is REFUSED with that reason: the sandbox is never
 * opened to make it work. `list_toolbox_images` reads the catalogue, every image digest-pinned.
 */
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';

export const INSTALL_MANAGERS = ['npm', 'pip', 'apt', 'cargo'] as const;
export type InstallManager = (typeof INSTALL_MANAGERS)[number];

export interface ToolboxImageInfo {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly managers: readonly InstallManager[];
  /** `repository@sha256:…`: what is pulled. */
  readonly ref: string;
}

export type InstallAnswer =
  | { readonly status: 'installed'; readonly packages: readonly string[]; readonly rememberedAs: string | null }
  | { readonly status: 'refused'; readonly reason: string };

export interface InstallAccess {
  images(): readonly ToolboxImageInfo[];
  install(
    request: {
      readonly sessionId: string;
      readonly manager: InstallManager;
      readonly packages: readonly string[];
      readonly baseImage: string | null;
    },
    signal: AbortSignal,
  ): Promise<InstallAnswer>;
}

const PACKAGE = /^[A-Za-z0-9@][A-Za-z0-9@._/+:=~^<>-]{0,127}$/;

const installInput = object({
  manager: f.enum('Which package manager.', INSTALL_MANAGERS),
  packages: f.strings(
    'The packages, one name (and optional version) each, such as "left-pad@1.3.0" or "numpy==2.1.0". At most 20.',
    20,
  ),
  image: f
    .string("A toolbox image id to build the setup on (see list_toolbox_images); default: the session's own.")
    .optional(),
});
const listInput = object({});

export function createInstallToolSet(access: InstallAccess): ToolSet {
  return defineToolSet('installs', () => [
    defineTool({
      name: 'install_packages',
      description:
        'Installs packages with npm, pip, apt or cargo in the SANDBOX, through the egress proxy, which allows only the registries ' +
        "this project permits and records every download. What it installs becomes part of the project's remembered setup, so the " +
        'next session starts warm. If installing is refused (no proxy yet, a registry not permitted) the answer says why: do not try ' +
        "to download the same thing another way. It never installs onto the person's own machine.",
      input: installInput.schema,
      inputJsonSchema: installInput.json,
      readOnly: false,
      effect: 'network',
      tier: 2,
      target: (input) => `${input.manager} ${input.packages.join(' ')}`,
      async execute(context, input): Promise<AgentToolResult<unknown>> {
        if (input.packages.length === 0) return { ok: false, reason: 'invalid', message: 'name at least one package' };
        const bad = input.packages.find((name) => !PACKAGE.test(name) || name.startsWith('-'));
        if (bad !== undefined)
          return { ok: false, reason: 'invalid', message: `not a package name: ${bad.slice(0, 60)}` };
        const answer = await access.install(
          {
            sessionId: context.session.id,
            manager: input.manager,
            packages: input.packages,
            baseImage: input.image ?? null,
          },
          context.signal,
        );
        return answer.status === 'installed'
          ? { ok: true, value: answer }
          : { ok: false, reason: 'refused', message: answer.reason };
      },
    }),
    defineTool({
      name: 'list_toolbox_images',
      description:
        'Lists the ready base images a sandbox can start from (Node, Python, Rust, browser testing with Playwright), what each ' +
        'carries and which package managers work on it. Every image is pinned by digest. It does not start anything.',
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'network',
      tier: 2,
      target: () => 'toolbox images',
      execute: () => Promise.resolve({ ok: true, value: { images: access.images() } }),
    }),
  ]);
}

/** The folder's registered default: empty until a host supplies its access (see `createInstallToolSet`). */
export const toolset: ToolSet = defineToolSet('installs', () => []);
