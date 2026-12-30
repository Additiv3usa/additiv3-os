# PrintFlow AM — Local Additive Manufacturing Shop Manager

Self-hosted Windows miniPC shop management platform inspired by **SimplyPrint**, **Infinity Flow**, and **3DQue**, pre-configured for your 12-printer FDM + SLA fleet.

## Pre-Configured 12-Printer Fleet
| Process | Printer Model | Qty | Adapter |
| :--- | :--- | :---: | :--- |
| **SLA** | Formlabs Form 4 | 1 | `formlabs_local` (PreFormServer API) |
| **SLA** | Formlabs Form Studio 1 | 1 | `formlabs_local` (PreFormServer API) |
| **FDM** | Bambu Lab H2D | 2 | `bambu_mqtt` (LAN MQTT + FTPS + RTSP) |
| **FDM** | Bambu Lab P2S | 3 | `bambu_mqtt` (LAN MQTT + FTPS + RTSP) |
| **FDM** | Bambu Lab P1S | 3 | `bambu_mqtt` (LAN MQTT + FTPS + RTSP) |
| **FDM** | Qidi Q2 | 1 | `qidi_moonraker` (Klipper / Moonraker) |
| **FDM** | Qidi X-Max 4 | 1 | `qidi_moonraker` (Klipper / Moonraker) |

## Quick Start (Windows MiniPC)
1. Run `.\setup.ps1` in PowerShell (creates the Python venv, installs backend deps, and builds the React dashboard).
2. Run `.\start.ps1` (or double-click `start.bat`).
3. Open **http://localhost:8000** (or `http://<miniPC-IP>:8000` from any tablet/PC on your shop LAN).

All 12 printers start in **Simulation Mode** with live thermal physics and animated camera feeds so you can immediately test quote intake, auto-slicing, priority queue reordering, smart fleet matching, and bed-clear continuous production before connecting live hardware.

## Connecting Real Hardware & Slicers
### 1. FDM Slicing (OrcaSlicer CLI)
- Install **OrcaSlicer** on the Windows miniPC (`C:\Program Files\OrcaSlicer\orca-slicer.exe`).
- Drop your exported machine, process, and filament JSON profiles into `backend\profiles\orca\machine\`, `process\`, and `filament\` (named by slug, e.g. `p1s.json`, `h2d.json`, `x_max_4.json`, `pla.json`, `pa_cf.json`).

### 2. SLA Slicing & Printing (Formlabs PreFormServer)
- Install Formlabs **PreForm** / **PreFormServer** and launch `PreFormServer.exe --port 44388`.
- PrintFlow AM automatically creates a scene, imports the STL/STEP/OBJ, runs `auto-orient`, `auto-support`, `auto-layout`, estimates resin & print time, and uploads to the matched Formlabs printer.

### 3. Switching a Printer from Simulation to Live LAN
Click any printer card -> **Material & LAN** -> uncheck **Simulation Mode**:
- **Bambu Lab (H2D / P2S / P1S)**: Enable **LAN Only Mode** on the printer touchscreen and enter its IP, Serial Number, and 8-digit LAN Access Code. Install `ffmpeg` in PATH to view Bambu RTSP camera feeds in the browser.
- **Qidi (Q2 / X-Max 4)**: Enter the printer's LAN IP (Moonraker port `7125`; camera stream auto-defaults to `http://<ip>:10088/webcam/?action=stream`).
- **Formlabs (Form 4 / Form Studio 1)**: Enter the printer's Serial / IP discovered by `PreFormServer`.

### 4. Pulling Quotes from Your Website Admin Dashboard
Go to **Settings & Sync**:
- **REST Polling**: Paste your website admin dashboard's approved-quotes JSON endpoint, auth header/token, and JSON field map.
- **Inbound Webhook**: Have your website `POST` approved quotes to `http://<miniPC-IP>:8000/api/webhooks/quotes` with `X-Webhook-Secret`.
