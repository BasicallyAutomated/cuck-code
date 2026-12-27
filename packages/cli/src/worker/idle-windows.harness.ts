/**
 * The Windows leg of A3.16, run through `rq run --class windows` as a user-space harness (it only reads, plus one
 * harmless key event in ITS OWN session, below; it touches no app and no setting of the owner's):
 *
 *   rq run --class windows --tier T1 --mem 2 --name cc37-idle --cwd <a folder holding idle.ts and this file> \
 *     -- node idle-windows.harness.ts
 *
 * What it proves on the real OS (the real PowerShell and user32, not canned output):
 *   1. the default probe answers three honest signals, and in Session 0 (an SSH login) the idle time is unknown, because
 *      that session cannot see the person's input (reading it anyway would call a typing person "away");
 *   2. read raw, idle time GROWS with the clock: two reads three seconds apart differ by about three seconds;
 *   3. input RESETS it: a synthetic F24 key event (no mapped function, sent into the session the harness itself runs
 *      in) brings the idle time back down. In an SSH session (Session 0) that session is not the owner's desktop, so
 *      their apps never see it; if the host does not register the event the harness says so and does not claim it;
 *   4. NEGATIVE CONTROL: with the PowerShell missing the probe answers unknown, and an unknown probe is never "away".
 * The hub-side half (an idle-only machine takes no job while its person is active) is tests/unit/fleet/policy.test.ts.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readIdleReport } from './idle.ts';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const KEY = [
  "Add-Type -TypeDefinition 'using System.Runtime.InteropServices;",
  'public static class CcKey { [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra); }\';',
  '[CcKey]::keybd_event(0x87, 0, 0, [System.UIntPtr]::Zero); [CcKey]::keybd_event(0x87, 0, 2, [System.UIntPtr]::Zero)',
].join(' ');

function sendF24(): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', KEY], { windowsHide: true }, (error) => {
      if (error === null) resolve();
      else reject(new Error(error.message));
    });
  });
}

const session0 = await readIdleReport();
console.log('default probe:', JSON.stringify(session0));
assert.equal(process.platform, 'win32', 'run this on Windows');
assert.ok(session0.screenLocked === null || typeof session0.screenLocked === 'boolean');
// An SSH login is Session 0: it cannot see the person's input, and the probe must not pretend it can.
const inSession0 = session0.inputIdleSeconds === null;
console.log(inSession0 ? 'session 0: the idle time is unknown by design, never "away"' : 'interactive session');

// The call itself, read raw (interactiveOnly false): real PowerShell, real user32.
const first = await readIdleReport({ interactiveOnly: false });
console.log('raw probe:', JSON.stringify(first));
assert.ok(
  first.inputIdleSeconds !== null && Number.isInteger(first.inputIdleSeconds),
  'GetLastInputInfo answered nothing',
);
await sleep(3000);
const second = await readIdleReport({ interactiveOnly: false });
const grew = (second.inputIdleSeconds ?? 0) - first.inputIdleSeconds;
console.log(`idle grew by ${String(grew)} s over 3 s of clock`);
assert.ok(grew >= 2 && grew <= 5, `idle time should grow with the clock (grew ${String(grew)})`);

await sendF24();
const third = await readIdleReport({ interactiveOnly: false });
console.log(`after a synthetic key: ${JSON.stringify(third)}`);
const reset = third.inputIdleSeconds !== null && third.inputIdleSeconds < (second.inputIdleSeconds ?? 0);
console.log(
  reset
    ? 'input reset the idle time: the signal follows input'
    : 'this session did not register the synthetic key (not claimed)',
);
if (reset) assert.ok(third.inputIdleSeconds <= 2, 'input should bring idle time to about zero');

const mute = await readIdleReport({ exec: () => Promise.resolve(null) });
assert.equal(mute.inputIdleSeconds, null);
assert.equal(mute.screenLocked, null);
console.log('negative control: without the PowerShell every signal is unknown');
console.log(`PASS idle-windows (reset observed: ${String(reset)})`);
