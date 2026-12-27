/**
 * `pnpm where <thing>` — finds anything by name in the system map: a tab (feature id), a registry, a capability
 * switch or group, a package.json script, a glossary term. Fuzzy: a prefix, a part of the name or a near miss finds
 * it too. Prints the best match in full (its card, files and the recipe to follow) and the next ones in a line each.
 *
 * Usage: pnpm where mail | pnpm where "lab view" | pnpm where mail.signatures | pnpm where check:docs
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { cardPath, handWrittenSections, purposeLine } from './map/card.ts';
import { collectMap, type MapModel } from './map/collect.ts';
import { REPO_ROOT } from './lib/paths.ts';

export type WhereKind = 'tab' | 'registry' | 'term' | 'capability group' | 'capability' | 'script';

export interface WhereEntry {
  readonly kind: WhereKind;
  /** What it is called (the feature id, the registry id, `group.switch`, the script). */
  readonly key: string;
  /** Every name a query may match: the key, titles, aliases. */
  readonly names: readonly string[];
  /** One line for the "also" list. */
  readonly summary: string;
  /** The full answer. */
  readonly details: readonly string[];
}

/** Earlier kinds win a tie: a tab named `mail` before the `mail` capability group. */
const KIND_ORDER: readonly WhereKind[] = ['tab', 'registry', 'term', 'capability group', 'capability', 'script'];

const normalize = (text: string): string =>
  text
    .toLowerCase()
    .replace(/^pnpm\s+/, '')
    .replace(/[\s_-]+/g, ' ')
    .trim();

/** Edit distance, capped (anything above `max` answers max + 1). */
export function distance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return Math.min(previous[b.length] ?? max + 1, max + 1);
}

/** How well `query` matches `name`: 100 exact, then prefix, word prefix, part, near miss, letters in order; 0 none. */
export function score(query: string, name: string): number {
  const q = normalize(query);
  const n = normalize(name);
  if (q === '' || n === '') return 0;
  if (n === q) return 100;
  if (n.startsWith(q)) return 80 - Math.min(20, n.length - q.length);
  if (n.split(/[\s.:/]+/).some((word) => word.startsWith(q))) return 60;
  if (n.includes(q)) return 50;
  if (q.split(' ').length > 1 && q.split(' ').every((word) => n.includes(word))) return 45;
  const near = distance(q, n, 2);
  if (q.length >= 4 && near <= 2) return 40 - near * 5;
  let at = 0;
  for (const char of n) if (char === q[at]) at += 1;
  return at === q.length && q.length >= 3 ? 10 : 0;
}

export interface WhereMatch {
  readonly entry: WhereEntry;
  readonly score: number;
}

/** The matches for `query`, best first (ties: tabs, registries, terms, groups, switches, scripts). */
export function search(index: readonly WhereEntry[], query: string, limit = 8): WhereMatch[] {
  return index
    .map((entry) => ({ entry, score: Math.max(0, ...entry.names.map((name) => score(query, name))) }))
    .filter((match) => match.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        KIND_ORDER.indexOf(a.entry.kind) - KIND_ORDER.indexOf(b.entry.kind) ||
        a.entry.key.localeCompare(b.entry.key),
    )
    .slice(0, limit);
}

const truncate = (text: string, max = 280): string =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

