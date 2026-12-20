import {
  computeOrderTotals,
  DatabaseState,
  FairCycle,
  getEffectiveItemQty,
  isPendingScaleWeight,
  Order,
  PublicSettings,
  SALE_UNIT_SHORT,
  SaleUnit,
} from "@shared/schema";
import { FairFinancialSummary, FruitFairSummary } from "@shared/analytics";

const TOKEN_KEY = "feira_da_bibi_token";

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export interface AdminStateResponse extends Omit<DatabaseState, "settings"> {
  settings: PublicSettings;
  stateVersion?: string;
  unchanged?: boolean;
  usingDefaultPin: boolean;
  ephemeralStorageWarning?: boolean;
  aiConfig?: {
    hasGeminiKey: boolean;
    source: "env" | "settings" | "none";
  };
}

export async function apiRequest<T = any>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  if (res.status === 401 && !url.includes("/api/auth/login")) {
    setAuthToken(null);
    window.dispatchEvent(new CustomEvent("feira:unauthorized"));
  }

  if (!res.ok) {
    let message = "Erro na comunicação com o servidor.";
    try {
      const errJson = await res.json();
      if (errJson?.message) message = errJson.message;
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  return res.json() as Promise<T>;
}

// Formatting & parsing helpers (Brazilian locale)
export function formatCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value);
}

export function formatQty(value: number | null | undefined, unit: SaleUnit): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const decimals = unit === "kg" ? (Number.isInteger(value) ? 1 : 3) : Number.isInteger(value) ? 0 : 2;
  const formatted = new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: unit === "kg" ? (Number.isInteger(value * 10) ? 1 : 3) : 0,
    maximumFractionDigits: decimals,
  }).format(value);
  return `${formatted} ${SALE_UNIT_SHORT[unit] || unit}`;
}

export function formatWeightKg(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return (
    new Intl.NumberFormat("pt-BR", {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }).format(value) + " kg"
  );
}

export function formatDateBR(dateStr: string): string {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-");
  if (!y || !m || !d) return dateStr;
  return `${d}/${m}/${y}`;
}

export function parseDecimalInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function getNextTuesdayFrom(baseDateStr?: string): { dateStr: string; label: string } {
  const base = baseDateStr ? new Date(`${baseDateStr}T12:00:00`) : new Date();
  if (baseDateStr) {
    base.setDate(base.getDate() + 7);
  } else {
    const day = base.getDay();
    const diff = day <= 2 ? 2 - day : 9 - day;
    base.setDate(base.getDate() + diff);
  }
  const yyyy = base.getFullYear();
  const mm = String(base.getMonth() + 1).padStart(2, "0");
  const dd = String(base.getDate()).padStart(2, "0");
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    label: `Feira de Terça · ${dd}/${mm}`,
  };
}

export function cleanWhatsAppNumber(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  return digits.startsWith("55") ? digits : `55${digits}`;
}

const DESKTOP_BMP_EMOJI_MAP: Record<string, string> = {
  "✅": "✓",
  "✔": "✓",
  "❌": "✕",
  "🚫": "✕",
  "⚠️": "⚠",
  "⚠": "⚠",
  "⭐": "★",
  "🌟": "★",
  "🚚": "▸",
  "🏪": "▸",
  "📍": "▸",
  "🧭": "▸",
  "💰": "▪",
  "💵": "▪",
  "💳": "▪",
  "🔑": "▪",
  "📦": "▪",
  "📋": "▪",
  "🛒": "▪",
  "📲": "▪",
  "👤": "•",
};

/**
 * WhatsApp Desktop on Windows corrupts 4-byte astral-plane emojis (surrogate pairs)
 * passed via `wa.me` / `whatsapp://` query strings into U+FFFD (``).
 * On desktop browsers, map key structural emojis to safe BMP symbols and strip remaining
 * astral-plane emojis cleanly while keeping mobile links 100% intact.
 */
export function sanitizeWhatsAppTextForDesktop(text: string): string {
  let out = text;
  for (const [emoji, bmp] of Object.entries(DESKTOP_BMP_EMOJI_MAP)) {
    out = out.split(emoji).join(bmp);
  }
  return out
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")
    .replace(/\uFE0F|\u200D/g, "")
    .split("\n")
    .map((line) =>
      line
        .replace(/^(\s*•)\s{2,}/, "$1 ")
        .replace(/^\s+([*•▸▪✓✕⚠★])/, "$1")
        .replace(/ {2,}/g, " ")
        .trimEnd()
    )
    .join("\n");
}

