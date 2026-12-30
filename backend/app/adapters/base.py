from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any


@dataclass
class PrinterTelemetry:
    status: str = "idle"
    nozzle_temp: float = 0.0
    nozzle_target: float = 0.0
    bed_temp: float = 0.0
    bed_target: float = 0.0
    chamber_temp: float = 24.0
    chamber_target: float = 0.0
    progress_pct: float = 0.0
    eta_minutes: int = 0
    loaded_material: str | None = None
    loaded_color: str | None = None
    ams_slots: list[dict[str, Any]] | None = None
    device_name: str | None = None
    last_error: str = ""
    extra: dict[str, Any] = field(default_factory=dict)


class BasePrinterAdapter(ABC):
    """Unified interface for all FDM and SLA printer integrations."""

    @abstractmethod
    async def poll(self, printer: dict[str, Any]) -> PrinterTelemetry:
        ...

    @abstractmethod
    async def start_print(
        self,
        printer: dict[str, Any],
        job: dict[str, Any],
        sliced_file_path: str,
    ) -> tuple[bool, str]:
        ...

    @abstractmethod
    async def pause(self, printer: dict[str, Any]) -> tuple[bool, str]:
        ...

    @abstractmethod
    async def resume(self, printer: dict[str, Any]) -> tuple[bool, str]:
        ...

    @abstractmethod
    async def cancel(self, printer: dict[str, Any]) -> tuple[bool, str]:
        ...

    async def set_temperatures(
        self,
        printer: dict[str, Any],
        nozzle_target: float | None = None,
        bed_target: float | None = None,
        chamber_target: float | None = None,
    ) -> tuple[bool, str]:
        return True, "Temperature targets updated"

    async def send_command(
        self,
        printer: dict[str, Any],
        command: str,
        params: dict[str, Any],
    ) -> tuple[bool, str]:
        return False, f"Command '{command}' is not supported by {printer['name']}"

    def acknowledge_bed_cleared(self, printer: dict[str, Any]) -> None:
        """Remember that the operator cleared the completed print so stale FINISH/complete status maps to idle."""
        return None

    async def fetch_device_name(self, printer: dict[str, Any]) -> str | None:
        """Actively query the printer's configured LAN device name if supported."""
        return None

    def default_camera_url(self, printer: dict[str, Any]) -> str:
        return printer.get("camera_url") or ""
