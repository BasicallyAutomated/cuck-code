/**
 * The page the person's browser lands on at the end of an MCP server's sign-in (MCP_OAUTH_CALLBACK_PATH): how it went,
 * in words, and a link back into the app. Plain server-rendered HTML with every value escaped, no script, sent with a
 * CSP that allows nothing but its own inline style. It never holds a token, the code or the state.
 */
import type { AppServices } from '../../core/module.ts';

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escape = (value: string): string => value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);

export function callbackPage(
  services: Pick<AppServices, 'config'>,
  outcome: { readonly ok: boolean; readonly message: string; readonly returnTo: string | null },
): string {
  const back =
    outcome.returnTo !== null && /^\/(?!\/)[^\s\\]*$/.test(outcome.returnTo)
      ? new URL(outcome.returnTo, services.config.APP_URL).href
      : null;
  const title = outcome.ok ? 'Signed in' : 'The sign-in did not finish';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escape(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem}</style>
</head>
<body>
<h1>${escape(title)}</h1>
<p>${escape(outcome.message)}</p>
${back === null ? '' : `<p><a href="${escape(back)}">${escape(`Back to ${services.config.APP_NAME}`)}</a></p>`}
</body>
</html>
`;
}
