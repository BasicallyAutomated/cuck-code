# The desktop install check with local mode's engine, on Windows, WITHOUT the desktop: runs in the SSH session
# (Session 0, through `rq run --class windows`), so it needs no console logon and opens nothing on the owner's desk.
# PowerShell 5.1, user space only. The folder (this script's parent's parent) holds params.json (params.ts),
# installer\*-setup.exe (a local-mode NSIS build: docker/run.sh build-windows after
# scripts/native/local-mode-flavour.sh) and engine-smoke.ts (scripts/native/engine-smoke.ts).
#
#   1. refuses unless the machine holds nothing of the app (the footprint common.ps1 lists);
#   2. the NSIS installer, silent per-user (/S): the app, the pinned Node next to it, the engine tree;
#   3. the INSTALLED runtime runs the INSTALLED tree as the launcher would (engine-smoke.ts: ready line, /readyz,
#      the local session with the token, 401 without it, a wrong one or a foreign Host; stops when its stdin closes);
#   4. the installed app starts its engine: a `<binary>-node.exe` child of the app answering /readyz; the app is then
#      killed (TerminateProcess, as a crash would end it) and the engine must stop by itself (the stdin lifeline);
#      the app-ready line is reported when the webview produced one (WebView2 in Session 0 is not guaranteed);
#   5. the bundled uninstaller (/S), the app's data folders removed, the footprint clean again.
# Prints `engine-install: PASS` or `engine-install: FAIL <what>`; exit 0 / 1.
param([string]$Root = (Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference = 'Stop'
$P = Get-Content -Raw -Path (Join-Path $Root 'params.json') | ConvertFrom-Json
$failures = New-Object System.Collections.Generic.List[string]
function Log([string]$m) { Write-Host ("{0:HH:mm:ss} {1}" -f (Get-Date), $m) }
function Check([bool]$ok, [string]$what) { if ($ok) { Log "PASS $what" } else { Log "FAIL $what"; $failures.Add($what) } }

$installDir = Join-Path $env:LOCALAPPDATA $P.appName
$exe = Join-Path $installDir $P.binary
$node = Join-Path $installDir ($P.binary -replace '\.exe$', '-node.exe')
$tree = Join-Path $installDir 'engine'
$uninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$($P.appName)"
$owned = @($installDir, (Join-Path $env:LOCALAPPDATA $P.identifier), (Join-Path $env:APPDATA $P.identifier),
  (Join-Path ([Environment]::GetFolderPath('Programs')) "$($P.appName).lnk"),
  (Join-Path ([Environment]::GetFolderPath('Desktop')) "$($P.appName).lnk"), $uninstallKey, "HKCU:\Software\$($P.publisher)")
function Present { @($owned | Where-Object { Test-Path -LiteralPath $_ }) }
function EngineProcs { @(Get-CimInstance Win32_Process -Filter "Name='$(Split-Path -Leaf $node)'" -ErrorAction SilentlyContinue) }

$before = Present
if ($before.Count -gt 0) { Log "engine-install: FAIL the machine already holds: $($before -join ', ') (not this run's to remove)"; exit 1 }
$installed = $false
$app = $null
try {
  $installer = @(Get-ChildItem -Path (Join-Path $Root 'installer') -Filter '*-setup.exe')
  Check ($installer.Count -eq 1) "one installer ($($installer.Count))"
  Log "== install $($installer[0].Name) /S (per user)"
  $inst = Start-Process -FilePath $installer[0].FullName -ArgumentList '/S' -Wait -PassThru
  $installed = $true
  Check ($inst.ExitCode -eq 0) "installer exit code $($inst.ExitCode)"
  Check (Test-Path $exe) "the app at $exe"
  Check (Test-Path $node) "the pinned Node next to it: $(Split-Path -Leaf $node)"
  Check (Test-Path (Join-Path $tree 'boot.ts')) 'the engine tree in the resources (engine\boot.ts)'
  if (Test-Path $node) { Log "   $(& $node --version) ($([math]::Round((Get-Item $node).Length / 1MB)) MB)" }

  Log '== the installed engine, run as the launcher runs it'
  # Native stderr (a Node warning) must not become a terminating error under 'Stop': the PASS line decides.
  $ErrorActionPreference = 'Continue'
  $smoke = & $node (Join-Path $Root 'engine-smoke.ts') --node $node --tree $tree 2>&1 | ForEach-Object { "$_" } | Out-String
  $ErrorActionPreference = 'Stop'
  Log $smoke.Trim()
  Check ($smoke -match 'engine-smoke: PASS') 'engine-smoke on the installed tree'

  Log '== the installed app starts its engine'
  $stdout = Join-Path $Root 'app-stdout.txt'
  $app = Start-Process -FilePath $exe -RedirectStandardOutput $stdout -RedirectStandardError (Join-Path $Root 'app-stderr.txt') -PassThru
  $engine = $null
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and -not $engine) {
    $engine = EngineProcs | Where-Object { $_.ParentProcessId -eq $app.Id } | Select-Object -First 1
    if (-not $engine) { if ($app.HasExited) { break }; Start-Sleep -Milliseconds 500 }
  }
  Check ($null -ne $engine) "a $(Split-Path -Leaf $node) child of the app (pid $($app.Id))"
  if (-not $engine) {
    # Why not: did the app run at all here (no desktop in Session 0), and what did it log?
    $state = if ($app.HasExited) { "exited with $($app.ExitCode)" } else { 'still running' }
    Log "   the app $state; session $((Get-Process -Id $PID).SessionId)"
    $log = Join-Path $env:LOCALAPPDATA "$($P.identifier)\logs\$($P.appName).log"
    foreach ($file in @($stdout, (Join-Path $Root 'app-stderr.txt'), $log)) {
      if (Test-Path $file) { Log "   --- $(Split-Path -Leaf $file) (tail)"; Get-Content $file -Tail 25 | ForEach-Object { Log "   $_" } }
    }
  }
  if ($engine) {
    Log "   engine pid $($engine.ProcessId): $($engine.CommandLine -replace [regex]::Escape($env:LOCALAPPDATA), '%LOCALAPPDATA%')"
    $port = $null
    for ($i = 0; $i -lt 60 -and -not $port; $i++) {
      $port = (Get-NetTCPConnection -State Listen -OwningProcess $engine.ProcessId -ErrorAction SilentlyContinue | Select-Object -First 1).LocalPort
      if (-not $port) { Start-Sleep -Milliseconds 500 }
    }
    Check ($null -ne $port) 'the engine listens on loopback'
    if ($port) {
      $ready = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port/readyz" -TimeoutSec 10
      Check ($ready.StatusCode -eq 200) "the app's engine answers /readyz on 127.0.0.1:$port"
    }
    $line = $null
    for ($i = 0; $i -lt 40 -and -not $line; $i++) {
      $log = Join-Path $env:LOCALAPPDATA "$($P.identifier)\logs\$($P.appName).log"
      $line = @(@(Get-Content -ErrorAction SilentlyContinue $stdout) + @(Get-Content -ErrorAction SilentlyContinue $log) | Where-Object { $_ -match 'app-ready build=' }) | Select-Object -First 1
      if (-not $line) { Start-Sleep -Milliseconds 500 }
    }
    if ($line) { Log "   $($line.Substring($line.IndexOf('app-ready')))"; Check ($line -match 'engine=ready') 'app-ready reports engine=ready' }
    else { Log '   no app-ready line in Session 0 (the webview needs the desktop: the GUI smoke covers it)' }
    Log '== kill the app (TerminateProcess): the engine must stop by itself'
    Stop-Process -Id $app.Id -Force
    $gone = $false
    for ($i = 0; $i -lt 30 -and -not $gone; $i++) {
      $gone = -not (Get-Process -Id $engine.ProcessId -ErrorAction SilentlyContinue)
      if (-not $gone) { Start-Sleep -Milliseconds 500 }
    }
    Check $gone 'the engine stopped with its killed app'
  }
} catch {
  Check $false "unexpected: $($_.Exception.Message)"
} finally {
  if ($app -and -not $app.HasExited) { Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue }
  foreach ($p in (EngineProcs | Where-Object { $_.ExecutablePath -like "$installDir\*" })) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($installed) {
    Start-Sleep -Seconds 2
    $uninstaller = Join-Path $installDir 'uninstall.exe'
    if (Test-Path $uninstaller) {
      $un = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
      Check ($un.ExitCode -eq 0) "uninstaller exit code $($un.ExitCode)"
      for ($i = 0; $i -lt 20 -and (Test-Path $exe); $i++) { Start-Sleep -Milliseconds 500 }
    }
    foreach ($path in $owned) {
      for ($i = 0; $i -lt 10 -and (Test-Path -LiteralPath $path); $i++) {
        Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $path) { Start-Sleep -Seconds 1 }
      }
    }
    $left = Present
    Check ($left.Count -eq 0) "nothing of the app left ($($left -join ', '))"
  }
}
if ($failures.Count -eq 0) { Log 'engine-install: PASS'; exit 0 }
Log "engine-install: FAIL $($failures -join '; ')"
exit 1
