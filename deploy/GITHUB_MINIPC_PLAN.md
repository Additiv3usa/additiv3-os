# Additiv3 OS — Saved Plan: Private GitHub Repo & MiniPC 1-Click Updater

**Status:** Saved for later (user will ask Antigravity to execute when ready to migrate to the miniPC).

## Planned Setup Steps (When Requested)
1. **Initialize Git Repo on Dev PC** (`C:\Users\nhann\.gemini\antigravity\scratch\printflow-am`) with a strict `.gitignore` excluding:
   - `backend/data/printflow.db*` (live SQLite DB, printer LAN access codes, SMTP password)
   - `backend/data/uploads/`, `backend/data/sliced/`, `backend/data/covers/`, `backend/data/logs/`
   - `backend/.venv/`, `frontend/node_modules/`, `.tools/`
2. **Push to a Private GitHub Repository** (e.g. `additiv3/additiv3-os`).
3. **One-Time Live Data Transfer to MiniPC**:
   - Copy `backend/data/printflow.db` and `backend/data/covers/` once onto the miniPC so all configured Bambu, Qidi, and Formlabs printers, 25+ inventory spools/cartridges, barcode SKUs, and maintenance schedules carry over intact.
4. **Create `Update-Additiv3-OS.bat` on the MiniPC** (and optional Settings UI "Update Additiv3 OS" button):
   - Runs `git pull`, updates Python/Node dependencies if needed, rebuilds `frontend/dist`, and restarts the Windows auto-start service (`Additiv3OS-Standalone-Server`) without touching `backend/data/printflow.db`.
5. **Host Locally on Clean URL**:
   - Run `deploy\Install-Windows-Autostart.ps1 -Port 80` for `http://additiv3.local` on shop LAN, or optionally Cloudflare Tunnel for `https://os.additiv3.com`.
