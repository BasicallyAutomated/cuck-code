# Installs or updates @APP_NAME@ on Windows, for this user only (no administrator):
#
#   irm @SITE@/install.ps1 | iex
#
# It downloads one archive, checks its SHA-256, unpacks it beside any older version, and points @COMMAND@ at it.
# Your projects and settings live elsewhere and are never touched. Run it again to update.
#
#   $env:@PREFIX@_VERSION       another version than the newest
#   $env:@PREFIX@_INSTALL_DIR   where the program goes   (default %LOCALAPPDATA%\Programs\@SLUG@-cli)
#   $env:@PREFIX@_NO_PATH       set it to leave your PATH alone
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $site = if ($env:@PREFIX@_DOWNLOADS) { $env:@PREFIX@_DOWNLOADS } else { '@SITE@/dl' }
  $lib = if ($env:@PREFIX@_INSTALL_DIR) { $env:@PREFIX@_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\@SLUG@-cli' }
  $bin = Join-Path $lib 'bin'
  # A 32-bit PowerShell names the real processor in the second variable.
  $cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  $arch = switch ($cpu) { 'AMD64' { 'x64' } 'ARM64' { 'arm64' } default { throw "There is no build for $cpu processors, only x64 and arm64." } }

  function Get-Text($url) {
    $body = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 $url).Content
    if ($body -is [byte[]]) { [Text.Encoding]::UTF8.GetString($body) } else { $body }
  }

  $version = if ($env:@PREFIX@_VERSION) { $env:@PREFIX@_VERSION } else { Get-Text "$site/latest.txt" }
  $version = $version.Trim().TrimStart('v')
  if ($version -notmatch '^[0-9][0-9A-Za-z.-]*$') { throw 'The server answered no version.' }
  $name = "@SLUG@-$version-windows-$arch"
  $target = Join-Path $lib $version

  Write-Host "Downloading @APP_NAME@ $version for Windows $arch"
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('n'))
  New-Item -ItemType Directory -Force $tmp, $lib, $bin | Out-Null
  try {
    $line = (Get-Text "$site/$version/SHA256SUMS") -split "`n" | Where-Object { $_.Trim().EndsWith("  $name.zip") }
    if (-not $line) { throw "Version $version has no build for Windows $arch." }
    $zip = Join-Path $tmp 'app.zip'
    Invoke-WebRequest -UseBasicParsing "$site/$version/$name.zip" -OutFile $zip
    if ((Get-FileHash -Algorithm SHA256 $zip).Hash -ne ($line.Trim() -split '\s+')[0]) {
      throw 'The download does not match its checksum, so nothing was installed.'
    }
    # Unpacked beside its final place, so the last step is one rename.
    $new = Join-Path $lib '.new'
    if (Test-Path $new) { Remove-Item -Recurse -Force $new }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $new)
    & (Join-Path $new "$name\bin\@COMMAND@.cmd") --version | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The program does not start on this system.' }
    if (Test-Path $target) {
      try { Remove-Item -Recurse -Force $target } catch { throw "@APP_NAME@ $version is running. Close it, then run this again." }
    }
    Move-Item (Join-Path $new $name) $target
    Remove-Item -Recurse -Force $new
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
  # The command on the PATH names the version it starts, so an update never writes into one that is running.
  Set-Content -Encoding Ascii (Join-Path $bin '@COMMAND@.cmd') "@echo off`r`n`"%~dp0..\$version\bin\@COMMAND@.cmd`" %*"

  Write-Host "Installed @APP_NAME@ $version in $target"
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host 'Git is not installed. Projects need it: https://git-scm.com/downloads'
  }
  $userPath = [string][Environment]::GetEnvironmentVariable('Path', 'User')
  if (($userPath -split ';') -notcontains $bin -and -not $env:@PREFIX@_NO_PATH) {
    [Environment]::SetEnvironmentVariable('Path', ($userPath.TrimEnd(';') + ';' + $bin).TrimStart(';'), 'User')
    Write-Host "Added $bin to your PATH"
  }
  if (($env:Path -split ';') -notcontains $bin) { $env:Path = "$env:Path;$bin" }
  Write-Host 'Start it with: @COMMAND@ open'
}
