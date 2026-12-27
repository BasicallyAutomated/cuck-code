/**
 * The program that hosts a workflow script in its sandbox (A4g.2). It is DATA here, as the screenshot helper is
 * (../tools/screenshots/helper.ts): the host ships it with each pass, and it runs only where the code host runs it.
 *
 * Replay, not a long-lived process: each pass runs the script from the top with the journal of every step answered so
 * far. A step whose key is in the journal resolves at once; one that is not becomes a NEED and never resolves, and
 * once the script can go no further (Node is about to exit) the pass prints the needs and ends. The host answers them
 * and runs the next pass. So a sandbox needs no channel back to the host: one exec per pass, stdout out.
 *
 * Every loop checks its own maximum; the host checks it again on every need (./loops.ts), so a script that edits
 * this program cannot loop past it either. Time and randomness are frozen per run, so the same pass twice is the
 * same pass. A step key is its loop path and its id (`fix#2/patch`); two steps with one key in a pass fail it.
 */

/** Marks the one line of stdout that is the pass's output (the script's own console goes to stderr). */
export const DRIVER_MARK = '\u0001wf:';

/** Most rounds any loop may declare; a for-each's items, at most. */
export const MAX_LOOP_ROUNDS = 100;
export const MAX_FOR_EACH_ITEMS = 500;

