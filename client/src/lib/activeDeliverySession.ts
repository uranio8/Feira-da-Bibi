import { PreferredNavApp } from "@shared/schema";
import { formatCurrency } from "@/lib/api";

export interface ActiveDeliveryStop {
  orderId: string;
  stopNumber: number;
  lat: number;
  lon: number;
  etaHHMM?: string | null;
}

export interface ActiveDeliverySession {
  fairId: string;
  startedAt: string;
  navApp: PreferredNavApp;
  currentIndex: number;
  stops: ActiveDeliveryStop[];
}

const STORAGE_KEY = "feira_bibi_active_delivery_v1";
const CHANGE_EVENT = "feira:delivery-session-changed";

export function loadActiveDeliverySession(
  fairId?: string
): ActiveDeliverySession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveDeliverySession;
    if (!parsed || !Array.isArray(parsed.stops) || parsed.stops.length === 0) {
      return null;
    }
    if (fairId && parsed.fairId !== fairId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveActiveDeliverySession(
  session: ActiveDeliverySession | null
): void {
  try {
    if (!session) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  } catch {}
}

export function subscribeActiveDeliverySession(cb: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(CHANGE_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function getExternalGpsUrl(
  navApp: PreferredNavApp,
  lat: number,
  lon: number
): string {
  if (navApp === "waze") {
    return `https://waze.com/ul?ll=${lat},${lon}&navigate=yes`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving&dir_action=navigate`;
}

export function launchExternalGpsNavigation(
  navApp: PreferredNavApp,
  lat: number,
  lon: number
): void {
  const url = getExternalGpsUrl(navApp, lat, lon);
  // Universal link in _blank opens the native Waze / Google Maps app directly on Android & iOS
  // while keeping Feira da Bibi and Picture-in-Picture alive in the background!
  window.open(url, "_blank", "noopener,noreferrer");
}

// ============================================================================
// PICTURE-IN-PICTURE FLOATING OVERLAY (STAYS ON TOP OF WAZE / GOOGLE MAPS!)
// Tier 1: Document Picture-in-Picture (interactive buttons always on top)
// Tier 2: Canvas Video Stream PiP + MediaSession next/prev controls (Android/iOS)
// ============================================================================

export interface PipStopRenderData {
  stopIndex: number;
  totalStops: number;
  customerName: string;
  addressLine: string;
  etaHHMM?: string | null;
  isPaid: boolean;
  totalAmountBRL: number;
  delivered: boolean;
  navApp: PreferredNavApp;
  fragileBadge?: string;
}

export interface PipCallbacks {
  onOpenGps: () => void;
  onNotifyOnWay: () => void;
  onMarkPaid: () => void;
  onDeliveredAndNext: () => void;
  onPrev: () => void;
  onNext: () => void;
}

let docPipWindow: Window | null = null;
let canvasEl: HTMLCanvasElement | null = null;
let videoEl: HTMLVideoElement | null = null;
let latestCallbacks: PipCallbacks | null = null;
let latestData: PipStopRenderData | null = null;

function drawCanvasPipFrame(data: PipStopRenderData) {
  if (!canvasEl) return;
  const ctx = canvasEl.getContext("2d");
  if (!ctx) return;

  const w = canvasEl.width;
  const h = canvasEl.height;

  // Dark slate header & background
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, w, h);

  // Top emerald accent bar
  ctx.fillStyle = "#166534";
  ctx.fillRect(0, 0, w, 54);

  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 20px system-ui, sans-serif";
  ctx.fillText(
    `FEIRA DA BIBI  •  PARADA #${data.stopIndex + 1} DE ${data.totalStops}`,
    20,
    34
  );

  if (data.etaHHMM) {
    ctx.fillStyle = "#bbf7d0";
    ctx.font = "bold 18px monospace";
    ctx.fillText(`ETA ${data.etaHHMM}`, w - 125, 34);
  }

  // Customer Name
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 30px system-ui, sans-serif";
  const truncName =
    data.customerName.length > 24
      ? data.customerName.slice(0, 23) + "…"
      : data.customerName;
  ctx.fillText(truncName, 20, 102);

  // Address
  ctx.fillStyle = "#cbd5e1";
  ctx.font = "19px system-ui, sans-serif";
  const truncAddr =
    data.addressLine.length > 42
      ? data.addressLine.slice(0, 41) + "…"
      : data.addressLine;
  ctx.fillText(truncAddr || "Endereço na rota", 20, 136);

  // Payment Banner
  ctx.fillStyle = data.isPaid ? "#14532d" : "#78350f";
  ctx.beginPath();
  ctx.roundRect(20, 158, w - 40, 58, 14);
  ctx.fill();

  ctx.fillStyle = data.isPaid ? "#86efac" : "#fde68a";
  ctx.font = "bold 24px system-ui, sans-serif";
  const payText = data.isPaid
    ? `✓ PAGO (${formatCurrency(data.totalAmountBRL)})`
    : `COBRAR NA ENTREGA: ${formatCurrency(data.totalAmountBRL)}`;
  ctx.fillText(payText, 36, 195);

  // Footer instruction for mobile PiP media controls
  ctx.fillStyle = "#94a3b8";
  ctx.font = "bold 16px system-ui, sans-serif";
  ctx.fillText(
    data.delivered
      ? "✓ Entregue! Toque em ⏭ p/ abrir próxima parada"
      : `Toque ⏭ no PiP = Marcar Entregue + Ir p/ Próxima (${
          data.navApp === "waze" ? "Waze" : "Maps"
        })`,
    20,
    252
  );
}

function renderDocumentPipDom(data: PipStopRenderData) {
  if (!docPipWindow || docPipWindow.closed) return;
  const doc = docPipWindow.document;
  const navLabel = data.navApp === "waze" ? "Waze" : "Google Maps";

  doc.body.innerHTML = `
    <div style="font-family: system-ui, -apple-system, sans-serif; background:#0f172a; color:#f8fafc; height:100vh; margin:0; padding:12px; box-sizing:border-box; display:flex; flex-direction:column; justify-content:space-between; gap:8px;">
      <div>
        <div style="display:flex; align-items:center; justify-content:space-between; font-size:11px; font-weight:800; color:#86efac; text-transform:uppercase; letter-spacing:0.04em;">
          <span>🍓 Feira da Bibi • Parada ${data.stopIndex + 1}/${data.totalStops}</span>
          <div>
            <button id="pip-prev" style="background:#1e293b; color:#e2e8f0; border:1px solid #334155; border-radius:6px; padding:2px 7px; cursor:pointer; font-weight:bold;">◀</button>
            <button id="pip-next" style="background:#1e293b; color:#e2e8f0; border:1px solid #334155; border-radius:6px; padding:2px 7px; cursor:pointer; font-weight:bold;">▶</button>
          </div>
        </div>
        <div style="font-size:18px; font-weight:800; margin-top:4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
          ${data.customerName} ${data.etaHHMM ? `<span style="font-size:12px; color:#93c5fd; font-family:monospace;">(${data.etaHHMM})</span>` : ""}
        </div>
        <div style="font-size:12px; color:#cbd5e1; margin-top:2px; line-height:1.3; max-height:32px; overflow:hidden;">
          ${data.addressLine || "Sem endereço"}
        </div>
        ${
          data.fragileBadge
            ? `<div style="margin-top:5px; font-size:11px; font-weight:700; color:#fde68a;">${data.fragileBadge}</div>`
            : ""
        }
      </div>

      <div style="display:flex; align-items:center; justify-content:space-between; padding:8px 10px; border-radius:10px; background:${
        data.isPaid ? "#14532d" : "#78350f"
      };">
        <span style="font-size:12px; font-weight:800; color:${
          data.isPaid ? "#bbf7d0" : "#fef08a"
        };">
          ${
            data.isPaid
              ? `✓ PAGO (${formatCurrency(data.totalAmountBRL)})`
              : `FALTA COBRAR: ${formatCurrency(data.totalAmountBRL)}`
          }
        </span>
        ${
          !data.isPaid
            ? `<button id="pip-paid" style="background:#f59e0b; color:#fff; border:none; border-radius:7px; padding:4px 9px; font-size:11px; font-weight:800; cursor:pointer;">Marcar Pago</button>`
            : ""
        }
      </div>

      <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
        <button id="pip-gps" style="background:#2563eb; color:#fff; border:none; border-radius:9px; padding:8px 6px; font-size:11px; font-weight:800; cursor:pointer;">
          🧭 Abrir ${navLabel}
        </button>
        <button id="pip-wpp" style="background:#059669; color:#fff; border:none; border-radius:9px; padding:8px 6px; font-size:11px; font-weight:800; cursor:pointer;">
          📲 Estou Indo
        </button>
      </div>

      <button id="pip-done" style="width:100%; background:#16a34a; color:#fff; border:none; border-radius:10px; padding:10px; font-size:12px; font-weight:800; cursor:pointer;">
        ✅ Entregue → Próxima no ${navLabel}
      </button>
    </div>
  `;

  doc.getElementById("pip-prev")?.addEventListener("click", () => {
    latestCallbacks?.onPrev();
  });
  doc.getElementById("pip-next")?.addEventListener("click", () => {
    latestCallbacks?.onNext();
  });
  doc.getElementById("pip-paid")?.addEventListener("click", () => {
    latestCallbacks?.onMarkPaid();
  });
  doc.getElementById("pip-gps")?.addEventListener("click", () => {
    latestCallbacks?.onOpenGps();
  });
  doc.getElementById("pip-wpp")?.addEventListener("click", () => {
    latestCallbacks?.onNotifyOnWay();
  });
  doc.getElementById("pip-done")?.addEventListener("click", () => {
    latestCallbacks?.onDeliveredAndNext();
  });
}

function wireMediaSessionControls() {
  if (!("mediaSession" in navigator) || !latestData) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `#${latestData.stopIndex + 1}/${latestData.totalStops} · ${
        latestData.customerName
      }`,
      artist: latestData.isPaid
        ? `Pago ✓ (${formatCurrency(latestData.totalAmountBRL)})`
        : `Cobrar ${formatCurrency(latestData.totalAmountBRL)}`,
      album: latestData.addressLine || "Feira da Bibi — Entregas",
    });
    navigator.mediaSession.setActionHandler("nexttrack", () => {
      latestCallbacks?.onDeliveredAndNext();
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => {
      latestCallbacks?.onPrev();
    });
  } catch {}
}

export function isDeliveryPipOpen(): boolean {
  if (docPipWindow && !docPipWindow.closed) return true;
  if (document.pictureInPictureElement) return true;
  return false;
}

export function updateDeliveryPictureInPicture(
  data: PipStopRenderData,
  callbacks: PipCallbacks
): void {
  latestData = data;
  latestCallbacks = callbacks;
  if (docPipWindow && !docPipWindow.closed) {
    renderDocumentPipDom(data);
  }
  if (canvasEl) {
    drawCanvasPipFrame(data);
  }
  wireMediaSessionControls();
}

export async function openDeliveryPictureInPicture(
  data: PipStopRenderData,
  callbacks: PipCallbacks
): Promise<"document_pip" | "video_pip" | "in_app_only"> {
  latestData = data;
  latestCallbacks = callbacks;

  // 1. Try Document Picture-in-Picture (Interactive Floating Always-on-Top Window!)
  const anyWin = window as any;
  if (anyWin.documentPictureInPicture?.requestWindow) {
    try {
      if (docPipWindow && !docPipWindow.closed) {
        renderDocumentPipDom(data);
        docPipWindow.focus();
        return "document_pip";
      }
      const pipWin: Window = await anyWin.documentPictureInPicture.requestWindow({
        width: 340,
        height: 275,
      });
      pipWin.document.body.style.margin = "0";
      pipWin.document.body.style.background = "#0f172a";
      docPipWindow = pipWin;
      renderDocumentPipDom(data);
      wireMediaSessionControls();
      return "document_pip";
    } catch {
      // Fall through to video PiP
    }
  }

  // 2. Fallback: Canvas Stream Video Picture-in-Picture (Works on Android Chrome / iOS over Waze/Maps!)
  try {
    if (!canvasEl) {
      canvasEl = document.createElement("canvas");
      canvasEl.width = 520;
      canvasEl.height = 280;
    }
    drawCanvasPipFrame(data);

    if (!videoEl) {
      videoEl = document.createElement("video");
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.style.position = "fixed";
      videoEl.style.width = "1px";
      videoEl.style.height = "1px";
      videoEl.style.opacity = "0";
      videoEl.style.pointerEvents = "none";
      document.body.appendChild(videoEl);
    }

    const stream = (canvasEl as any).captureStream
      ? (canvasEl as any).captureStream(2)
      : null;
    if (stream && (videoEl as any).requestPictureInPicture) {
      videoEl.srcObject = stream;
      await videoEl.play();
      await (videoEl as any).requestPictureInPicture();
      wireMediaSessionControls();
      return "video_pip";
    }
  } catch {
    // Fall back to in-app floating pill
  }

  wireMediaSessionControls();
  return "in_app_only";
}

export async function closeDeliveryPictureInPicture(): Promise<void> {
  try {
    if (docPipWindow && !docPipWindow.closed) {
      docPipWindow.close();
    }
    docPipWindow = null;
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    }
  } catch {}
}
