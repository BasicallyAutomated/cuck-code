# Release smoke on a real Windows desktop: runs IN THE INTERACTIVE SESSION (run.ps1 -Step smoke starts it as a
# scheduled task). PowerShell 5.1. Writes out\smoke.log, out\uia-*.txt and the exit code to out\smoke.exit.
#   1. the NSIS installer, silent per-user (/S): exe, uninstall entry, shortcuts
#   2. the INSTALLED exe, stdout/stderr redirected to files: <= 60 s for the app-ready line in stdout or the
#      plugin-log file (which carried it answers the GUI-subsystem stdout question), exactly one, all ready
#   3. UI Automation: window name = the brand app name, landmarks and named nav items; tree dumps
#   4. real keyboard, ONLY while the app window is the foreground window (never into anything else on the
#      desktop): Tab / Shift+Tab from the composer, the app's zoom keys, and the browser accelerator keys a
#      release build turns off (F5, Ctrl+R, Ctrl+Shift+R reload; F12, Ctrl+Shift+I DevTools; Ctrl+P print)
#   5. kill, the bundled uninstaller (/S), then: exe, install dir, uninstall entry and shortcuts are gone
. (Join-Path $PSScriptRoot 'common.ps1')
$logFile = Join-Path $Out 'smoke.log'
$exitFile = Join-Path $Out 'smoke.exit'
$failures = New-Object System.Collections.Generic.List[string]
function Log([string]$m) { Add-Content -Path $logFile -Value ("{0:HH:mm:ss} {1}" -f (Get-Date), $m) }
function Check([bool]$ok, [string]$what) {
  if ($ok) { Log "PASS $what" } else { Log "FAIL $what"; $failures.Add($what) }
}

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HarnessWin32 {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll")] public static extern uint GetTickCount();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO i);
  public static uint IdleMs() {
    LASTINPUTINFO i = new LASTINPUTINFO(); i.cbSize = (uint)Marshal.SizeOf(i);
    GetLastInputInfo(ref i); return GetTickCount() - i.dwTime;
  }
  // Brings h to the foreground the way a task-started process may: attached to the foreground thread's input.
  public static bool Activate(IntPtr h) {
    IntPtr fg = GetForegroundWindow();
    uint ignored;
    uint fgThread = GetWindowThreadProcessId(fg, out ignored);
    uint me = GetCurrentThreadId();
    bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
    BringWindowToTop(h);
    SetForegroundWindow(h);
    if (attached) AttachThreadInput(me, fgThread, false);
    return GetForegroundWindow() == h;
  }
}
'@
$AE = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]
$CT = [System.Windows.Automation.ControlType]
function Cond($prop, $value) { New-Object System.Windows.Automation.PropertyCondition($prop, $value) }
function Desc($el, $cond) { $el.FindAll($TS::Descendants, $cond) }
function Label($el) {
  if ($null -eq $el) { return '<none>' }
  try { '{0} "{1}"' -f $el.Current.LocalizedControlType, $el.Current.Name } catch { '<gone>' }
}

$installer = @(Get-ChildItem -Path (Join-Path $Root 'installer') -Filter '*-setup.exe')
$installDir = Join-Path $env:LOCALAPPDATA $P.appName
$exe = Join-Path $installDir $P.binary
$appLog = Join-Path $env:LOCALAPPDATA "$($P.identifier)\logs\$($P.appName).log"
$uninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$($P.appName)"
$shortcuts = @((Join-Path ([Environment]::GetFolderPath('Programs')) "$($P.appName).lnk"),
  (Join-Path ([Environment]::GetFolderPath('Desktop')) "$($P.appName).lnk"))
$stdout = Join-Path $Out 'release-stdout.txt'
$stderr = Join-Path $Out 'release-stderr.txt'
$proc = $null
$script:hwnd = [IntPtr]::Zero

# Reads a file another process is writing; from byte $from on (the log file outlives app sessions).
function ReadShared([string]$path, [long]$from = 0) {
  if (-not (Test-Path $path)) { return '' }
  $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  try {
    if ($from -le $fs.Length) { $fs.Seek($from, 'Begin') | Out-Null }
    (New-Object System.IO.StreamReader($fs)).ReadToEnd()
  } finally { $fs.Dispose() }
}
function ReadyLines([string]$path, [long]$from = 0) {
  @((ReadShared $path $from) -split "`r?`n" | Where-Object { $_ -match 'app-ready build=' })
}
function Field([string]$line, [string]$key) { if ($line -match "\s$key=(\S+)") { $Matches[1] } else { '' } }

