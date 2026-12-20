import { z } from "zod";

export const SALE_UNITS = [
  "kg",
  "un",
  "bandeja",
  "cortada",
  "maco",
  "duzia",
  "fatia",
] as const;
export type SaleUnit = (typeof SALE_UNITS)[number];

export const ORDER_UNITS = [
  "kg",
  "un",
  "bandeja",
  "cortada",
  "maco",
  "duzia",
  "fatia",
] as const;
export type OrderReqUnit = (typeof ORDER_UNITS)[number];

export const SALE_UNIT_LABELS: Record<SaleUnit, string> = {
  kg: "Quilo (kg)",
  un: "Unidade (un)",
  bandeja: "Bandeja",
  cortada: "Cortada (Pacote / Pote)",
  maco: "Maço / Penca",
  duzia: "Dúzia",
  fatia: "Pacote / Porção",
};

export const SALE_UNIT_SHORT: Record<SaleUnit, string> = {
  kg: "kg",
  un: "un",
  bandeja: "band.",
  cortada: "cortada",
  maco: "maço",
  duzia: "dz",
  fatia: "pct",
};

export interface FlyerMeta {
  id: string;
  title: string;
  url: string;
  visibleInCatalog: boolean;
  isDefault?: boolean;
  createdAt: string;
}

export type FeeSplitMode = "proportional" | "direct" | "equal";
export type FeeRoundingMode = "exact" | "0.5" | "1";
export type PreferredNavApp = "waze" | "google_maps";

export const GEMINI_MODEL_TIERS = [
  "auto_best",
  "pro_reasoning",
  "flash_fast",
] as const;
export type GeminiModelTier = (typeof GEMINI_MODEL_TIERS)[number];

export const DELIVERY_SHIFTS = ["any", "morning", "afternoon", "evening"] as const;
export type DeliveryShift = (typeof DELIVERY_SHIFTS)[number];

export const DELIVERY_SHIFT_LABELS: Record<DeliveryShift, string> = {
  any: "Qualquer horário",
  morning: "🌅 Manhã",
  afternoon: "☀️ Tarde",
  evening: "🌙 Noite",
};

export interface LearnedNeighborhoodFee {
  key: string; // normalized neighborhood
  neighborhood: string;
  avgKm: number;
  suggestedFee: number;
  samples: number;
  manualOverride?: boolean;
  updatedAt: string;
}

export interface CachedGeocodePoint {
  lat: number;
  lon: number;
  displayName: string;
  precision: "exact" | "street" | "neighborhood";
  updatedAt: string;
}

export interface AppSettings {
  storeName: string;
  tagline: string;
  whatsapp: string;
  pixKey: string;
  pixReceiver: string;
  defaultDeliveryFee: number;
  freeDeliveryMinOrder: number | null;
  freeDeliveryMaxKm?: number | null;
  defaultMarginPercent: number;
  catalogStatus: "open" | "ready_stock_only" | "closed";
  catalogBannerNote: string;
  showDefaultFlyerInCatalog?: boolean;
  deliveryOriginAddress?: string;
  deliveryDefaultCity?: string;
  vehicleKmPerLiter?: number;
  fuelPricePerLiter?: number;
  includeReturnInRoute?: boolean;
  extraFeePerStop?: number;
  feeSplitMode?: FeeSplitMode;
  feeRounding?: FeeRoundingMode;
  defaultDepartureTime?: string;
  avgStopMinutes?: number;
  preferredNavApp?: PreferredNavApp;
  adminPin: string;
  geminiApiKey?: string;
  geminiModelPreference?: GeminiModelTier;
}

export type PublicSettings = Omit<AppSettings, "adminPin" | "geminiApiKey">;

export interface FruitItem {
  id: string;
  name: string;
  emoji: string;
  category: "frutas_dia" | "especiais" | "citricas" | "tropicais" | "outros";
  saleUnit: SaleUnit;
  stepQty: number;
  pricingMode: "fixed" | "after_purchase";
  salePrice: number | null;
  targetMarginPercent: number | null;
  availableInCatalog: boolean;
  notes: string;
  active: boolean;
  // Recipe fields for "cortada" (cut/prepped fruit derived from a whole base fruit)
  sourceFruitId?: string | null;
  sourceQtyPerYield?: number | null; // e.g., 2 (kg of whole Manga Tommy)
  yieldQty?: number | null; // e.g., 3 (packs of 500g cut Manga Tommy)
  portionDesc?: string; // e.g., "500g"
}

