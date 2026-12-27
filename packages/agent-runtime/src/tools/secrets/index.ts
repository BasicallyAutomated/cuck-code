/**
 * The `secrets` folder (A3.14, DESIGN § Additions 6: secrets by reference): `list_project_secrets` tells the agent
 * which environment variables the project's commands receive, by NAME. A value never reaches the agent: the hub
 * puts the values into a command's environment at the runner's exec boundary and scrubs them from what comes back
 * (each appears as `[secret:NAME]`). So the agent writes `"$API_TOKEN"` in a command and never the token.
 *
 * Like `web`, the tool exists only where a host supplies the names (`createSecretsToolSet`, passed in
 * `extraToolSets`: the server's project-secrets store); the registered `toolset` is the folder's empty default.
 */
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { object } from '../shared/schema.ts';

/** One variable a project's commands receive. Nothing about its value: not a length, not a hint. */
export interface SecretName {
  readonly name: string;
  /** `project`: the project's own; `org`: its organisation's (a project secret of the same name replaces it). */
  readonly scope: 'project' | 'org';
  readonly description: string;
}

/** What a host gives the tool: the names the caller's commands in a project would receive. */
export interface SecretNamesAccess {
  list(
    projectId: string,
    options: { readonly sessionId: string; readonly signal: AbortSignal },
  ): Promise<
    { readonly ok: true; readonly names: readonly SecretName[] } | { readonly ok: false; readonly message: string }
  >;
}

const listInput = object({});

export function createSecretsToolSet(access: SecretNamesAccess): ToolSet {
  return defineToolSet('secrets', () => [
    defineTool({
      name: 'list_project_secrets',
      description:
        "Lists the project's secrets by NAME: the environment variables every command you run in the project receives " +
        '(API tokens, database URLs). You never see a value and do not need to: write the variable in the command ' +
        '("$NPM_TOKEN", or process.env.NPM_TOKEN in code). Values are removed from command output and shown as ' +
        "[secret:NAME]. Never ask the person to paste a secret into the chat; they add it in the project's Secrets " +
        'screen. Git commands do not receive secrets.',
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'project secrets',
      async execute(context): Promise<AgentToolResult<unknown>> {
        const answer = await access.list(context.session.projectId, {
          sessionId: context.session.id,
          signal: context.signal,
        });
        if (!answer.ok) return { ok: false, reason: 'withheld', message: answer.message };
        if (answer.names.length === 0) {
          return {
            ok: true,
            value: { secrets: [], note: 'This project has no secrets. A person adds them in the Secrets screen.' },
          };
        }
        return {
          ok: true,
          value: {
            secrets: answer.names.map((secret) => ({
              name: secret.name,
              scope: secret.scope,
              ...(secret.description === '' ? {} : { description: secret.description }),
            })),
          },
        };
      },
    }),
  ]);
}

export const toolset: ToolSet = defineToolSet('secrets', () => []);
