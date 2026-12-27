/**
 * Opaque tokens a module hands out (an MCP connection's, a share's) and the email form two addresses compare in.
 * A token is a random string the server keeps only the SHA-256 of, so a database leak leaks no usable token. Moved
 * here from the archived auth module (L.11).
 */
import { createHash, randomBytes } from 'node:crypto';

export const newToken = (): string => randomBytes(32).toString('base64url');

export const tokenHash = (token: string): string => createHash('sha256').update(token).digest('base64url');

/** The form two email addresses are compared in. */
export const normalizeEmail = (email: string): string => email.trim().toLowerCase();