export interface PrepConversion {
  id: string;
  fairId: string;
  sourceFruitId: string;
  sourceFruitName: string;
  sourceUnit: SaleUnit;
  sourceQtyUsed: number; // e.g., 2.0 kg pulled from whole Manga Tommy
  targetFruitId: string;
  targetFruitName: string;
  yieldQty: number; // e.g., 3 packs produced
  portionDesc: string; // e.g., "500g"
  notes: string;
  createdAt: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  neighborhood: string;
  pinnedLat?: number | null;
  pinnedLon?: number | null;
  defaultDeliveryFee: number;
  notes: string;
  createdAt: string;
}

export interface FairCycle {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  status: "planning" | "buying" | "separating" | "completed";
  plannedExtras: Record<string, number>; // fruitId -> planned extra qty
  shoppingChecked?: Record<string, boolean>; // fruitId -> "ok" check on shopping list!
  notes: string;
  createdAt: string;
}

export interface PurchaseBatch {
  id: string;
  fairId: string;
  fruitId: string;
  fruitName: string;
  saleUnit: SaleUnit;
  mode: "unit" | "kg";
  quantityUnits: number | null;
  weightKg: number | null;
  totalPrice: number;
  costPerKg: number | null;
  costPerUnit: number | null;
  supplier: string;
  createdAt: string;
}

export interface OrderItem {
  id: string;
  fruitId: string;
  fruitName: string;
  emoji: string;
  unit: SaleUnit; // Billing unit of the fruit (e.g. 'kg' for Manga Tommy, 'bandeja' for Morango)
  orderUnit?: OrderReqUnit; // How the customer asked for it! E.g. 'un' ("4 mangas") even when unit === 'kg'!
  orderedQty: number; // Quantity requested in orderUnit (e.g. 4 unidades, or 2 kg)
  actualQty: number | null; // Weighed KG on the scale (e.g. 2.20 kg) or actual separated units!
  customUnitCost?: number | null; // Optional manual override for CUSTO/KG on this line (like Excel Pessoal!)
  unitPrice: number | null; // VENDA/KG or VENDA/UN
  separated: boolean;
  outOfStock?: boolean;
  itemNotes: string;
}

export interface Order {
  id: string;
  fairId: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  source: "manual" | "online_catalog";
  orderType: "preorder" | "ready_stock";
  fulfillmentType: "delivery" | "pickup";
  deliveryShift?: DeliveryShift;
  address: string;
  neighborhood: string;
  pinnedLat?: number | null;
  pinnedLon?: number | null;
  deliveryFee: number;
  discount: number;
  status: "pending" | "confirmed" | "separated" | "delivered" | "cancelled";
  paymentStatus: "unpaid" | "paid";
  paymentMethod: "pix" | "cash" | "card" | "other" | null;
  notes: string;
  items: OrderItem[];
  createdAt: string;
}

export interface WasteRecord {
  id: string;
  fairId: string;
  fruitId: string;
  fruitName: string;
  unit: SaleUnit;
  quantity: number;
  reason: "spoiled" | "damaged" | "weight_loss" | "own_use" | "donation";
  estimatedCostLost: number;
  notes: string;
  createdAt: string;
}

export interface ExtraExpense {
  id: string;
  fairId: string;
  description: string;
  category: "freight" | "packaging" | "helper" | "other";
  amount: number;
  createdAt: string;
}

export type LearnedIntent =
  | "purchase"
  | "expense"
  | "waste"
  | "prep"
  | "out_of_stock"
  | "weigh_order"
  | "payment_status"
  | "query_shopping"
  | "query_financial"
  | "price_update"
  | "undo";

export interface LearnedBoxConversion {
  id: string;
  fruitId: string;
  fruitName: string;
  container: string; // e.g. "caixa", "saco", "cacho", "fardo"
  qtyPerContainer: number; // e.g. 4 (bandejas) or 20 (kg)
  targetUnit: "kg" | "unit";
  source: "explicit" | "auto";
  updatedAt: string;
}

