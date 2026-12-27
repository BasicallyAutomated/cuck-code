/** The fixed corpus and question set of verify-memory-retrieval: small enough to read, built so wording differs. */
export const CONCEPTS = {
  money: ['invoice', 'invoices', 'billing', 'payment', 'payments', 'payable', 'receipt', 'cost', 'spend', 'budget'],
  ship: ['deploy', 'deploys', 'release', 'releases', 'ship', 'shipping', 'rollout', 'launch', 'publish'],
  people: ['employee', 'employees', 'staff', 'person', 'crew', 'team', 'worker', 'workers', 'members'],
  test: ['test', 'tests', 'testing', 'verify', 'verification', 'check', 'checks', 'checking', 'suite', 'spec'],
  store: ['database', 'postgres', 'sql', 'table', 'tables', 'storage', 'schema', 'keep'],
  reset: ['reset', 'wipe', 'wipes', 'wiped', 'clear', 'clears', 'nightly'],
  style: ['prefers', 'likes', 'tabs', 'indent', 'indentation', 'format', 'formatting', 'whitespace', 'style'],
  time: ['time', 'hours', 'hour', 'timesheet'],
  vcs: ['commit', 'merge', 'merging', 'lands'],
  os: ['windows', 'microsoft'],
  flaky: ['flaky', 'unreliable', 'intermittent'],
  limit: ['limit', 'cap', 'ceiling', 'quota', 'unlimited'],
  org: ['business', 'company', 'organization'],
  day: ['day', 'weekday', 'tuesday', 'friday'],
  prod: ['production', 'live'],
  before: ['before', 'prior', 'ahead'],
  change: ['migration', 'migrations', 'change', 'changes'],
} as const;

export interface Note {
  readonly key: string;
  readonly text: string;
}

export const NOTES: readonly Note[] = [
  { key: 'invoice-approval', text: 'Invoices are approved by the project manager before they are posted.' },
  { key: 'invoice-retainage', text: 'Retainage is held at ten percent on every progress billing.' },
  { key: 'deploy-day', text: 'Production releases go out on Tuesday mornings after the staging check.' },
  { key: 'deploy-migrate', text: 'Database migrations run before every release, never after.' },
  { key: 'staging-reset', text: 'The staging database is wiped every night at two.' },
  { key: 'tests-gate', text: 'The suite must pass before a commit lands on main.' },
  { key: 'tests-flaky', text: 'The terminal spec is flaky on Windows and is retried once.' },
  { key: 'style-tabs', text: 'Alice likes tabs for indentation in every language.' },
  { key: 'style-answers', text: 'Alice wants short answers with the command first.' },
  { key: 'crew-hours', text: 'Crew members enter their hours every Friday afternoon.' },
  { key: 'crew-lead', text: 'Each crew has one lead who approves the weekly sheet.' },
  { key: 'storage-limit', text: 'Each business has one storage limit, unlimited by default.' },
  { key: 'cafe', text: 'The office cafeteria serves lunch at noon on weekdays.' },
  { key: 'parking', text: 'Visitors park in the north lot behind the shop.' },
  { key: 'holiday', text: 'The office is closed on the last Friday of December.' },
  { key: 'printer', text: 'The label printer sits next to the shipping desk.' },
];

export interface Question {
  readonly ask: string;
  readonly expect: string;
  /** True when the question shares no content word with its note (only meaning connects them). */
  readonly paraphrase: boolean;
}

export const QUESTIONS: readonly Question[] = [
  { ask: 'who has to sign off an invoice', expect: 'invoice-approval', paraphrase: false },
  { ask: 'what percent is held back on progress billing', expect: 'invoice-retainage', paraphrase: false },
  { ask: 'which weekday does the live launch happen', expect: 'deploy-day', paraphrase: true },
  { ask: 'do schema changes happen prior to a rollout', expect: 'deploy-migrate', paraphrase: true },
  { ask: 'when does the test environment clear its storage', expect: 'staging-reset', paraphrase: true },
  { ask: 'which verification gates the merge', expect: 'tests-gate', paraphrase: true },
  { ask: 'which checking step is unreliable on microsoft', expect: 'tests-flaky', paraphrase: true },
  { ask: 'what whitespace style does the user prefer', expect: 'style-tabs', paraphrase: true },
  { ask: 'how long should my answers be', expect: 'style-answers', paraphrase: false },
  { ask: 'when do workers submit their time', expect: 'crew-hours', paraphrase: true },
  { ask: 'who approves the weekly crew sheet', expect: 'crew-lead', paraphrase: false },
  { ask: 'is there a ceiling on how much a company can keep', expect: 'storage-limit', paraphrase: true },
  { ask: 'where do visitors park', expect: 'parking', paraphrase: false },
  { ask: 'when is lunch served', expect: 'cafe', paraphrase: false },
];
