import {
  computeOrderTotals,
  FairCycle,
  getEffectiveItemQty,
  Order,
  SALE_UNIT_SHORT,
} from "@shared/schema";
import { ComputedRouteSummary, summarizeOrderFragility } from "@shared/routeTypes";
import { FruitFairSummary } from "@shared/analytics";
import { formatCurrency, formatDateBR, formatQty } from "@/lib/api";

function pdfSafe(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2022\u00B7]/g, "|")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function exportRouteManifestPdf(params: {
  storeName: string;
  fair: FairCycle;
  originAddress: string;
  departureTime: string;
  summary: ComputedRouteSummary;
  ordersById: Record<string, Order>;
  appliedFeesByOrderId: Record<string, number>;
}): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();

  // Header Banner
  doc.setFillColor(22, 101, 52);
  doc.rect(0, 0, pageW, 26, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text(
    pdfSafe(`${params.storeName} - Romaneio de Rota & Entregas`),
    14,
    11
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(
    pdfSafe(
      `${params.fair.name} (${formatDateBR(params.fair.date)}) | Saida: ${
        params.departureTime || "--:--"
      }${
        params.summary.returnHomeEtaHHMM
          ? ` | Retorno est.: ${params.summary.returnHomeEtaHHMM}`
          : ""
      }`
    ),
    14,
    18
  );
  doc.text(pdfSafe(`Partida: ${params.originAddress}`), 14, 23);

  // KPI Strip
  let y = 33;
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.text(
    pdfSafe(
      `Paradas: ${params.summary.stopFees.length}   |   Distancia Total: ${params.summary.totalDistanceKm.toFixed(
        1
      )} km   |   Combustivel Est.: ${formatCurrency(
        params.summary.totalFuelCostBRL
      )} (${params.summary.totalFuelLiters.toFixed(2)} L)`
    ),
    14,
    y
  );

  // Trunk Loading Order Hint (Reverse LIFO)
  y += 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const lifoNames = [...params.summary.stopFees]
    .reverse()
    .map((s) => `#${s.stopNumber} ${pdfSafe(s.customerName.split(" ")[0])}`)
    .join(" -> ");
  doc.text(
    pdfSafe(`Ordem Porta-Malas (Fundo -> Porta): ${lifoNames}`),
    14,
    y
  );

  // Stops Table
  const rows = params.summary.stopFees.map((sf) => {
    const ord = params.ordersById[sf.orderId];
    const totals = ord ? computeOrderTotals(ord) : null;
    const frag = ord ? summarizeOrderFragility(ord.items) : null;
    const itemsStr = ord
      ? ord.items
          .filter((i) => !i.outOfStock)
          .map(
            (i) =>
              `${formatQty(getEffectiveItemQty(i), i.unit)} ${pdfSafe(
                i.fruitName
              )}`
          )
          .join(", ")
      : "";
    const careTag = [
      frag?.hasThermal ? "[TERMICA]" : "",
      frag?.hasFragile ? "[FRAGIL]" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const payText = !ord
      ? "-"
      : ord.paymentStatus === "paid"
      ? `PAGO (${formatCurrency(totals?.total || 0)})`
      : `COBRAR ${formatCurrency(totals?.total || 0)}`;

    const addrFull = ord
      ? [ord.address, ord.neighborhood].filter(Boolean).join(" - ")
      : "";

    return [
      `#${sf.stopNumber}${sf.etaHHMM ? `\n${sf.etaHHMM}` : ""}`,
      pdfSafe(
        `${sf.customerName}${ord?.customerPhone ? `\n${ord.customerPhone}` : ""}`
      ),
      pdfSafe(`${addrFull}\n(${sf.legFromPrevKm.toFixed(1)} km da anterior)`),
      pdfSafe(`${careTag ? careTag + " " : ""}${itemsStr}`),
      pdfSafe(payText),
      "[   ]",
    ];
  });

  autoTable(doc, {
    startY: y + 4,
    head: [["#", "Cliente", "Endereco / Trecho", "Sacolas / Itens", "Pagamento", "OK"]],
    body: rows,
    styles: { fontSize: 8, cellPadding: 2.3, valign: "middle" },
    headStyles: { fillColor: [22, 101, 52], textColor: 255, fontStyle: "bold" },
    columnStyles: {
      0: { cellWidth: 14, halign: "center", fontStyle: "bold" },
      1: { cellWidth: 34 },
      2: { cellWidth: 50 },
      3: { cellWidth: 48 },
      4: { cellWidth: 28, fontStyle: "bold" },
      5: { cellWidth: 10, halign: "center" },
    },
  });

  doc.save(
    `rota-entregas-${params.fair.date || "feira-da-bibi"}.pdf`
  );
}

/**
 * Generates a high-resolution 1080x1920 PNG Story / WhatsApp Status card
 * showcasing today's fresh Ready-Stock ("Pronta Entrega") fruits & prices.
 */
export async function downloadReadyStockStoryPng(params: {
  storeName: string;
  whatsapp: string;
  fairName: string;
  items: FruitFairSummary[];
}): Promise<void> {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas não suportado neste navegador.");

  // Warm cream background + decorative botanical top header
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, "#fffbeb");
  bgGrad.addColorStop(1, "#f0fdf4");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Top Header Card (Brand Green + Red Badge)
  ctx.fillStyle = "#14532d";
  ctx.beginPath();
  ctx.roundRect(56, 68, W - 112, 300, 44);
  ctx.fill();

  // Red pill badge
  ctx.fillStyle = "#dc2626";
  ctx.beginPath();
  ctx.roundRect(100, 108, 430, 56, 28);
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 26px system-ui, -apple-system, sans-serif";
  ctx.fillText("🍓 PRONTA ENTREGA • FRESQUINHO", 126, 145);

  ctx.fillStyle = "#ffffff";
  ctx.font = "900 68px system-ui, -apple-system, sans-serif";
  ctx.fillText(params.storeName || "Feira da Bibi", 100, 238);

  ctx.fillStyle = "#bbf7d0";
  ctx.font = "600 32px system-ui, -apple-system, sans-serif";
  ctx.fillText(
    `${params.fairName} • Peça agora antes que acabe!`,
    100,
    296
  );

  // Items List Cards (up to 11 items cleanly fitted)
  const visible = params.items.slice(0, 11);
  const startY = 415;
  const cardH = Math.min(112, Math.floor((1240 - (visible.length - 1) * 16) / Math.max(1, visible.length)));

  visible.forEach((s, idx) => {
    const y = startY + idx * (cardH + 16);
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#dcfce7";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(56, y, W - 112, cardH, 26);
    ctx.fill();
    ctx.stroke();

    // Fruit emoji + name
    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 36px system-ui, -apple-system, sans-serif";
    const title = `${s.fruit.emoji}  ${s.fruit.name}`;
    const truncTitle = title.length > 26 ? title.slice(0, 25) + "…" : title;
    ctx.fillText(truncTitle, 90, y + cardH / 2 - 4);

    // Available stock subtitle
    ctx.fillStyle = "#15803d";
    ctx.font = "bold 24px system-ui, -apple-system, sans-serif";
    ctx.fillText(
      `Disponível: ${formatQty(s.availableReadyStockQty, s.fruit.saleUnit)}`,
      94,
      y + cardH / 2 + 30
    );

    // Price tag pill on right
    const priceTxt =
      s.fruit.salePrice !== null
        ? `${formatCurrency(s.fruit.salePrice)}/${SALE_UNIT_SHORT[s.fruit.saleUnit]}`
        : "Consulte";
    ctx.fillStyle = "#ecfdf5";
    ctx.beginPath();
    ctx.roundRect(W - 360, y + (cardH - 68) / 2, 274, 68, 20);
    ctx.fill();

    ctx.fillStyle = "#14532d";
    ctx.font = "900 32px monospace, system-ui";
    ctx.textAlign = "center";
    ctx.fillText(priceTxt, W - 223, y + cardH / 2 + 11);
    ctx.textAlign = "left";
  });

  if (params.items.length > 11) {
    ctx.fillStyle = "#475569";
    ctx.font = "bold 28px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      `+ ${params.items.length - 11} outras frutas disponíveis no cardápio!`,
      W / 2,
      1685
    );
    ctx.textAlign = "left";
  }

  // Footer CTA Banner
  ctx.fillStyle = "#dc2626";
  ctx.beginPath();
  ctx.roundRect(56, 1715, W - 112, 145, 38);
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  ctx.font = "900 38px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(
    "📲 Garanta no WhatsApp ou Link do Cardápio!",
    W / 2,
    1778
  );
  ctx.font = "bold 34px monospace, system-ui";
  ctx.fillText(
    params.whatsapp || "Chame no Direct / WhatsApp",
    W / 2,
    1828
  );
  ctx.textAlign = "left";

  const blob: Blob | null = await new Promise((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/png")
  );
  if (!blob) throw new Error("Falha ao gerar imagem PNG.");

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `pronta-entrega-status-${new Date().toISOString().slice(0, 10)}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
