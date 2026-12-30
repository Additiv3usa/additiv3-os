param(
    [int]$Port = 8000,
    [string]$PreFormPath = "C:\PreFormServer\PreFormServer.exe",
    [int]$PreFormPort = 44388
)

$ErrorActionPreference = "Continue"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$BackendDir  = Join-Path $ProjectRoot "backend"
$PythonExe   = Join-Path $BackendDir ".venv\Scripts\python.exe"
$LogsDir     = Join-Path $BackendDir "data\logs"
New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null

# 1. Start Formlabs PreFormServer if installed and not already running
if (Test-Path $PreFormPath) {
    $pfRunning = Get-Process -Name "PreFormServer" -ErrorAction SilentlyContinue
    if (-not $pfRunning) {
        Write-Host "[Additiv3 OS] Starting Formlabs PreFormServer on port $PreFormPort..."
        Start-Process -FilePath $PreFormPath `
            -ArgumentList "--port", "$PreFormPort" `
            -WindowStyle Hidden `
            -RedirectStandardOutput (Join-Path $LogsDir "preform.log") `
            -RedirectStandardError  (Join-Path $LogsDir "preform.err.log")
    }
}

# 2. Run Additiv3 OS FastAPI server with automatic restart on unexpected exit
Set-Location $BackendDir
$HostName = $env:COMPUTERNAME
$UrlHint  = if ($Port -eq 80) { "http://$HostName.local" } else { "http://${HostName}.local:$Port" }
Write-Host "[Additiv3 OS] Starting Additiv3 OS on 0.0.0.0:$Port ($UrlHint)..."

while ($true) {
    & $PythonExe -m uvicorn app.main:app --host 0.0.0.0 --port $Port *>> (Join-Path $LogsDir "additiv3.log")
    Start-Sleep -Seconds 3
}
