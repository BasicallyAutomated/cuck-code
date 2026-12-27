/**
 * verify-machines-target (ledger A3.4, A3.9 (a)): the worker proofs that need a REAL disposable machine, run on the scratch VM
 * `scratch-vm` from this one (the build host), never on the build host, the CI VM or the Windows PC (docs/architecture/machines.md § On the
 * disposable target). Each leg runs the good build, then source MUTANTS, every one of which must fail it. The placement
 * and Windows Job Object legs ran the archived server mode's suites (archive/server-mode, L.11).
 *
 *   node scripts/verify/machines-target.ts [--leg release,enforce | all] [--keep]
 *     (through `heavy --mem 6`; it holds the target's lock for the whole run and rolls the scratch VM back to `clean` after,
 *      unless --keep; the release leg rewrites packages/cli/src/worker/{update,release-command}.ts for a moment)
 *
 * | Leg | Claim | Mutants |
 * | --- | --- | --- |
 * | release (A3.4) | the one-file CLI installs a signed release with `worker install --trust`; the INSTALLED copy updates itself with `worker update`; a tampered release, one signed by a foreign key, a new key offered on the command line and a downgrade are refused and change nothing; a good later release still installs | file hashes unchecked, any signature trusted, a pinned machine takes a new key, a downgrade accepted |
 * | enforce (A3.9 a) | scripts/verify/enforce-target.ts there: memory is hard (the user manager delegates it), a grower past its scope dies alone, its neighbour and the session survive, the uncapped control grows, freeze holds | the scope without MemoryMax |
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildCli } from '../../packages/cli/build.ts';
import { devKey, signRelease } from '../../packaging/worker/sign.ts';
import { REPO_ROOT } from '../lib/paths.ts';
import {
  check,
  ensureTargetUp,
  failed,
  holdLockOrReexec,
  mutated,
  remote,
  rollbackTarget,
  withMutant,
  type Mutant,
} from './machines-target-lib.ts';

const { values } = parseArgs({ options: { leg: { type: 'string', default: 'all' }, keep: { type: 'boolean' } } });
const legs = values.leg === 'all' ? ['release', 'enforce'] : values.leg.split(',');
holdLockOrReexec(path.join(REPO_ROOT, 'scripts/verify/machines-target.ts'), process.argv.slice(2));

const RUN = `/tmp/cc53-target/${String(Date.now())}`;
const local = mkdtempSync(path.join(tmpdir(), 'cc53-target-'));

// ── release (A3.4) ──────────────────────────────────────────────────────────────────────────────────────────────

const RELEASE_MUTANTS: readonly Mutant[] = [
  {
    name: 'file hashes unchecked',
    file: 'packages/cli/src/worker/update.ts',
    from: 'if (bytes.length !== file.size || hash !== file.sha256)',
    to: 'if (bytes.length < 0 && hash !== file.sha256)',
  },
  {
    name: 'any signature trusted',
    file: 'packages/cli/src/worker/update.ts',
    from: "if (!trusted) throw new ReleaseRefused('the manifest is not signed by a trusted key');",
    to: "if (!trusted && trustedKeys.length === 0) throw new ReleaseRefused('no key');",
  },
  {
    name: 'a pinned machine takes a new key',
    file: 'packages/cli/src/worker/release-command.ts',
    from: "    command.err(say('worker.keyNotPinned'));\n    return EXIT.auth;\n",
    to: '    keys = [...keys, command.trust];\n',
  },
  {
    name: 'a downgrade accepted',
    file: 'packages/cli/src/worker/update.ts',
    from: 'compareVersions(manifest.version, expect.newerThan) <= 0',
    to: 'compareVersions(manifest.version, expect.newerThan) < -1',
  },
];

interface Keys {
  readonly publicKey: string;
  readonly privateKey: string;
}
async function key(dir: string): Promise<Keys> {
  const { publicKey } = await devKey(dir);
  return { publicKey, privateKey: readFileSync(path.join(dir, 'worker-release-dev.key'), 'utf8').trim() };
}

/** One release folder: the bundle as `cuck.js` and a VERSION marker, signed; `tamper` changes the bundle after. */
async function release(dir: string, bundle: string, version: string, signer: Keys, tamper = false): Promise<void> {
  mkdirSync(dir, { recursive: true });
  copyFileSync(bundle, path.join(dir, 'cuck.js'));
  writeFileSync(path.join(dir, 'VERSION'), `${version}\n`);
  await signRelease(dir, { version, platform: 'linux-x64', entry: 'cuck.js', privateKey: signer.privateKey });
  if (tamper) writeFileSync(path.join(dir, 'cuck.js'), `${readFileSync(bundle, 'utf8')}\n// planted\n`);
}

