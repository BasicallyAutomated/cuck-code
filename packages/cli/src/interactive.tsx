/** Starts the interactive session (Ink) on the real terminal and resolves with the exit code when it ends. */
import path from 'node:path';
import { render } from 'ink';
import { EXIT, type ExitCode } from './exit.ts';
import type { Runtime } from './runtime.ts';
import type { Painter } from './terminal/colors.ts';
import { App } from './tui/App.tsx';
import { PromptHistory } from './tui/history.ts';
import { TITLE_POP, TITLE_PUSH, titleEscape } from './tui/title.ts';

const CLEAR_SCREEN = '\u001B[2J\u001B[3J\u001B[H';

export async function runInteractive(
  runtime: Runtime,
  painter: Painter,
  initialPrompt: string | null,
): Promise<ExitCode> {
  const history = await PromptHistory.load(path.join(runtime.paths.stateDir, 'history.json'));
  let code: ExitCode = EXIT.ok;
  // The window title names the session while it runs; the earlier one comes back on exit.
  const titled = process.stdout.isTTY;
  if (titled) process.stdout.write(TITLE_PUSH);
  // Raw mode before the first frame. Ink turns it on in an effect, after the prompt is drawn; a key typed in between
  // went through the terminal's line discipline, where Ctrl+D at an empty line is an end of file that never reaches
  // the app, and the session hung (pty.test.ts, t2 2026-11-19). Ink turns it off again when the session ends.
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  const instance = render(
    <App
      runtime={runtime}
      painter={painter}
      history={history}
      initialPrompt={initialPrompt}
      onExit={(exitCode) => {
        code = exitCode;
      }}
      clearScreen={() => process.stdout.write(CLEAR_SCREEN)}
      {...(titled ? { setTitle: (title: string) => process.stdout.write(titleEscape(title)) } : {})}
    />,
    // Ctrl+C is the app's (stop the turn first); Shift+Enter is told apart where the terminal supports it.
    { exitOnCtrlC: false, kittyKeyboard: { mode: 'auto' } },
  );
  try {
    await instance.waitUntilExit();
  } finally {
    if (titled) process.stdout.write(TITLE_POP);
  }
  return code;
}
