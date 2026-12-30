import React, { useEffect, useRef, useState } from "react";
import type { Printer } from "../types";

interface Props {
  printer: Printer;
  camTick: number;
  reconnectNonce?: number;
  className?: string;
}

/**
 * Resilient multi-protocol camera player for Additiv3 OS:
 * - "mse": Pure-Python RTSPS -> fMP4 WebSocket stream (Bambu H2D & P2S port 322, 1080p H.264)
 * - "mjpeg": Proxied HTTP MJPEG (Qidi Crowsnest) or TLS Port 6000 JPEG (Bambu P1S)
 * - "sim": Live animated SVG telemetry frame in DEV Simulator mode
 * Includes stale-frame watchdog, QuotaExceeded recovery, and tab-visibility auto-reconnect.
 */
export const CameraPlayer: React.FC<Props> = ({
  printer,
  camTick,
  reconnectNonce = 0,
  className = "w-full h-full object-cover",
}) => {
  const isCover = printer.camera_stream_mode === "cover";
  const mode = isCover ? "cover" : printer.simulation_mode ? "sim" : printer.camera_stream_mode || "mjpeg";
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [mseState, setMseState] = useState<"connecting" | "live" | "error">("connecting");
  const [mseErr, setMseErr] = useState<string>("");
  const [sessionNonce, setSessionNonce] = useState(0);
  const [customCoverFailed, setCustomCoverFailed] = useState(false);

  useEffect(() => {
    setCustomCoverFailed(false);
  }, [printer.id, reconnectNonce]);

  // Auto-reconnect whenever the browser tab wakes up from sleep/background
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && mode !== "sim") {
        setSessionNonce((n) => n + 1);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [mode]);

  // MSE WebSocket streaming with stale-frame watchdog & clean teardown
  useEffect(() => {
    if (mode !== "mse") return;
    if (printer.status === "offline") {
      setMseState("error");
      setMseErr("Printer offline");
      return;
    }

    let closed = false;
    let ws: WebSocket | null = null;
    let mediaSource: MediaSource | null = null;
    let sourceBuffer: SourceBuffer | null = null;
    let objectUrl: string | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let watchdogTimer: ReturnType<typeof setInterval> | null = null;
    let lastPacketAt = Date.now();
    const queue: Uint8Array[] = [];

    const teardownStream = () => {
      if (ws) {
        try {
          ws.onclose = null;
          ws.onerror = null;
          ws.close();
        } catch {
          /* ignore */
        }
        ws = null;
      }
      sourceBuffer = null;
      mediaSource = null;
      queue.length = 0;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };

    const scheduleRestart = (delayMs = 2500) => {
      if (closed) return;
      teardownStream();
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(start, delayMs);
    };

    const appendNext = () => {
      if (!sourceBuffer || sourceBuffer.updating || queue.length === 0) return;
      const chunk = queue.shift()!;
      try {
        const video = videoRef.current;
        if (
          video &&
          sourceBuffer.buffered.length > 0 &&
          video.currentTime - sourceBuffer.buffered.start(0) > 6
        ) {
          sourceBuffer.remove(sourceBuffer.buffered.start(0), Math.max(0, video.currentTime - 1.5));
          queue.unshift(chunk);
          return;
        }
        sourceBuffer.appendBuffer(chunk as unknown as BufferSource);
      } catch (err) {
        const name = (err as Error)?.name || "";
        queue.length = 0;
        if (name === "QuotaExceededError" || name === "InvalidStateError") {
          scheduleRestart(800);
        }
      }
    };

    const start = () => {
      if (closed) return;
      teardownStream();
      setMseState("connecting");
      setMseErr("");
      lastPacketAt = Date.now();

      if (typeof MediaSource === "undefined") {
        setMseState("error");
        setMseErr("Browser does not support MSE video");
        return;
      }

      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${window.location.host}/ws/camera/${printer.id}`);
      ws.binaryType = "arraybuffer";

      ws.onmessage = (evt) => {
        if (closed) return;
        lastPacketAt = Date.now();
        if (typeof evt.data === "string") {
          try {
            const msg = JSON.parse(evt.data);
            if (msg.type === "error") {
              setMseState("error");
              setMseErr(msg.message || "Camera stream error");
              return;
            }
            if (msg.type === "mime" && msg.mime) {
              const video = videoRef.current;
              if (!video) return;
              mediaSource = new MediaSource();
              objectUrl = URL.createObjectURL(mediaSource);
              video.src = objectUrl;
              mediaSource.addEventListener("sourceopen", () => {
                if (closed || !mediaSource) return;
                const mime = MediaSource.isTypeSupported(msg.mime)
                  ? msg.mime
                  : 'video/mp4; codecs="avc1.640029"';
                try {
                  sourceBuffer = mediaSource.addSourceBuffer(mime);
                  sourceBuffer.mode = "segments";
                  sourceBuffer.addEventListener("updateend", () => {
                    appendNext();
                    const v = videoRef.current;
                    if (v && v.buffered.length > 0) {
                      const liveEdge = v.buffered.end(v.buffered.length - 1);
                      if (liveEdge - v.currentTime > 1.8) {
                        v.currentTime = Math.max(0, liveEdge - 0.3);
                      }
                      if (v.paused && document.visibilityState === "visible") {
                        v.play().catch(() => {});
                      }
                    }
                  });
                  appendNext();
                } catch (err) {
                  setMseState("error");
                  setMseErr((err as Error).message);
                }
              });
            }
          } catch {
            /* ignore */
          }
          return;
        }

        const bytes = new Uint8Array(evt.data as ArrayBuffer);
        if (bytes.length > 0) {
          setMseState("live");
          if (queue.length > 15) queue.splice(0, queue.length - 4);
          queue.push(bytes);
          appendNext();
        }
      };

      ws.onerror = () => {
        if (!closed) {
          setMseState("error");
          setMseErr("Reconnecting RTSPS stream...");
        }
      };

      ws.onclose = () => {
        if (!closed) {
          setMseState("error");
          setMseErr("Reconnecting RTSPS stream...");
          scheduleRestart(3000);
        }
      };
    };

    start();

    // Watchdog: if no new video frames arrive for >10s while tab is visible, cleanly reconnect
    watchdogTimer = setInterval(() => {
      if (closed || document.visibilityState !== "visible") return;
      if (Date.now() - lastPacketAt > 10000) {
        setMseState("connecting");
        scheduleRestart(300);
      }
    }, 4000);

    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (watchdogTimer) clearInterval(watchdogTimer);
      teardownStream();
    };
  }, [mode, printer.id, printer.status, printer.camera_url, printer.ip_address, sessionNonce, reconnectNonce]);

  if (mode === "cover") {
    const modelLow = printer.model.toLowerCase();
    const defaultCover = modelLow.includes("studio")
      ? "/covers/form-studio-1.webp"
      : "/covers/form4.png";
    const coverSrc = customCoverFailed
      ? defaultCover
      : `/api/printers/${printer.id}/cover?r=${reconnectNonce}`;
    const tankLabel =
      printer.telemetry?.tank_material_label || printer.loaded_material;

    return (
      <div className="relative w-full h-full bg-black overflow-hidden flex items-center justify-center">
        <img
          src={coverSrc}
          alt={`${printer.name} cover`}
          onError={() => {
            if (!customCoverFailed) setCustomCoverFailed(true);
          }}
          className={customCoverFailed ? "w-full h-full object-contain bg-black" : className}
        />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-3 py-2 flex items-center justify-between text-[10px] font-mono">
          <span className="text-neutral-200 font-semibold truncate">
            {printer.brand} {printer.model} • {tankLabel}
          </span>
          <span className="text-[#13C2C2] uppercase shrink-0">
            {printer.telemetry?.ready_to_print_now ? "READY NOW" : printer.status}
          </span>
        </div>
      </div>
    );
  }

  if (mode === "mse") {
    return (
      <div className="relative w-full h-full bg-[#101010]">
        <video ref={videoRef} autoPlay muted playsInline className={className} />
        {mseState !== "live" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#101010]/90 text-center px-3">
            <img
              src={`/api/printers/${printer.id}/camera/snapshot?t=${camTick}`}
              alt={printer.name}
              className="absolute inset-0 w-full h-full object-cover opacity-30"
            />
            <span className="relative z-10 text-[11px] font-mono px-2.5 py-1 rounded bg-[#181818]/95 border border-[#363636] text-neutral-200">
              {mseState === "connecting" ? "Connecting RTSPS H.264..." : mseErr || "Stream Standby"}
            </span>
          </div>
        )}
        {mseState === "live" && (
          <span className="absolute top-2 left-2 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-500/85 text-neutral-950">
            LIVE H.264
          </span>
        )}
      </div>
    );
  }

  const mjpegNonce = sessionNonce + reconnectNonce;
  const src =
    mode === "sim"
      ? `/api/printers/${printer.id}/camera/snapshot?t=${camTick}`
      : `/api/printers/${printer.id}/camera/stream?r=${mjpegNonce}`;

  return (
    <img
      key={mode === "mjpeg" ? `mjpeg-${printer.id}-${mjpegNonce}` : `sim-${printer.id}`}
      src={src}
      alt={`${printer.name} live camera`}
      onError={() => {
        if (mode === "mjpeg") {
          setTimeout(() => setSessionNonce((n) => n + 1), 4000);
        }
      }}
      className={className}
    />
  );
};
