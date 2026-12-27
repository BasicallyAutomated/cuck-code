/**
 * The far side of verify-tui-clipboard (A2.42): copies its argument exactly as the terminal UI's Ctrl+Y does
 * (packages/cli/src/tui/clipboard.ts › copyToClipboard, onto stdout, reading this process's environment), then
 * waits a moment so the terminal has the bytes before the session ends.
 *
 *   node scripts/verify/lib/osc52-emit.ts <base64 of the text> [--raw]
 *
 * `--raw` is the mutant: it prints the text itself instead of the escape (what a TUI without OSC 52 would do).
 */
import { copyToClipboard } from '../../../packages/cli/src/tui/clipboard.ts';

const [encoded = '', mode] = process.argv.slice(2);
const text = Buffer.from(encoded, 'base64').toString('utf8');
if (mode === '--raw') process.stdout.write(`${text}\n`);
else if (!copyToClipboard(text, (bytes) => process.stdout.write(bytes))) process.exit(2);
setTimeout(() => process.exit(0), 600);
