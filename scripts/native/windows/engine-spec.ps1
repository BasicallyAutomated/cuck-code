# The desktop engine spec (tests/native/specs/engine.e2e.ts) on Windows WITHOUT the desktop: the portable E2E build
# and WebdriverIO run in the SSH session (Session 0, through `rq run --class windows`), where WebView2 still renders
# (the install check's app-ready line shows it), so it needs no console logon and opens nothing on the owner's desk.
# PowerShell 5.1, user space only. The folder (this script's parent's parent) holds e2e\<binary> (docker/run.sh
# build-windows-e2e in a local-mode tree), params.json (params.ts) and stage.tgz (stage-tree.sh). The E2E app runs the engine with the
# runner's own node on the tree's server (tests/native/wdio.conf.ts sets CUCK_NODE and CUCK_ENGINE_ENTRY).
# Prints `engine-spec: PASS` or `engine-spec: FAIL <why>`; exit 0 / 1. Removes the unpacked tree and the E2E app's
# data afterwards.
param([string]$Root = (Split-Path -Parent $PSScriptRoot), [string]$Spec = '')
$ErrorActionPreference = 'Continue'
function Log([string]$m) { Write-Host ("{0:HH:mm:ss} {1}" -f (Get-Date), $m) }
$app = @(Get-ChildItem -Path (Join-Path $Root 'e2e') -Filter '*.exe')[0].FullName
$repo = Join-Path $Root 'repo'
# An absolute spec path: wdio would otherwise join a relative one to the config's folder.
if (-not $Spec) { $Spec = Join-Path $repo 'tests\native\specs\engine.e2e.ts' }
$P = Get-Content -Raw -Path (Join-Path $Root 'params.json') | ConvertFrom-Json
# The E2E app's data folders: removed afterwards only when this run created them (never someone's own).
$data = @((Join-Path $env:LOCALAPPDATA $P.e2eIdentifier), (Join-Path $env:APPDATA $P.e2eIdentifier))
$preexisting = @($data | Where-Object { Test-Path -LiteralPath $_ })
if ($preexisting.Count -gt 0) { Log "engine-spec: FAIL the machine already holds $($preexisting -join ', ')"; exit 1 }
$code = 1
try {
  Log "node $(& node --version); E2E app $(Split-Path -Leaf $app); session $((Get-Process -Id $PID).SessionId)"
  New-Item -ItemType Directory -Force -Path $repo | Out-Null
  & tar.exe -xzf (Join-Path $Root 'stage.tgz') -C $repo
  if ($LASTEXITCODE -ne 0) { throw "cannot unpack stage.tgz ($LASTEXITCODE)" }
  Set-Location $repo
  $env:E2E_APP = $app
  $env:NO_COLOR = '1'
  # --spec is relative to the config's folder (tests\native).
  & node node_modules\@wdio\cli\bin\wdio.js run tests\native\wdio.conf.ts --spec $Spec 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE
} catch {
  Log "engine-spec: FAIL $($_.Exception.Message)"
} finally {
  Set-Location $Root
  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $app } | Stop-Process -Force
  # The E2E build runs the engine from the tree (server\main.ts, not the shipped boot.ts with its stdin lifeline), so
  # an engine whose app was ended by the driver keeps running: this run's own engines are stopped here, and said.
  Start-Sleep -Seconds 2
  $engines = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -and $_.CommandLine.Contains("$repo\server\main.ts") })
  foreach ($engine in $engines) {
    Log "an E2E engine outlived its app (pid $($engine.ProcessId)): stopped"
    Stop-Process -Id $engine.ProcessId -Force -ErrorAction SilentlyContinue
  }
  Remove-Item -Recurse -Force -LiteralPath $repo -ErrorAction SilentlyContinue
  # The engine stops by itself once the app is gone (its stdin lifeline, up to 5 s), and holds its database until then.
  foreach ($path in $data) {
    for ($i = 0; $i -lt 20 -and (Test-Path -LiteralPath $path); $i++) {
      Remove-Item -Recurse -Force -LiteralPath $path -ErrorAction SilentlyContinue
      if (Test-Path -LiteralPath $path) { Start-Sleep -Seconds 1 }
    }
  }
  $left = @($data | Where-Object { Test-Path -LiteralPath $_ })
  if ($left.Count -gt 0) { Log "left behind: $($left -join ', ')"; $code = 1 }
}
if ($code -eq 0) { Log 'engine-spec: PASS'; exit 0 }
Log "engine-spec: FAIL wdio exit $code"
exit 1
