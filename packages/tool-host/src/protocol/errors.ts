/**
 * The closed set of tool error codes. Every failed call answers exactly one of these (a host never invents
 * another; a client treats an unknown one as `internal`). `message` is developer-facing detail, never UI copy.
 */
export const TOOL_ERROR_CODES = [
  /** The input does not match the tool's schema (`details.path` names the field). */
  'invalid_input',
  /** No such tool in this protocol version. */
  'unknown_tool',
  /** A known tool this host cannot run (no PTY adapter, no git binary, disabled by its config). */
  'unsupported',
  'not_found',
  'already_exists',
  'not_a_directory',
  'is_a_directory',
  /** The path leaves the project root: `..`, an absolute path elsewhere, or a symlink pointing out. */
  'outside_root',
  /** A path the host never touches through file tools (`.git/` internals, configured protected globs). */
  'protected_path',
  /** The permission mode or the user refused the action (`details.reason`: `plan_mode`, `user`, `no_prompt`). */
  'permission_denied',
  /** The command matches a deny pattern (refused in every mode, `bypass` included). */
  'command_denied',
  /** The file changed since the caller read it: its content hash is not `baseEtag` (re-read, then retry). */
  'conflict',
  /** An edit's `oldText` is not in the file. */
  'edit_no_match',
  /** An edit's `oldText` occurs more than once and `replaceAll` is not set. */
  'edit_ambiguous',
  /** A unified-diff patch does not apply to the file as it is. */
  'patch_failed',
  /** The file is binary (NUL bytes or not decodable text); text tools refuse it. */
  'binary_file',
  /** An input or a file exceeds a size limit (`details.limit` in bytes). */
  'too_large',
  'timeout',
  'cancelled',
  /** git answered an error (`details.stderr`, capped). */
  'git_error',
  'not_a_repository',
  /** Any other file-system failure (`details.errno` when the OS gave one). */
  'io_error',
  /** A frame that is not valid JSON, not a known message, too large, or a version mismatch. */
  'protocol_error',
  /** A bug in the host. */
  'internal',
] as const;

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];

export interface ToolError {
  readonly code: ToolErrorCode;
  /** Developer-facing, not localized; never shown as UI copy, never contains file contents or secrets. */
  readonly message: string;
  /** Machine-readable specifics (a field path, a limit, a reason). Values are strings or numbers. */
  readonly details?: Readonly<Record<string, string | number | boolean>>;
}

export function isToolErrorCode(value: unknown): value is ToolErrorCode {
  return typeof value === 'string' && (TOOL_ERROR_CODES as readonly string[]).includes(value);
}

/** A ToolError as an exception (thrown inside hosts, turned into a failed result at the boundary). */
export class ToolFailure extends Error {
  readonly error: ToolError;

  constructor(code: ToolErrorCode, message: string, details?: ToolError['details']) {
    super(`${code}: ${message}`);
    this.name = 'ToolFailure';
    this.error = details === undefined ? { code, message } : { code, message, details };
  }
}

export function toolError(code: ToolErrorCode, message: string, details?: ToolError['details']): ToolError {
  return details === undefined ? { code, message } : { code, message, details };
}
