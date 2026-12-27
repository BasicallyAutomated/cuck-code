# Entry point of the Windows verification harness on the Windows machine, one step per call (over SSH, from
# scripts/native/windows/remote.sh). PowerShell 5.1; user space only. The session folder (this folder's parent)
# holds params.json, the installer, the E2E build, the staged test tree and out\ (logs).
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File <session>\scripts\run.ps1 -Step <step>
#
#   preflight  unpack the staged tree; refuse to go on when anything the app or harness would create already
#              exists (an earlier run or the user's own install: the cleanup must never remove someone's data)
#   idle       report the console user's idle seconds (a task in the interactive session)
#   smoke      release smoke in the logged-in session (smoke-task.ps1): NSIS install, app-ready, UI
#              Automation, real keyboard (Tab order, zoom, browser accelerator keys), uninstall
#   wdio       the native WebdriverIO suite against the portable E2E build (wdio-task.ps1), same session
#   cleanup    remove everything the session created (only what preflight found absent), then print the
#              footprint again; exits non-zero if anything is left
#
# GUI steps run through a one-off scheduled task in the interactive session of the SSH user (an SSH session has
# no desktop), named <taskPrefix><step>-<time>, polled through an exit-code file and always unregistered.
param([Parameter(Mandatory = $true)][ValidateSet('preflight', 'idle', 'smoke', 'wdio', 'cleanup')][string]$Step)

. (Join-Path $PSScriptRoot 'common.ps1')
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$preflightOk = Join-Path $Out 'preflight.ok'

function Invoke-InSession([string]$name, [string]$script, [int]$timeoutSec) {
  $taskName = "$($P.taskPrefix)$name-$(Get-Date -Format HHmmss)"
  $exitFile = Join-Path $Out "$name.exit"
  $logFile = Join-Path $Out "$name.log"
  Remove-Item -Force -ErrorAction SilentlyContinue $exitFile, $logFile
  $argument = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $argument -WorkingDirectory $Root
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Seconds ($timeoutSec + 120)) -MultipleInstances IgnoreNew
  $code = 99
  try {
    Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Settings $settings | Out-Null
    Start-ScheduledTask -TaskName $taskName
    Write-Step "task $taskName started in the interactive session (timeout $timeoutSec s)"
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while (-not (Test-Path $exitFile) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
    if (Test-Path $exitFile) {
      Start-Sleep -Milliseconds 500
      $code = [int](Get-Content -Raw $exitFile).Trim()
    } else {
      Write-Step "TIMEOUT: $name wrote no exit code within $timeoutSec s (is a user logged in at the console?)"
      Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    }
  } finally {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Step "task $taskName removed"
  }
  if (Test-Path $logFile) { Get-Content $logFile | Write-Host }
  $code
}

# The GUI steps open windows on the owner's desktop and send real keystrokes to them: they run ONLY when nobody has
# touched the keyboard or mouse for MinIdleMinutes (default 10; HARNESS_MIN_IDLE_MINUTES overrides it, 0 disables
# the guard for a machine nobody works at). A person at the desk (or an idle time we cannot read) means the step is
# PENDING: exit 75 (EX_TEMPFAIL), nothing started, nothing to clean up.
$MinIdleMinutes = if ($env:HARNESS_MIN_IDLE_MINUTES) { [int]$env:HARNESS_MIN_IDLE_MINUTES } else { 10 }
$PendingExit = 75
function Get-ConsoleIdleSeconds {
  $code = Invoke-InSession 'idle' (Join-Path $PSScriptRoot 'idle-task.ps1') 60
  $file = Join-Path $Out 'idle.log'
  if ($code -ne 0 -or -not (Test-Path $file)) { return -1 }
  [int](Get-Content -Raw $file).Trim()
}
function Test-DeskIdle([string]$name) {
  if ($MinIdleMinutes -le 0) { return $true }
  $idle = Get-ConsoleIdleSeconds
  if ($idle -lt 0) { Write-Step "PENDING: $name not started, the console's idle time could not be read"; return $false }
  if ($idle -lt ($MinIdleMinutes * 60)) {
    Write-Step "PENDING: $name not started, there was user input $idle s ago (needs $($MinIdleMinutes * 60) s of quiet)"
    return $false
  }
  Write-Step "console idle for $idle s: $name may run"
  $true
}