export interface LearnedFruitAlias {
  alias: string; // normalized alias (e.g. "pratinha", "jerimum")
  displayAlias: string; // original text
  fruitId: string;
  fruitName: string;
  usesCount: number;
  source: "explicit" | "auto";
  createdAt: string;
}

export interface LearnedTrainingExample {
  id: string;
  text: string;
  intent: LearnedIntent;
  fruitId?: string | null;
  expenseCategory?: ExtraExpense["category"] | null;
  weight: number;
  actionEntityId?: string | null;
  createdAt: string;
}

export interface AiLearningStats {
  totalInteractions: number;
  confirmedActions: number;
  undoneActions: number;
  positiveFeedbackCount: number;
  explicitTeachCount: number;
}

export interface AiLearningState {
  fruitAliases: LearnedFruitAlias[];
  boxConversions?: LearnedBoxConversion[];
  trainingExamples: LearnedTrainingExample[];
  customNotes: string[]; // custom style/preferences taught to Bibi IA
  stats: AiLearningStats;
}

export interface DatabaseState {
  settings: AppSettings;
  activeFairId: string;
  fruits: FruitItem[];
  customers: Customer[];
  fairs: FairCycle[];
  batches: PurchaseBatch[];
  prepConversions?: PrepConversion[];
  flyers?: FlyerMeta[];
  aiLearning?: AiLearningState;
  geocodeCache?: Record<string, CachedGeocodePoint>;
  neighborhoodFees?: LearnedNeighborhoodFee[];
  orders: Order[];
  wastes: WasteRecord[];
  expenses: ExtraExpense[];
}

export const WASTE_REASON_LABELS: Record<WasteRecord["reason"], string> = {
  spoiled: "Estragou / Madurou demais",
  damaged: "Amassada no transporte",
  weight_loss: "Quebra de peso / Desidratação",
  own_use: "Consumo da família",
  donation: "Cortesia / Doação",
};

export const EXPENSE_CATEGORY_LABELS: Record<ExtraExpense["category"], string> = {
  freight: "Combustível / Ida à Ceasa",
  packaging: "Sacolas / Bandejas / Embalagens",
  helper: "Ajudante / Entregador",
  other: "Outros custos",
};

// Validation schemas
export const loginSchema = z.object({
  pin: z.string().min(1, "Informe a senha de acesso"),
});

export const fruitInputSchema = z.object({
  name: z.string().min(1, "Informe o nome da fruta"),
  emoji: z.string().default("🍎"),
  category: z
    .enum(["frutas_dia", "especiais", "citricas", "tropicais", "outros"])
    .default("frutas_dia"),
  saleUnit: z.enum(SALE_UNITS).default("kg"),
  stepQty: z.number().positive().default(1),
  pricingMode: z.enum(["fixed", "after_purchase"]).default("fixed"),
  salePrice: z.number().nonnegative().nullable().default(null),
  targetMarginPercent: z.number().nonnegative().nullable().default(null),
  availableInCatalog: z.boolean().default(true),
  notes: z.string().default(""),
  active: z.boolean().default(true),
  sourceFruitId: z.string().nullable().optional().default(null),
  sourceQtyPerYield: z.number().positive().nullable().optional().default(null),
  yieldQty: z.number().positive().nullable().optional().default(null),
  portionDesc: z.string().optional().default(""),
});

export const prepConversionInputSchema = z.object({
  fairId: z.string().min(1),
  sourceFruitId: z.string().min(1, "Selecione a fruta inteira comprada"),
  sourceQtyUsed: z.number().positive("Informe quanto da fruta inteira foi usado"),
  targetFruitId: z.string().min(1, "Selecione o produto cortado"),
  yieldQty: z.number().positive("Informe quantos pacotes/porções renderam"),
  portionDesc: z.string().optional().default(""),
  notes: z.string().optional().default(""),
  updateTargetSalePrice: z.number().positive().nullable().optional(),
});

export const batchInputSchema = z.object({
  fairId: z.string().min(1),
  fruitId: z.string().min(1, "Selecione a fruta"),
  mode: z.enum(["unit", "kg"]),
  quantityUnits: z.number().positive().nullable().default(null),
  weightKg: z.number().positive().nullable().default(null),
  totalPrice: z.number().positive("O valor pago deve ser maior que zero"),
  supplier: z.string().default(""),
  applySuggestedPrice: z.number().positive().nullable().optional(),
});