export const DRIVER_SOURCE = String.raw`
const MARK = '\u0001wf:';
const MAX_ROUNDS = 100;
const MAX_ITEMS = 500;

const stepKey = (path, id) => [...path.map((s) => s.id + '#' + String(s.round)), id].join('/');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export async function runPass(input, scriptUrl, mode) {
  const needs = [];
  const loops = [];
  const used = new Set();
  let failure = null;
  let finished = null;
  const fail = (message) => {
    if (failure === null) failure = message;
    return new Promise(() => {});
  };
  let seed = input.seed >>> 0;
  const random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const saved = { now: Date.now, random: Math.random, log: console.log, info: console.info };
  Date.now = () => input.now;
  Math.random = random;
  console.log = (...parts) => process.stderr.write(parts.map(String).join(' ') + '\n');
  console.info = console.log;

  function step(path, id, need) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(id)) return fail('a step id must be 1-80 letters, digits, _ . -: ' + String(id));
    const key = stepKey(path, id);
    if (used.has(key)) return fail('two steps share the key ' + key);
    used.add(key);
    if (Object.prototype.hasOwnProperty.call(input.journal, key)) return Promise.resolve(input.journal[key]);
    needs.push({ ...need, id, path });
    return new Promise(() => {});
  }

  function scope(path) {
    const loopAt = (loop, id, round, max) => [...path, { loop, id, round, max }];
    const checkMax = (id, max, ceiling) => {
      if (!Number.isInteger(max) || max < 1 || max > ceiling) return 'loop ' + id + ': max must be a whole number from 1 to ' + String(ceiling);
      return null;
    };
    const wf = {
      agent(id, spec) {
        const s = spec ?? {};
        return step(path, id, {
          kind: 'agent',
          prompt: String(s.prompt ?? ''),
          system: s.system == null ? null : String(s.system),
          tier: s.tier == null ? null : String(s.tier),
          difficulty: s.difficulty == null ? null : String(s.difficulty),
          reason: s.reason == null ? null : String(s.reason),
        });
      },
      verify(id, command, options) {
        const argv = typeof command === 'string' ? ['sh', '-c', command] : Array.from(command ?? [], String);
        const o = options ?? {};
        return step(path, id, { kind: 'verify', command: argv, cwd: o.cwd == null ? null : String(o.cwd), timeoutSeconds: o.timeoutSeconds == null ? null : Number(o.timeoutSeconds) });
      },
      askHuman(id, question, options) {
        const o = options ?? {};
        return step(path, id, { kind: 'ask', question: String(question), choices: Array.from(o.choices ?? [], String) });
      },
      call(id, workflow, args) {
        return step(path, id, { kind: 'call', workflow: String(workflow), args: args === undefined ? null : args });
      },
      output(name, value) {
        return step(path, 'out.' + String(name), { kind: 'output', name: String(name), value: value === undefined ? null : value });
      },
      parallel(tasks) {
        return Promise.all(Array.from(tasks, (task) => task()));
      },
      async pipeline(stages, initial) {
        let value = initial;
        for (const stage of stages) value = await stage(value);
        return value;
      },
      async repeatUntil(id, options, body) {
        const max = options?.max;
        const bad = checkMax(id, max, MAX_ROUNDS);
        if (bad !== null) return fail(bad);
        let result;
        let round = 0;
        for (; round < max; round += 1) {
          result = await body(round, scope(loopAt('repeat-until', id, round, max)));
          if (await options.until(result, round)) {
            loops.push({ loop: 'repeat-until', id, path, rounds: round + 1, max, stopped: 'condition', stuck: false });
            return { result, rounds: round + 1, stopped: 'condition' };
          }
        }
        loops.push({ loop: 'repeat-until', id, path, rounds: round, max, stopped: 'max-rounds', stuck: false });
        return { result, rounds: round, stopped: 'max-rounds' };
      },
      async forEach(id, items, options, body) {
        const list = Array.from(items ?? []);
        const max = list.length;
        if (max > MAX_ITEMS) return fail('loop ' + id + ': at most ' + String(MAX_ITEMS) + ' items');
        const limit = Math.max(1, Math.min(Number(options?.concurrency ?? 1) || 1, 16));
        const results = new Array(max);
        let next = 0;
        const worker = async () => {
          for (;;) {
            const index = next;
            next += 1;
            if (index >= max) return;
            results[index] = await body(list[index], index, scope(loopAt('for-each', id, index, max)));
          }
        };
        await Promise.all(Array.from({ length: Math.min(limit, Math.max(max, 1)) }, worker));
        loops.push({ loop: 'for-each', id, path, rounds: max, max, stopped: 'items-done', stuck: false });
        return results;
      },
      async every(id, options, body) {
        const max = options?.max;
        const bad = checkMax(id, max, MAX_ROUNDS);
        if (bad !== null) return fail(bad);
        const ceiling = Number(options.ceilingMs ?? options.intervalMs ?? 0);
        let result;
        let round = 0;
        for (; round < max; round += 1) {
          if (round > 0) {
            const asked = typeof options.nextMs === 'function' ? Number(await options.nextMs(result, round)) : Number(options.intervalMs);
            const ms = Math.max(0, Math.min(Number.isFinite(asked) ? asked : ceiling, ceiling));
            await step(loopAt('every', id, round, max), 'wait', { kind: 'wait', ms });
          }
          result = await body(round, scope(loopAt('every', id, round, max)));
          if (typeof options.until === 'function' && (await options.until(result, round))) {
            loops.push({ loop: 'every', id, path, rounds: round + 1, max, stopped: 'condition', stuck: false });
            return { result, rounds: round + 1, stopped: 'condition' };
          }
        }
        loops.push({ loop: 'every', id, path, rounds: round, max, stopped: 'max-rounds', stuck: false });
        return { result, rounds: round, stopped: 'max-rounds' };
      },
      async converge(id, options, body) {
        const max = options?.max;
        const bad = checkMax(id, max, MAX_ROUNDS);
        if (bad !== null) return fail(bad);
        const stable = Math.max(1, Number(options.stableRounds ?? 2));
        let previous;
        let best = -Infinity;
        let quiet = 0;
        let round = 0;
        for (; round < max; round += 1) {
          const result = await body(round, scope(loopAt('converge', id, round, max)));
          let changed;
          if (typeof options.score === 'function') {
            const score = Number(await options.score(result, round));
            changed = score > best;
            if (changed) best = score;
          } else changed = round === 0 || !same(result, previous);
          quiet = changed ? 0 : quiet + 1;
          previous = result;
          if (quiet >= stable) {
            loops.push({ loop: 'converge', id, path, rounds: round + 1, max, stopped: 'converged', stuck: false });
            return { result, rounds: round + 1, stopped: 'converged' };
          }
        }
        loops.push({ loop: 'converge', id, path, rounds: round, max, stopped: 'max-rounds', stuck: true });
        return { result: previous, rounds: round, stopped: 'max-rounds' };
      },
    };
    return wf;
  }

  const outcome = () => {
    if (failure !== null) return { status: 'failed', error: failure, loops };
    if (finished !== null && 'error' in finished) return { status: 'failed', error: finished.error, loops };
    if (finished !== null) return { status: 'done', result: finished.result === undefined ? null : finished.result, loops };
    if (needs.length > 0) return { status: 'suspended', needs, loops };
    return { status: 'failed', error: 'the workflow stopped without finishing or asking for a step', loops };
  };
  const restore = () => {
    Date.now = saved.now;
    Math.random = saved.random;
    console.log = saved.log;
    console.info = saved.info;
  };

  let main;
  try {
    main = (await import(scriptUrl)).default;
  } catch (error) {
    restore();
    return emit({ status: 'failed', error: 'the workflow did not load: ' + String(error?.message ?? error), loops }, mode);
  }
  if (typeof main !== 'function') {
    restore();
    return emit({ status: 'failed', error: 'a workflow exports a default async function (wf, args)', loops }, mode);
  }
  Promise.resolve()
    .then(() => main(scope([]), input.args))
    .then(
      (result) => { finished = { result }; },
      (error) => { finished = { error: String(error?.stack ?? error) }; },
    );
  if (mode === 'process') {
    return new Promise((resolve) => {
      process.once('beforeExit', () => { restore(); resolve(emit(outcome(), mode)); });
    });
  }
  let last = -1;
  for (let quiet = 0; quiet < 20 && finished === null && failure === null; ) {
    await new Promise((resolve) => setImmediate(resolve));
    quiet = needs.length === last ? quiet + 1 : 0;
    last = needs.length;
  }
  restore();
  return emit(outcome(), mode);
}

function emit(out, mode) {
  if (mode === 'process') process.stdout.write('\n' + MARK + JSON.stringify(out) + '\n');
  return out;
}
`;

/**
 * The `-e` program each pass execs: joins its argument chunks (base64 JSON), writes the driver and the script to a
 * fresh folder under the sandbox's /tmp, and runs one pass. Plain CommonJS so `node -e` runs it as it is.
 */
export const BOOT_SOURCE = String.raw`
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), url = require('node:url');
const payload = JSON.parse(Buffer.from(process.argv.slice(1).join(''), 'base64').toString('utf8'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-'));
fs.writeFileSync(path.join(dir, 'driver.mjs'), payload.driver);
fs.writeFileSync(path.join(dir, 'workflow.mjs'), payload.script);
import(url.pathToFileURL(path.join(dir, 'driver.mjs')).href).then((m) =>
  m.runPass(payload.input, url.pathToFileURL(path.join(dir, 'workflow.mjs')).href, 'process'));
`;
