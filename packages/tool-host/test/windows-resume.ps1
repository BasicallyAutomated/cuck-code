# A1.12's Windows run of test/terminal-resume.test.ts, through `rq run --class windows` (the Windows PC has Node but
# no checkout of this repo's dependencies). The tool host declares no third-party dependencies, so the test runs from
# a copy of the package's src/ and test/ with only the two packages it imports (vitest, ws) at the versions the root
# lockfile pins. The host's terminal on Windows is cmd.exe over pipes (src/node/pty.ts).
#
#   rq run --class windows --tier T1 --mem 4 --name <lane>:win-resume --cwd <worktree> -- `
#     powershell -NoProfile -ExecutionPolicy Bypass -File packages/tool-host/test/windows-resume.ps1
$ErrorActionPreference = 'Stop'
$package = Resolve-Path (Join-Path $PSScriptRoot '..')
$work = Join-Path (Get-Location) 'resume-win'
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory $work | Out-Null
Copy-Item -Recurse (Join-Path $package 'src') (Join-Path $work 'src')
Copy-Item -Recurse (Join-Path $package 'test') (Join-Path $work 'test')
Set-Content -Encoding ascii (Join-Path $work 'package.json') '{"name":"resume-win","private":true,"type":"module"}'
Set-Content -Encoding ascii (Join-Path $work 'vitest.config.mjs') "export default { test: { include: ['test/terminal-resume.test.ts'], testTimeout: 60000 } };"
Push-Location $work
try {
  node --version
  npm install --no-audit --no-fund --no-package-lock --loglevel=error vitest@5.0.5 ws@8.22.0
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npx vitest run --config vitest.config.mjs --reporter=verbose
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
