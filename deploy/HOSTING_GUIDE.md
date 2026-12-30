# Hosting Additiv3 OS Locally Without `localhost:8000`

This folder lets you run **Additiv3 OS** + **Formlabs PreFormServer** permanently on your Windows miniPC (24/7, auto-starting on boot, with no Antigravity window needed).

## Option 1 — Clean Shop LAN Address (`http://additiv3.local` on Port 80)
1. Right-click **PowerShell → Run as Administrator**.
2. Run:
   ```powershell
   cd "C:\Users\nhann\.gemini\antigravity\scratch\printflow-am\deploy"
   powershell -ExecutionPolicy Bypass -File .\Install-Windows-Autostart.ps1 -Port 80
   Start-ScheduledTask -TaskName "Additiv3OS-Standalone-Server"
   ```
3. *(Optional)* Rename your miniPC to `additiv3` in **Windows Settings → System → Rename this PC** (or add a Local DNS entry in your router pointing `additiv3.local` → your miniPC's static LAN IP).
4. Open **`http://additiv3.local`** from any PC, iPad, or phone on your shop Wi-Fi!

## Option 2 — Real HTTPS Subdomain (`https://os.additiv3.com`) via Cloudflare Tunnel (Free)
Gives you automatic **HTTPS** (which also enables live iPhone Safari webcam barcode scanning!) and remote access with zero router port-forwarding:
1. Install `cloudflared`: `winget install Cloudflare.cloudflared`
2. Authenticate & create a tunnel in Cloudflare Zero Trust Dashboard → **Networks → Tunnels** pointing `os.additiv3.com` → `http://127.0.0.1:8000` (or `http://127.0.0.1:80`).
3. Add a Cloudflare Access policy requiring `@additiv3.com` email OTP login so only your team can access the dashboard.

## Option 3 — Quick Double-Click Launch (No Admin Needed)
Double-click **`Start-Additiv3-OS.bat`** anytime to launch both servers minimized and open Additiv3 OS.
