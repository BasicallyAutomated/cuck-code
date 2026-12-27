/**
 * The Windows Credential Manager as a keychain for ONE value per target (the app secret, ./app-secret.ts), through
 * PowerShell and the Win32 `Cred*W` calls. Like `secret-tool` on Linux, the value travels on stdin and stdout only,
 * never in argv (`ps` and the event log see the command line): the script itself carries the target name and nothing
 * secret, and goes as `-EncodedCommand`. A generic credential, persisted for this user on this machine.
 *
 * Exit codes of the script: 0 done, 3 no such credential, anything else a failure (the keychain is not usable here).
 * The script builder is unit-tested; on real Windows the scripts parse and the type compiles (verify-windows-credentials
 * probe). Reading and writing a credential on real Windows has not run: the only Windows rig signs in as its owner.
 */
import { execFile } from 'node:child_process';

const SOURCE = String.raw`
using System; using System.Runtime.InteropServices; using System.Text;
public static class AppCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct CREDENTIAL {
    public uint Flags; public uint Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize; public IntPtr CredentialBlob; public uint Persist;
    public uint AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredWrite(ref CREDENTIAL credential, uint flags);
  [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredRead(string target, uint type, uint flags, out IntPtr credential);
  [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredDelete(string target, uint type, uint flags);
  [DllImport("advapi32.dll")] private static extern void CredFree(IntPtr buffer);
  public static void Write(string target, string value) {
    byte[] bytes = Encoding.UTF8.GetBytes(value);
    IntPtr blob = Marshal.AllocHGlobal(bytes.Length);
    try {
      Marshal.Copy(bytes, 0, blob, bytes.Length);
      CREDENTIAL c = new CREDENTIAL();
      c.Type = 1; c.TargetName = target; c.CredentialBlobSize = (uint)bytes.Length; c.CredentialBlob = blob;
      c.Persist = 2; c.UserName = Environment.UserName;
      if (!CredWrite(ref c, 0)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    } finally { Marshal.FreeHGlobal(blob); }
  }
  public static string Read(string target) {
    IntPtr p;
    if (!CredRead(target, 1, 0, out p)) {
      int e = Marshal.GetLastWin32Error();
      if (e == 1168) return null;
      throw new System.ComponentModel.Win32Exception(e);
    }
    try {
      CREDENTIAL c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      byte[] b = new byte[c.CredentialBlobSize];
      Marshal.Copy(c.CredentialBlob, b, 0, b.Length);
      return Encoding.UTF8.GetString(b);
    } finally { CredFree(p); }
  }
  public static void Delete(string target) {
    if (!CredDelete(target, 1, 0)) {
      int e = Marshal.GetLastWin32Error();
      if (e == 1168) return;
      throw new System.ComponentModel.Win32Exception(e);
    }
  }
}
`;

export type CredentialOp = 'read' | 'write' | 'delete';

/** Target names are ours (service + a hash), but they are quoted into a script: only a plain alphabet passes. */
const TARGET = /^[A-Za-z0-9._:/-]{1,200}$/;

/** The PowerShell script for one operation on `target`. It never contains the value. */
export function credentialScript(op: CredentialOp, target: string): string {
  if (!TARGET.test(target)) throw new Error('a credential target outside the plain alphabet');
  const body = {
    write: `$v = [Console]::In.ReadToEnd(); [AppCred]::Write('${target}', $v); exit 0`,
    read: `$r = [AppCred]::Read('${target}'); if ($null -eq $r) { exit 3 }; [Console]::Out.Write($r); exit 0`,
    delete: `[AppCred]::Delete('${target}'); exit 0`,
  }[op];
  return `${credentialPrelude()}${body}\n`;
}

/** What every script starts with: stop on any error, and the `AppCred` type compiled in. No target, no value. */
export const credentialPrelude = (): string =>
  `$ErrorActionPreference = 'Stop'\nAdd-Type -TypeDefinition @'\n${SOURCE}\n'@\n`;

/** The PowerShell argv for a script: no profile, no prompt, the script base64 (UTF-16LE) as PowerShell wants it. */
export function powershellArgs(script: string): string[] {
  return [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ];
}

function run(script: string, input?: string): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      'powershell.exe',
      powershellArgs(script),
      { encoding: 'utf8', timeout: 30_000, windowsHide: true },
      (error, stdout) => {
        const raw = error === null ? 0 : (error as { code?: unknown }).code;
        resolve({ code: typeof raw === 'number' ? raw : 127, stdout });
      },
    );
    child.stdin?.end(input ?? '');
  });
}

/** One value in the Windows Credential Manager. */
export class WindowsCredential {
  readonly #target: string;
  constructor(target: string) {
    credentialScript('read', target); // refuses a bad target now, not at first use
    this.#target = target;
  }
  /** The value; null when there is none; throws when the Credential Manager cannot be used. */
  async read(): Promise<string | null> {
    const result = await run(credentialScript('read', this.#target));
    if (result.code === 3) return null;
    if (result.code !== 0) throw new Error('the Windows Credential Manager could not be read');
    return result.stdout;
  }
  async write(value: string): Promise<void> {
    const result = await run(credentialScript('write', this.#target), value);
    if (result.code !== 0) throw new Error('the Windows Credential Manager refused to store the value');
  }
  /** Removes the value (nothing when there is none). */
  async remove(): Promise<void> {
    const result = await run(credentialScript('delete', this.#target));
    if (result.code !== 0) throw new Error('the Windows Credential Manager refused to remove the value');
  }
}
