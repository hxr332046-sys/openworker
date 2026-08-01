# Full-blood Windows bootstrap: core + messaging + browser (Playwright) + bedrock + dev.
# Official setup_dev_env.sh only installs [messaging,dev] and skips browser — that breaks
# browser_open_url on a fresh from-source install.
#
# Usage (PowerShell, from repo root or this file's directory):
#   powershell -ExecutionPolicy Bypass -File packaging/setup_full_env.ps1
#
# Stop openworker-desktop / openworker-server first if they lock .venv\Scripts\*.exe.

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Venv = Join-Path $Root ".venv"
$Py = Join-Path $Venv "Scripts\python.exe"
$Pip = Join-Path $Venv "Scripts\pip.exe"

Set-Location $Root

if (-not (Test-Path $Py)) {
    Write-Host "Creating venv at $Venv"
    py -3 -m venv $Venv
    if (-not (Test-Path $Py)) { python -m venv $Venv }
}

Write-Host "Installing coworker[messaging,dev,browser,bedrock] ..."
& $Py -m pip install -U pip
& $Py -m pip install -e "${Root}[messaging,dev,browser,bedrock]"

Write-Host "Installing Playwright Chromium ..."
& $Py -m playwright install chromium

& $Py -c @"
import playwright, boto3, telegram, slack_bolt, aiohttp, coworker, aisuite
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(headless=True)
    b.close()
print('FULL_BLOOD_OK')
"@

Write-Host "Ready: $Venv"
Write-Host "  server: .\.venv\Scripts\openworker-server.exe --cwd <project> --port 8765"
Write-Host "  desktop: cd surfaces\gui ; npm run tauri dev"