switch ($Step) {
  'idle' { exit $(if (Test-DeskIdle 'a GUI step') { 0 } else { $PendingExit }) }
  'preflight' {
    Write-Step "session folder $Root (user $([Security.Principal.WindowsIdentity]::GetCurrent().Name))"
    $sessions = @(query user 2>$null | Select-String -Pattern '\sconsole\s+\d+\s+Active')
    if ($sessions.Count -eq 0) { Write-Step 'FAIL: no active console session for the GUI steps'; exit 1 }
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) { Write-Step 'FAIL: node is not on PATH (WebdriverIO needs Node >= 24)'; exit 1 }
    Write-Step "node $(& node --version); WebView2 $((Get-ItemProperty -ErrorAction SilentlyContinue 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}').pv)"
    Write-Step 'footprint before the run:'
    $present = Show-Footprint
    if ($present -gt 0) {
      Write-Step "FAIL: $present item(s) already exist; remove them by hand (they are not this session's to delete)"
      exit 1
    }
    $repo = Join-Path $Root 'repo'
    New-Item -ItemType Directory -Force -Path $repo | Out-Null
    & tar.exe -xzf (Join-Path $Root 'stage.tgz') -C $repo
    if ($LASTEXITCODE -ne 0) { Write-Step 'FAIL: could not unpack stage.tgz'; exit 1 }
    Remove-Item -Force (Join-Path $Root 'stage.tgz')
    Set-Content -Path $preflightOk -Value 'ok'
    Write-Step 'preflight: OK'
    exit 0
  }
  'smoke' { if (-not (Test-DeskIdle 'smoke')) { exit $PendingExit }; exit (Invoke-InSession 'smoke' (Join-Path $PSScriptRoot 'smoke-task.ps1') 400) }
  'wdio' { if (-not (Test-DeskIdle 'wdio')) { exit $PendingExit }; exit (Invoke-InSession 'wdio' (Join-Path $PSScriptRoot 'wdio-task.ps1') 900) }
  'cleanup' {
    $ErrorActionPreference = 'Continue'
    # Only a session whose preflight found the machine clean owns the app's paths and processes; otherwise just
    # its own folder, tasks and the processes started from that folder.
    $clean = Test-Path $preflightOk
    foreach ($t in Get-HarnessTasks) { Unregister-ScheduledTask -TaskName $t.TaskName -Confirm:$false; Write-Step "removed task $($t.TaskName)" }
    foreach ($p in Get-AppProcesses) {
      if ($clean -or $p.Path -like "$Root\*") { Stop-Process -Id $p.Id -Force; Write-Step "stopped $($p.Path)" }
    }
    Start-Sleep -Seconds 3 # WebView2 helper processes of the app's data folders end shortly after the app
    $leftovers = Get-TempLeftovers
    $paths = Get-FootprintPaths
    $owned = if ($clean) { @($paths.Keys) } else { @('session folder') }
    foreach ($name in $owned) {
      $path = $paths[$name]
      for ($i = 0; $i -lt 10 -and (Test-Path -LiteralPath $path); $i++) {
        Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $path) { Start-Sleep -Seconds 2 }
      }
    }
    foreach ($item in $leftovers) { Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction SilentlyContinue }
    Write-Step "removed temp leftovers: $(($leftovers | ForEach-Object { $_.Name }) -join ', ')"
    Write-Step 'footprint after cleanup:'
    $left = Show-Footprint -IncludeRoot
    if ($owned.Count -eq 1) { Write-Step 'preflight had not passed: only the session folder was removed' }
    Write-Step "cleanup: $left item(s) left"
    exit $(if ($left -eq 0 -or $owned.Count -eq 1) { 0 } else { 1 })
  }
}
