# One Windows-native JS/TS shard of the wave gate (docs/ci-shards.md § Windows), run by rq's windows class on the
# Windows PC inside the job's own folder. PowerShell 5.1 (Windows' built-in shell); user space only: no system-wide
# install, no elevation, no WSL.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/winshard.ps1 <vitest args...>
#
# 1. Node: the pinned Node 24 (the repo's engines and the Linux rigs' line), unpacked per user under
#    %LOCALAPPDATA%\cc-node\ on first use and checked against nodejs.org's published SHA-256. Kept between jobs.
# 2. pnpm: the one the PC already has, which switches itself to package.json's packageManager version (per user,
#    in pnpm's own tools folder); `pnpm install --frozen-lockfile --prefer-offline` from the per-user store.
# 3. Vitest with the given arguments (`--project node <paths>`), with RQ_THREADS workers (rq sets it; else 6).
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$VitestArgs)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$NodeVersion = '24.18.1'
$NodeSha256 = 'ec56b84a7551893ab2324ebdfdc4ab974a63b4781162600b68a1293cc3e53765' # node-v24.18.1-win-x64.zip
$NodeName = "node-v$NodeVersion-win-x64"
$NodeHome = Join-Path $env:LOCALAPPDATA 'cc-node'
$NodeDir = Join-Path $NodeHome $NodeName

function Write-Step([string]$message) { Write-Host ("winshard {0:HH:mm:ss} {1}" -f (Get-Date), $message) }

if (-not (Test-Path -LiteralPath (Join-Path $NodeDir 'node.exe'))) {
  New-Item -ItemType Directory -Force -Path $NodeHome | Out-Null
  $zip = Join-Path $NodeHome "$NodeName.$PID.zip"
  $unpack = Join-Path $NodeHome "unpack-$PID"
  try {
    Write-Step "downloading Node $NodeVersion (per user, $NodeHome)"
    Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$NodeVersion/$NodeName.zip" -OutFile $zip
    $sum = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
    if ($sum -ne $NodeSha256) { throw "Node $NodeVersion zip: SHA-256 $sum, expected $NodeSha256" }
    Expand-Archive -LiteralPath $zip -DestinationPath $unpack
    # Another job may have finished the same install meanwhile: keep whichever landed first.
    try { Move-Item -LiteralPath (Join-Path $unpack $NodeName) -Destination $NodeDir } catch {
      if (-not (Test-Path -LiteralPath (Join-Path $NodeDir 'node.exe'))) { throw }
    }
  } finally {
    Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $zip
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue -LiteralPath $unpack
  }
}
$env:Path = "$NodeDir;$env:Path"
$env:CI = '1'
# No Docker on the Windows PC: the server project runs its SQLite (local mode) tests and skips the Postgres ones by name.
$env:SERVER_TEST_POSTGRES = 'off'
Write-Step "node $(& node --version), pnpm $(& pnpm --version)"

Write-Step 'pnpm install --frozen-lockfile --prefer-offline'
& pnpm install --frozen-lockfile --prefer-offline --reporter=silent
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Step "vitest run $($VitestArgs -join ' ')"
# rq sets RQ_THREADS for the job (5 while the owner is at the PC, where the job is also confined to half the CPUs).
$workers = 6
if ($env:RQ_THREADS -match '^[1-9][0-9]*$') { $workers = [int]$env:RQ_THREADS }
& pnpm exec vitest run "--maxWorkers=$workers" @VitestArgs
exit $LASTEXITCODE
