/**
 * Checking kits (A4g.5; DESIGN § Tests it designs for itself): for a repetitive job the agent first builds its own
 * kit — fixtures, golden outputs, a reference SUBJECT (the job done right on the fixtures) and a CHECK script that
 * compares — and the verifier's mutation testing (../verifier/mutation.ts) proves the kit catches mistakes before
 * the job loops item by item against it. The kit is kept with the workflow, so the next batch reuses it as proven.
 *
 * A kit is refused when its check fails on the unmutated subject, when any mutant the agent planted survives, or
 * when the check catches none of the verifier's own mutants (it proves nothing). Pure here: the host writes the files
 * into the sandbox and runs the checks (the server: server/features/workflows/kits.ts).
 */
import { textMutator, type Mutant, type Mutator } from '../verifier/mutants.ts';
import type { MutationReport } from '../contract/done.ts';

/**
 * Where a kit's files live in the sandbox: its own scratch space, never the project's tree (a kit is the workflow's,
 * not a change to the project). A workflow's checks name it: `['node', '/tmp/workflow-kit/check.mjs', item]`.
 */
export const KIT_DIR = '/tmp/workflow-kit';
export const MAX_KIT_FILES = 64;
export const MAX_KIT_BYTES = 256 * 1024;
export const MAX_PLANTED = 32;

export interface KitFile {
  /** Relative to the kit's folder: `fixtures/a.json`, `golden/a.txt`, `subject.mjs`, `check.mjs`. */
  readonly path: string;
  readonly content: string;
}

/** A mutant the agent planted in the subject: the first `find` replaced by `replace`. */
export interface PlantedMutant {
  readonly id: string;
  readonly find: string;
  readonly replace: string;
}

export interface WorkflowKit {
  readonly files: readonly KitFile[];
  /** The reference implementation the check exercises (a kit file's path): the mutants go here. */
  readonly subject: string;
  /** The check (a kit file's path, run with `node`); it exits 0 when every fixture matches its golden. */
  readonly check: string;
  readonly planted: readonly PlantedMutant[];
}

const PATH = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}(\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}){0,3}$/;
const MUTANT_ID = /^[A-Za-z0-9_.-]{1,64}$/;

/** Why a kit is malformed, or null. */
export function kitProblem(kit: WorkflowKit): string | null {
  if (kit.files.length === 0 || kit.files.length > MAX_KIT_FILES)
    return `a kit holds 1 to ${String(MAX_KIT_FILES)} files`;
  const paths = new Set<string>();
  let bytes = 0;
  for (const file of kit.files) {
    if (!PATH.test(file.path) || file.path.includes('..')) return `${file.path} is not a path inside the kit`;
    if (paths.has(file.path)) return `${file.path} is in the kit twice`;
    paths.add(file.path);
    bytes += new TextEncoder().encode(file.content).length;
  }
  if (bytes > MAX_KIT_BYTES) return `a kit is at most ${String(MAX_KIT_BYTES / 1024)} KiB`;
  if (!paths.has(kit.subject)) return `the subject ${kit.subject} is not one of the kit's files`;
  if (!paths.has(kit.check)) return `the check ${kit.check} is not one of the kit's files`;
  if (kit.subject === kit.check) return 'the subject and the check are different files';
  if (kit.planted.length > MAX_PLANTED) return `at most ${String(MAX_PLANTED)} planted mutants`;
  const subject = kit.files.find((file) => file.path === kit.subject)?.content ?? '';
  const ids = new Set<string>();
  for (const mutant of kit.planted) {
    if (!MUTANT_ID.test(mutant.id) || ids.has(mutant.id)) return `planted mutant ids are unique names (${mutant.id})`;
    ids.add(mutant.id);
    if (mutant.find === '' || !subject.includes(mutant.find))
      return `planted mutant ${mutant.id} changes nothing in the subject`;
    if (mutant.find === mutant.replace) return `planted mutant ${mutant.id} replaces its text with itself`;
  }
  return null;
}

/** A kit file's absolute path in the sandbox (what the verifier's workspace reads and writes, and checks run). */
export const kitPath = (path: string): string => `${KIT_DIR}/${path}`;

/** Planted mutants first (each one is required to be caught), then up to `extra` of the verifier's own. */
export function kitMutator(kit: WorkflowKit, extra: number): Mutator {
  return (sources) => {
    const source = sources.find((entry) => entry.path === kitPath(kit.subject));
    if (source === undefined) return [];
    const planted: Mutant[] = kit.planted.map((mutant) => {
      const at = source.content.indexOf(mutant.find);
      return {
        id: `planted:${mutant.id}`,
        path: source.path,
        line: source.content.slice(0, at).split('\n').length,
        operator: 'planted',
        content: source.content.slice(0, at) + mutant.replace + source.content.slice(at + mutant.find.length),
      };
    });
    return [...planted, ...textMutator([source], extra)];
  };
}

export type KitVerdict =
  { readonly proven: true } | { readonly proven: false; readonly reason: string; readonly missed: readonly string[] };

/** A kit is proven only when the verifier found nothing against it and every planted mutant was caught. */
export function kitVerdict(kit: WorkflowKit, report: MutationReport, blocking: string | null): KitVerdict {
  const missed = report.surviving
    .filter((mutant) => mutant.id.startsWith('planted:'))
    .map((mutant) => mutant.id.slice('planted:'.length));
  if (report.skipped !== null) return { proven: false, reason: blocking ?? report.skipped.reason, missed };
  if (missed.length > 0)
    return {
      proven: false,
      reason: `the check misses the planted ${missed.length === 1 ? 'mutant' : 'mutants'} ${missed.join(', ')}`,
      missed,
    };
  if (blocking !== null) return { proven: false, reason: blocking, missed };
  if (report.planted < kit.planted.length) return { proven: false, reason: 'not every planted mutant ran', missed };
  return { proven: true };
}

/** Base64 characters per argument (a sandbox exec refuses an argument over 64 KiB; the pass program's own size). */
const ARG_CHUNK = 48 * 1024;
const WRITE_BOOT = String.raw`
const fs = require('node:fs'), path = require('node:path');
const payload = JSON.parse(Buffer.from(process.argv.slice(1).join(''), 'base64').toString('utf8'));
if (payload.replace) fs.rmSync(payload.dir, { recursive: true, force: true });
for (const file of payload.files) {
  const target = path.join(payload.dir, file.path);
  if (!target.startsWith(payload.dir + path.sep)) throw new Error('a kit file escapes its folder');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, file.content);
}
process.stdout.write(String(payload.files.length));
`;

/**
 * The command that writes files into a folder of the sandbox (replacing what was there): `node -e <boot> <chunks>`,
 * the files riding as base64 argument chunks, as a pass does. `dir` is absolute inside the sandbox; `replace` false
 * writes the files and leaves the rest of the folder as it is (the verifier's workspace writing one mutant).
 */
export function filesProgram(dir: string, files: readonly KitFile[], replace = true): readonly string[] {
  const bytes = new TextEncoder().encode(JSON.stringify({ dir, files, replace }));
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  const encoded = btoa(binary);
  const chunks: string[] = [];
  for (let index = 0; index < encoded.length; index += ARG_CHUNK) chunks.push(encoded.slice(index, index + ARG_CHUNK));
  return ['node', '-e', WRITE_BOOT, ...chunks];
}
