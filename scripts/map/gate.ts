/**
 * The hand-off coverage gate (part of `pnpm check:docs`): what must be documented, and how big the context docs may
 * be. Each finding names the file and what to do.
 *  - every feature has a card whose hand-written block (Purpose, Invariants, Gotchas) is written, not a TODO;
 *  - every registry in scripts/map/registries.ts exists (path, exports, files it touches) and has its "add a …"
 *    recipe (the heading too, for an anchor);
 *  - every capability switch has a JSDoc (its own, or its bullet in the group's);
 *  - every workspace package has a description; every package.json script a line in scripts/map/script-docs.ts;
 *  - every glossary term points at a file that exists;
 *  - every contract API has a backend entry in scripts/map/backend.ts, and its checklist headings exist;
 *  - every recipe ends with its tests section and a "Done when" line;
 *  - AGENTS.md is at most AGENTS_MAX_LINES lines, every docs/architecture/ file at most ARCHITECTURE_MAX_LINES.
 * The map's freshness is checked by `node scripts/docs-gen.ts --check` (the other half of `pnpm check:docs`).
 */
import { exportedNames } from '../check-docs.ts';
import { REPO_ROOT } from '../lib/paths.ts';
import { cardPath, cardProblems } from './card.ts';
import { collectMap, type MapModel } from './collect.ts';
import { headingAnchors, Repo } from './repo.ts';

/** A switch's JSDoc saying why it cannot have an off-state test (then the map gate does not ask for one). */
export const NO_OFF_STATE_TEST = /No off-state test: \S/u;

/** The value an off-state test pins a switch to: the other boolean, or another of its values. */
const flipped = (value: string): string => (value === 'true' ? 'false' : value === 'false' ? 'true' : 'another value');

export const AGENTS_FILE = 'AGENTS.md';
export const AGENTS_MAX_LINES = 200;
export const ARCHITECTURE_DIR = 'docs/architecture';
export const ARCHITECTURE_MAX_LINES = 300;
export const RECIPES_DIR = 'docs/recipes';

const lineCount = (text: string): number => text.replace(/\n$/, '').split('\n').length;

/** A recipe's ending: its last `## ` heading names its tests, and its last paragraph starts with "**Done when:**". */
export function recipeEndingProblems(file: string, text: string): string[] {
  const problems: string[] = [];
  const headings = [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1] ?? '');
  const last = headings.at(-1);
  if (last === undefined || !/\btests?\b/i.test(last)) {
    problems.push(
      `${file}: the last section must be the tests to add ("## Tests to add"), found "## ${last ?? '(none)'}"`,
    );
  }
  const paragraphs = text.trim().split(/\n\s*\n/);
  if (!(paragraphs.at(-1) ?? '').trimStart().startsWith('**Done when:**')) {
    problems.push(
      `${file}: the recipe must end with a paragraph starting "**Done when:**" (what proves it is finished)`,
    );
  }
  return problems;
}

/** A `docs/recipes/<file>.md#anchor` reference: the file exists, the heading too, and it is a complete recipe. */
function recipeRefProblems(repo: Repo, ref: string, where: string): string[] {
  const [file = '', anchor] = ref.split('#');
  if (!file.startsWith(`${RECIPES_DIR}/`) || !repo.exists(file)) return [`${where}: no recipe ${file}`];
  if (anchor !== undefined && !headingAnchors(repo.read(file)).has(anchor)) {
    return [`${where}: ${file} has no heading with the anchor #${anchor}`];
  }
  return [];
}

/**
 * Each switch has a JSDoc and an off-state test (or a JSDoc that says why it cannot have one). A switch whose tab is
 * not shipped (`shipped`, the enabled features) is not asked for one: its off-state tests went with the tab
 * (`pnpm feature:remove` keeps a group only while other code reads it). Its tab is its group's owner, or a
 * `@feature <id>` in its own doc (a bullet), for a tab's switch in a shared group.
 */
export function capabilityProblems(capabilities: MapModel['capabilities'], shipped?: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const group of capabilities) {
    const gone = (id: string | null | undefined): boolean => shipped !== undefined && id != null && !shipped.has(id);
    for (const item of group.switches) {
      if (item.doc === '') {
        problems.push(
          `config/capabilities.ts: ${group.key}.${item.key} has no JSDoc: say what it does and what turning it off removes (above the switch, or as a "- \`${item.key}\`:" bullet in the group's JSDoc)`,
        );
      }
      // Every switch has an off-state test: a unit test that pins it away from its default with `withSwitches`
      // (docs/recipes/add-a-capability.md). The rare switch that cannot have one says why in its JSDoc.
      const tabGone = gone(group.owner) || gone(/@feature\s+([\w-]+)/.exec(item.doc)?.[1]);
      if (!tabGone && item.offTests.length === 0 && !NO_OFF_STATE_TEST.test(item.doc)) {
        problems.push(
          `config/capabilities.ts: ${group.key}.${item.key} has no off-state test: add a unit test that pins it to ${flipped(item.value)} with \`withSwitches(importOriginal, { ${group.key}: { ${item.key}: … } })\` and proves what it removes is gone (docs/recipes/add-a-capability.md), or say "No off-state test: <why>" in its JSDoc`,
        );
      }
    }
  }
  return problems;
}

