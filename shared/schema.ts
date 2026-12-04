import { z } from "zod";

export const SALE_UNITS = ["kg", "un", "bandeja", "maco", "duzia", "fatia"] as const;
export type SaleUnit = (typeof SALE_UNITS)[number];

export const SALE_UNIT_LABELS: Record<SaleUnit, string> = {
  kg: "Quilo (kg)",
  un: "Unidade (un)",
  bandeja: "Bandeja",
  maco: "Maço / Penca",
  duzia: "Dúzia",
  fatia: "Fatia / Banda",
};

export const SALE_UNIT_SHORT: Record<SaleUnit, string> = {
  kg: "kg",
  un: "un",
  bandeja: "band.",
  maco: "maço",
  duzia: "dz",
  fatia: "fatia",
};

export interface AppSettings {
  storeName: string;
  tagline: string;
  whatsapp: string;
  pixKey: string;
  pixReceiver: string;
  defaultDeliveryFee: number;
  freeDeliveryMinOrder: number | null;
  defaultMarginPercent: number;
  catalogStatus: "open" | "ready_stock_only" | "closed";
  catalogBannerNote: string;
  adminPin: string;
}

export type PublicSettings = Omit<AppSettings, "adminPin">;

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
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  neighborhood: string;
  defaultDeliveryFee: number;
  notes: string;
  createdAt: string;
}

export interface FairCycle {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  status: "planning" | "buying" | "separating" | "completed";
  plannedExtras: Record<string, number>; // fruitId -> planned extra qty in saleUnit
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
  quantityUnits: number | null; // number of units/trays/boxes in saleUnit when mode === 'unit'
  weightKg: number | null; // total weight in kg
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
  unit: SaleUnit;
  orderedQty: number;
  actualQty: number | null;
  unitPrice: number | null;
  separated: boolean;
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
  address: string;
  neighborhood: string;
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

export interface DatabaseState {
  settings: AppSettings;
  activeFairId: string;
  fruits: FruitItem[];
  customers: Customer[];
  fairs: FairCycle[];
  batches: PurchaseBatch[];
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
  freight: "Combustível / Frete",
  packaging: "Sacolas / Bandejas / Etiquetas",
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
  category: z.enum(["frutas_dia", "especiais", "citricas", "tropicais", "outros"]).default("frutas_dia"),
  saleUnit: z.enum(SALE_UNITS).default("kg"),
  stepQty: z.number().positive().default(1),
  pricingMode: z.enum(["fixed", "after_purchase"]).default("fixed"),
  salePrice: z.number().nonnegative().nullable().default(null),
  targetMarginPercent: z.number().nonnegative().nullable().default(null),
  availableInCatalog: z.boolean().default(true),
  notes: z.string().default(""),
  active: z.boolean().default(true),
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
  orderedQty: z.number().positive("Quantidade deve ser maior que zero"),
  actualQty: z.number().nonnegative().nullable().optional(),
  unitPrice: z.number().nonnegative().nullable().optional(),
  separated: z.boolean().optional(),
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
  address: z.string().default(""),
  neighborhood: z.string().default(""),
  deliveryFee: z.number().nonnegative().default(0),
  discount: z.number().nonnegative().default(0),
  status: z.enum(["pending", "confirmed", "separated", "delivered", "cancelled"]).default("confirmed"),
  paymentStatus: z.enum(["unpaid", "paid"]).default("unpaid"),
  paymentMethod: z.enum(["pix", "cash", "card", "other"]).nullable().default(null),
  notes: z.string().default(""),
  items: z.array(orderItemInputSchema).min(1, "Adicione pelo menos 1 fruta ao pedido"),
});

export const publicOrderInputSchema = z.object({
  customerName: z.string().min(2, "Informe seu nome"),
  customerPhone: z.string().min(8, "Informe seu WhatsApp com DDD"),
  fulfillmentType: z.enum(["delivery", "pickup"]),
  address: z.string().default(""),
  neighborhood: z.string().default(""),
  notes: z.string().default(""),
  items: z
    .array(
      z.object({
        fruitId: z.string().min(1),
        orderedQty: z.number().positive(),
        itemNotes: z.string().default(""),
      })
    )
    .min(1, "Escolha pelo menos 1 item no cardápio"),
});

// Shared calculation helpers
export function getEffectiveItemQty(item: Pick<OrderItem, "orderedQty" | "actualQty">): number {
  return item.actualQty !== null && item.actualQty !== undefined ? item.actualQty : item.orderedQty;
}

export function computeOrderTotals(order: Pick<Order, "items" | "deliveryFee" | "discount" | "fulfillmentType">) {
  let itemsSubtotal = 0;
  let hasPendingPrices = false;
  for (const item of order.items) {
    const qty = getEffectiveItemQty(item);
    if (item.unitPrice === null || item.unitPrice === undefined) {
      hasPendingPrices = true;
    } else {
      itemsSubtotal += qty * item.unitPrice;
    }
  }
  const delivery = order.fulfillmentType === "delivery" ? order.deliveryFee : 0;
  const total = Math.max(0, itemsSubtotal + delivery - (order.discount || 0));
  return {
    itemsSubtotal: roundCurrency(itemsSubtotal),
    deliveryFee: roundCurrency(delivery),
    discount: roundCurrency(order.discount || 0),
    total: roundCurrency(total),
    hasPendingPrices,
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