/** Builds the one-file CLI as the tree stands now. */
async function bundle(name: string): Promise<string> {
  const out = path.join(local, 'build', name);
  await buildCli(out);
  return path.join(out, 'cli.js');
}

/**
 * The scenario on the target for one build; answers true when every step behaved as a correct worker must (so a
 * mutant is caught when this answers false).
 */
async function releaseScenario(name: string, cli: string, a: Keys, b: Keys, quiet: boolean): Promise<boolean> {
  const dir = path.join(local, 'releases', name);
  await release(path.join(dir, 'r1'), cli, '0.1.0', a);
  await release(path.join(dir, 'r2'), cli, '0.2.0', a);
  await release(path.join(dir, 'tampered'), cli, '0.3.0', a, true);
  await release(path.join(dir, 'foreign'), cli, '0.3.0', b);
  await release(path.join(dir, 'downgrade'), cli, '0.1.5', a);
  await release(path.join(dir, 'r3'), cli, '0.3.0', a);
  const base = `${RUN}/release-${name.replaceAll(' ', '-')}`;
  remote.put(dir, base);
  const env = `XDG_CONFIG_HOME=${base}/cfg XDG_STATE_HOME=${base}/state`;
  const installed = `${base}/install/current/cuck.js`;
  const run = (cli: string, args: string): number =>
    remote.sh(`cd ${base} && env ${env} node ${cli} worker ${args} --install-dir ${base}/install`).code;
  const current = (): string => remote.sh(`cat ${base}/install/current/VERSION 2>/dev/null`).out.trim();
  const pinned = (): string => remote.sh(`cat ${base}/cfg/*/worker/release-keys.json`).out.trim();
  let ok = true;
  const step = (passed: boolean, what: string): void => {
    if (!quiet) check(passed, `release: ${what}`);
    ok &&= passed;
  };
  step(run(`${base}/r1/cuck.js`, `install ${base}/r1 --trust=${a.publicKey}`) === 0, 'the first install pins the key');
  step(current() === '0.1.0' && pinned() === JSON.stringify([a.publicKey]), 'current is 0.1.0, one key pinned');
  step(
    run(installed, `update ${base}/r2`) === 0 && current() === '0.2.0',
    'the installed copy updates itself to 0.2.0',
  );
  step(remote.sh(`test -d ${base}/install/releases/0.1.0`).code === 0, 'the previous release is kept');
  step(run(installed, `update ${base}/tampered`) !== 0 && current() === '0.2.0', 'a tampered release is refused');
  step(remote.sh(`test -e ${base}/install/releases/0.3.0`).code !== 0, 'and nothing of it is installed');
  step(run(installed, `update ${base}/foreign`) !== 0 && current() === '0.2.0', 'a foreign key’s release is refused');
  step(
    run(installed, `update ${base}/foreign --trust=${b.publicKey}`) !== 0 &&
      current() === '0.2.0' &&
      pinned() === JSON.stringify([a.publicKey]),
    'a new key on the command line is refused and not pinned',
  );
  step(run(installed, `update ${base}/downgrade`) !== 0 && current() === '0.2.0', 'a downgrade is refused');
  step(run(installed, `update ${base}/r3`) === 0 && current() === '0.3.0', 'a good later release still installs');
  return ok;
}

async function releaseLeg(): Promise<void> {
  const a = await key(path.join(local, 'key-a'));
  const b = await key(path.join(local, 'key-b'));
  const arch = remote.sh('uname -m').out.trim();
  check(arch === 'x86_64', `the target is linux-x64 (${arch})`);
  check(await releaseScenario('good', await bundle('good'), a, b, false), 'release: the good build');
  for (const mutant of RELEASE_MUTANTS) {
    const cli = await withMutant(mutant, () => bundle(mutant.name.replaceAll(' ', '-')));
    const behaved = await releaseScenario(mutant.name, cli, a, b, true);
    check(!behaved, `release mutant caught: ${mutant.name}`);
  }
}

