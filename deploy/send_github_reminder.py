from __future__ import annotations

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND_DIR))

from app.database import get_all_settings  # noqa: E402
from app.services.email_alerts import _send_smtp_sync  # noqa: E402


def main() -> int:
    cfg = get_all_settings()
    to_addr = (cfg.get("low_stock_email_to") or "admin@additiv3.com").strip()
    subject = "[Additiv3 OS] Weekly Reminder: Set Up Private GitHub Repo & MiniPC Hosting"
    text_body = (
        "Hi Additiv3 Team,\n\n"
        "This is your weekly Monday reminder for Additiv3 OS:\n\n"
        "Pending setup saved for whenever your miniPC is ready:\n"
        "  1. Initialize Git + .gitignore (keeping backend/data/printflow.db & secrets local)\n"
        "  2. Push Additiv3 OS to a Private GitHub repository\n"
        "  3. Copy backend/data/printflow.db once to the miniPC\n"
        "  4. Create Update-Additiv3-OS.bat on the miniPC for 1-click updates from your Dev PC\n"
        "  5. Enable standalone hosting (http://additiv3.local on Port 80 or https://os.additiv3.com)\n\n"
        "Plan file: C:\\Users\\nhann\\.gemini\\antigravity\\scratch\\printflow-am\\deploy\\GITHUB_MINIPC_PLAN.md\n"
        "Just open Antigravity and say 'Set up the GitHub repo and miniPC updater now' whenever you're ready!\n"
    )
    html_body = """
    <div style="background:#121212;color:#e5e5e5;font-family:Inter,Segoe UI,Arial,sans-serif;padding:24px;">
      <div style="max-width:600px;margin:0 auto;background:#1e1e1e;border:1px solid #303030;border-radius:10px;overflow:hidden;">
        <div style="background:#272727;padding:16px 20px;border-bottom:1px solid #333;">
          <h2 style="margin:0;color:#fff;font-size:17px;">Additiv3 OS — Weekly Monday Reminder</h2>
          <p style="margin:4px 0 0;color:#13C2C2;font-size:12px;">Private GitHub Repo &amp; MiniPC Standalone Hosting</p>
        </div>
        <div style="padding:18px 20px;font-size:13px;line-height:1.6;">
          <p style="margin-top:0;">When you're ready to move Additiv3 OS onto your dedicated miniPC while keeping active development on your main PC, here is the saved checklist:</p>
          <ol style="padding-left:20px;color:#d4d4d4;">
            <li>Initialize Git + <code>.gitignore</code> (excluding <code>backend/data/printflow.db</code> &amp; secrets)</li>
            <li>Push Additiv3 OS to a <strong>Private GitHub repo</strong></li>
            <li>Copy <code>backend/data/printflow.db</code> once to the miniPC</li>
            <li>Create <code>Update-Additiv3-OS.bat</code> for 1-click pulls &amp; restarts</li>
            <li>Install standalone Port 80 (<code>http://additiv3.local</code>) or Cloudflare Tunnel (<code>https://os.additiv3.com</code>)</li>
          </ol>
          <p style="margin-bottom:0;color:#a3a3a3;font-size:12px;">
            Open Antigravity and say <strong>"Set up the GitHub repo and miniPC updater now"</strong> whenever you're ready.
          </p>
        </div>
      </div>
    </div>
    """
    ok, detail = _send_smtp_sync(subject, text_body, html_body, cfg, to_override=to_addr)
    if ok:
        print(f"SMTP_SENT: {detail}")
        return 0
    print(f"SMTP_FALLBACK_NEEDED: {detail}")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
