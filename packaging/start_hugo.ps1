# Launch Hugo desktop (Tauri + Vite + local sidecar) for daily use.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File packaging\start_hugo.ps1
# Or double-click packaging\start_hugo.bat / the Desktop shortcut.
#
# IMPORTANT: closing the Hugo window only HIDES it to the tray. This script always
# stops the previous instance first so code/window-size changes actually load.

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Gui = Join-Path $Root "surfaces\gui"
$DesktopExe = Join-Path $Gui "src-tauri\target\debug\hugo-desktop.exe"

if (-not (Test-Path (Join-Path $Gui "package.json"))) {
  Write-Host "Hugo GUI not found at: $Gui" -ForegroundColor Red
  Read-Host "Press Enter to close"
  exit 1
}

function Stop-HugoDev {
  # Kill this project's desktop shell + any cargo/tauri watching it.
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
      $_.Name -match '^(hugo-desktop|hugo-server)\.exe$' -or
      ($_.CommandLine -and (
        $_.CommandLine -match [regex]::Escape($Gui) -or
        $_.CommandLine -match 'hugo-desktop\.exe' -or
        ($_.CommandLine -match 'tauri' -and $_.CommandLine -match 'openworker|surfaces\\gui')
      ))
    } |
    ForEach-Object {
      Write-Host "Stopping PID $($_.ProcessId) ($($_.Name))..." -ForegroundColor Yellow
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
  Get-Process -Name hugo-desktop, hugo-server -ErrorAction SilentlyContinue |
    Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 600
}

Write-Host "Restarting Hugo (quit tray instance + reload)..." -ForegroundColor Cyan
Stop-HugoDev

# Toolchain PATH (Node from WorkBuddy/common installs + Rust).
$nodeCandidates = @(
  "C:\Users\888\.workbuddy\binaries\node\versions\22.22.2",
  "$env:LOCALAPPDATA\fnm_multishells",
  "$env:ProgramFiles\nodejs",
  "${env:ProgramFiles(x86)}\nodejs"
) | Where-Object { $_ -and (Test-Path $_) }
$extra = @(
  "$env:USERPROFILE\.cargo\bin",
  "$env:USERPROFILE\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin"
) + $nodeCandidates
$env:Path = ($extra + $env:Path) -join ";"

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Write-Host "npm not found. Install Node.js 20+ and retry." -ForegroundColor Red
  Read-Host "Press Enter to close"
  exit 1
}
if (-not (Test-Path (Join-Path $Root ".venv\Scripts\hugo-server.exe"))) {
  Write-Host "Missing .venv — run: bash packaging/setup_dev_env.sh" -ForegroundColor Yellow
}

Set-Location $Gui
Write-Host "Starting Hugo (default window 1162x640)..." -ForegroundColor Cyan
npm run tauri -- dev
$code = $LASTEXITCODE
if ($code -ne 0) {
  Write-Host "Hugo exited with code $code" -ForegroundColor Red
  Read-Host "Press Enter to close"
  exit $code
}