$VK = @{ SHIFT = [byte]0x10; CTRL = [byte]0x11; TAB = [byte]0x09; F5 = [byte]0x74; F12 = [byte]0x7B; R = [byte]0x52
  I = [byte]0x49; P = [byte]0x50; PLUS = [byte]0xBB; MINUS = [byte]0xBD; ZERO = [byte]0x30; ESC = [byte]0x1B }
function Key([byte[]]$mods, [byte]$vk) {
  if ([HarnessWin32]::GetForegroundWindow() -ne $script:hwnd) { throw 'the app window lost the foreground: key phase aborted' }
  foreach ($m in $mods) { [HarnessWin32]::keybd_event($m, 0, 0, [UIntPtr]::Zero) }
  [HarnessWin32]::keybd_event($vk, 0, 0, [UIntPtr]::Zero)
  [HarnessWin32]::keybd_event($vk, 0, 2, [UIntPtr]::Zero)
  [array]::Reverse($mods)
  foreach ($m in $mods) { [HarnessWin32]::keybd_event($m, 0, 2, [UIntPtr]::Zero) }
}

try {
  Check ($installer.Count -eq 1) "one installer in installer\ ($($installer.Count))"
  Log "== 1. silent per-user install: $($installer[0].Name) /S"
  $inst = Start-Process -FilePath $installer[0].FullName -ArgumentList '/S' -Wait -PassThru
  Check ($inst.ExitCode -eq 0) "installer exit code $($inst.ExitCode)"
  Check (Test-Path $exe) "installed exe at $exe"
  $entry = Get-ItemProperty -Path $uninstallKey -ErrorAction SilentlyContinue
  Check ($null -ne $entry) "uninstall registry entry $uninstallKey"
  if ($entry) { Log "   DisplayName=$($entry.DisplayName) DisplayVersion=$($entry.DisplayVersion) Publisher=$($entry.Publisher)" }
  foreach ($s in $shortcuts) { Log "   shortcut $s exists: $(Test-Path $s)" }

  Log '== 2. launch the installed exe, stdout/stderr redirected; <= 60 s for app-ready'
  $logFrom = if (Test-Path $appLog) { (Get-Item $appLog).Length } else { 0 }
  $started = Get-Date
  $proc = Start-Process -FilePath $exe -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
  $line = $null
  while (((Get-Date) - $started).TotalSeconds -lt 60 -and -not $line) {
    $line = @(ReadyLines $stdout) + @(ReadyLines $appLog $logFrom) | Select-Object -First 1
    if (-not $line) { if ($proc.HasExited) { break }; Start-Sleep -Milliseconds 500 }
  }
  Check ($null -ne $line) "app-ready within 60 s (after $([int]((Get-Date) - $started).TotalSeconds) s)"
  if (-not $line) { throw 'no app-ready line' }
  Start-Sleep -Seconds 2
  $inStdout = @(ReadyLines $stdout).Count
  $inLog = @(ReadyLines $appLog $logFrom).Count
  Log "   $($line.Substring($line.IndexOf('app-ready')))"
  Log "   app-ready lines from this launch: redirected stdout=$inStdout, log file=$inLog"
  Check ((Field $line 'api') -eq 'ready') 'api=ready'
  Check ((Field $line 'markdown') -eq 'ready') 'markdown=ready'
  Check ((Field $line 'csp_violations') -eq '0') 'csp_violations=0'
  Check ($inLog -eq 1 -and $inStdout -le 1) 'exactly one app-ready line'

  Log '== 3. UI Automation'
  $win = $null
  for ($i = 0; $i -lt 20 -and -not $win; $i++) {
    $win = $AE::RootElement.FindFirst($TS::Children, (Cond $AE::ProcessIdProperty $proc.Id))
    if (-not $win) { Start-Sleep -Milliseconds 500 }
  }
  Check ($null -ne $win) 'a top-level UIA window for the app process'
  if (-not $win) { throw 'no window' }
  $script:hwnd = [IntPtr]$win.Current.NativeWindowHandle
  Check ($win.Current.Name -eq $P.appName) "window name '$($win.Current.Name)' = brand app name '$($P.appName)'"
  Check ($win.Current.ControlType -eq $CT::Window) "window control type $($win.Current.ControlType.ProgrammaticName)"
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $dump = New-Object System.Collections.Generic.List[string]
  function Walk($el, [int]$depth, [int]$maxDepth) {
    if ($depth -gt $maxDepth -or $dump.Count -ge 700) { return }
    $c = $el.Current
    $dump.Add(('{0}{1} | {2} | "{3}" | id={4} | class={5}' -f ('  ' * $depth), $c.ControlType.ProgrammaticName.Replace('ControlType.', ''),
        $c.LocalizedControlType, $c.Name, $c.AutomationId, $c.ClassName))
    $child = $walker.GetFirstChild($el)
    while ($null -ne $child) { Walk $child ($depth + 1) $maxDepth; $child = $walker.GetNextSibling($child) }
  }
  Walk $win 0 14
  $dump | Set-Content -Path (Join-Path $Out 'uia-window.txt') -Encoding UTF8
  # The web content's own tree (the walk above stops at the browser's views): the document, 7 levels deep.
  $doc = $win.FindFirst($TS::Descendants, (Cond $AE::ControlTypeProperty $CT::Document))
  Check ($null -ne $doc) "a Document element ($(Label $doc))"
  if ($doc) { $dump.Clear(); Walk $doc 0 7; $dump | Set-Content -Path (Join-Path $Out 'uia-document.txt') -Encoding UTF8 }
  Log "   tree dumps: out\uia-window.txt, out\uia-document.txt ($($dump.Count) nodes)"
  $landmarkTypes = @('navigation', 'main', 'banner', 'complementary', 'contentinfo', 'region', 'search', 'form')
  $landmarks = @(Desc $win (Cond $AE::ControlTypeProperty $CT::Group) | Where-Object { $landmarkTypes -contains $_.Current.LocalizedControlType })
  Log "   landmarks: $(($landmarks | ForEach-Object { Label $_ }) -join '; ')"
  $navs = @($landmarks | Where-Object { $_.Current.LocalizedControlType -eq 'navigation' })
  Check ($navs.Count -ge 1) "a navigation landmark ($($navs.Count))"
  Check (@($landmarks | Where-Object { $_.Current.LocalizedControlType -eq 'main' }).Count -ge 1) 'a main landmark'
  $navItems = @()
  $itemTypes = New-Object System.Windows.Automation.OrCondition((Cond $AE::ControlTypeProperty $CT::Hyperlink),
    (Cond $AE::ControlTypeProperty $CT::TabItem), (Cond $AE::ControlTypeProperty $CT::Button))
  foreach ($nav in $navs) { $navItems += @(Desc $nav $itemTypes | Where-Object { $_.Current.Name -ne '' }) }
  Log "   nav items: $(($navItems | ForEach-Object { Label $_ }) -join '; ')"
  Check ($navItems.Count -ge 2) "named nav items ($($navItems.Count))"

  Log '== 4. real keyboard (only while the app window is the foreground window)'
  $waited = 0
  while ([HarnessWin32]::IdleMs() -lt 3000 -and $waited -lt 90) { Start-Sleep -Seconds 1; $waited++ }
  Log "   waited $waited s for 3 s without user input"
  $foreground = [HarnessWin32]::Activate($script:hwnd)
  if (-not $foreground) { Start-Sleep -Milliseconds 500; $foreground = [HarnessWin32]::Activate($script:hwnd) }
  Check $foreground 'the app window is the foreground window'
  if ($foreground) {
    $edit = @(Desc $win (Cond $AE::NameProperty $P.composerLabel) | Where-Object { $_.Current.ControlType -eq $CT::Edit }) | Select-Object -First 1
    Check ($null -ne $edit) "composer field '$($P.composerLabel)'"
    $edit.SetFocus()
    Start-Sleep -Milliseconds 400

    $stops = New-Object System.Collections.Generic.List[string]
    $stops.Add((Label $AE::FocusedElement))
    for ($i = 0; $i -lt 3; $i++) { Key @() $VK.TAB; Start-Sleep -Milliseconds 400; $stops.Add((Label $AE::FocusedElement)) }
    for ($i = 0; $i -lt 3; $i++) { Key @($VK.SHIFT) $VK.TAB; Start-Sleep -Milliseconds 400; $stops.Add((Label $AE::FocusedElement)) }
    Log "   Tab, Tab, Tab, Shift+Tab x3: $($stops -join ' -> ')"
    Check ($stops[0] -like "*`"$($P.composerLabel)`"") 'focus starts in the composer'
    Check ($stops[1] -like "*`"$($P.attachLabel)*") "Tab 1 lands on '$($P.attachLabel)'"
    Check ($stops[2] -like "*`"$($P.modelLabel)*") "Tab 2 lands on '$($P.modelLabel)'"
    Check (($stops[4] -eq $stops[2]) -and ($stops[5] -eq $stops[1]) -and ($stops[6] -eq $stops[0])) 'Shift+Tab walks the same stops back'

    # Re-found every time: the webview may rebuild its accessibility nodes on a zoom change.
    $probeName = $navItems[0].Current.Name
    function NavHeight {
      $n = @(Desc $navs[0] (Cond $AE::NameProperty $probeName)) | Select-Object -First 1
      if ($n) { $n.Current.BoundingRectangle.Height } else { -1 }
    }
    $h0 = NavHeight
    Key @($VK.CTRL) $VK.PLUS; Start-Sleep -Milliseconds 900
    $h1 = NavHeight
    Key @($VK.CTRL) $VK.MINUS; Start-Sleep -Milliseconds 900
    Key @($VK.CTRL) $VK.MINUS; Start-Sleep -Milliseconds 900
    $h2 = NavHeight
    Key @($VK.CTRL) $VK.ZERO; Start-Sleep -Milliseconds 900
    $h3 = NavHeight
    Log "   nav item '$probeName' height: $h0, Ctrl+= $h1, 2x Ctrl+- $h2, Ctrl+0 $h3"
    Check ($h1 -gt $h0 * 1.04) 'Ctrl+= zooms in (the app''s shortcut)'
    Check ($h2 -lt $h0 * 0.97 -and $h2 -gt 0) 'Ctrl+- zooms out'
    Check ([math]::Abs($h3 - $h0) -le 1) 'Ctrl+0 resets the zoom'

    $before = @(ReadyLines $appLog $logFrom).Count
    Key @() $VK.F5; Start-Sleep -Seconds 3
    Key @($VK.CTRL) $VK.R; Start-Sleep -Seconds 3
    Key @($VK.CTRL, $VK.SHIFT) $VK.R; Start-Sleep -Seconds 3
    $after = @(ReadyLines $appLog $logFrom).Count
    Check ($after -eq $before) "F5 / Ctrl+R / Ctrl+Shift+R did not reload (app-ready lines $before -> $after)"
    Check (-not $proc.HasExited) 'the app is still running'
    Key @() $VK.F12; Start-Sleep -Seconds 2
    Key @($VK.CTRL, $VK.SHIFT) $VK.I; Start-Sleep -Seconds 2
    $devtools = @($AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition) |
      Where-Object { $_.Current.Name -like '*DevTools*' })
    Check ($devtools.Count -eq 0) "F12 / Ctrl+Shift+I opened no DevTools window ($($devtools.Count))"
    foreach ($d in $devtools) { try { $d.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close() } catch { } }
    $printBefore = @(Desc $win (Cond $AE::NameProperty 'Print')).Count
    Key @($VK.CTRL) $VK.P; Start-Sleep -Seconds 3
    $print = @(Desc $win (Cond $AE::NameProperty 'Print')).Count + @($AE::RootElement.FindAll($TS::Children, (Cond $AE::NameProperty 'Print'))).Count
    Check ($print -le $printBefore) "Ctrl+P opened no print dialog ($printBefore -> $print)"
    if ($print -gt $printBefore -and [HarnessWin32]::GetForegroundWindow() -eq $script:hwnd) { Key @() $VK.ESC }
    Check ([HarnessWin32]::GetForegroundWindow() -eq $script:hwnd) 'the app window kept the foreground through the key phase'
  }
} catch {
  Log "ERROR $($_.Exception.Message) (line $($_.InvocationInfo.ScriptLineNumber))"
  $failures.Add("error: $($_.Exception.Message)")
} finally {
  try {
    Log '== 5. kill, silent uninstall, verify'
    if ($proc -and -not $proc.HasExited) { Stop-Process -Id $proc.Id -Force; $proc.WaitForExit(10000) | Out-Null }
    Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Stop-Process -Force
    Start-Sleep -Seconds 1
    $uninstaller = Join-Path $installDir 'uninstall.exe'
    if (Test-Path $uninstaller) {
      $u = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
      Log "   uninstaller exit code $($u.ExitCode) (it re-launches itself from %TEMP%)"
      for ($i = 0; $i -lt 60 -and (Test-Path $exe); $i++) { Start-Sleep -Seconds 1 }
      for ($i = 0; $i -lt 10 -and (Test-Path $uninstallKey); $i++) { Start-Sleep -Seconds 1 }
    } else { $failures.Add("no uninstaller at $uninstaller") }
    Check (-not (Test-Path $exe)) 'the exe is gone after uninstall'
    Check (-not (Test-Path $installDir)) 'the install dir is gone'
    Check (-not (Test-Path $uninstallKey)) 'the uninstall registry entry is gone'
    foreach ($s in $shortcuts) { Check (-not (Test-Path $s)) "shortcut gone: $s" }
    Log "   kept by design (tauri's NSIS removes them only with 'Delete the application data'; cleanup does): $((@((Join-Path $env:LOCALAPPDATA $P.identifier), "HKCU:\Software\$($P.publisher)") | Where-Object { Test-Path $_ }) -join ', ')"
  } catch {
    Log "ERROR in teardown: $($_.Exception.Message)"
    $failures.Add("teardown: $($_.Exception.Message)")
  }
  Log "smoke: $($failures.Count) failure(s)"
  foreach ($f in $failures) { Log "  - $f" }
  Set-Content -Path $exitFile -Value $(if ($failures.Count -eq 0) { 0 } else { 1 })
}
