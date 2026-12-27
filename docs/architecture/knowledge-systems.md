# Systems and symbols

A project's **systems** are its named parts, the ones people talk about: `launchsite`, `buildbooks`, `cutcor`,
`compcor`, `plugin:tabletop`. A file, a chunk or a symbol may belong to several, so a search, a symbol lookup or a
"who touches this" question can be narrowed to one system instead of the whole project. **Symbols** are the
definitions of the project's code (functions, classes, methods, types, routes, tables, tests) and the edges between
them (imports, calls, references, extends, implements, tests). Both live in the project index
([knowledge-index.md](knowledge-index.md)); the contract is `src/api/contract/knowledge-index.ts`.

Code: `server/features/knowledge-bases/symbols` (reading code), `…/systems` (detection, tagging, the catalogue, the
graph queries), `…/tools` (the agent tools), `…/systems-hook.ts` (what the index calls), and
`server/features/knowledge-systems` (the catalogue's endpoints). UI: the Code tab's Knowledge
panel, tabs Index and Systems (`src/features/code/views/knowledge`).

## Symbols

The code analyzer (`symbols/analyzer.ts`) is the first entry of the index's analyzer registry
(`index/analyzers.ts`). It reads a file with **tree-sitter** through `@vscode/tree-sitter-wasm` (MIT): the
web-tree-sitter runtime and prebuilt grammars as WASM, so the engine bundle stays free of native addons and the
desktop sidecar and the served container load the same files from the server's `node_modules`.

| Language                                    | Reader                                                                |
| ------------------------------------------- | --------------------------------------------------------------------- |
| TypeScript, TSX, JavaScript                 | tree-sitter (`component` for a PascalCase function in TSX)            |
| Python, Rust, Go, Java, C#, Bash, Ruby, PHP | tree-sitter                                                           |
| C and C++ (C on the C++ grammar)            | tree-sitter; a header's prototypes count as definitions               |
| CSS                                         | tree-sitter (chunks and `@import` only)                               |
| SQL, Prisma                                 | the regex fallback (`table`, `enum`, `function`)                      |
| any file the parser declines                | the regex fallback: over `MAX_PARSE_BYTES` (2 MB) or `PARSE_MS` (1 s) |

Per-language node tables live in `symbols/specs.ts` (code, not `tags.scm` files). Each symbol records its name, its
qualified name (the scope chain: `CostTrackingService.stampCosts`), its kind, signature (≤ 300 characters), doc
comment or docstring (≤ 600), exact lines and whether it is exported. Fastify `routes.add('<name>')`,
`router.<verb>('/path')`, Python `@router.<verb>("/path")`, `it(` / `test(` and `def test_` become `route` and
`test` symbols.

**Chunks** are cut at declarations (cAST, `symbols/cast.ts`): each top-level declaration is a candidate, small
neighbours merge up to ~1,500 non-whitespace characters, an oversize declaration splits by its own members (a class
by its methods, headed `Class`), and only a node with no members left splits at line ends. Every line is in exactly
one chunk.

**Edges** are written raw by the analyzer, because the file an import names may not be indexed yet: an import is
`file → external spec:<specifier>` (`spec:<vector>` for a system header, `spec:mod:x` for Rust's `mod x;`), a call
or reference `file|symbol → external ref:<receiver>.<name>`, both at **confidence 0**. Readers never read a
confidence-0 edge. The tag job resolves them once the whole base is known (`symbols/resolve.ts`):

- imports by each language's rules: relative paths (`.js` naming a `.ts`), tsconfig `paths`, workspace package names
  to their entry, Python package paths from the nearest source root, Rust `crate::` / `self::` / `super::` / `mod`,
  `#include` beside the file then by a unique path suffix, Go module paths, Java packages. What stays outside is an
  `external` target (`npm:react`, `py:numpy`, `crate:serde`, `c:vector`);
- a test file's imports are also `tests` edges;
- calls by the cascade **import-map → same-file → same-module → unique-name → suffix → fuzzy** (confidence 0.95,
  0.9, 0.8, 0.7, 0.5, 0.3): the first step with exactly one candidate wins; a call with none is not linked.

## Detecting systems

`systems/detect.ts` is deterministic, from the tracked paths, a few small files (CLAUDE.md, AGENTS.md, README,
package.json, plugin manifests) and the project's Areas:

1. every confirmed or suggested Area (an ignored one stays ignored);
2. a folder under a module holder (`modules/`, `features/`, `(apps)/`, `services/`, `internal/`, `crates/`; and at the
   top only, `plugins/`, `packages/`, `apps/`, `cmd/`) holding ≥ 3 code files, and a top-level folder holding ≥ 10;
3. every CLAUDE.md / AGENTS.md below the root names its folder (`<x>/src/CLAUDE.md` names `<x>`): its heading gives
   the name, its first paragraph the description; a nested generic folder (`cutcor/native`) becomes `cutcor-native`;
   the root doc's `**Products:**` list names the products (`CutCor (video editing), …`) and the top folders they are;
4. package.json `name` (scope dropped) and plugin manifest ids become other names of their folder's system;
5. a file-name shape repeated with ≥ 3 systems' names in one folder (`sampleshop/api/{name}_routes.py`) becomes a
   `touches` name-pattern rule of each (a bare `{name}.<ext>` shape only when it is half the folder);
6. **one system, several roots**: names that normalize alike are joined (`launch-site` ≡ `launchsite`,
   `the-depo` ≡ `thedepo`, `executiveDirection` ≡ `executive-direction`), and a heading's `(Product)` joins its folder
   into a product the root doc lists (`Compositor Engine (CompCor)` puts `compositor/` in `compcor`);
7. a folder holding several systems is their **layer** and parent (`apps/server`, `frontend`), and `packages/`,
   `plugins/`, `crates/` become layers when they hold several.

Measured on the real trees (from git objects, never the working tree): AutoHUB 6b16932b4, 183 systems in 0.7 s;
Sampleshop 9cf8c6b4d, 30 systems in 0.2 s, every product with its roots.

**The catalogue never undoes a person** (the Areas rule): an existing system keeps its status, name, kind, parent
and other names; its detected rules follow the tree only while none of its rules is a person's; a key a person merged
away (now an alias) is that system, never a new one. Only `confirmed` and `suggested` systems tag; `ignored` never.

Detection runs by itself **once**, when the base's first index pass is complete (nothing pending, the run idle and
finished) and the base holds no system but a person's: a half-written index would show only the first step's
modules. After that a system a person deleted stays deleted; **Detect again** (the Systems tab) runs it on request
and may bring it back as suggested, and Ignore keeps it away for good. A detected key that reads like an existing one
to the word index (`plugin:x` / `plugin-x`: both `sys_plugin_x`) joins that system, and a person cannot save one.

## Tagging

`systems/tag.ts` (pure) computes every automatic assignment; `systems/jobs.ts` writes only the rows that changed.
Each assignment has a role (`home` once, `touches` any number), a source and a confidence:

| Layer      | Writes                                                                                                                                                                                                         | Confidence                          |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| path rules | home: the most specific matching home rule (a person's wins a tie); touches as written; import-spec                                                                                                            | 1.0 person, 0.95 found              |
| imports    | F imports G across systems: F touches home(G), G touches home(F)                                                                                                                                               | 0.5 + 0.1 × min(n, 5)               |
| references | a resolved call between symbols of different systems tags both symbols and both files; a call resolved by name only (unique name, suffix, fuzzy) stays under the scope cut                                     | 0.4 + 0.1 × min(n, 5); 0.45 guessed |
| docs       | a doc naming a system twice (a distinctive word, its name, a root path) touches it; its ancestors do not                                                                                                       | 0.6                                 |
| doc claims | a system's own doc (its home is S) names a file by a unique path or suffix, or a distinctive exported symbol (camel or snake case, ≥ 8 characters) one file defines: that file touches S (`systems/claims.ts`) | 0.6                                 |
| co-change  | a file changed with S's files in ≥ 3 of the last 2,000 commits (≤ 30 files each)                                                                                                                               | 0.3 + ratio × 0.4                   |
| person     | added (1.0) or removed: a removal is a **tombstone** (0) no layer overrides, on the file's symbols too                                                                                                         | —                                   |

Doc claims exist for services a module reaches without an import. AutoHUB wires them through a DI container, so
the import graph never ties `core/services/file-access/place.ts` to `files`, but the module's CLAUDE.md names it.
The root doc and any doc with no home claim nothing, and an ambiguous name (`index.ts`, a symbol two files define)
claims nothing either.

A touch toward the file's own home or one of its ancestors is not written (launchsite already lies in `server`). A
file touching more than 12 systems (`MAX_SCOPED_TOUCHES`: a date helper every module imports) is in the scope of its
12 strongest; the others stay listed for `what_touches` at 0.45, under the cut, so narrowing to one system still
narrows. An LLM for files nothing placed (the design's layer 6) is not built: such files are counted as untagged in
the status.

**The tag job** (`knowledge-bases.tag-systems`, `systems/jobs.ts › runTagSystems`, queued only through
`systems-hook.ts › enqueueTagSystems`): the index asks after every step that changed rows, a catalogue edit asks for
a full run (every FTS row rewritten). An incremental request waits until the index pass is complete (a retry every
30 s, two alternating dedupe keys so a retry can queue the next), each index version is tagged once, one base runs
at a time (a request during a run makes it go once more) and one run holds the whole process at a time (a run over
AutoHUB holds about 2 GB). The whole base is recomputed from its rows; only the rows that differ are written, and
the inserts are idempotent.

A **scope is a subtree**: `server` holds `launchsite`. `scopedFileIds` answers `any` as the union of the named
systems' subtrees and `all` as the files in each. It and the word index mean the **same files**: file-level
assignments only (a symbol's cross-system references are lifted to its file, and a person's removal blocks the
lift), at confidence ≥ 0.5 (`SCOPE_MIN_CONFIDENCE`), subtrees walked through an ignored system (its files stay in
its ancestors' scopes; it scopes nothing itself). The FTS `systems` column of every chunk carries `sys_<key>` for its
file's systems and their ancestors (after lane A's base token), rewritten when they change, with every other column
from the index writer's one builder (`index/write.ts › ftsColumnsOf`, from the chunk's stored `symbol_names`); a catalogue change rewrites every row.

## The agent tools

All in the `knowledge-bases` tool folder, which `sessions/engine-run-tools.ts` lends to Claude Code runs as it is:

| Tool                     | Answers                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `search_knowledge_bases` | passages headed `path:lines · symbol · systems`, narrowed by `systems`, `match`, `kinds`, `paths`                                                            |
| `list_systems`           | the systems with roots, other names, parent, counts and five entry points (most referenced)                                                                  |
| `find_definition`        | definitions by exact name, then prefix, then trigram-fuzzy; by kind and system, inside the query                                                             |
| `symbol_neighbors`       | what a symbol calls / references / extends / implements and what points at it; containment; depth 1–2; a name several symbols share asks which (`path#name`) |
| `what_touches`           | a system's importers and callers by their home system; a file's or symbol's systems with evidence                                                            |
| `system_overview`        | roots, its CLAUDE.md, key signatures by personalized PageRank within a budget, who reaches in/out                                                            |

They read through `server/features/knowledge-bases/tools/access.ts`: the person must be in an organisation and see the project; no index is a
**gap in words** (with the pending count), never an empty list; a session focused on an area defaults to that area's
system (`scope: 'project'` lifts it). Every answer's text sits in one untrusted envelope, a name that matches
nothing says what it matched, and every hit is a pointer the agent verifies by reading the file.

## Switches

`CAPABILITIES.knowledge.systems` off: the five system-aware tools are not offered, the Systems tab is absent
(`codeIndex` off removes the Index tab too: `src/features/code/views/knowledge/index-tabs.ts`), no tag request is
queued, the tag job does nothing and the systems endpoints answer `unavailable`. Off-state tests: `tests/unit/knowledge-index/systems-off.test.ts`,
`code-index-off.test.ts` and `server/features/knowledge-bases/tools/tools-off.test.ts`.

## Removing it

Delete `server/features/knowledge-systems` and its line in `server/features/index.ts` (no catalogue edits), the
systems' bodies in `systems-hook.ts` (back to lane A's stubs: no tagging, every search unscoped), `server/features/knowledge-bases/tools/systems.ts`
and `server/features/knowledge-bases/tools/symbols.ts` with their lines in `tool.ts`, and the Systems tab. Symbols go with `symbols/` and the
`code` entry of `index/analyzers.ts` (the `lines` analyzer then cuts code).
