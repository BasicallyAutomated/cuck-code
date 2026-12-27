# The native WebdriverIO suite (tests/native, embedded WebDriver provider) against the portable E2E build:
# runs IN THE INTERACTIVE SESSION (run.ps1 -Step wdio starts it as a scheduled task). PowerShell 5.1. The staged
# tree (repo\) is the checkout's tracked files, the E2E frontend the build embeds (dist\tauri-e2e: the CSP spec
# reads its asset list) and a hoisted node_modules from the frozen lockfile. Writes out\wdio.log and out\wdio.exit.
. (Join-Path $PSScriptRoot 'common.ps1')
$ErrorActionPreference = 'Continue'
$logFile = Join-Path $Out 'wdio.log'
$exitFile = Join-Path $Out 'wdio.exit'
$app = Join-Path $Root "e2e\$($P.binary)"
$code = 1
try {
  Set-Location (Join-Path $Root 'repo')
  $env:E2E_APP = $app
  $env:NO_COLOR = '1'
  $wdioArgs = @('node_modules\@wdio\cli\bin\wdio.js', 'run', 'tests\native\wdio.conf.ts')
  "node $(& node --version); E2E_APP=$app" | Set-Content -Path $logFile -Encoding UTF8
  $stdout = Join-Path $Out 'wdio.stdout.txt'
  $stderr = Join-Path $Out 'wdio.stderr.txt'
  $p = Start-Process -FilePath 'node' -ArgumentList $wdioArgs -NoNewWindow -Wait -PassThru `
    -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $code = $p.ExitCode
  if ($null -eq $code) { $code = 98 }
  Get-Content -Path $stdout, $stderr -Encoding UTF8 | Add-Content -Path $logFile -Encoding UTF8
} catch {
  "ERROR $($_.Exception.Message)" | Add-Content -Path $logFile
} finally {
  # The service ends the app with the run; a crashed run must not leave it behind.
  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $app } | Stop-Process -Force
  Set-Content -Path $exitFile -Value $code
}
