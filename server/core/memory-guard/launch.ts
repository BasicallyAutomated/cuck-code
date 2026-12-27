/**
 * Starting the engine in a capped memory group of its own (A2b.17), when nothing else gave it one:
 *
 *   node server/core/memory-guard/launch.ts --memory 4G -- node server/main.ts
 *   node server/core/memory-guard/launch.ts --memory 2G --require -- node packages/cli/dist/cli.js --server local
 *
 * It runs the command under `systemd-run [--user] --scope --collect -p MemoryMax=<bytes> -p MemorySwapMax=0`, so the
 * engine and every agent inside it live in one group the kernel holds to the cap, with no swap to hide in. When the
 * engine is already held (a systemd unit with MemoryMax, a container with mem_limit and memswap_limit, an outer
 * scope: docs/architecture/engine.md § Memory), it runs the command as it is. Without systemd it says so and runs
 * the command uncapped, unless `--require`, which refuses (exit 3). The launcher itself stays outside the group and
 * forwards SIGTERM / SIGINT, so a drain still reaches the engine.
 */
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { groupText } from './copy.ts';
import { readMemoryGroup } from './group.ts';
import { cappedArgv, ENGINE_SCOPE_ENV, parseBytes } from './scope-argv.ts';

function run(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const [file = 'false', ...args] = argv;
  const child = spawn(file, args, { stdio: 'inherit', env });
  const forward = (signal: NodeJS.Signals) => () => {
    child.kill(signal);
  };
  const onTerm = forward('SIGTERM');
  const onInt = forward('SIGINT');
  process.on('SIGTERM', onTerm);
  process.on('SIGINT', onInt);
  return new Promise((resolve) => {
    child.once('error', () => {
      resolve(127);
    });
    child.once('close', (code, signal) => {
      process.off('SIGTERM', onTerm);
      process.off('SIGINT', onInt);
      resolve(code ?? (signal === 'SIGKILL' ? 137 : 143));
    });
  });
}

async function main(argv: readonly string[]): Promise<number> {
  const split = argv.indexOf('--');
  const own = split < 0 ? argv : argv.slice(0, split);
  const command = split < 0 ? [] : argv.slice(split + 1);
  const { values } = parseArgs({
    args: [...own],
    options: {
      memory: { type: 'string' },
      unit: { type: 'string' },
      require: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
    },
  });
  const memoryBytes = parseBytes(values.memory ?? '');
  if (command.length === 0 || memoryBytes === null) {
    process.stderr.write(
      'usage: launch.ts --memory <size, e.g. 4G> [--unit <name>] [--require] [--force] -- <command…>\n',
    );
    return 2;
  }
  const env = { ...process.env, [ENGINE_SCOPE_ENV]: '1' };
  const group = await readMemoryGroup();
  if (!values.force && (process.env[ENGINE_SCOPE_ENV] === '1' || group.problem === null)) return run(command, env);
  const root = process.getuid?.() === 0;
  const unit = values.unit ?? `cuck-engine-${String(process.pid)}.scope`;
  // A scope this user may make (systemd-run exists AND its manager answers): tried with `true` first.
  if (await scopeWorks(root)) return run(cappedArgv({ memoryBytes, root, unit, command }), env);
  // No scope here: say what that means, then run uncapped (or refuse).
  process.stderr.write(`${groupText('not_capped')}\n`);
  if (values.require) return 3;
  return run(command, env);
}

function scopeWorks(root: boolean): Promise<boolean> {
  return new Promise((resolve) => {
    const args = [...(root ? [] : ['--user']), '--scope', '--quiet', '--collect', '--', 'true'];
    const child = spawn('systemd-run', args, { stdio: 'ignore' });
    child.once('error', () => {
      resolve(false);
    });
    child.once('close', (code) => {
      resolve(code === 0);
    });
  });
}

const self = fileURLToPath(import.meta.url);
const invoked = process.argv[1] === undefined ? '' : realpathSync(process.argv[1]);
if (invoked === self) process.exit(await main(process.argv.slice(2)));
