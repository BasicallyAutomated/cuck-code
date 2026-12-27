/**
 * When a person's prompt asks the agent to direct another model as its worker, in plain words
 * (2026-11-23). `parentRequestOf` answers the words the person named the worker by ("qwen 3.8",
 * "a cheaper model"), or null.
 *
 * Two things must both hold, so a prompt that only MENTIONS a model never matches:
 *
 *  1. a model reference: a model family's name with its version words ("qwen 3.8 coder", "gpt-5 mini",
 *     "fireworks/qwen3p8-coder"), or a generic one ("a cheaper model", "a worker model");
 *     one followed by a code noun ("gpt-4o calls", "claude api") is code, not a worker;
 *  2. a delegation that makes that model the DOER, in the imperative: "have/get/let M do…", "tell/ask M to…",
 *, "direct/supervise/wrap M"; in Spanish and Portuguese too. The verb must start a clause the
 *     person speaks describe
 *     code, never a request.
 *
 * And the work must be a TASK, not something code does at runtime and
 * describe a program (a runtime verb whose object is not the task, or a mechanism
 * such as "gracefully"); ask for a worker. "Claude Code"
 * is an engine, never a worker model.
 *
 * It errs towards silence: a phrasing it misses still has the skill's pointer in the starting context, and the model
 * decides. A false match would put a protocol on an ordinary request, which is worse.
 */

const FAMILIES = [
  'qwen',
  'deepseek',
  'kimi',
  'glm',
  'llama',
  'mistral',
  'mixtral',
  'codestral',
  'devstral',
  'gemma',
  'gemini',
  'gpt',
  'claude',
  'sonnet',
  'haiku',
  'opus',
  'grok',
  'phi',
  'minimax',
  'granite',
  'starcoder',
  'nemotron',
  'o1',
  'o3',
  'o4',
  'fable',
  'mythos',
  'codex',
].join('|');

const VARIANT =
  String.raw`(?:v?\d[\w.\-]*|coder|instruct|chat|mini|nano|flash|pro|turbo|max|plus|lite|small|medium|large|` +
  String.raw`k\d[\w.\-]*|r\d[\w.\-]*|\d+(?:\.\d+)?b)`;

/** A named model: an optional `provider/` path, the family, what is glued to it, then up to three variant words. */
const NAMED =
  String.raw`(?![\w.\-\/]*claude[\s\-]+code\b)(?:[\w.\-]+\/)*(?:${FAMILIES})(?=[\s\d.\-/:_,;!?)'"]|$)[\w.\-]*` +
  String.raw`(?:\s+${VARIANT}(?=[\s,;!?)'".]|$)){0,3}`;

const CHEAPER =
  String.raw`(?:cheaper|cheap|cheapest|smaller|small|faster|lighter|weaker|local|budget|lower[- ]tier|` +
  String.raw`less\s+expensive|inexpensive|lesser|junior|open[- ]source|open[- ]weights?)`;
const GENERIC =
  String.raw`(?:a|an|the|some|another|your)\s+(?:${CHEAPER}\s+)(?:(?:coding|coder|code)\s+)?` +
  String.raw`(?:model|llm|ai|worker|agent|subagent|sub-agent)\b|(?:a|another|the)\s+worker\s+model\b|` +
  String.raw`(?:un|una|otro|um|outro)\s+modelo\s+(?:más\s+|mais\s+)?` +
  String.raw`(?:barato|pequeño|pequeno|económico|econômico|rápido|menor)`;

/** A model reference that is code, not a worker ("gpt-4o calls", "the claude api"). */
const CODE_NOUN =
  /^\s*(?:calls?|requests?|responses?|api|apis|client|sdk|outputs?|tokens?|prompts?|endpoints?|errors?|pricing|prices?|support|adapters?|providers?|config|settings|keys?|models?\s+list|integration|tokenizer|weights)\b/i;

const MODEL = `(?<model>${NAMED}|${GENERIC})`;

const WORK_VERB =
  '(?:do|build|write|code|implement|fix|handle|make|create|add|refactor|edit|change|update|take|try|work|tackle|' +
  'draft|port|finish|complete|run|perform|attempt|own|carry|produce|generate|rewrite|translate|clean|migrate|test)';
const WORKER_NOUN =
  '(?:worker|builder|editor|implementer|coder|executor|subagent|sub-agent|helper|grunt|intern|junior|hands)';
const DOES =
  '(?:builds?|implements?|codes?|does|do|writes?|executes?|edits?|works?|types?|makes?|handles?|fixes?|build|' +
  'implement|code|write|execute|edit)';

