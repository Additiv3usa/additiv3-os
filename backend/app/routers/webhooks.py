from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Header, HTTPException

from ..database import get_all_settings
from ..models import JobOut, row_to_job
from ..services.quote_intake import (
    _normalize_external_quote,
    create_job_record,
    simulate_website_quote,
    sync_quotes_from_website,
)

router = APIRouter(tags=["website-intake"])


@router.post("/api/webhooks/quotes", response_model=JobOut)
async def receive_website_quote_webhook(
    payload: dict[str, Any],
    x_webhook_secret: str | None = Header(default=None),
) -> JobOut:
    """Inbound webhook endpoint for your Website Admin Dashboard to push approved quotes."""
    settings = get_all_settings()
    expected = settings.get("webhook_secret", "").strip()
    if expected and expected != "change-me-local-secret" and x_webhook_secret != expected:
        raise HTTPException(status_code=401, detail="Invalid X-Webhook-Secret header")

    try:
        field_map = json.loads(settings.get("website_field_map") or "{}")
    except Exception:
        field_map = {}

    jc = _normalize_external_quote(payload, field_map)
    jc.source = "webhook"
    row = await create_job_record(jc)
    return row_to_job(row)


@router.post("/api/website/sync")
async def manual_website_sync() -> dict[str, Any]:
    return await sync_quotes_from_website()


@router.post("/api/website/simulate-quote", response_model=JobOut)
async def trigger_simulated_quote() -> JobOut:
    row = await simulate_website_quote()
    return row_to_job(row)
