/** Why the git service refused or failed (A2.20). The HTTP edge and the AI tools map each to their own answer. */
export type GitServiceErrorCode =
  /** A commit, branch or worktree that would move a protected branch (`main`): only the merge queue may. */
  | 'protected_branch'
  | 'invalid_branch'
  | 'invalid_message'
  | 'nothing_to_commit'
  /** The staged changes hold a secret (details: the findings). Nothing is committed and the index is restored. */
  | 'secret_found'
  /** The project's pre-commit hook refused (details: its output). */
  | 'hook_failed'
  /** The safety scan's policy blocks what the commit changes (a vulnerable or disallowed dependency). */
  | 'safety_blocked'
  | 'not_a_worktree'
  | 'conflict'
  /** The branch moved since the caller looked (compare-and-swap lost). */
  | 'stale'
  | 'git_error';

export interface SecretHit {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
}

export class GitServiceError extends Error {
  readonly code: GitServiceErrorCode;
  readonly details: {
    readonly stderr?: string;
    readonly findings?: readonly SecretHit[];
    readonly output?: string;
    readonly files?: readonly string[];
  };

  constructor(code: GitServiceErrorCode, message: string, details: GitServiceError['details'] = {}) {
    super(message);
    this.name = 'GitServiceError';
    this.code = code;
    this.details = details;
  }
}