// ── enforce (A3.9 a) ────────────────────────────────────────────────────────────────────────────────────────────

const ENFORCE_FILES = [
  'scripts/verify/enforce-target.ts',
  'packages/tool-host/src/node/enforce/index.ts',
  'packages/tool-host/src/node/enforce/probe.ts',
  'packages/tool-host/src/node/enforce/scope.ts',
] as const;
const ENFORCE_MUTANT: Mutant = {
  name: 'the scope without MemoryMax',
  file: 'packages/tool-host/src/node/enforce/scope.ts',
  from: "properties.push('-p', `MemoryMax=${String(Math.floor(limits.memoryBytes))}`, '-p', 'MemorySwapMax=0');",
  to: 'void 0;',
};

/** Copies the proof's files (Node 24 runs the TypeScript as it is), the scope mutated when `mutant` is given. */
function enforceTree(name: string, mutant?: Mutant): string {
  const dir = path.join(local, 'enforce', name);
  for (const file of ENFORCE_FILES) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    const text = readFileSync(path.join(REPO_ROOT, file), 'utf8');
    writeFileSync(path.join(dir, file), mutant?.file === file ? mutated(text, mutant) : text);
  }
  return dir;
}

/** The kill checks (the line's claim); the freeze check is reported apart (it needs the user's D-Bus, below). */
const KILL_CHECKS = [
  'PASS  memory is hard here',
  'PASS  the capped grower died',
  'PASS  its neighbour finished normally',
  'PASS  this session is still running',
  'PASS  negative control: uncapped, the grower reached 512 MiB',
] as const;

function enforceRun(name: string, mutant?: Mutant): { readonly code: number; readonly out: string } {
  const base = `${RUN}/enforce-${name}`;
  remote.put(enforceTree(name, mutant), base);
  const ran = remote.sh(`cd ${base} && CC_DISPOSABLE_TARGET=1 node scripts/verify/enforce-target.ts`, 600_000);
  process.stdout.write(ran.out.replace(/^/gm, `  [${name}] `));
  return ran;
}

function enforceLeg(): void {
  const plain = enforceRun('good');
  check(
    KILL_CHECKS.every((line) => plain.out.includes(line)),
    'enforce: a job past its scope dies alone, its neighbour and the session survive, the uncapped control grows',
  );
  const mutant = enforceRun('no-memorymax', ENFORCE_MUTANT);
  check(
    mutant.code !== 0 && mutant.out.includes('FAIL  the capped grower died'),
    `enforce mutant caught: ${ENFORCE_MUTANT.name}`,
  );
  // `systemctl --user freeze` needs the user's full D-Bus (a minimal server image has only systemd's private
  // socket, which `systemd-run --user` uses): with dbus-user-session, as on a desktop, the whole proof passes.
  if (!plain.out.includes('PASS  freeze held it')) {
    process.stdout.write('NOTE  freeze failed without the user bus; installing dbus-user-session and running again\n');
    remote.sh('sudo -n DEBIAN_FRONTEND=noninteractive apt-get -qq install -y dbus-user-session >/dev/null', 600_000);
    remote.sh('sudo -n loginctl terminate-user "$(id -un)" || true');
    const desktop = enforceRun('with-user-bus');
    check(desktop.code === 0, 'enforce: with the user bus, enforce-target.ts passes whole (freeze and thaw too)');
  } else check(plain.code === 0, 'enforce: enforce-target.ts passes whole');
}

/** The legs on the disposable VM. */
try {
  ensureTargetUp();
  process.stdout.write(`target: ${remote.sh('hostname; uname -r; node --version').out.replace(/\n/g, ' ')}\n`);
  for (const leg of legs) {
    if (leg === 'release') await releaseLeg();
    else if (leg === 'enforce') enforceLeg();
    else throw new Error(`unknown leg ${leg}`);
  }
} finally {
  if (values.keep === true) process.stdout.write(`kept ${RUN} on the target (no rollback)\n`);
  else rollbackTarget();
}
process.stdout.write(
  `\nverify-machines-target: ${failed() === 0 ? 'all checks passed' : `${String(failed())} failed`}\n`,
);
process.exitCode = failed() === 0 ? 0 : 1;
