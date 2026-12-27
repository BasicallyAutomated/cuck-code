# The CLI's windows shard (A4h): installs the CLI's workspace closure without scripts, then runs its Node tests.
$ErrorActionPreference = 'Continue'
$env:npm_config_engine_strict = 'false'
pnpm install --frozen-lockfile --ignore-scripts --filter "@cuckcode/cli..." 2>&1 | Select-Object -Last 5
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$tests = 'doctor', 'pairing', 'styles', 'headless', 'commands', 'args', 'editor', 'permissions', 'local', 'instructions'
$files = $tests | ForEach-Object { "packages/cli/test/$_.test.ts" }
$out = pnpm exec vitest run --project node --reporter=default @files 2>&1 | Out-String
$code = $LASTEXITCODE
$plain = [regex]::Replace($out, '\x1b\[[0-9;]*m', '')
$plain -split "`n" | Where-Object { $_ -match '^\s*(FAIL|Test Files|Tests )' -or $_ -match 'AssertionError|Error:' } | Select-Object -First 80
exit $code
