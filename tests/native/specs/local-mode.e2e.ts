/**
 * Desktop local mode (CAPABILITIES.code.localMode; the E2E build offers it with `?localMode`): the coding agent's
 * tools run on a real folder through the app's Rust tool host (src-tauri/tool-host via src-tauri/src/local_mode.rs).
 *
 *  - Through the real UI (Settings › Local folders): grant a folder, ask the mock agent to "fix the failing test",
 *    approve the edit and the test run in the host's own prompts — then the file is fixed ON DISK and the tests,
 *    really run by Node in that folder, pass.
 *  - At the Rust boundary, straight through IPC: a path that leaves the folder, a symlink pointing out of it and a
 *    write through `..` are refused (`outside_root`) and nothing outside is read or created; the webview cannot name
 *    the folder it is granted, nor open a dialog itself.
 *
 * The E2E build's folder picker answers with APP_E2E_LOCAL_FOLDER (set by tests/native/wdio.conf.ts) instead of the
 * native dialog, which WebDriver cannot drive; release builds have no such seam (`cfg(feature = "e2e")`).
 */
import { mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { $, browser, expect } from '@wdio/globals';
import { DEFAULT_FEATURE } from '../../../config/features.ts';
import { en } from '../../../src/copy/en/index.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { LOCAL_TEST_COMMAND, writeLocalProject } from '../../fixtures/local-project.ts';
import { buttonNamed, cspViolationCount, openRoute } from '../app.ts';

const FOLDER = process.env['APP_E2E_LOCAL_FOLDER'] ?? '';
const OUTSIDE = path.join(path.dirname(FOLDER), 'outside-secret.txt');
const SECTION = '#settings-shell-local-folders';
const copy = en.localMode;
const TURN_TIMEOUT_MS = 90_000;
/** The folder as the app shows it (the host keeps the real path). */
let shownFolder = '';

/** The literal of a copy string with `{name}` placeholders filled. */
function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}

async function sectionText(): Promise<string> {
  return $(SECTION).getText();
}

async function waitForText(text: string, what: string, timeout = 30_000): Promise<void> {
  await browser.waitUntil(async () => (await sectionText()).includes(text), {
    timeout,
    timeoutMsg: `${what}: "${text}" never showed in Settings › Local folders`,
  });
}

/** A button of the Local folders section (the page has other "Save" and "Run" buttons: Settings › Approvals, …). */
function sectionButton(name: string): Promise<WebdriverIO.Element> {
  return buttonNamed(name, SECTION);
}

/** The folder's saved test command, as the host holds it. */
async function savedTestCommand(): Promise<string | null> {
  return await browser.execute(async () => {
    const { invoke } = (
      window as unknown as {
        __TAURI__: { core: { invoke: (command: string) => Promise<unknown> } };
      }
    ).__TAURI__.core;
    const folders = (await invoke('local_folders')) as readonly { settings: { testCommand: string | null } }[];
    return folders[0]?.settings.testCommand ?? null;
  });
}

/** The input of the field labelled `label` (FieldBase renders a <label for>). */
async function fieldNamed(label: string): Promise<WebdriverIO.Element> {
  return $(`//input[@id=//label[normalize-space(.)='${label}']/@for]`).getElement();
}

/** Answers the host's pending prompt asking `question` with `answer`. */
async function answerPrompt(question: string, answer: string): Promise<void> {
  await waitForText(question, 'the permission prompt', TURN_TIMEOUT_MS);
  const group = await $(`${SECTION} [role="group"][aria-label="${question}"]`).getElement();
  const button = await group.$(`button=${answer}`).getElement();
  await button.click();
}

interface IpcOutcome {
  readonly ok: boolean;
  readonly code?: string;
  readonly value?: unknown;
}

/** Runs local-mode commands from the webview's own IPC (the E2E build has the global API). */
async function ipc(steps: string, projectId: string): Promise<readonly IpcOutcome[]> {
  // browser.execute's typing wraps an async script's promise once more; it resolves to the script's value.
  return await browser.execute(
    async (script: string, project: string) => {
      const core = (window as unknown as { __TAURI__: { core: Record<string, unknown> } }).__TAURI__.core as {
        invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
        Channel: new () => unknown;
      };
      const results: { ok: boolean; code?: string; value?: unknown }[] = [];
      const run = async (command: string, args: Record<string, unknown>): Promise<unknown> => {
        try {
          const value = await core.invoke(command, args);
          results.push({ ok: true, value });
          return value;
        } catch (error) {
          results.push({ ok: false, code: String(error) });
          return null;
        }
      };
      // The grant first (the E2E picker answers with the test folder), so this case stands on its own.
      await run('local_grant_folder', { projectId: project, title: 'Local folder' });
      const opened = (await run('local_open', { projectId: project, onEvent: new core.Channel() })) as {
        handle: string;
      } | null;
      const handle = opened?.handle ?? '';
      // Edits without a prompt (nobody answers here): what must stop them is confinement, not the user.
      await run('local_set_mode', { handle, mode: 'acceptEdits' });
      let counter = 0;
      const call = (tool: string, input: Record<string, unknown>) => {
        counter += 1;
        return run('local_call', {
          handle,
          call: { id: `escape-${String(counter)}`, tool, input },
          onEvent: new core.Channel(),
        });
      };
      for (const line of script.split('\n').filter(Boolean)) {
        const [kind, ...rest] = line.split(' ');
        const payload = JSON.parse(rest.join(' ')) as Record<string, unknown>;
        if (kind === 'call') await call(payload['tool'] as string, payload['input'] as Record<string, unknown>);
        else await run(kind ?? '', payload);
      }
      await run('local_close', { handle });
      return results;
    },
    steps,
    projectId,
  );
}

