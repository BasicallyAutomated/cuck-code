/**
 * A system's own docs claim what they name (tagging layer 4b; ledger A5.40's "remains (systems)", A5.65). A module's
 * CLAUDE.md names the shared files it is made of (`core/services/file-access/place.ts`, `HomeScreenLayoutService`)
 * even when no import ties them to the module: AutoHUB reaches its services through a DI container, so the import
 * graph never sees `core/services/*` belong to `files` or `home-screen`. Without the claim, scoping a search to the
 * module loses exactly those files.
 *
 * Pure (./jobs.ts loads the inputs). A doc claims for ITS home system only (a doc with no home claims nothing, so the
 * root CLAUDE.md, which names everything, claims nothing):
 *
 *   - a path it names (`a/b/c.ts`, `b/c.ts`, `c.ts`) that resolves to exactly ONE indexed file, as the whole path or a
 *     suffix at a folder boundary (`index.ts`, named in hundreds of places, matches many files and claims nothing);
 *   - a symbol it names that is distinctive (`isDistinctiveName`: camel- or snake-cased, at least eight characters;
 *     exported) and defined in exactly one file: that file.
 *
 * A claim toward the file's own home or one of its ancestors says nothing and is not made (the caller's
 * `meaningful`), so a doc never "claims" its own module's files.
 */

export interface ClaimFile {
  readonly id: string;
  readonly path: string;
}

export interface DocClaim {
  readonly fileId: string;
  readonly systemId: string;
  readonly evidence: string;
}

/** A path-like word: segments of word characters, dots, dashes and `@()[]`, ending in an extension. */
const PATH_WORD = /(?<![\w@./-])(?:[\w@()[\]-]+\/)*[\w@()[\]-]+\.[A-Za-z][A-Za-z0-9]{0,7}(?![\w/-])/g;
/** An identifier-shaped word long enough to be distinctive (the definitions map decides). */
const IDENT_WORD = /(?<![\w$])[A-Za-z_$][\w$]{7,}(?![\w$])/g;

/** Every file a path names: the whole path, or a suffix at a folder boundary. */
function pathIndex(files: readonly ClaimFile[]): (named: string) => readonly ClaimFile[] {
  const byBase = new Map<string, ClaimFile[]>();
  for (const file of files) {
    const base = file.path.slice(file.path.lastIndexOf('/') + 1);
    const list = byBase.get(base) ?? [];
    list.push(file);
    byBase.set(base, list);
  }
  return (named) => {
    const base = named.slice(named.lastIndexOf('/') + 1);
    const candidates = byBase.get(base) ?? [];
    return named.includes('/')
      ? candidates.filter((file) => file.path === named || file.path.endsWith(`/${named}`))
      : candidates;
  };
}

export function docClaims(input: {
  readonly files: readonly ClaimFile[];
  readonly docText: ReadonlyMap<string, string>;
  /** Distinctive symbol names, each with the one file that defines it. */
  readonly definitions: ReadonlyMap<string, string>;
  readonly home: ReadonlyMap<string, string>;
  /** Whether a touch from `home` toward `system` says anything (not its home, not an ancestor of it). */
  readonly meaningful: (home: string | null, system: string) => boolean;
}): DocClaim[] {
  const resolve = pathIndex(input.files);
  const pathOf = new Map(input.files.map((file) => [file.id, file.path]));
  const out = new Map<string, DocClaim>();
  const claim = (docId: string, system: string, fileId: string, evidence: string) => {
    if (fileId === docId || !input.meaningful(input.home.get(fileId) ?? null, system)) return;
    const key = `${fileId}|${system}`;
    if (!out.has(key)) out.set(key, { fileId, systemId: system, evidence });
  };
  for (const [docId, text] of input.docText) {
    const system = input.home.get(docId);
    if (system === undefined) continue;
    const docPath = pathOf.get(docId) ?? 'a doc';
    for (const match of text.matchAll(PATH_WORD)) {
      const named = match[0].replace(/^\.?\//, '');
      const files = resolve(named);
      const only = files.length === 1 ? files[0] : undefined;
      if (only !== undefined) claim(docId, system, only.id, `named in ${docPath}`);
    }
    for (const match of text.matchAll(IDENT_WORD)) {
      const fileId = input.definitions.get(match[0]);
      if (fileId !== undefined && isDistinctiveName(match[0]))
        claim(docId, system, fileId, `defines ${match[0]}, named in ${docPath}`);
    }
  }
  return [...out.values()];
}

/**
 * A symbol name a doc can name without meaning a word: at least eight characters, camel- or Pascal-cased
 * (`HomeScreenLayoutService`) or snake-cased (`stamp_costs_for_day`); `Settings` or `register` are words.
 */
export function isDistinctiveName(name: string): boolean {
  return name.length >= 8 && /[a-z][A-Z]|[a-z0-9]_[a-z]/.test(name);
}