export function isMobileUserAgent(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent
  );
}

export function buildWhatsAppUrl(phone: string | null, text: string): string {
  const safeText = isMobileUserAgent()
    ? text
    : sanitizeWhatsAppTextForDesktop(text);
  const clean = phone ? cleanWhatsAppNumber(phone) : null;
  const base = clean ? `https://wa.me/${clean}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(safeText)}`;
}

export function openWhatsAppChat(phone: string, text: string): boolean {
  const clean = cleanWhatsAppNumber(phone);
  if (!clean) return false;
  const url = buildWhatsAppUrl(clean, text);
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}

export function compressImageToDataUrl(
  file: File,
  maxDimension = 1280,
  quality = 0.85
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Falha ao ler a imagem selecionada."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Formato de imagem não suportado."));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Não foi possível processar a imagem."));
          return;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

// WhatsApp message builders
export function buildCustomerBillWhatsApp(
  order: Order,
  fair: FairCycle,
  settings: PublicSettings
): string {
  const totals = computeOrderTotals(order);
  const lines: string[] = [];
  lines.push(
    `Olá, *${order.customerName}*! 🍃 Segue o resumo do seu pedido na *${settings.storeName}* (${formatDateBR(fair.date)}):`
  );
  lines.push("");

  for (const item of order.items) {
    if (item.outOfStock) {
      lines.push(
        `• 🚫 ~${item.emoji} ${item.fruitName}~: *Em falta na Ceasa (não cobrado)*`
      );
      continue;
    }
    const reqUnit = item.orderUnit || item.unit;
    const pendingScale = isPendingScaleWeight(item);
    const qty = getEffectiveItemQty(item);

    let qtyDesc = "";
    if (reqUnit !== item.unit && item.unit === "kg") {
      qtyDesc = pendingScale
        ? `${formatQty(item.orderedQty, reqUnit)} *(aguardando pesagem)*`
        : `${formatQty(item.orderedQty, reqUnit)} (${formatQty(qty, "kg")})`;
    } else {
      qtyDesc = formatQty(qty, item.unit);
    }

    const pricePart = pendingScale
      ? ""
      : item.unitPrice !== null
      ? ` × ${formatCurrency(item.unitPrice)}/${SALE_UNIT_SHORT[item.unit]} = *${formatCurrency(
          qty * item.unitPrice
        )}*`
      : " *(preço em apuração)*";
    const notePart = item.itemNotes ? ` _(${item.itemNotes})_` : "";
    lines.push(`• ${item.emoji} ${item.fruitName}: ${qtyDesc}${pricePart}${notePart}`);
  }

  lines.push("");
  if (order.fulfillmentType === "delivery") {
    lines.push(
      totals.deliveryFee > 0
        ? `🚚 Entrega a domicílio: *${formatCurrency(totals.deliveryFee)}*`
        : `🚚 Entrega a domicílio: *Grátis*`
    );
    if (order.address) {
      lines.push(
        `📍 Endereço: ${order.address}${order.neighborhood ? ` (${order.neighborhood})` : ""}`
      );
    }
  } else {
    lines.push(`🏪 Modalidade: *Retirada no local*`);
  }

  if (totals.discount > 0) {
    lines.push(`🎁 Desconto: -${formatCurrency(totals.discount)}`);
  }

  lines.push(`*Total a pagar: ${formatCurrency(totals.total)}*`);
  lines.push("");

  if (order.paymentStatus === "paid") {
    lines.push(`✅ *Pagamento já confirmado!* Muito obrigado!`);
  } else if (settings.pixKey) {
    lines.push(`💳 *Chave Pix:* ${settings.pixKey}`);
    if (settings.pixReceiver) {
      lines.push(`👤 *Favorecido:* ${settings.pixReceiver}`);
    }
    lines.push(`_(Assim que fizer o Pix, pode nos mandar o comprovante por aqui!)_`);
  }

  lines.push("");
  lines.push(`Muito obrigado pela preferência! 🍓🍍`);
  return lines.join("\n");
}

