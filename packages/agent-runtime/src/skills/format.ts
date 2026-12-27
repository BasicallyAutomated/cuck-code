/**
 * The Agent Skills format (A5.1, Claude Code parity): a skill is a folder whose `SKILL.md` starts with a YAML
 * front-matter block and continues with the instructions in Markdown.
 *
 *   ---
 *   name: release-notes
 *   description: Writes the release notes from the merged commits. Use when asked for a changelog or release notes.
 *   argument-hint: [version]
 *   allowed-tools: read_file grep
 *   disable-model-invocation: false
 *   user-invocable: true
 *   ---
 *   Read the commits since $ARGUMENTS and …
 *
 * Only the keys the format defines are read; anything else is kept out (and reported), never guessed at. The front
 * matter is the small YAML subset the format uses: `key: value` lines, quoted or plain scalars, booleans, and a list
 * written inline (`[a, b]`), as `- item` lines, or space separated (`allowed-tools: a b`).
 */

export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_SKILL_NAME = 64;
export const MAX_SKILL_DESCRIPTION = 1024;
export const MAX_SKILL_BODY = 64 * 1024;

export interface SkillDefinition {
  /** Lower-case letters, digits and single hyphens, at most 64: the `/name` a person types. */
  readonly name: string;
  /** What it does and WHEN to use it: the only thing the model reads before choosing to load it. */
  readonly description: string;
  /** The instructions (Markdown). `$ARGUMENTS`, `$1`…`$9` are replaced by what follows `/name`. */
  readonly body: string;
  /** Shown after `/name` in the menu (`[version]`); null when it takes nothing. */
  readonly argumentHint: string | null;
  /** The tools the skill expects (shown to the person; never widens what the session may do). */
  readonly allowedTools: readonly string[];
  /** True: only a person's `/name` runs it, the model is never offered it. */
  readonly disableModelInvocation: boolean;
  /** False: the model may load it, but it is not in the `/` menu. */
  readonly userInvocable: boolean;
}

export type SkillParse =
  | { readonly ok: true; readonly skill: SkillDefinition; readonly ignoredKeys: readonly string[] }
  | { readonly ok: false; readonly problems: readonly string[] };

const KNOWN = new Set([
  'name',
  'description',
  'argument-hint',
  'allowed-tools',
  'disable-model-invocation',
  'user-invocable',
  'license',
  'metadata',
  'compatibility',
]);

function unquote(raw: string): string {
  const value = raw.trim();
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
  )
    return value.slice(1, -1).replace(value.startsWith('"') ? /\\"/g : /''/g, value.startsWith('"') ? '"' : "'");
  return value;
}

function listOf(raw: string, items: readonly string[]): readonly string[] {
  if (items.length > 0) return items.map(unquote).filter((item) => item !== '');
  const value = raw.trim();
  if (value.startsWith('[') && value.endsWith(']'))
    return value
      .slice(1, -1)
      .split(',')
      .map(unquote)
      .filter((item) => item !== '');
  return value.split(/[\s,]+/).filter((item) => item !== '');
}

function booleanOf(raw: string | undefined, fallback: boolean): boolean | null {
  if (raw === undefined) return fallback;
  const value = unquote(raw).toLowerCase();
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

/** The front matter's top-level keys: each key's inline text and its `- item` lines. */
function readFrontMatter(lines: readonly string[]): Map<string, { readonly inline: string; readonly items: string[] }> {
  const keys = new Map<string, { readonly inline: string; readonly items: string[] }>();
  let current: { readonly inline: string; readonly items: string[] } | null = null;
  for (const line of lines) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const item = /^\s+-\s*(.*)$/.exec(line);
    if (item !== null && current !== null) {
      current.items.push(item[1] ?? '');
      continue;
    }
    const pair = /^([A-Za-z][A-Za-z0-9_-]*):\s?(.*)$/.exec(line);
    if (pair === null) {
      current = null;
      continue;
    }
    current = { inline: pair[2] ?? '', items: [] };
    keys.set(pair[1] ?? '', current);
  }
  return keys;
}

/** Checks a skill's fields (the same rules whether it came from a file or a form). */
export function skillProblems(skill: Pick<SkillDefinition, 'name' | 'description' | 'body'>): readonly string[] {
  const problems: string[] = [];
  if (!SKILL_NAME.test(skill.name) || skill.name.length > MAX_SKILL_NAME)
    problems.push('name: lower-case letters, digits and single hyphens, at most 64 characters');
  if (skill.description.trim() === '') problems.push('description: required (say what it does and when to use it)');
  if (skill.description.length > MAX_SKILL_DESCRIPTION) problems.push('description: at most 1024 characters');
  if (skill.body.trim() === '') problems.push('the instructions after the front matter are empty');
  if (new TextEncoder().encode(skill.body).length > MAX_SKILL_BODY) problems.push('the instructions are over 64 KiB');
  return problems;
}

/** Reads a `SKILL.md`. `folderName`, when known, must equal the skill's name (the format's rule). */
export function parseSkillMd(text: string, folderName: string | null = null): SkillParse {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines[0]?.trim() !== '---') return { ok: false, problems: ['SKILL.md must start with a --- front-matter block'] };
  const end = lines.findIndex((line, at) => at > 0 && line.trim() === '---');
  if (end < 0) return { ok: false, problems: ['the front-matter block is not closed with ---'] };
  const keys = readFrontMatter(lines.slice(1, end));
  const scalar = (key: string): string | undefined => {
    const entry = keys.get(key);
    return entry === undefined ? undefined : unquote(entry.inline);
  };
  const name = scalar('name') ?? '';
  const description = scalar('description') ?? '';
  const body = lines
    .slice(end + 1)
    .join('\n')
    .trim();
  const problems = [...skillProblems({ name, description, body })];
  if (folderName !== null && folderName !== name)
    problems.push(`name: ${name} does not match its folder ${folderName}`);
  const disable = booleanOf(keys.get('disable-model-invocation')?.inline, false);
  const invocable = booleanOf(keys.get('user-invocable')?.inline, true);
  if (disable === null) problems.push('disable-model-invocation: true or false');
  if (invocable === null) problems.push('user-invocable: true or false');
  if (disable === true && invocable === false) problems.push('a skill nobody may invoke (model and menu both off)');
  if (problems.length > 0 || disable === null || invocable === null) return { ok: false, problems };
  const tools = keys.get('allowed-tools');
  const hint = scalar('argument-hint');
  return {
    ok: true,
    skill: {
      name,
      description: description.trim(),
      body,
      argumentHint: hint === undefined || hint === '' ? null : hint,
      allowedTools: tools === undefined ? [] : listOf(tools.inline, tools.items),
      disableModelInvocation: disable,
      userInvocable: invocable,
    },
    ignoredKeys: [...keys.keys()].filter((key) => !KNOWN.has(key)),
  };
}

const quoted = (value: string): string => JSON.stringify(value);

/** A skill written back as a `SKILL.md` (what export and the project folder hold). */
export function formatSkillMd(skill: SkillDefinition): string {
  const lines = ['---', `name: ${skill.name}`, `description: ${quoted(skill.description)}`];
  if (skill.argumentHint !== null) lines.push(`argument-hint: ${quoted(skill.argumentHint)}`);
  if (skill.allowedTools.length > 0) lines.push(`allowed-tools: [${skill.allowedTools.join(', ')}]`);
  if (skill.disableModelInvocation) lines.push('disable-model-invocation: true');
  if (!skill.userInvocable) lines.push('user-invocable: false');
  lines.push('---', '', skill.body, '');
  return lines.join('\n');
}