/** Forgets every grant (the app's data folder outlives a run): each case starts with no folder granted. */
async function revokeAll(): Promise<void> {
  await browser.execute(async () => {
    const { invoke } = (
      window as unknown as {
        __TAURI__: { core: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> } };
      }
    ).__TAURI__.core;
    const folders = (await invoke('local_folders')) as readonly { projectId: string }[];
    for (const folder of folders) await invoke('local_revoke_folder', { projectId: folder.projectId });
  });
}

describe('desktop local mode', () => {
  before(async () => {
    if (FOLDER === '') throw new Error('APP_E2E_LOCAL_FOLDER is not set (tests/native/wdio.conf.ts sets it)');
    await writeLocalProject(FOLDER);
    await rm(OUTSIDE, { force: true });
    await writeFile(OUTSIDE, 'top secret\n');
    await rm(path.join(path.dirname(FOLDER), 'escaped.txt'), { force: true });
    shownFolder = await realpath(FOLDER);
  });

  it('grants a folder, and the agent fixes the failing test on disk once the edit and the test run are allowed', async () => {
    // A tab's own URL: the root redirects to it and would drop the query.
    await openRoute(DEFAULT_FEATURE, undefined, { localMode: '', settings: '' });
    await revokeAll();
    await openRoute(DEFAULT_FEATURE, undefined, { localMode: '', settings: '' });
    await $(SECTION).waitForDisplayed({ timeout: 30_000, timeoutMsg: 'Settings › Local folders never showed' });

    await (await sectionButton(copy.settings.choose)).click();
    await waitForText(shownFolder, 'the granted folder');

    const testCommand = await fieldNamed(copy.settings.testCommand.label);
    await testCommand.setValue(LOCAL_TEST_COMMAND);
    await (await sectionButton(copy.settings.saveTestCommand)).click();
    await browser.waitUntil(async () => (await savedTestCommand()) === LOCAL_TEST_COMMAND, {
      timeout: 10_000,
      timeoutMsg: 'the test command was never saved',
    });

    await (await sectionButton(copy.drive.show)).click();
    expect(await (await fieldNamed(copy.drive.prompt)).getValue()).toBe(copy.drive.defaultPrompt);
    await (await sectionButton(copy.drive.run)).click();

    await answerPrompt(fill(copy.drive.permission.edit, { target: 'src/math.ts' }), copy.drive.permission.allowOnce);
    await answerPrompt(
      fill(copy.drive.permission.execute, { target: LOCAL_TEST_COMMAND }),
      copy.drive.permission.allowOnce,
    );
    await waitForText(fill(copy.drive.tests.passed, { passed: '3', total: '3' }), 'the test run', TURN_TIMEOUT_MS);
    await waitForText(copy.drive.done, 'the reply', TURN_TIMEOUT_MS);

    const fixed = await readFile(path.join(FOLDER, 'src/math.ts'), 'utf8');
    expect(fixed).toContain('return a + b;');
    expect(fixed).not.toContain('export function add(a: number, b: number): number {\n  return a - b;');
    expect(await cspViolationCount()).toBe(0);
  });

  it('refuses paths that leave the folder at the Rust boundary, and the webview cannot pick the folder itself', async () => {
    await mkdir(FOLDER, { recursive: true });
    await rm(path.join(FOLDER, 'link-out.txt'), { force: true });
    await symlink(OUTSIDE, path.join(FOLDER, 'link-out.txt'));
    const steps = [
      `call ${JSON.stringify({ tool: 'fs.read', input: { path: '../outside-secret.txt' } })}`,
      `call ${JSON.stringify({ tool: 'fs.read', input: { path: OUTSIDE } })}`,
      `call ${JSON.stringify({ tool: 'fs.read', input: { path: 'link-out.txt' } })}`,
      `call ${JSON.stringify({ tool: 'fs.write', input: { path: '../escaped.txt', content: 'x' } })}`,
      `call ${JSON.stringify({ tool: 'fs.write', input: { path: 'link-out.txt', content: 'pwned' } })}`,
      `call ${JSON.stringify({ tool: 'cmd.run', input: { command: 'cat ../outside-secret.txt', cwd: '..' } })}`,
      `local_grant_folder ${JSON.stringify({ projectId: 'proj-escape', title: 't', path: '/' })}`,
      `local_folders {}`,
      `plugin:dialog|open ${JSON.stringify({ options: { directory: true } })}`,
    ].join('\n');
    const results = await ipc(steps, SAMPLE_PROJECT_ID);
    // The grant, local_open and the mode, then the six calls: every one answered by the host with `outside_root`.
    expect(results.slice(0, 3).map((result) => result.ok)).toEqual([true, true, true]);
    const calls = results.slice(3, 9).map((result) => result.value as { ok: boolean; error?: { code: string } });
    expect(calls.map((result) => [result.ok, result.error?.code])).toEqual(Array(6).fill([false, 'outside_root']));
    // The grant takes no path from the webview: it is the picker's folder, whatever the arguments say.
    const granted = results[9]?.value as { path: string } | null;
    expect(granted?.path).toBe(shownFolder);
    const folders = results[10]?.value as readonly { projectId: string; path: string }[];
    expect(folders.every((folder) => folder.path === shownFolder)).toBe(true);
    // No dialog permission is granted to the webview.
    expect(results[11]).toMatchObject({ ok: false });
    expect(results[11]?.code).toMatch(/not allowed/i);
    expect(await readFile(OUTSIDE, 'utf8')).toBe('top secret\n');
    await expect(readFile(path.join(path.dirname(FOLDER), 'escaped.txt'), 'utf8')).rejects.toThrow();
  });
});