export function buildReadyStockWhatsApp(
  summaries: FruitFairSummary[],
  fair: FairCycle,
  settings: PublicSettings,
  catalogUrl: string
): string {
  const available = summaries.filter((s) => s.availableReadyStockQty > 0);
  const lines: string[] = [];
  lines.push(`*${settings.storeName} 🍃 — Pronta Entrega (${formatDateBR(fair.date)})*`);
  lines.push(`Frutas fresquinhas selecionadas disponíveis hoje em quantidade limitada:`);
  lines.push("");

  for (const s of available) {
    const price = s.activeSalePrice ?? s.suggestedSalePrice;
    const priceText =
      price !== null ? ` — *${formatCurrency(price)}/${SALE_UNIT_SHORT[s.fruit.saleUnit]}*` : "";
    lines.push(
      `${s.fruit.emoji} *${s.fruit.name}*: ${formatQty(s.availableReadyStockQty, s.fruit.saleUnit)} disponíveis${priceText}`
    );
  }

  lines.push("");
  lines.push(`📲 Responda aqui no WhatsApp para reservar ou peça pelo link:`);
  lines.push(catalogUrl);
  return lines.join("\n");
}

export function buildShoppingListWhatsApp(
  summaries: FruitFairSummary[],
  fair: FairCycle
): string {
  const toBuy = summaries.filter(
    (s) => s.orderedKg > 0 || s.orderedUnits > 0 || s.plannedExtraQty > 0
  );
  const lines: string[] = [];
  lines.push(
    `*🛒 Quantidade de Produtos para Comprar — ${fair.name} (${formatDateBR(fair.date)})*`
  );
  lines.push("");

  for (const s of toBuy) {
    const parts: string[] = [];
    if (s.orderedKg > 0) parts.push(`${formatQty(s.orderedKg, "kg")}`);
    if (s.orderedUnits > 0) {
      const unitLabel = s.fruit.saleUnit === "kg" ? "un" : s.fruit.saleUnit;
      parts.push(`${formatQty(s.orderedUnits, unitLabel)}`);
    }
    if (s.plannedExtraQty > 0) {
      parts.push(`+ Extra: ${formatQty(s.plannedExtraQty, s.fruit.saleUnit)}`);
    }
    const okMark = s.shoppingCheckedOk ? "✅ [OK] " : "⬜ ";
    lines.push(`${okMark}${s.fruit.emoji} *${s.fruit.name}*: ${parts.join(" + ")}`);
  }

  return lines.join("\n");
}

export function buildExecutiveSummaryWhatsApp(
  financial: FairFinancialSummary,
  summaries: FruitFairSummary[],
  settings: PublicSettings
): string {
  const lines: string[] = [];
  lines.push(
    `*📊 Resumo Financeiro ${settings.storeName} — ${financial.fair.name} (${formatDateBR(
      financial.fair.date
    )})*`
  );
  lines.push("");
  lines.push(`🛒 *1. QUANTO GASTAMOS COMPRANDO:* ${formatCurrency(financial.totalInvested)}`);
  lines.push(`   ├ Frutas (Lotes): ${formatCurrency(financial.totalFruitPurchaseCost)}`);
  lines.push(`   └ Gasolina / sacolas / extras: ${formatCurrency(financial.totalExtraExpenses)}`);
  lines.push("");
  lines.push(
    `💰 *2. QUANTO COBRAMOS (${financial.activeOrdersCount} pedidos):* ${formatCurrency(
      financial.grossOrdersRevenue
    )}`
  );
  lines.push(`   ├ ✅ Já recebido: ${formatCurrency(financial.paidRevenue)}`);
  lines.push(`   └ ⏳ Falta receber: ${formatCurrency(financial.unpaidRevenue)}`);
  lines.push("");
  lines.push(
    `✨ *3. NOSSO LUCRO (Cobrado − Gasto):* *${formatCurrency(financial.netProfit)}*`
  );
  lines.push(
    `💵 *Saldo já no bolso hoje (Recebido − Gasto):* ${formatCurrency(financial.cashInPocketNow)}`
  );
  if (financial.remainingStockSaleValue > 0) {
    lines.push(
      `🧺 *Ainda temos na Pronta Entrega:* ~${formatCurrency(
        financial.remainingStockSaleValue
      )}`
    );
  }

  const activeFruits = summaries.filter(
    (s) => s.batchCount > 0 || s.totalCommittedQty > 0
  );
  if (activeFruits.length > 0) {
    lines.push("");
    lines.push(`*Resultado por Fruta:*`);
    for (const b of activeFruits) {
      lines.push(
        `• ${b.fruit.emoji} ${b.fruit.name}: Gastei ${formatCurrency(
          b.totalBatchSpend
        )} | Cobrei ${formatCurrency(b.totalChargedRevenue)} → *${
          b.fruitProfit >= 0 ? "+" : ""
        }${formatCurrency(b.fruitProfit)}*`
      );
    }
  }
  return lines.join("\n");
}
