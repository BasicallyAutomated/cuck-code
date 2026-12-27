/**
 * A command ending in a bare `&` (`npx serve &`, `nohup node app.js &`) leaves its process to the call's shell, and the
 * sandbox ends that process group when the call ends: the server is gone by the next call. `withoutTrailingAmpersand`
 * finds that `&` (outside quotes, not `&&`, not a redirection like `>&` or `&>`, not escaped) so `run_command` can start
 * the command as a background process instead, which does outlive the call.
 */
export function withoutTrailingAmpersand(command: string): string | null {
  const text = command.trimEnd();
  if (!text.endsWith('&')) return null;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < text.length - 1; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '\\') i += 1;
    else if (ch === '"' || ch === "'") quote = ch;
  }
  if (quote !== null) return null;
  const before = text.slice(0, -1);
  if (/[&|<>\\]$/.test(before)) return null;
  const stripped = before.trimEnd();
  return stripped === '' ? null : stripped;
}
