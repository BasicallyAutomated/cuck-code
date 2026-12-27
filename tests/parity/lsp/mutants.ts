/**
 * The language-server tools' mutants (A5.4). Each breaks ONE wire in the hosts' source, runs the parity suite
 * (./lsp.test.ts, ./runtime.test.ts) against it and restores the file; a mutant the suite does not catch is a claim
 * with no test. The unmutated tree runs first as the control (it must pass).
 *
 *   node tests/parity/lsp/mutants.ts                 the TypeScript host's mutants (Node host, in process and wired)
 *   node tests/parity/lsp/mutants.ts --rust <dir>    also the Rust host's, rebuilding its binary into <dir> per mutant
 *
 * It edits source: run it alone in a worktree (through `heavy` or `rq`), never beside another run in the same tree.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './fixture.ts';

interface Mutant {
  readonly name: string;
  readonly file: string;
  readonly from: string;
  readonly to: string;
  readonly host: 'node' | 'rust';
}

const T = 'packages/tool-host/src/';
const R = 'src-tauri/tool-host/src/';

const MUTANTS: readonly Mutant[] = [
  {
    name: 'diagnostics from a stale snapshot (a publish older than the last sync counts)',
    file: `${T}lsp/client.ts`,
    from: 'if (published === undefined || published.seq <= document.syncedAt) return null;',
    to: 'if (published === undefined) return null;',
    host: 'node',
  },
  {
    name: 'a changed file is never handed to the server again',
    file: `${T}lsp/client.ts`,
    from: 'if (known?.etag === etag) return false;',
    to: 'if (known !== undefined) return false;',
    host: 'node',
  },
  {
    name: 'a location outside the project is answered with its path',
    file: `${T}lsp/convert.ts`,
    from: 'if (!fold(absolute).startsWith(fold(prefix))) continue;',
    to: 'if (!fold(absolute).startsWith(fold(prefix))) return absolute;',
    host: 'node',
  },
  {
    name: "the lsp tools skip the file tools' path check",
    file: `${T}lsp/tools.ts`,
    from: 'const rel = deps.filePath(path);\n    const spec = deps.servers.specFor(rel);\n    if (spec === null) {\n      throw',
    to: 'const rel = path;\n    const spec = deps.servers.specFor(rel);\n    if (spec === null) {\n      throw',
    host: 'node',
  },
  {
    name: 'the capability announced on a host that lacks it',
    file: `${T}host/dispatch.ts`,
    from: "if (tool.startsWith('lsp.')) return lsp.announced;",
    to: "if (tool.startsWith('lsp.')) return true;",
    host: 'node',
  },
  {
    name: 'diagnostics after edits not fed to the model',
    file: 'packages/agent-runtime/src/loop.ts',
    from: 'const ran = await withEditDiagnostics(hooked, ports, signal);',
    to: 'const ran = hooked;',
    host: 'node',
  },
  {
    name: 'rust: diagnostics from a stale snapshot',
    file: `${R}lsp/client.rs`,
    from: 'published.seq > document.synced_at',
    to: 'published.seq > 0',
    host: 'rust',
  },
  {
    name: 'rust: a location outside the project is answered with its path',
    file: `${R}lsp/convert.rs`,
    from: 'if !fold(&absolute).starts_with(&fold(&prefix)) {\n            continue;\n        }',
    to: 'if !fold(&absolute).starts_with(&fold(&prefix)) {\n            return Some(absolute.clone());\n        }',
    host: 'rust',
  },
  {
    name: 'rust: the capability announced on a host that lacks it',
    file: `${R}host.rs`,
    from: 'if tool.starts_with("lsp.") {\n                    lsp.is_some()',
    to: 'if tool.starts_with("lsp.") {\n                    true',
    host: 'rust',
  },
];

const args = process.argv.slice(2);
const rustIndex = args.indexOf('--rust');
const rustTarget = rustIndex >= 0 ? args[rustIndex + 1] : undefined;
const rustBin =
  rustTarget === undefined
    ? undefined
    : path.join(rustTarget, 'debug', process.platform === 'win32' ? 'tool-host.exe' : 'tool-host');

function buildRust(): boolean {
  if (rustTarget === undefined) return true;
  const built = spawnSync('cargo', ['build', '--locked', '-p', 'app-tool-host', '--bin', 'tool-host'], {
    cwd: path.join(REPO_ROOT, 'src-tauri'),
    env: { ...process.env, CARGO_TARGET_DIR: rustTarget },
    stdio: 'inherit',
  });
  return built.status === 0;
}

function suite(host: Mutant['host'] | 'control'): number {
  const filter = host === 'rust' ? ['-t', 'rust host'] : [];
  const result = spawnSync('pnpm', ['exec', 'vitest', 'run', '--project', 'node', 'tests/parity/lsp', ...filter], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...(rustBin === undefined ? {} : { TOOL_HOST_RUST_BIN: rustBin }) },
    stdio: 'ignore',
  });
  return result.status ?? 1;
}

if (!buildRust()) {
  console.error('mutants: the Rust host did not build');
  process.exit(2);
}
if (suite('control') !== 0) {
  console.error('mutants: the control run (no mutant) failed; fix the suite first');
  process.exit(2);
}
console.log('control: the unmutated tree passes');

let survived = 0;
let caught = 0;
for (const mutant of MUTANTS) {
  if (mutant.host === 'rust' && rustTarget === undefined) continue;
  const file = path.join(REPO_ROOT, mutant.file);
  const original = readFileSync(file, 'utf8');
  if (!original.includes(mutant.from)) {
    console.error(`mutants: "${mutant.name}" no longer matches ${mutant.file}; update it`);
    process.exit(2);
  }
  writeFileSync(file, original.replace(mutant.from, mutant.to));
  let status: number;
  try {
    if (mutant.host === 'rust' && !buildRust()) {
      console.error(`mutants: "${mutant.name}" does not build; a mutant must compile to mean anything`);
      process.exitCode = 2;
      break;
    }
    status = suite(mutant.host);
  } finally {
    writeFileSync(file, original);
  }
  if (status === 0) {
    survived += 1;
    console.log(`SURVIVED  ${mutant.name}`);
  } else {
    caught += 1;
    console.log(`caught    ${mutant.name}`);
  }
}
if (rustTarget !== undefined && !buildRust()) process.exit(2);
console.log(`mutants: ${String(caught)} caught, ${String(survived)} survived`);
process.exit(process.exitCode === 2 ? 2 : survived === 0 ? 0 : 1);
