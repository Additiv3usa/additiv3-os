<#
.SYNOPSIS
    Installs Additiv3 OS + Formlabs PreFormServer as a permanent Windows auto-start background task
    and opens the Windows Firewall for LAN access (no Antigravity needed!).
.EXAMPLE
    # Standard port 8000 (no Admin required for logon task):
    powershell -ExecutionPolicy Bypass -File .\Install-Windows-Autostart.ps1

    # Clean port 80 (run PowerShell as Administrator -> access via http://<PC-NAME>.local):
    powershell -ExecutionPolicy Bypass -File .\Install-Windows-Autostart.ps1 -Port 80
#>
param(
    [int]$Port = 80
)

$ScriptPath = Join-Path $PSScriptRoot "start-additiv3-server.ps1"
$TaskName   = "Additiv3OS-Standalone-Server"

$Action  = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$ScriptPath`" -Port $Port"
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 0)

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
Write-Host "[OK] Registered Windows Scheduled Task '$TaskName' (auto-starts on logon)." -ForegroundColor Green

# Open Windows Firewall inbound rule (requires Admin; skipped cleanly if non-admin)
try {
    $RuleName = "Additiv3 OS LAN (TCP $Port)"
    if (-not (Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -DisplayName $RuleName -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private | Out-Null
    }
    Write-Host "[OK] Opened Private LAN firewall for TCP port $Port." -ForegroundColor Green
} catch {
    Write-Host "[NOTE] Run PowerShell as Administrator to add the Windows Firewall rule for port $Port." -ForegroundColor Yellow
}

$LanIp = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } | Select-Object -First 1 -ExpandProperty IPAddress)
$HostLocal = "$($env:COMPUTERNAME).local"
$PortSuffix = if ($Port -eq 80) { "" } else { ":$Port" }

Write-Host ""
Write-Host "Additiv3 OS is ready for standalone hosting!" -ForegroundColor Cyan
Write-Host "  LAN Hostname URL : http://${HostLocal}${PortSuffix}"
if ($LanIp) {
    Write-Host "  LAN IP URL       : http://${LanIp}${PortSuffix}"
}
Write-Host "To start it immediately without rebooting, run:"
Write-Host "  Start-ScheduledTask -TaskName '$TaskName'"
