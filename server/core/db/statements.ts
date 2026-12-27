/**
 * What a migration runs, without what it says about itself: its SQL with the comments gone and each run of white space
 * as one space; quoted text is untouched. Two files with the same statements make the same schema, whatever their
 * comments say (./published-checksums.ts).
 */
import { createHash } from 'node:crypto';

const QUOTED_OR_GAP = /'(?:[^']|'')*'|"(?:[^"]|"")*"|(?:\s+|--[^\n]*|\/\*[\s\S]*?\*\/)+/g;

export function statementsOf(sql: string): string {
  return sql.replace(QUOTED_OR_GAP, (found) => (/^['"]/.test(found) ? found : ' ')).trim();
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The checksum a database records for a migration: of its whole file, comments included. */
export const fileChecksum = (sql: string): string => sha256(sql);

/** The checksum of a migration's statements alone. */
export const statementsChecksum = (sql: string): string => sha256(statementsOf(sql));
