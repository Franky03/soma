$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$UiDir = Join-Path $Root "ui"
$TauriDir = Join-Path $Root "src-tauri"
$InstallDir = Join-Path $env:LOCALAPPDATA "Soma"
$TargetExe = Join-Path $InstallDir "Soma.exe"

Write-Host "[1/4] Building Soma UI..."
Push-Location $UiDir
pnpm install
pnpm build
Pop-Location

Write-Host "[2/4] Building Soma desktop app..."
Push-Location $TauriDir
cargo build --release
Pop-Location

Write-Host "[3/4] Installing soma CLI..."
Push-Location $Root
cargo install --path . --force
Pop-Location

Write-Host "[4/4] Installing Soma.exe and Start Menu shortcut..."
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Copy-Item -Force (Join-Path $TauriDir "target\release\soma-desktop.exe") $TargetExe

$StartMenuDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
$ShortcutPath = Join-Path $StartMenuDir "Soma.lnk"
$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $TargetExe
$Shortcut.WorkingDirectory = $InstallDir
$Shortcut.Description = "Soma multi-agent workspace"
$Shortcut.Save()

Write-Host ""
Write-Host "Installed Soma to $TargetExe"
Write-Host "Start Menu shortcut created at $ShortcutPath"
