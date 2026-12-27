/**
 * copy_files' many-files road into a command-only machine (`FileHost.receive`, packages/agent-runtime/src/tools/
 * machines/copy.ts): an AutoHUB agent's SSH, where every command is a fresh SSH session at the hub (about a second),
 * carries no stdin and at most APP_LINK_MAX_SSH_COMMAND characters (the hub drops a longer one unanswered). One command
 * per file (2026-12-01: 6–7 commands a file, 5–6 s each) is what this replaces:
 *
 *  1. ONE manifest (index, executable, size, SHA-256 and path of every file; gzip, base64) goes over, and ONE command
 *     answers which files are already there with the same size and hash.
 *  2. The rest go as a tar archive (members named by their index: no path rides the archive), gzip'd, base64'd in
 *     pieces that each fit one command; ONE command unpacks it into a staging folder, checks every member's SHA-256
 *     against the manifest and only then moves it to its name (the executable bit set, a stale `.cuck-part` dropped).
 *
 * A small copy is one command for each step. Pieces are written whole (a temp name, then `mv`) into a folder named by
 * the archive's own hash, so asking for the same copy again finds them and sends only the missing ones (resume).
 * Nothing at the destination is deleted but the staging folder (`.cuck-copy-<manifest hash>` in it), once the copy is
 * in place. Files bigger than BULK_FILE_MAX, and any this does not settle, are left to the one-by-one copy.
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { APP_LINK_MAX_SSH_COMMAND } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { BulkFile, FileHost } from '../../../../packages/agent-runtime/src/tools/machines/copy.ts';
import { DECODE, HASH, quote, type ScriptRun } from './remote.ts';

/** A file bigger than this goes one by one (its partial resumes by the byte). */
export const BULK_FILE_MAX = 1024 * 1024;
/** One archive holds at most this many bytes of files, and this many files (its answer stays under 64 KiB). */
export const BULK_ARCHIVE_BYTES = 2 * 1024 * 1024;
export const BULK_ARCHIVE_FILES = 2000;
/** Room left in every command under the hub's cap. */
const MARGIN = 64;

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** A plain ustar archive of `entries` (mode 0644, owner 0, mtime 0: the same files make the same bytes). */
export function tarOf(entries: readonly { readonly name: string; readonly bytes: Uint8Array }[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100, 'ascii');
    header.write('0000644\0', 100, 'ascii');
    header.write('0000000\0', 108, 'ascii');
    header.write('0000000\0', 116, 'ascii');
    header.write(`${entry.bytes.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
    header.write('00000000000\0', 136, 'ascii');
    header.write('        ', 148, 'ascii');
    header.write('0', 156, 'ascii');
    header.write('ustar\0', 257, 'ascii');
    header.write('00', 263, 'ascii');
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    blocks.push(header, Buffer.from(entry.bytes), Buffer.alloc((512 - (entry.bytes.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

/** Reads the manifest's lines (`index`, `x`, `size`, `sha`, `path`, tab-separated) as `$i $x $s $c $p`. */
const EACH = `while IFS="$t" read -r i x s c p; do`;

/** The check: one `=` (already there) or `+` (to send) per manifest line, in order, then `end` (no stage left when nothing goes in an archive). */
const checkScript = (stage: string): string =>
  [
    `gzip -dc ${stage}/m.gz > ${stage}/m || exit 4`,
    'n=0',
    EACH,
    `  if [ -f "./$p" ] && [ "$(wc -c < "./$p" | tr -d ' ')" = "$s" ] && [ "$(h < "./$p" | cut -c1-64)" = "$c" ]; then printf =; else printf +; [ "$s" -gt ${String(BULK_FILE_MAX)} ] || n=1; fi`,
    `done < ${stage}/m`,
    `[ "$n" = 1 ] || rm -rf ${stage}`,
    `printf '\\nend\\n'`,
  ].join('\n');

/** The unpack: `+i` for each member named after its hash matched, `!i` for one that did not, then `end`. */
const unpackScript = (stage: string, archive: string, last: boolean): string =>
  [
    `X=${stage}/x${archive}; rm -rf "$X"; mkdir -p "$X" || exit 4`,
    `gzip -dc ${stage}/a${archive} | (cd "$X" && tar -xmf -) || exit 4`,
    EACH,
    '  f="$X/$i"; [ -f "$f" ] || continue',
    `  if [ "$(h < "$f" | cut -c1-64)" = "$c" ] && [ ! -d "./$p" ] && mkdir -p "$(dirname "./$p")" && mv -f "$f" "./$p"; then`,
    `    [ "$x" != 1 ] || chmod +x "./$p"; rm -f "./$p.cuck-part"; printf '+%s\\n' "$i"`,
    `  else printf '!%s\\n' "$i"; fi`,
    `done < ${stage}/m`,
    last ? `rm -rf ${stage}` : `rm -rf "$X" ${stage}/a${archive}`,
    `printf 'end\\n'`,
  ].join('\n');

/**
 * `receive` for a command-only road (`run`: one command, its stdout back), into `to` under `root`. Every command fits
 * the hub's cap; the caller holds one lease for all of them (./tool-port.ts).
 */
export function bulkReceiver(
  run: (command: string, signal: AbortSignal) => Promise<ScriptRun>,
  options: { readonly label: string; readonly root: string },
): NonNullable<FileHost['receive']> {
  return async (to, files, io, signal) => {
    const lines = files.map(
      (file) =>
        `${String(file.index)}\t${file.executable ? '1' : '0'}\t${String(file.size)}\t${file.sha256}\t${file.path}\n`,
    );
    if (lines.some((line) => line.split('\t').length !== 5 || line.indexOf('\n') !== line.length - 1)) return;
    const manifest = gzipSync(lines.join(''));
    const stage = `.cuck-copy-${sha(manifest).slice(0, 16)}`;
    const prelude = [
      'exec 2>/dev/null',
      `mkdir -p ${quote(options.root)} && cd ${quote(options.root)} || exit 3`,
      `mkdir -p ${quote(to)} && cd ${quote(to)} || exit 3`,
      HASH,
      DECODE,
      `t=$(printf '\\t')`,
    ].join('\n');
    const must = async (body: string): Promise<string> => {
      const command = `${prelude}\n${body}`;
      if (command.length > APP_LINK_MAX_SSH_COMMAND) throw new Error(`${options.label}: a copy command too long`);
      const result = await run(command, signal);
      if (result.exitCode !== 0)
        throw new Error(
          `${options.label}: ${(result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 400)}`,
        );
      return result.stdout;
    };
    /** `bytes` as `<stage>/<name>`, then `then`: in one command when it fits, else in pieces (those there kept). */
    const deliver = async (
      name: string,
      bytes: Uint8Array,
      then: string,
    ): Promise<{ out: string; resumed: boolean }> => {
      const text = Buffer.from(bytes).toString('base64');
      const inline = `mkdir -p ${stage} && printf '%s' '${text}' | dec > ${stage}/${name} || exit 4\n${then}`;
      if (prelude.length + 1 + inline.length + MARGIN <= APP_LINK_MAX_SSH_COMMAND)
        return { out: await must(inline), resumed: false };
      const dir = `${stage}/${name}.d`;
      const piece = (index: number, chunk: string): string => {
        const n = String(index).padStart(6, '0');
        return `mkdir -p ${dir} && printf '%s' '${chunk}' > ${dir}/t${n} && mv -f ${dir}/t${n} ${dir}/p${n}`;
      };
      const room = APP_LINK_MAX_SSH_COMMAND - prelude.length - 1 - piece(0, '').length - MARGIN;
      const size = Math.floor(room / 4) * 4;
      if (size < 1024) throw new Error(`${options.label}: its path leaves no room for a copy command`);
      const have = new Set((await must(`ls ${dir} 2>/dev/null; true`)).split('\n').map((line) => line.trim()));
      let resumed = false;
      for (let index = 0; index * size < text.length; index += 1) {
        signal.throwIfAborted();
        if (have.has(`p${String(index).padStart(6, '0')}`)) {
          resumed = true;
          continue;
        }
        await must(piece(index, text.slice(index * size, (index + 1) * size)));
      }
      return { out: await must(`cat ${dir}/p* | dec > ${stage}/${name} && rm -rf ${dir} || exit 4\n${then}`), resumed };
    };

    const checked = (await deliver('m.gz', manifest, checkScript(stage))).out.split('\n');
    const marks = checked[0] ?? '';
    if (marks.length !== files.length || checked[1] !== 'end')
      throw new Error(`${options.label}: the manifest check did not answer`);
    const needed: BulkFile[] = [];
    files.forEach((file, at) => {
      if (marks[at] === '=') io.done(file, 'already');
      else if (file.size <= BULK_FILE_MAX) needed.push(file);
    });
    const batches: BulkFile[][] = [];
    for (const file of needed) {
      const open = batches.at(-1);
      const bytes = open?.reduce((total, one) => total + one.size, 0) ?? Infinity;
      if (open === undefined || open.length >= BULK_ARCHIVE_FILES || bytes + file.size > BULK_ARCHIVE_BYTES)
        batches.push([file]);
      else open.push(file);
    }
    for (const [at, batch] of batches.entries()) {
      signal.throwIfAborted();
      const entries: { name: string; bytes: Uint8Array }[] = [];
      for (const file of batch) entries.push({ name: String(file.index), bytes: await io.bytesOf(file) });
      const archive = gzipSync(tarOf(entries));
      const id = sha(archive).slice(0, 16);
      const { out, resumed } = await deliver(`a${id}`, archive, unpackScript(stage, id, at === batches.length - 1));
      const byIndex = new Map(batch.map((file) => [String(file.index), file]));
      for (const line of out.split('\n')) {
        const file = line.startsWith('+') ? byIndex.get(line.slice(1)) : undefined;
        if (file !== undefined) io.done(file, resumed ? 'resumed' : 'written');
      }
    }
  };
}
