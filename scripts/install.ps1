$ErrorActionPreference = "Stop"

Write-Host "Installing NexusCode CLI for Windows..."
$InstallDir = if ($env:NEXUS_INSTALL_DIR) { $env:NEXUS_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "NexusCode\repo" }
$ParentDir = Split-Path -Parent $InstallDir
if (-not (Test-Path $ParentDir)) { New-Item -ItemType Directory -Path $ParentDir -Force | Out-Null }

if (Test-Path (Join-Path $InstallDir ".git")) {
  git -C $InstallDir pull --ff-only
} else {
  git clone --depth 1 https://github.com/yjj1147774015/nexus-code.git $InstallDir
}

Set-Location $InstallDir
pnpm install --frozen-lockfile
pnpm build

$BinDir = Join-Path $env:USERPROFILE ".local\bin"
if (-not (Test-Path $BinDir)) { New-Item -ItemType Directory -Path $BinDir -Force | Out-Null }

$CmdPath = Join-Path $BinDir "nexus.cmd"
@"
@echo off
node "$InstallDir\apps\server\dist\cli.js" %*
"@ | Set-Content -Path $CmdPath -Encoding ASCII

Write-Host "Installed nexus.cmd to $CmdPath"
Write-Host "Run: nexus doctor   or   nexus start"
