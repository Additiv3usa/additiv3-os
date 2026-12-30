$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "=== PrintFlow AM — Windows MiniPC Setup ===" -ForegroundColor Cyan

# Check Python
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    Write-Host "Python not found. Installing Python 3.12 via winget..." -ForegroundColor Yellow
    winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements
}

# Check Node.js (prefer bundled portable Node if present)
$PortableNode = Join-Path $Root ".tools\node-v22.14.0-win-x64"
if (Test-Path (Join-Path $PortableNode "node.exe")) {
    $env:PATH = "$PortableNode;" + $env:PATH
} elseif (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "Node.js not found. Installing Node.js LTS via winget..." -ForegroundColor Yellow
    winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
}

# Backend venv & dependencies
Write-Host "`n[1/3] Setting up Python virtual environment..." -ForegroundColor Green
Set-Location "$Root\backend"
if (-not (Test-Path ".venv")) {
    python -m venv .venv
}
& ".\.venv\Scripts\python.exe" -m pip install --upgrade pip
& ".\.venv\Scripts\pip.exe" install -r requirements.txt

# Frontend build
Write-Host "`n[2/3] Installing & building React dashboard..." -ForegroundColor Green
Set-Location "$Root\frontend"
npm.cmd install
npm.cmd run build

Write-Host "`n[3/3] Setup complete!" -ForegroundColor Cyan
Write-Host "Run .\start.ps1 (or double-click start.bat) and open http://localhost:8000" -ForegroundColor White