export const orderItemInputSchema = z.object({
  id: z.string().optional(),
  fruitId: z.string().min(1),
  orderUnit: z.enum(ORDER_UNITS).optional(),
  orderedQty: z.number().positive("Quantidade deve ser maior que zero"),
  actualQty: z.number().nonnegative().nullable().optional(),
  customUnitCost: z.number().nonnegative().nullable().optional(),
  unitPrice: z.number().nonnegative().nullable().optional(),
  separated: z.boolean().optional(),
  outOfStock: z.boolean().optional(),
  itemNotes: z.string().optional().default(""),
});

export const orderInputSchema = z.object({
  fairId: z.string().min(1),
  customerId: z.string().nullable().optional(),
  customerName: z.string().min(1, "Informe o nome do cliente"),
  customerPhone: z.string().default(""),
  source: z.enum(["manual", "online_catalog"]).default("manual"),
  orderType: z.enum(["preorder", "ready_stock"]).default("preorder"),
  fulfillmentType: z.enum(["delivery", "pickup"]).default("delivery"),
  deliveryShift: z.enum(DELIVERY_SHIFTS).optional().default("any"),
  address: z.string().default(""),
  neighborhood: z.string().default(""),
  deliveryFee: z.number().nonnegative().default(0),
  discount: z.number().nonnegative().default(0),
  status: z
    .enum(["pending", "confirmed", "separated", "delivered", "cancelled"])
    .default("confirmed"),
  paymentStatus: z.enum(["unpaid", "paid"]).default("unpaid"),
  paymentMethod: z.enum(["pix", "cash", "card", "other"]).nullable().default(null),
  notes: z.string().default(""),
  items: z.array(orderItemInputSchema).min(1, "Adicione pelo menos 1 fruta ao pedido"),
});

export const publicOrderInputSchema = z.object({
  customerName: z.string().min(2, "Informe seu nome"),
  customerPhone: z.string().min(8, "Informe seu WhatsApp com DDD"),
  fulfillmentType: z.enum(["delivery", "pickup"]),
  deliveryShift: z.enum(DELIVERY_SHIFTS).optional().default("any"),
  address: z.string().default(""),
  neighborhood: z.string().default(""),
  notes: z.string().default(""),
  items: z
    .array(
      z.object({
        fruitId: z.string().min(1),
        orderUnit: z.enum(ORDER_UNITS).optional(),
        orderedQty: z.number().positive(),
        itemNotes: z.string().default(""),
      })
    )
    .min(1, "Escolha pelo menos 1 item no cardápio"),
});

/**
 * Returns the billing quantity in the fruit's saleUnit (`unit`).
 * Crucial rule from Wesley's Excel:
 * - If the fruit is sold by `kg` (`item.unit === 'kg'`), BUT the customer ordered in `unidades` (`item.orderUnit === 'un'`),
 *   then before weighing (`actualQty === null`) we don't know the exact weight yet (returns null unless weighed, or orderedQty if ordered in kg).
 *   Once weighed on the scale (`actualQty !== null`, e.g. 2.20 kg for 4 mangoes), billing quantity IS `actualQty` (2.20 kg)!
 */
export function isPendingScaleWeight(
  item: Pick<OrderItem, "unit" | "orderUnit" | "actualQty" | "outOfStock">
): boolean {
  if (item.outOfStock) return false;
  const reqUnit = item.orderUnit || item.unit;
  return item.unit === "kg" && reqUnit !== "kg" && (item.actualQty === null || item.actualQty === undefined);
}

export function getEffectiveItemQty(
  item: Pick<OrderItem, "unit" | "orderUnit" | "orderedQty" | "actualQty" | "outOfStock">
): number {
  if (item.outOfStock) return 0;
  if (item.actualQty !== null && item.actualQty !== undefined) {
    return item.actualQty;
  }
  if (isPendingScaleWeight(item)) {
    return 0; // Waiting to be weighed on scale (e.g. "4 mangas" not weighed yet)
  }
  return item.orderedQty;
}

