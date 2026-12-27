/** Starters and galleries (A5.8): templates a person starts a project (or an automation, or a Front Page) from. */

export const STARTER_LEVELS = ['hub', 'org', 'personal'] as const;
export type StarterLevel = (typeof STARTER_LEVELS)[number];

export const STARTER_KINDS = ['project', 'automation', 'front-page'] as const;
export type StarterKind = (typeof STARTER_KINDS)[number];

export interface StarterFile {
  /** Relative to the project root, forward slashes, never `..` or absolute. */
  readonly path: string;
  readonly content: string;
}

export interface Starter {
  readonly id: string;
  readonly level: StarterLevel;
  readonly kind: StarterKind;
  /** The organisation a `org` starter belongs to; null for the others. */
  readonly orgId: string | null;
  /** The person a `personal` starter belongs to; null for the others. */
  readonly ownerUserId: string | null;
  readonly title: string;
  readonly description: string;
  /** What the agent is told in a project made from it (becomes its instructions file). */
  readonly instructions: string;
  readonly files: readonly StarterFile[];
  readonly tags: readonly string[];
}

export const MAX_STARTER_FILES = 200;
export const MAX_STARTER_BYTES = 2_000_000;
/** The project's instructions file a starter's `instructions` is written to. */
export const INSTRUCTIONS_PATH = 'AGENTS.md';
