/**
 * The shape the exec path sees (server/features/code/sandbox-execution.ts): a project's secrets as NAMES until the
 * moment a command is handed to the runner, and their values only then. Nothing here imports the store, so the code
 * module depends on this type alone.
 *
 *   names()      the variables a command will receive, by name (the tool layer, the argv the runner is sent)
 *   resolve()    the values, called ONLY at the runner's exec boundary: it re-checks the caller's rights, opens the
 *                sealed rows, stamps `last_used_at` and registers every value for redaction
 *   redactor()   a registry holding every value in scope, for output that is not a command's (a terminal's stream);
 *                its values are never delivered anywhere
 */
import type { Secret, SecretRegistry } from '../../core/secrets/index.ts';

export interface SecretEnvSource {
  names(): Promise<readonly string[]>;
  resolve(): Promise<ReadonlyMap<string, Secret>>;
  redactor(): Promise<SecretRegistry>;
}

/** The project a contributor is asked about. */
export interface SecretEnvProject {
  readonly projectId: string;
  readonly orgId: string | null;
  readonly userId: string;
  /**
   * True when the command runs in a sandbox (A3.19): canaries are planted only there. A command on a person's own
   * machine (a worker, an SSH target) never gets them: a fake AWS key or GitHub token in that environment would
   * override the person's real configuration.
   */
  readonly sandbox: boolean;
}

/**
 * Extra variables delivered and redacted exactly like secrets: the seam for canary secrets (A3.19), which plants
 * decoys in every sandbox and watches outbound traffic for them. A contributor's names never replace a real
 * secret's (the store's win).
 */
export interface SecretEnvContributor {
  contribute(project: SecretEnvProject): Promise<ReadonlyMap<string, Secret>>;
}
