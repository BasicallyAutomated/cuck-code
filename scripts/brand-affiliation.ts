/**
 * The affiliation rule of `pnpm brand:check` (A1.14; build-plan A0.7 (d)): nothing in the brand pack (brand/**) or the
 * copy (src/copy/**, src/copy is what people read) may suggest the app is made, endorsed or certified by Anthropic or
 * is Claude Code: no Claude Code logo or mascot, no ASCII art of it, no "official" / "powered by" / "from Anthropic"
 * wording. Plain text that says what the product RUNS ("runs Claude Code", "uses Claude models") stays allowed: it
 * names a dependency, it claims no relationship.
 *
 * Usage: node scripts/brand-affiliation.ts [--root <dir>]
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/paths.ts';

export interface AffiliationFinding {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly match: string;
}

const NAME = String.raw`(?:claude(?:[ -]code)?|anthropic)`;
const CLAIM = String.raw`(?:official(?:ly)?|endorsed|certified|authori[sz]ed|licen[sc]ed|partner(?:ed|ship)?|affiliated|sponsored|approved)`;

interface Rule {
  readonly rule: string;
  readonly pattern: RegExp;
}

const RULES: readonly Rule[] = [
  { rule: 'claims an official status', pattern: new RegExp(`\\b${CLAIM}\\b[^.\\n]{0,40}\\b${NAME}\\b`, 'i') },
  { rule: 'claims an official status', pattern: new RegExp(`\\b${NAME}\\b[^.\\n]{0,40}\\b${CLAIM}\\b`, 'i') },
  {
    rule: 'says it is made by or from Anthropic or Claude Code',
    pattern: new RegExp(
      `\\b(?:powered|made|built|created|developed|brought to you|from|by)\\b[ ]+(?:by[ ]+)?${NAME}\\b`,
      'i',
    ),
  },
  { rule: "Anthropic's own product name", pattern: /\banthropic['’]s[ ]+claude/i },
  {
    rule: 'refers to a Claude or Anthropic logo, mascot or wordmark',
    pattern: new RegExp(`\\b${NAME}\\b[ ]+(?:logo|mascot|icon|wordmark|brand)`, 'i'),
  },
  // The Claude Code mascot is drawn with block characters; a run of them in the brand pack or the copy is its art.
  { rule: 'ASCII art made of block characters (the Claude Code mascot is drawn so)', pattern: /[▀-▟]{4,}/ },
  { rule: 'the Claude Code mascot’s name', pattern: /\bclawd\b/i },
];

/** Every affiliation claim in one text (a line each). */
export function findAffiliationClaims(
  text: string,
): { readonly line: number; readonly rule: string; readonly match: string }[] {
  const out: { line: number; rule: string; match: string }[] = [];
  text.split('\n').forEach((content, index) => {
    for (const { rule, pattern } of RULES) {
      const found = pattern.exec(content);
      if (found) out.push({ line: index + 1, rule, match: found[0] });
    }
  });
  return out;
}

/** The files the rule covers: the brand pack and the copy that people read. */
export const AFFILIATION_ROOTS = ['brand/', 'src/copy/'] as const;

function listFiles(root: string): string[] {
  const out = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', ...AFFILIATION_ROOTS],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return out.split('\0').filter((file) => file !== '' && /\.(ts|tsx|json|svg|css|md|txt)$/.test(file));
}

/** The brand file's own test and this rule's fixtures may name the forbidden strings on purpose. */
const EXEMPT = new Set<string>(['brand/brand.schema.test.ts']);

export function auditAffiliation(root: string = REPO_ROOT): AffiliationFinding[] {
  const findings: AffiliationFinding[] = [];
  for (const file of listFiles(root)) {
    if (EXEMPT.has(file)) continue;
    let text: string;
    try {
      text = readFileSync(path.join(root, file), 'utf8');
    } catch {
      continue;
    }
    for (const found of findAffiliationClaims(text)) findings.push({ file, ...found });
  }
  return findings;
}

function main(): void {
  const { values } = parseArgs({ options: { root: { type: 'string' } }, strict: true });
  const findings = auditAffiliation(path.resolve(values.root ?? REPO_ROOT));
  if (findings.length === 0) {
    console.log('brand-affiliation: nothing in the brand pack or the copy suggests an affiliation with Anthropic.');
    return;
  }
  console.error(`brand-affiliation: ${String(findings.length)} finding(s):`);
  for (const finding of findings) {
    console.error(`  ${finding.file}:${String(finding.line)}: ${finding.rule}: "${finding.match}"`);
  }
  console.error(
    'Say what the product runs ("runs Claude Code"), never that it is, or comes from, Claude Code or Anthropic.',
  );
  process.exit(1);
}

if (import.meta.main) main();