export function coverageFindings(repo: Repo, model: MapModel): string[] {
  const problems: string[] = [];

  // Feature cards.
  for (const feature of model.features) {
    const file = cardPath(feature.id);
    if (!repo.exists(file))
      problems.push(`${file} is missing: run \`pnpm docs:gen\`, then write its Purpose, Invariants and Gotchas`);
    else problems.push(...cardProblems(feature.id, repo.read(file)));
  }

  // Registries.
  const ids = new Set<string>();
  for (const entry of model.registries) {
    const where = `scripts/map/registries.ts (${entry.id})`;
    if (!/^[a-z][a-z0-9-]*$/.test(entry.id)) problems.push(`${where}: the id must be kebab-case`);
    if (ids.has(entry.id)) problems.push(`${where}: the id is used twice`);
    ids.add(entry.id);
    if (!repo.exists(entry.path)) problems.push(`${where}: no ${entry.path}`);
    else if (entry.exports.length > 0) {
      const exported = new Set(exportedNames(repo.read(entry.path)));
      for (const name of entry.exports)
        if (!exported.has(name)) problems.push(`${where}: ${entry.path} does not export ${name}`);
    }
    for (const file of entry.alsoTouches ?? []) if (!repo.exists(file)) problems.push(`${where}: no ${file}`);
    problems.push(...recipeRefProblems(repo, entry.recipe, where));
  }

  problems.push(...capabilityProblems(model.capabilities, new Set(model.features.map((feature) => feature.id))));

  // Packages and scripts.
  for (const pkg of model.packages) {
    if (pkg.description.trim() === '')
      problems.push(
        `${pkg.dir === '.' ? '' : `${pkg.dir}/`}package.json: add a "description" (docs/map/packages.md lists it)`,
      );
  }
  const scriptKeys = new Set(model.scripts.map((script) => script.key));
  for (const script of model.scripts) {
    if (script.doc === null)
      problems.push(
        `scripts/map/script-docs.ts: the script "${script.key}" has no line: add what it does and when to run it`,
      );
  }
  for (const key of Object.keys(model.scriptDocs)) {
    if (!scriptKeys.has(key))
      problems.push(
        `scripts/map/script-docs.ts: "${key}" is not a script of any package.json any more: delete its line`,
      );
  }

  // Glossary.
  for (const term of model.glossary) {
    if (!repo.exists(term.where)) problems.push(`scripts/map/glossary.ts (${term.term}): no ${term.where}`);
  }

  // Backend checklists.
  const apiNames = new Set(model.apis.map((api) => api.name));
  for (const api of model.apis) {
    if (api.backend === null) {
      problems.push(
        `scripts/map/backend.ts: ${api.name} has no entry: list its backend checklist sections, or mark it contractOnly or a gap`,
      );
    } else if ('checklists' in api.backend) {
      for (const ref of api.backend.checklists)
        problems.push(...recipeRefProblems(repo, ref, `scripts/map/backend.ts (${api.name})`));
    }
  }
  for (const ref of model.generalChecklists)
    problems.push(...recipeRefProblems(repo, ref, 'scripts/map/backend.ts (GENERAL_CHECKLISTS)'));
  for (const name of Object.keys(model.backend)) {
    if (!apiNames.has(name))
      problems.push(`scripts/map/backend.ts: ${name} is not in FEATURE_APIS any more: delete its entry`);
  }

  // Recipes.
  for (const file of repo.files(RECIPES_DIR).filter((rel) => rel.endsWith('.md') && !rel.endsWith('/README.md'))) {
    problems.push(...recipeEndingProblems(file, repo.read(file)));
  }

  // Context sizes.
  if (repo.exists(AGENTS_FILE)) {
    const lines = lineCount(repo.read(AGENTS_FILE));
    if (lines > AGENTS_MAX_LINES) {
      problems.push(
        `${AGENTS_FILE} has ${String(lines)} lines (at most ${String(AGENTS_MAX_LINES)}): move detail into docs/map/ or a recipe and link it`,
      );
    }
  }
  for (const file of repo.files(ARCHITECTURE_DIR).filter((rel) => rel.endsWith('.md'))) {
    const lines = lineCount(repo.read(file));
    if (lines > ARCHITECTURE_MAX_LINES) {
      problems.push(
        `${file} has ${String(lines)} lines (at most ${String(ARCHITECTURE_MAX_LINES)}): split it by system`,
      );
    }
  }
  return problems;
}

/** Every coverage finding for the tree at `root`. */
export async function mapFindings(root: string = REPO_ROOT): Promise<string[]> {
  return coverageFindings(new Repo(root), await collectMap(root));
}