/** The searchable index of the map: one entry per tab, registry, term, capability group and switch, and script. */
export function buildIndex(model: MapModel, cards: ReadonlyMap<string, string>): WhereEntry[] {
  const entries: WhereEntry[] = [];
  for (const feature of model.features) {
    const card = cards.get(feature.id) ?? '';
    const invariants = handWrittenSections(card).get('Invariants') ?? '';
    const recipes = feature.recipes.length === 0 ? ['docs/recipes/add-a-tab.md (the general ones)'] : feature.recipes;
    entries.push({
      kind: 'tab',
      key: feature.id,
      names: [feature.id, feature.title, ...feature.routes.map((route) => route.path.slice(1).split('/')[0] ?? '')],
      summary: `${feature.title}: ${cardPath(feature.id)}`,
      details: [
        `Card:     ${cardPath(feature.id)}${feature.ships ? '' : ' (not shipped: not in config/features.ts)'}`,
        `Purpose:  ${truncate(purposeLine(card))}`,
        `Routes:   ${feature.routes.map((route) => route.path).join(', ')}`,
        ...feature.files.map((layer) => `${`${layer.layer}:`.padEnd(16)}${layer.paths.join(', ')}`),
        `Groups:   ${feature.capabilities.map((group) => `${group.key} (${String(group.switches.length)} switches)`).join(', ') || 'none'}`,
        `Recipes:  ${recipes.join(', ')}`,
        ...(invariants === ''
          ? []
          : [`Rules:    see "Invariants" in the card (${String(invariants.split('\n- ').length)} items)`]),
      ],
    });
  }
  for (const entry of model.registries) {
    entries.push({
      kind: 'registry',
      key: entry.id,
      names: [
        entry.id,
        entry.name,
        ...entry.exports,
        entry.recipe.replace(/^docs\/recipes\//, '').replace(/\.md.*$/, ''),
      ],
      summary: `${entry.name}: ${entry.path}`,
      details: [
        `Name:     ${entry.name}`,
        `Where:    ${entry.path}${entry.exports.length === 0 ? '' : ` (${entry.exports.join(', ')})`}`,
        ...(entry.alsoTouches === undefined ? [] : [`Touches:  ${entry.alsoTouches.join(', ')}`]),
        `Entry:    ${entry.type.replace(/`/g, '')}`,
        `Who adds: ${entry.contributors.replace(/`/g, '')}`,
        `Recipe:   ${entry.recipe}`,
        'Example:',
        ...entry.example.split('\n').map((line) => `  ${line}`),
        `Index:    docs/map/registries.md#${entry.id}`,
      ],
    });
  }
  for (const term of model.glossary) {
    entries.push({
      kind: 'term',
      key: term.term,
      names: [term.term, ...(term.aliases ?? [])],
      summary: truncate(term.definition.replace(/`/g, ''), 100),
      details: [
        `Means:    ${term.definition.replace(/`/g, '')}`,
        `Open:     ${term.where}`,
        'Index:    docs/map/glossary.md',
      ],
    });
  }
  for (const group of model.capabilities) {
    entries.push({
      kind: 'capability group',
      key: group.key,
      names: [group.key, `CAPABILITIES.${group.key}`],
      summary: `${String(group.switches.length)} switches in config/capabilities.ts`,
      details: [
        `Owner:    ${group.owner === null ? 'core' : `${group.owner} (${cardPath(group.owner)})`}`,
        ...group.switches.map((item) => `  ${`${item.group}.${item.key}`.padEnd(32)} ${item.value}`),
        'Index:    docs/map/capabilities.md · add one: docs/recipes/add-a-capability.md',
      ],
    });
    for (const item of group.switches) {
      entries.push({
        kind: 'capability',
        key: `${item.group}.${item.key}`,
        names: [`${item.group}.${item.key}`, `CAPABILITIES.${item.group}.${item.key}`],
        summary: `default ${item.value}`,
        details: [
          `Default:  ${item.value} (config/capabilities.ts)`,
          `Does:     ${truncate(item.doc.replace(/`/g, ''), 400)}`,
          `Off-state tests: ${item.offTests.join(', ') || 'none found (pnpm check:capabilities still flips it)'}`,
          ...(group.owner === null ? [] : [`Owner:    ${cardPath(group.owner)}`]),
        ],
      });
    }
  }
  for (const script of model.scripts) {
    const [dir, name] = script.key.includes('#') ? script.key.split('#') : [null, script.key];
    const call = dir === null ? `pnpm ${name}` : `pnpm --dir ${dir} ${name}`;
    entries.push({
      kind: 'script',
      key: script.key,
      names: [script.key, name],
      summary: script.doc?.doc ?? '',
      details: [
        `Run:      ${call}${script.doc?.heavy === true ? '   (heavy: one at a time)' : ''}`,
        `Does:     ${script.doc?.doc ?? '(undocumented)'}`,
        `Command:  ${script.command}`,
        'Index:    docs/map/scripts.md',
      ],
    });
  }
  return entries;
}

/** The printed answer for a query. */
export function answer(index: readonly WhereEntry[], query: string): string[] {
  const matches = search(index, query);
  const best = matches[0];
  if (best === undefined) {
    return [
      `Nothing matches "${query}". Try a tab id (mail), a registry (lab views), a switch (mail.rules), a script (check:docs) or a term (fragment). Everything: docs/map/README.md`,
    ];
  }
  // Every match as good as the best one is shown in full (a tab and its capability group share a name).
  const full = matches.filter((match) => match.score === best.score).slice(0, 3);
  const lines: string[] = [];
  for (const match of full) {
    if (lines.length > 0) lines.push('');
    lines.push(`${match.entry.kind} ${match.entry.key}`, ...match.entry.details.map((line) => `  ${line}`));
  }
  const rest = matches.filter((match) => !full.includes(match)).slice(0, 5);
  if (rest.length > 0) {
    lines.push('', 'Also:');
    for (const match of rest) lines.push(`  ${match.entry.kind} ${match.entry.key}: ${match.entry.summary}`);
  }
  return lines;
}

async function main(argv: readonly string[]): Promise<void> {
  const query = argv.join(' ').trim();
  if (query === '') {
    console.error('Usage: pnpm where <thing>   (a tab, registry, capability switch, script or term)');
    process.exit(1);
  }
  const model = await collectMap(REPO_ROOT);
  const cards = new Map(
    model.features.map((feature) => {
      const file = path.join(REPO_ROOT, cardPath(feature.id));
      return [feature.id, existsSync(file) ? readFileSync(file, 'utf8') : ''] as const;
    }),
  );
  console.log(answer(buildIndex(model, cards), query).join('\n'));
}

if (import.meta.main) await main(process.argv.slice(2));
