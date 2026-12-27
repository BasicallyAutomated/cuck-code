// The sample's lane agent: a SCRIPTED STAND-IN for the model, so the proof is deterministic. A real project's lane
// agent is a headless agent session in the lane's tree (`cuck lane work|fix <lane> <lines>`). Called as
// `node tools/lane-agent.js work|fix <lane> <lines>` inside the lane's tree; commits what it did; idempotent.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const [verb, lane, list] = process.argv.slice(2);
const lines = (list ?? '').split(',').filter(Boolean);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const body = (name, count) =>
  [
    `// ${name}`,
    ...Array.from({ length: count - 3 }, (_, i) => `export const ${name}${i} = ${i};`),
    `export const selfTest = () => true;`,
    '',
  ].join('\n');

const PLANS = {
  'S.1': {
    files: {
      'src/greet.js':
        "const t = (key) => key;\nexport const greet = (name) => `${t('greet.hello')} ${name}`;\nexport const selfTest = () => greet('x').endsWith('x');\n",
    },
    strings: { en: { 'greet.hello': 'Hello' }, es: { 'greet.hello': 'Hola' }, pt: { 'greet.hello': 'Olá' } },
  },
  // 61 lines: over the 40-line budget. The pre-flight's merge check finds it; the fix splits the module.
  'S.2': { files: { 'src/report.js': body('report', 61) } },
  'S.3': {
    files: {
      'src/farewell.js':
        "import { greet } from './greet.js';\nexport const farewell = (name) => greet(name) + '!';\nexport const selfTest = () => farewell('x').endsWith('x!');\n",
    },
    intake: 'farewell wants a locale-aware date (found while building S.3)',
  },
};
const FIXES = {
  budgets: {
    'src/report.js': "export * from './report-parts.js';\nexport const selfTest = () => true;\n",
    'src/report-parts.js': body('report', 35),
  },
};

const commit = (message) => {
  git('add', '-A');
  if (git('status', '--porcelain') === '') return;
  git(
    '-c',
    'user.name=Lane agent',
    '-c',
    'user.email=lane@localhost',
    'commit',
    '-q',
    '-m',
    message,
    '-m',
    `Lane-Database: ${process.env.BP_DB}`,
  );
};
const done = (subject) => git('log', '--format=%s').split('\n').includes(subject);
const write = (files) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
};

// The lane's own database: the agent records its work there (a lane on another lane's database is refused).
const db = new DatabaseSync(process.env.BP_DB);
db.exec('create table if not exists meta (key text primary key, value text)');
db.prepare('insert or replace into meta values (?, ?)').run(`${verb}:${lane}`, new Date(0).toISOString());
db.close();

if (verb === 'work') {
  for (const line of lines) {
    const subject = `lane(${lane}): ${line}`;
    if (done(subject)) continue;
    const plan = PLANS[line];
    if (plan === undefined) throw new Error(`no plan for ${line}`);
    write(plan.files);
    for (const [locale, keys] of Object.entries(plan.strings ?? {}))
      write({ [path.join(process.env.BP_FRAGMENTS, `${locale}.json`)]: `${JSON.stringify(keys, null, 2)}\n` });
    if (plan.intake) write({ [`.build-program/intake/${lane}.md`]: `- ${plan.intake}\n` });
    commit(subject);
  }
} else if (verb === 'fix') {
  const reds = existsSync(process.env.BP_REDS) ? JSON.parse(readFileSync(process.env.BP_REDS, 'utf8')) : [];
  for (const red of reds) {
    const fix = FIXES[red.check];
    if (fix === undefined) continue;
    write(fix);
    commit(`lane(${lane}): fix ${red.check}`);
  }
} else throw new Error(`no such verb: ${verb}`);
