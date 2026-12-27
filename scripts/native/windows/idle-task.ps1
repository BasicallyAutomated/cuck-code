# Reports how long the person at the console has not touched the keyboard or mouse. Runs IN THE INTERACTIVE SESSION
# (run.ps1 starts it as a scheduled task, like the GUI steps): GetLastInputInfo only sees the calling process's own
# session, so from the SSH session it would answer for nobody. Writes the idle seconds to out\idle.log and the
# exit code to out\idle.exit. PowerShell 5.1.
. (Join-Path $PSScriptRoot 'common.ps1')
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class IdleProbe {
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO i);
  [DllImport("kernel32.dll")] static extern uint GetTickCount();
  public static long IdleMs() {
    LASTINPUTINFO i = new LASTINPUTINFO(); i.cbSize = (uint)Marshal.SizeOf(i);
    if (!GetLastInputInfo(ref i)) return -1;
    return (long)(uint)(GetTickCount() - i.dwTime);
  }
}
'@
$ms = [IdleProbe]::IdleMs()
if ($ms -lt 0) { $seconds = -1 } else { $seconds = [math]::Floor($ms / 1000) }
Set-Content -Path (Join-Path $Out 'idle.log') -Value $seconds
Set-Content -Path (Join-Path $Out 'idle.exit') -Value 0
