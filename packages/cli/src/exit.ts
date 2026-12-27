/**
 * Exit codes, the same in every mode (documented in docs/recipes/use-the-cli.md › Exit codes; scripts and CI rely
 * on them):
 *
 * | Code | Meaning                                                                                      |
 * | ---- | -------------------------------------------------------------------------------------------- |
 * | 0    | done: the turn completed (or the subcommand succeeded)                                       |
 * | 1    | failed: the server, the network or a tool host failed; a subcommand failed                   |
 * | 2    | bad usage: an unknown flag, a bad value, a missing prompt, a bad setting                     |
 * | 3    | permission needed: headless `ask` mode hit an action nobody could approve (nothing was done) |
 * | 4    | signed out: the server refused this terminal (the CLI has no sign-in, L.11)                  |
 * | 5    | max turns: `--max-turns` reached before the agent finished                                   |
 * | 130  | interrupted: Ctrl+C or SIGINT                                                                |
 */
export const EXIT = {
  ok: 0,
  failed: 1,
  usage: 2,
  permission: 3,
  auth: 4,
  maxTurns: 5,
  interrupted: 130,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** A failure the CLI reports as one line on stderr, then exits with `code`. */
export class CliError extends Error {
  readonly code: ExitCode;

  constructor(code: ExitCode, message: string) {
    super(message);
    this.name = 'CliError';
    this.code = code;
  }
}
