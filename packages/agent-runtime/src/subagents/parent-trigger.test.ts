/**
 * When a person's plain request hands the turn the parent-by-request protocol (./parent-trigger.ts): the owner's own
 * phrasings and their variants name the worker; prompts that only mention a model, describe code that uses one, or
 * use the same verbs for something else never match.
 */
import { describe, expect, it } from 'vitest';
import { parentRequestOf } from './parent-trigger.ts';

/** [the prompt, the worker words it names]. */
const ASKS: readonly (readonly [string, string])[] = [
  ['have qwen do it', 'qwen'],
  ['Have Qwen 3.8 fix the failing test in src/parse.ts', 'Qwen 3.8'],
  ['use qwen as the worker and check it', 'qwen'],
  ['direct qwen 3.8', 'qwen 3.8'],
  ['Direct qwen 3.8 coder to add the --json flag.', 'qwen 3.8 coder'],
  ['let a cheaper model do it', 'a cheaper model'],
  ['you plan, qwen builds', 'qwen'],
  ['You plan and deepseek v3 implements it', 'deepseek v3'],
  ['Opus, use qwen 3.8 to perform this task: rename the helper', 'qwen 3.8'],
  ['delegate the implementation to kimi k2', 'kimi k2'],
  ['hand this off to a cheaper model and check its work', 'a cheaper model'],
  ['get gpt-5 mini to write the tests, then review them', 'gpt-5 mini'],
  ['qwen should do the coding, you check it', 'qwen'],
  ['can you have fireworks/qwen3p8-coder handle it?', 'fireworks/qwen3p8-coder'],
  ['I want you to use glm-5p3 to write the docs', 'glm-5p3'],
  ['wrap a cheaper model for this one', 'a cheaper model'],
  ['Please supervise deepseek while it ports the parser.', 'deepseek'],
  ['Fix the date bug. Use a smaller coding model as the worker.', 'a smaller coding model'],
  ['save money: have haiku draft the migration and you review it', 'haiku'],
  // The owner's own words, and the plain asks a first cut missed.
  ['Opus creates the plan and instructs Qwen to do it and checks its work', 'Qwen'],
  ['Tell qwen 3.8 to fix the bug and check its work', 'qwen 3.8'],
  ['ask deepseek to implement it', 'deepseek'],
  ['use qwen for this task', 'qwen'],
  ['Use Qwen 3.8 for this and check it', 'Qwen 3.8'],
  ['have fable do it', 'fable'],
  ['have mythos 5.1 write the tests', 'mythos 5.1'],
  ['let codex take this one', 'codex'],
  ['have qwen handle it', 'qwen'],
  ['let qwen fix the bug in the parser', 'qwen'],
  // Spanish and Portuguese (the app ships en/es/pt).
  ['haz que qwen lo haga y revisa su trabajo', 'qwen'],
  ['Deja que qwen 3.8 lo haga', 'qwen 3.8'],
  ['pídele a deepseek que lo implemente', 'deepseek'],
  ['usa qwen para hacer esto y revísalo', 'qwen'],
  ['deixa o qwen fazer isso', 'qwen'],
  ['peça ao deepseek para implementar e confira', 'deepseek'],
  ['use o qwen como trabalhador', 'qwen'],
  ['deja que un modelo más barato lo haga', 'un modelo más barato'],
];

const ORDINARY: readonly string[] = [
  'add qwen 3.8 to the model list',
  'what is qwen 3.8 good at?',
  'fix the worker pool so it stops leaking',
  'use the worker thread to parse files',
  'have a look at the parser',
  'let me know when the build is green',
  'the router should use a cheaper model to summarise',
  'switch this chat to qwen 3.8',
  'wrap gpt-4o calls in a retry',
  'send the request to gpt-4o with streaming on',
  'have the function return null for empty input',
  'you plan the release notes',
  'direct the output to stderr',
  'write a test that the script can use claude to classify',
  'compare qwen and deepseek on the benchmark',
  "Explain how Aider's architect mode works",
  "let's use a cheaper model by default in the ladder config",
  'make the router use a cheaper model by default',
  'the tests should have a smaller model handle the fixtures',
  'manage the philosophy section of the docs',
  'use the llamas fixture to seed the zoo',
  'pass the prompt to claude and stream the answer',
  // Code being described, not a worker asked for (a review's probes).
  'Use gpt-4o to generate embeddings in the indexer',
  'we use deepseek to translate the strings',
  'drive claude from the CLI wrapper',
  'make claude handle the 429 error gracefully',
  'let opus handle rate limiting by retrying',
  'pass the diff to claude in the review bot',
  'hand the tokens to claude',
  'brief gpt on the context in the system prompt builder',
  'let claude code do it',
  'users use qwen to write summaries',
  'I use gpt-5 to write commit messages',
  'tell the user to fix the config',
  'ask the team to implement it',
  'use qwen for embeddings',
  'use the cache for this',
  'have gpt-4o run the classifier automatically',
  'we use qwen to write the release notes',
  'make claude write a reply on every request',
  'let haiku fix typos automatically',
  // Spanish and Portuguese controls.
  'deja que el usuario lo haga',
  'usa el caché para esto',
  'haz que la función devuelva null',
  'compara qwen y deepseek',
  'o qwen é bom para isso?',
];

describe('parentRequestOf: a plain request to direct a worker', () => {
  it.each(ASKS)('%s → %s', (prompt, words) => {
    expect(parentRequestOf(prompt)).toBe(words);
  });

  it.each(ORDINARY)('never: %s', (prompt) => {
    expect(parentRequestOf(prompt)).toBeNull();
  });

  it('reads only the start of a very long prompt (a pasted log cannot make it slow)', () => {
    const long = `${'x '.repeat(5000)} have qwen do it`;
    expect(parentRequestOf(long)).toBeNull();
    expect(parentRequestOf(`have qwen do it ${'x '.repeat(5000)}`)).toBe('qwen');
  });
});
