/**
 * Pure helpers for the Knowledge panel's Index and Systems tabs: a system's rules as the editor's lines and back, a
 * hit's place in words, and the roots a system's rules give.
 *
 * Rule lines (the editor's one text box):
 *   apps/server/**                 home (a path glob)
 *   touches sampleshop/api/x.py      touches (a path glob)
 *   not apps/server/legacy/**      excluded
 *   import @autohub/shared*        a file importing it touches the system
 *   a line holding `{name}`        a name pattern, filled with the system's key and its other names
 */
import type { KnowledgeIndexHit, KnowledgeSystem, KnowledgeSystemRuleInput } from '../../../../api/contract/index.ts';

/** The rule syntax's keywords (machine words the server's rule kinds map to, the same in every language). */
export const RULE_KEYWORDS = { exclude: 'not', importSpec: 'import', touches: 'touches' } as const;

/** The editor's lines for a system's rules. */
export function rulesToText(
  rules: readonly Pick<KnowledgeSystem['rules'][number], 'kind' | 'pattern' | 'role'>[],
): string {
  return rules
    .map((rule) => {
      if (rule.kind === 'path-exclude') return `${RULE_KEYWORDS.exclude} ${rule.pattern}`;
      if (rule.kind === 'import-spec') return `${RULE_KEYWORDS.importSpec} ${rule.pattern}`;
      return rule.role === 'touches' ? `${RULE_KEYWORDS.touches} ${rule.pattern}` : rule.pattern;
    })
    .join('\n');
}

/** The rules the editor's lines say (blank lines ignored, each pattern trimmed). */
export function textToRules(text: string): KnowledgeSystemRuleInput[] {
  const out: KnowledgeSystemRuleInput[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    const [first = '', ...rest] = line.split(/\s+/);
    const tail = rest.join(' ');
    if (first === RULE_KEYWORDS.exclude && tail !== '') out.push({ kind: 'path-exclude', pattern: tail, role: 'home' });
    else if (first === RULE_KEYWORDS.importSpec && tail !== '')
      out.push({ kind: 'import-spec', pattern: tail, role: 'touches' });
    else if (first === RULE_KEYWORDS.touches && tail !== '')
      out.push({ kind: tail.includes('{name}') ? 'name-pattern' : 'path-glob', pattern: tail, role: 'touches' });
    else out.push({ kind: line.includes('{name}') ? 'name-pattern' : 'path-glob', pattern: line, role: 'home' });
  }
  return out;
}

/** The folders a system's home path rules name (`apps/server/**` → `apps/server`). */
export function rootsOf(system: Pick<KnowledgeSystem, 'rules'>): string[] {
  return system.rules
    .filter((rule) => rule.kind === 'path-glob' && rule.role === 'home')
    .map((rule) => rule.pattern.replace(/\/\*\*$/, ''));
}

/** A hit's title: its path (or document) and lines. */
export function hitTitle(hit: Pick<KnowledgeIndexHit, 'path' | 'document' | 'startLine' | 'endLine'>): string {
  const where = hit.path ?? hit.document ?? '';
  if (hit.startLine === null) return where;
  const end = hit.endLine === null || hit.endLine === hit.startLine ? '' : `-${String(hit.endLine)}`;
  return `${where}:${String(hit.startLine)}${end}`;
}

/** A system key as a person types it: lower case, separators as `-`, `[a-z0-9:.-]`. */
export function systemKeyOf(value: string): string {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[\s_/]+/g, '-')
    .replace(/[^a-z0-9:.-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}
