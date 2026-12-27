/**
 * Model-family profiles (A2.31, § Beating OpenCode › Tuning per model family): open-weight and vendor models differ
 * in the edit format they handle reliably and in how they read tool descriptions, so each family gets a profile —
 * its edit format, a short preamble in the system prompt, and how tool descriptions are worded.
 *
 * The values here are the STARTING reference (OpenCode's provider prompts, the vendors' own guidance), marked
 * `source: 'reference'`. The head-to-head benchmark (C4 Evaluations) replaces each with a measured choice; until it
 * runs, nothing here claims to be measured.
 */
export type EditFormat = 'search-replace' | 'whole-file' | 'patch';

export interface ModelFamilyProfile {
  readonly family: string;
  /** Model ids (`vendor/model` or the vendor's own name) this profile serves. */
  readonly match: readonly RegExp[];
  readonly editFormat: EditFormat;
  /** Added to the system prompt after the instructions (the same bytes every turn: part of the fixed block). */
  readonly preamble: string;
  /** `explicit`: tool descriptions get a reminder of the call's JSON shape (models that drop fields). */
  readonly toolWording: 'plain' | 'explicit';
  readonly source: 'reference' | 'benchmark';
}

const EDIT_RULES: Readonly<Record<EditFormat, string>> = {
  'search-replace':
    'Edit files with exact search-and-replace blocks: copy the old text exactly, including indentation, and keep each block small.',
  'whole-file': 'When you change a file, write the whole new file. Never leave out unchanged parts with comments.',
  patch: 'Edit files with unified diffs of one file each, with three lines of context and no fuzz.',
};

export const MODEL_FAMILIES: readonly ModelFamilyProfile[] = [
  {
    family: 'claude',
    match: [/(^|\/)claude-/i, /^anthropic\//i],
    editFormat: 'search-replace',
    preamble: EDIT_RULES['search-replace'],
    toolWording: 'plain',
    source: 'reference',
  },
  // Before `gpt`: an open-weight model behind an OpenAI-compatible server is `openai/<name>` (a local llama.cpp
  // server's Qwen), and `gpt-oss` names `gpt-`; both are open-weight models, not OpenAI's own.
  {
    family: 'open-weight',
    match: [/qwen|deepseek|llama|kimi|glm|mistral|gpt-oss|minimax|inkling/i, /^(fireworks|ollama)\//i],
    editFormat: 'whole-file',
    preamble: `${EDIT_RULES['whole-file']} Call one tool at a time and wait for its result.`,
    toolWording: 'explicit',
    source: 'reference',
  },
  {
    family: 'gpt',
    match: [/(^|\/)(gpt-|o\d)/i, /^openai\//i],
    editFormat: 'patch',
    preamble: EDIT_RULES.patch,
    toolWording: 'plain',
    source: 'reference',
  },
  {
    family: 'gemini',
    match: [/(^|\/)gemini-/i, /^google\//i],
    editFormat: 'search-replace',
    preamble: EDIT_RULES['search-replace'],
    toolWording: 'explicit',
    source: 'reference',
  },
];

export const GENERIC_FAMILY: ModelFamilyProfile = {
  family: 'generic',
  match: [],
  editFormat: 'search-replace',
  preamble: EDIT_RULES['search-replace'],
  toolWording: 'plain',
  source: 'reference',
};

/** The profile for a model id; the generic one when no family matches (or no model is known yet). */
export function familyFor(modelId: string | null): ModelFamilyProfile {
  if (modelId === null) return GENERIC_FAMILY;
  return MODEL_FAMILIES.find((profile) => profile.match.some((pattern) => pattern.test(modelId))) ?? GENERIC_FAMILY;
}

/** A tool description as this family reads it best. */
export function wordingFor(profile: ModelFamilyProfile): (description: string) => string {
  return profile.toolWording === 'explicit'
    ? (description) => `${description}\nCall it with one JSON object matching its input schema exactly.`
    : (description) => description;
}
