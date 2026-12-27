/**
 * Is a deploy reversible by retagging images? (DESIGN.md, the section on the app keeping running when the hub does not, part 2.)
 *
 *   Reversible:      new images only, or an additive schema change (a new table, column, index, enum value…).
 *   Not reversible:  a schema change that drops or alters, a post-push step that writes data, a named data migration.
 *
 * Anything this module cannot recognise is NOT reversible: the classifier fails closed, because a wrong "reversible"
 * means an unattended deploy whose rollback leaves the old images reading a changed database. Pure: no I/O.
 */

/** What a deploy changes besides its images, as the person's card states it. */
export interface DeployPlan {
  /** The schema change the deploy applies (for example `prisma migrate diff --script`), or empty for none. */
  readonly schemaSql?: string;
  /** Steps that run after the schema change; `writesData` is the card's own answer. */
  readonly postPush?: readonly { readonly name: string; readonly writesData: boolean }[];
  /** Named data migrations (each is not reversible by definition). */
  readonly dataMigrations?: readonly string[];
}

export type ChangeKind = 'additive' | 'destructive' | 'writes-data' | 'unknown';

export interface ClassifiedChange {
  readonly kind: ChangeKind;
  /** The statement or step, shortened for a card or a log line. */
  readonly what: string;
}

export interface Classification {
  readonly reversible: boolean;
  /** Every change that makes it not reversible (empty when reversible). */
  readonly reasons: readonly ClassifiedChange[];
  /** Every change found, reversible or not (the card shows them). */
  readonly changes: readonly ClassifiedChange[];
}

const SHORT = 160;
const shorten = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > SHORT ? `${flat.slice(0, SHORT - 1)}…` : flat;
};

/**
 * Splits SQL into statements on `;`, ignoring semicolons inside quotes, quoted identifiers, dollar-quoted bodies and
 * comments (which are dropped).
 */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let current = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i] ?? '';
    const next = sql[i + 1] ?? '';
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end + 1;
      current += ' ';
      continue;
    }
    if (c === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      current += ' ';
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      current += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '$') {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i));
      if (tag) {
        const end = sql.indexOf(tag[0], i + tag[0].length);
        const stop = end === -1 ? sql.length : end + tag[0].length;
        current += sql.slice(i, stop);
        i = stop;
        continue;
      }
    }
    if (c === ';') {
      if (current.trim() !== '') out.push(current.trim());
      current = '';
      i += 1;
      continue;
    }
    current += c;
    i += 1;
  }
  if (current.trim() !== '') out.push(current.trim());
  return out;
}

const IDENT = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`;
const QUALIFIED = String.raw`(${IDENT}(?:\.${IDENT})?)`;
const norm = (name: string): string => name.replace(/"/g, '').toLowerCase();

/** One statement's kind. `newTables` holds the tables this plan itself creates (a constraint on those is additive). */
function classifyStatement(statement: string, newTables: ReadonlySet<string>): ChangeKind {
  const s = statement.replace(/\s+/g, ' ').trim();
  const upper = s.toUpperCase();
  if (/^(BEGIN|COMMIT|SET (LOCAL )?[A-Z_]+ ?(=|TO))/.test(upper)) return 'additive';
  if (/^CREATE (UNLOGGED )?TABLE /.test(upper)) return 'additive';
  if (/^CREATE (UNIQUE )?INDEX /.test(upper)) return 'additive';
  if (/^CREATE (TYPE|SCHEMA|SEQUENCE|EXTENSION) /.test(upper)) return 'additive';
  if (upper.startsWith('COMMENT ON ')) return 'additive';
  if (/^ALTER TYPE \S+ ADD VALUE /.test(upper)) return 'additive';
  if (/^(DROP|TRUNCATE|DELETE|UPDATE|INSERT|MERGE|COPY) /.test(upper)) {
    return /^(DROP|TRUNCATE)/.test(upper) ? 'destructive' : 'writes-data';
  }
  const alter = new RegExp(String.raw`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?${QUALIFIED} (.*)$`, 'i').exec(s);
  if (alter) {
    const table = norm(alter[1] ?? '');
    const actions = (alter[2] ?? '').split(/,(?![^()]*\))/).map((a) => a.trim().toUpperCase());
    for (const action of actions) {
      if (
        /^ADD (COLUMN )?(IF NOT EXISTS )?/.test(action) &&
        !/^ADD (CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK)/.test(action)
      ) {
        // A new column with NOT NULL and no default rewrites or fails on existing rows: not additive.
        if (/\bNOT NULL\b/.test(action) && !/\bDEFAULT\b/.test(action)) return 'destructive';
        continue;
      }
      if (/^ADD (CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK)/.test(action)) {
        if (newTables.has(table)) continue;
        return 'destructive';
      }
      return 'destructive';
    }
    return 'additive';
  }
  if (upper.startsWith('ALTER ')) return 'destructive';
  return 'unknown';
}

export function classifyDeploy(plan: DeployPlan): Classification {
  const changes: ClassifiedChange[] = [];
  const statements = splitSql(plan.schemaSql ?? '');
  const newTables = new Set<string>();
  for (const statement of statements) {
    const created = new RegExp(String.raw`^CREATE (?:UNLOGGED )?TABLE (?:IF NOT EXISTS )?${QUALIFIED}`, 'i').exec(
      statement.replace(/\s+/g, ' '),
    );
    if (created) newTables.add(norm(created[1] ?? ''));
  }
  for (const statement of statements) {
    changes.push({ kind: classifyStatement(statement, newTables), what: shorten(statement) });
  }
  for (const step of plan.postPush ?? []) {
    changes.push({ kind: step.writesData ? 'writes-data' : 'additive', what: `post-push ${step.name}` });
  }
  for (const name of plan.dataMigrations ?? []) {
    changes.push({ kind: 'writes-data', what: `data migration ${name}` });
  }
  const reasons = changes.filter((change) => change.kind !== 'additive');
  return { reversible: reasons.length === 0, reasons, changes };
}