/** The task a "use M for …" names ("for this", "for the task"), ending its clause. */
const FOR_TASK =
  String.raw`(?:this|that|it|(?:the|this|that)\s+(?:task|job|work|one|change|fix|bug|ticket|part|step|piece|` +
  String.raw`implementation|coding|rest))(?=\s*(?:[.,;:!?]|$|and\b|then\b|please\b|instead\b))`;

/** Spanish and Portuguese work verbs after "haz que M lo …" / "deixa o M …". */
const ES_PT_WORK =
  '(?:haga|hagan|hacer|programe|implemente|escriba|arregle|corrija|construya|trabaje|resuelva|encargue|' +
  'fazer|faça|faca|implementar|implemente|escrever|escreva|programar|corrigir|consertar|conserte|construir|' +
  'construa|trabalhar|resolver|resolva|cuidar|cuide)';
const ES_PT_FOR =
  String.raw`(?:para\s+(?:hacer|hacerlo|implementar|escribir|programar|arreglar|corregir|construir|esto|eso|` +
  String.raw`la\s+tarea|el\s+trabajo|fazer|escrever|corrigir|consertar|isso|isto|a\s+tarefa|o\s+trabalho)|` +
  String.raw`como\s+(?:el\s+|un\s+|o\s+|um\s+)?(?:trabajador|trabalhador|worker|ejecutor|executor|programador|` +
  String.raw`ayudante|ajudante))`;

/**
 * The delegations. Each names its verb's position (`verb`) so its clause start can be checked, and its work verb
 * (`work`) where it has one, so a runtime verb's object can be checked.
 */
const DELEGATIONS: readonly RegExp[] = [
  new RegExp(
    String.raw`\b(?<verb>have|get|let|make|having|getting|letting)\s+${MODEL}\s+(?:to\s+)?(?<work>${WORK_VERB})\b`,
    'i',
  ),
  new RegExp(
    String.raw`\b(?<verb>tell|tells|told|ask|asks|asked|instruct|instructs|instructed)\s+${MODEL}\s+to\s+` +
      String.raw`(?<work>${WORK_VERB})\b`,
    'i',
  ),
  new RegExp(String.raw`\b(?<verb>use|using)\s+${MODEL}\s+(?:as|for)\s+(?:the|a|an|your|my)?\s*${WORKER_NOUN}\b`, 'i'),
  new RegExp(String.raw`\b(?<verb>use|using)\s+${MODEL}\s+for\s+${FOR_TASK}`, 'i'),
  new RegExp(String.raw`\b(?<verb>use|using)\s+${MODEL}\s+to\s+(?<work>${WORK_VERB})\b`, 'i'),
  new RegExp(
    String.raw`\b(?<verb>direct|supervise|wrap|parent|orchestrate|coach|oversee|instruct|babysit)\s+` +
      String.raw`${MODEL}(?=\s|[.,;:!?)]|$)`,
    'i',
  ),
  new RegExp(
    String.raw`\b(?<verb>delegate|hand|give|pass|send|farm|assign|offload|outsource|leave)\s+` +
      String.raw`(?<object>(?:it|this|that|them|the\s+[\w\- ]{1,40}?|all\s+of\s+(?:it|this|that))\s+)?` +
      String.raw`(?:off\s+|out\s+|over\s+)?to\s+${MODEL}`,
    'i',
  ),
  new RegExp(
    String.raw`\b(?<verb>you)\s+(?:plan|architect|design|lead|review|check|supervise|orchestrate)\b[^.;\n]{0,40}?` +
      String.raw`\b${MODEL}\s+${DOES}\b`,
    'i',
  ),
  new RegExp(
    String.raw`(?<verb>)\b${MODEL}\s+(?:${DOES}|should\s+${WORK_VERB}|will\s+${WORK_VERB}|can\s+${WORK_VERB})\b` +
      String.raw`[^\n]{0,80}?\byou\s+(?:check|review|verify|plan|supervise|confirm|test)\b`,
    'i',
  ),
  new RegExp(String.raw`\b(?<verb>with)\s+${MODEL}\s+as\s+(?:the|a|an|your)\s+${WORKER_NOUN}\b`, 'i'),
  // Spanish and Portuguese: "haz que qwen lo haga", "pídele a qwen que lo haga", "deixa o qwen fazer isso",
  // "peça ao qwen para implementar".
  new RegExp(
    String.raw`\b(?<verb>haz|hagan|haga|deja|dejen|deje|pide|pídele|pidele|dile|deixa|deixe|faça|faca|faz|peça|peca|` +
      String.raw`pede|diga|diz)\s+(?:que\s+|al\s+|ao\s+|a\s+)?(?:el\s+|o\s+)?${MODEL}\s+(?:que\s+|para\s+)?` +
      String.raw`(?:lo\s+|la\s+|los\s+|las\s+|se\s+|o\s+)?${ES_PT_WORK}(?![\w])`,
    'i',
  ),
  // "usa qwen para hacer esto", "use o qwen como trabalhador".
  new RegExp(
    String.raw`\b(?<verb>usa|utiliza|usar|emplea|use|utilize)\s+(?:al\s+|el\s+|o\s+|a\s+)?${MODEL}\s+${ES_PT_FOR}`,
    'i',
  ),
];