export function computeOrderTotals(
  order: Pick<Order, "items" | "deliveryFee" | "discount" | "fulfillmentType">,
  avgCostByFruitId?: Record<string, number | null>
) {
  let itemsSubtotal = 0;
  let itemsCostTotal = 0;
  let hasPendingPrices = false;
  let hasPendingWeights = false;
  let hasMissingCosts = false;

  for (const item of order.items) {
    if (item.outOfStock) continue;
    if (isPendingScaleWeight(item)) {
      hasPendingWeights = true;
    }
    const qty = getEffectiveItemQty(item);
    if (item.unitPrice === null || item.unitPrice === undefined) {
      hasPendingPrices = true;
    } else {
      itemsSubtotal += qty * item.unitPrice;
    }

    const unitCost =
      item.customUnitCost !== null && item.customUnitCost !== undefined
        ? item.customUnitCost
        : avgCostByFruitId?.[item.fruitId] ?? null;

    if (unitCost !== null && unitCost !== undefined) {
      itemsCostTotal += qty * unitCost;
    } else if (qty > 0) {
      hasMissingCosts = true;
    }
  }

  const delivery = order.fulfillmentType === "delivery" ? order.deliveryFee : 0;
  const total = Math.max(0, itemsSubtotal + delivery - (order.discount || 0));
  const orderProfit = roundCurrency(itemsSubtotal - (order.discount || 0) - itemsCostTotal);

  return {
    itemsSubtotal: roundCurrency(itemsSubtotal),
    itemsCostTotal: roundCurrency(itemsCostTotal),
    orderProfit,
    deliveryFee: roundCurrency(delivery),
    discount: roundCurrency(order.discount || 0),
    total: roundCurrency(total),
    hasPendingPrices,
    hasPendingWeights,
    hasMissingCosts,
  };
}

export function roundCurrency(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function normalizeText(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export function compareFruitsAlphabetically<T extends { name: string }>(
  a: T,
  b: T
): number {
  return a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" });
}

export function sortFruitsAlphabetically<T extends { name: string }>(
  list: T[]
): T[] {
  return [...list].sort(compareFruitsAlphabetically);
}

export function computeCatalogDeliveryFee(params: {
  fulfillmentType: "delivery" | "pickup";
  subtotal: number;
  neighborhood: string;
  settings: PublicSettings;
  neighborhoodFees?: LearnedNeighborhoodFee[];
}): {
  fee: number;
  baseFee: number;
  matchedNeighborhood: LearnedNeighborhoodFee | null;
  freeApplied: boolean;
  partialDiscountApplied: boolean;
} {
  if (params.fulfillmentType !== "delivery") {
    return {
      fee: 0,
      baseFee: 0,
      matchedNeighborhood: null,
      freeApplied: false,
      partialDiscountApplied: false,
    };
  }

  const neighKey = normalizeText(params.neighborhood || "");
  const matched =
    neighKey && params.neighborhoodFees
      ? params.neighborhoodFees.find((n) => n.key === neighKey) || null
      : null;

  const baseFee = roundCurrency(
    matched ? matched.suggestedFee : params.settings.defaultDeliveryFee
  );

  const freeMin = params.settings.freeDeliveryMinOrder;
  const maxFreeKm = params.settings.freeDeliveryMaxKm ?? null;

  if (freeMin !== null && freeMin > 0 && params.subtotal >= freeMin) {
    if (!maxFreeKm || maxFreeKm <= 0 || !matched || matched.avgKm <= maxFreeKm) {
      return {
        fee: 0,
        baseFee,
        matchedNeighborhood: matched,
        freeApplied: true,
        partialDiscountApplied: false,
      };
    }
    // Partial discount: free up to maxFreeKm, customer pays only the extra km proportion!
    const excessRatio = Math.max(0, (matched.avgKm - maxFreeKm) / matched.avgKm);
    const discountedFee = Math.max(1, roundCurrency(baseFee * excessRatio));
    return {
      fee: discountedFee,
      baseFee,
      matchedNeighborhood: matched,
      freeApplied: false,
      partialDiscountApplied: true,
    };
  }

  return {
    fee: baseFee,
    baseFee,
    matchedNeighborhood: matched,
    freeApplied: false,
    partialDiscountApplied: false,
  };
}
