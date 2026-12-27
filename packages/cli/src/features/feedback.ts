/**
 * `/feedback` and release notes (A5.15), local only: there is no public endpoint. Feedback is written to a file in
 * the state folder, with the version and the facts someone fixing it would ask for, and the CLI says where it is so
 * the person can send it to whoever maintains their build. Nothing is sent anywhere. Secrets that look like keys
 * are blanked on the way in; the project's path and the conversation are never included.
 *
 * Release notes are the changelog's newest sections, read from the CHANGELOG.md that ships with the build.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface FeedbackFacts {
  readonly version: string;
  readonly platform: string;
  readonly node: string;
  readonly mode: string;
  readonly model: string | null;
  readonly server: string;
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{16,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

/** The text with anything shaped like a key or token blanked. */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((out, pattern) => out.replace(pattern, '[removed]'), text);
}

export function feedbackFile(stateDir: string, now: Date, text: string): string {
  const stamp = now.toISOString().replaceAll(/[:.]/g, '-');
  const slug = text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 30);
  return path.join(stateDir, 'feedback', `${stamp}${slug === '' ? '' : `-${slug}`}.md`);
}

export function feedbackBody(text: string, facts: FeedbackFacts, now: Date): string {
  return [
    `# Feedback ${now.toISOString()}`,
    '',
    redactSecrets(text.trim()),
    '',
    '## Where it was written',
    '',
    `- Version: ${facts.version}`,
    `- System: ${facts.platform}, Node ${facts.node}`,
    `- Permission mode: ${facts.mode}`,
    `- Model: ${facts.model ?? 'the server’s default'}`,
    `- Server: ${facts.server}`,
    '',
  ].join('\n');
}

/** Writes the file (the folder 0700, the file 0600); its path. Nothing leaves the machine. */
export async function saveFeedback(
  stateDir: string,
  text: string,
  facts: FeedbackFacts,
  now: Date = new Date(),
): Promise<string> {
  const file = feedbackFile(stateDir, now, text);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, feedbackBody(text, facts, now), { mode: 0o600 });
  return file;
}

/** The newest `count` release sections of a changelog (a section starts at `## `), newest first as written. */
export function latestReleases(changelog: string, count = 3): string | null {
  const sections = changelog.split(/^(?=## )/m).filter((section) => section.startsWith('## '));
  if (sections.length === 0) return null;
  return sections
    .slice(0, count)
    .map((section) => section.trim())
    .join('\n\n');
}

/** CHANGELOG.md from the folder the CLI runs from or one of its parents (a packaged build ships it beside the CLI). */
export async function readChangelog(from: string): Promise<string | null> {
  let folder = from;
  for (let step = 0; step < 6; step++) {
    try {
      return await readFile(path.join(folder, 'CHANGELOG.md'), 'utf8');
    } catch {
      const parent = path.dirname(folder);
      if (parent === folder) return null;
      folder = parent;
    }
  }
  return null;
}
