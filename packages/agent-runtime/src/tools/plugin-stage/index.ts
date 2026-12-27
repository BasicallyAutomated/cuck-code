/**
 * The `plugin-stage` folder (ledger P.12): `stage_plugin_in_autohub` hands the linked hub the plugin this session
 * built (`autohub-plugin init`, `validate --strict`, `pack`), and `list_plugin_packages` says which packed plugins the
 * project holds. Staging is NOT installing: the hub validates the package again and records it as pending; a platform
 * admin reviews it at the hub and presses Apply & restart. So the staging tool is not a read: it goes through the
 * session's gate like any network change (Manual and Auto-edit ask the person, Plan refuses, Auto asks the reviewer),
 * and it only ever acts on the session's own project. The runtime holds no hub client: the HOST supplies the access
 * (server/features/app-link/plugin-builder/tool-access.ts); the registered `toolset` is the folder's empty default.
 */
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';

export interface PluginPackageInfo {
  /** Relative to the project's folder. */
  readonly path: string;
  readonly bytes: number;
  /** False over the 8 MiB the hub takes in one request. */
  readonly stageable: boolean;
}

/** The hub's answer, in the three ways it can go: staged, refused (by code, with the hub's errors), or the app is offline. */
export type PluginStageAnswer =
  | {
      readonly state: 'staged';
      readonly pluginId: string;
      readonly version: string;
      readonly action: string;
      readonly warnings: readonly string[];
      readonly next: string;
    }
  | { readonly state: 'refused'; readonly code: string; readonly why: string; readonly errors: readonly string[] }
  | { readonly state: 'app-offline'; readonly why: string };

export interface PluginStageAccess {
  /** The project's packed plugins; null when the project cannot be read. */
  packages(projectId: string): Promise<readonly PluginPackageInfo[] | null>;
  /** Sends one package. Runs only after the gate let the call through. */
  stage(projectId: string, path: string): Promise<PluginStageAnswer>;
}

export interface PluginStageOptions {
  /** True (always in production): staging goes through the gate. False makes the tool a read: the proof's mutant. */
  readonly asksFirst?: boolean;
}

const listInput = object({});
const stageInput = object({
  path: f
    .string(
      'The package to stage, relative to the project (from list_plugin_packages). Leave it out when the project holds exactly one.',
      { min: 1, max: 1000 },
    )
    .optional(),
});

export function createPluginStageToolSet(access: PluginStageAccess, options: PluginStageOptions = {}): ToolSet {
  const asksFirst = options.asksFirst !== false;
  return defineToolSet('plugin-stage', () => [
    defineTool({
      name: 'list_plugin_packages',
      description:
        'Lists the packed plugins (`.ahplugin`, made by `autohub-plugin pack`) in this project: path, size, and whether it ' +
        'is small enough to stage from here (8 MiB). It only reads.',
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'network',
      tier: 1,
      target: () => 'plugin packages',
      async execute(context): Promise<AgentToolResult<unknown>> {
        const packages = await access.packages(context.session.projectId);
        return packages === null
          ? { ok: false, reason: 'gap', message: 'The project’s files could not be read.' }
          : { ok: true, value: { packages } };
      },
    }),
    defineTool({
      name: 'stage_plugin_in_autohub',
      description:
        'Hands the linked AutoHUB the plugin you built and packed in this project, to be STAGED. Staged is not installed: ' +
        'the hub validates the package again and records it as pending, and nothing changes for anyone until a platform ' +
        'admin reviews it in Admin › Platform › Plugins and presses Apply & restart. Say "staged for review", never ' +
        '"installed" or "live". Run `autohub-plugin validate <folder> --strict` and `pack` first. It works only from a ' +
        'platform admin’s own linked app, never while impersonating. The answer is one of: staged (with the plugin id, ' +
        'version and the hub’s warnings), refused (a code and the hub’s own validation errors: fix them and stage again; ' +
        'do not retry another way), or app-offline (the app is not linked or the hub cannot be reached). It asks the person first.',
      input: stageInput.schema,
      inputJsonSchema: stageInput.json,
      readOnly: !asksFirst,
      effect: 'network',
      tier: 1,
      target: (value) => `stage ${value.path ?? 'the packed plugin'} in AutoHUB`,
      async execute(context, value): Promise<AgentToolResult<unknown>> {
        const projectId = context.session.projectId;
        let path = value.path;
        if (path === undefined) {
          const packages = await access.packages(projectId);
          if (packages === null) return { ok: false, reason: 'gap', message: 'The project’s files could not be read.' };
          if (packages.length !== 1)
            return {
              ok: false,
              reason: 'invalid',
              message:
                packages.length === 0
                  ? 'The project holds no packed plugin: run `autohub-plugin pack <folder> --out <folder>/dist-packages` first.'
                  : 'The project holds several packed plugins: name one with `path` (list_plugin_packages).',
            };
          path = packages[0]?.path;
        }
        if (path === undefined) return { ok: false, reason: 'invalid', message: 'No package named.' };
        const answer = await access.stage(projectId, path);
        return { ok: true, value: answer };
      },
    }),
  ]);
}

export const toolset: ToolSet = defineToolSet('plugin-stage', () => []);
