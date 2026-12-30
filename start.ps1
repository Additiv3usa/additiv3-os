param(
    [int]$Port = 8000,
    [string]$BindHost = "0.0.0.0"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$PythonExe = Join-Path $Root "backend\.venv\Scripts\python.exe"

if (-not (Test-Path $PythonExe)) {
    Write-Host "Virtual environment not found. Running setup.ps1 first..." -ForegroundColor Yellow
    & (Join-Path $Root "setup.ps1")
}

Write-Host "Starting PrintFlow AM Shop Manager on http://localhost:$Port (LAN: http://$($env:COMPUTERNAME):$Port)" -ForegroundColor Cyan
Set-Location (Join-Path $Root "backend")
& $PythonExe -m uvicorn app.main:app --host $BindHost --port $Port