/** Work verbs that also name what code does at runtime: then the object must be the task ("handle it"). */
const RUNTIME_VERB = /^(?:handle|generate|translate|produce|run|perform|make|create|take|own|carry|process)$/i;
/** The task as a runtime verb's object: "it", "this task", "the change", "a task". */
const TASK_OBJECT =
  /^\s*(?:(?:it|this|that|them|these|those)\b|(?:the|this|that|a|an|each|my|our|your)\s+(?:[\w-]+\s+){0,2}?(?:task|tasks|job|jobs|work|change|changes|fix|implementation|coding|migration|refactor|port|tests?|ticket|bug|feature|pr|patch|edits?|piece|part|step|one|draft|rest)\b|[.,;:!?]|$)/i;
/** A mechanism after the work: code being described ("… gracefully", "… by retrying"), not a request. */
const MECHANISM =
  /^[^.;\n]{0,80}?\b(?:gracefully|automatically|at\s+runtime|per\s+request|on\s+(?:each|every)\s+(?:request|call)|by\s+(?:default|retrying|falling\s+back|caching|streaming|polling|batching))\b/i;

/** Words that, just before the verb, make it a description of code rather than a person's request. */
const NOT_SPOKEN = new Set([
  'should',
  'must',
  'shall',
  'would',
  'could',
  'will',
  'can',
  'may',
  'might',
  'that',
  'which',
  'who',
  'it',
  'they',
  'he',
  'she',
  'code',
  'script',
  'function',
  'app',
  'router',
  'config',
  'service',
  'server',
  'system',
  'tool',
  'feature',
  'plugin',
  'cli',
  'program',
  'test',
  'tests',
  'we',
  'i',
  'our',
  'users',
  'user',
  'people',
  'customers',
  'clients',
  'everyone',
  'developers',
]);
/** Before "to", these still make it the person's own request ("I want you to…", "I'd like to…"). */
const SPOKEN_BEFORE_TO = new Set(['you', 'like', 'want', 'prefer', 'love', 'rather']);
/** Objects of "send/pass … to M" that are data a program sends, not work. */
const DATA_OBJECT =
  /\b(?:request|prompt|call|message|payload|query|output|data|traffic|logs?|events?|text|input|token|diff|file|string|content|result|json|response|chunk|context|image|embedding|row|record|byte|snippet)s?\b/i;

const wordsBefore = (text: string, at: number): readonly string[] =>
  text
    .slice(Math.max(0, at - 60), at)
    .toLowerCase()
    .split(/[^a-z']+/)
    .filter((word) => word !== '');

/** Whether the verb at `at` starts a clause the person speaks (not code being described). */
function spoken(text: string, at: number): boolean {
  const before = text.slice(Math.max(0, at - 3), at);
  if (at === 0 || /[.,;:!?\n(]\s*$/.test(before)) return true;
  const words = wordsBefore(text, at);
  const last = words.at(-1);
  if (last === undefined) return true;
  if (last === 'to') return SPOKEN_BEFORE_TO.has(words.at(-2) ?? '');
  return !NOT_SPOKEN.has(last);
}

/** The model words as typed, without trailing punctuation. */
const cleaned = (model: string): string =>
  model
    .replace(/[.\-,;:!?]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The words a person named a worker by, when their prompt asks the agent to direct one; null otherwise. */
export function parentRequestOf(prompt: string): string | null {
  const text = prompt.length > 4000 ? prompt.slice(0, 4000) : prompt;
  for (const pattern of DELEGATIONS) {
    const found = pattern.exec(text);
    const model = found?.groups?.['model'];
    if (found === null || model === undefined) continue;
    const end = found.index + found[0].length;
    const modelEnd = text.indexOf(model, found.index) + model.length;
    if (CODE_NOUN.test(text.slice(modelEnd, Math.max(end, modelEnd) + 30))) continue;
    const object = found.groups?.['object'];
    if (object !== undefined && DATA_OBJECT.test(object)) continue;
    const verb = found.groups?.['verb'] ?? '';
    if (verb !== '' && !spoken(text, found.index)) continue;
    const after = text.slice(end);
    const work = found.groups?.['work'];
    if (work !== undefined && RUNTIME_VERB.test(work) && !TASK_OBJECT.test(after)) continue;
    if (MECHANISM.test(after)) continue;
    return cleaned(model);
  }
  return null;
}
