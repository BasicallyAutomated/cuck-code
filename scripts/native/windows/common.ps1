# Shared by the Windows verification harness (dot-sourced). PowerShell 5.1: Windows' built-in shell.
#
# params.json (written by scripts/native/windows/remote.sh next to this folder's parent) carries every
# brand-derived name, so no script here holds an app name, identifier or path literal.

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Out = Join-Path $Root 'out'
$P = Get-Content -Raw -Path (Join-Path $Root 'params.json') | ConvertFrom-Json

# Host stream: functions here return values through the pipeline, messages never mix into them.
function Write-Step([string]$message) { Write-Host ("{0:HH:mm:ss} {1}" -f (Get-Date), $message) }

# Everything the app, its installer and this harness may leave on the machine: [ordered] name -> path.
function Get-FootprintPaths {
  [ordered]@{
    'session folder'           = $Root
    'install dir'              = (Join-Path $env:LOCALAPPDATA $P.appName)
    'local data'               = (Join-Path $env:LOCALAPPDATA $P.identifier)
    'local data (e2e)'         = (Join-Path $env:LOCALAPPDATA $P.e2eIdentifier)
    'roaming data'             = (Join-Path $env:APPDATA $P.identifier)
    'roaming data (e2e)'       = (Join-Path $env:APPDATA $P.e2eIdentifier)
    'start menu shortcut'      = (Join-Path ([Environment]::GetFolderPath('Programs')) "$($P.appName).lnk")
    'desktop shortcut'         = (Join-Path ([Environment]::GetFolderPath('Desktop')) "$($P.appName).lnk")
    'uninstall registry entry' = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$($P.appName)"
    'publisher registry key'   = "HKCU:\Software\$($P.publisher)"
  }
}

# The harness's own leftovers in %TEMP%: the TypeScript loaders' caches (tsx, jiti) and the NSIS uninstaller's
# self-copy (~nsu*.tmp), each only when created during this session.
function Get-TempLeftovers {
  $since = (Get-Item -LiteralPath $Root).CreationTime
  @(Get-ChildItem -Path $env:TEMP -Force -ErrorAction SilentlyContinue | Where-Object {
      $_.CreationTime -ge $since -and ($_.Name -like 'tsx-*' -or $_.Name -eq 'jiti' -or $_.Name -like '~nsu*.tmp')
    })
}

function Get-AppProcesses {
  $install = Join-Path $env:LOCALAPPDATA $P.appName
  @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
      $_.Path -and ($_.Path -like "$Root\*" -or $_.Path -like "$install\*")
    })
}

function Get-HarnessTasks {
  @(Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -like "$($P.taskPrefix)*" })
}

# Prints the footprint (host stream) and returns how many items exist, the session folder excluded unless -IncludeRoot.
function Show-Footprint([switch]$IncludeRoot) {
  $found = 0
  $paths = Get-FootprintPaths
  foreach ($name in $paths.Keys) {
    $exists = Test-Path -LiteralPath $paths[$name]
    if ($exists -and ($IncludeRoot -or $name -ne 'session folder')) { $found++ }
    Write-Host ('  {0,-26} {1,-7} {2}' -f $name, $(if ($exists) { 'EXISTS' } else { 'absent' }), $paths[$name])
  }
  $tasks = Get-HarnessTasks
  $procs = Get-AppProcesses
  Write-Host ('  {0,-26} {1,-7} {2}' -f 'scheduled tasks', $(if ($tasks.Count) { 'EXISTS' } else { 'absent' }), ($tasks.TaskName -join ', '))
  Write-Host ('  {0,-26} {1,-7} {2}' -f 'app processes', $(if ($procs.Count) { 'EXISTS' } else { 'absent' }), (($procs | ForEach-Object { $_.Path }) -join ', '))
  $found + $tasks.Count + $procs.Count
}
