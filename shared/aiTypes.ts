import { ExtraExpense, LearnedIntent, SaleUnit } from "./schema.js";

export type AiActionType =
  | "purchase_created"
  | "purchase_updated"
  | "expense_created"
  | "waste_created"
  | "prep_created"
  | "price_updated"
  | "order_created"
  | "order_weighed"
  | "order_payment_updated"
  | "fruit_out_of_stock"
  | "learned_rule"
  | "undone";

export interface AiAffectedCustomer {
  orderId: string;
  customerName: string;
  customerPhone: string;
  whatsappText: string;
}

export interface AiDisambiguationOption {
  label: string;
  commandText: string;
  emoji?: string;
}

export interface AiBatchPreviewItem {
  fruitId: string;
  fruitName: string;
  emoji: string;
  saleUnit: SaleUnit;
  quantityUnits: number | null;
  weightKg: number | null;
  totalPrice: number;
  unitCost: number | null;
  suggestedSalePrice: number | null;
  currentSalePrice: number | null;
  anomalyNote?: string | null;
}

export interface AiExecutedAction {
  id: string; // entity id (batchId, expenseId, wasteId, prepId, fruitId, orderId, composite undo key)
  type: AiActionType;
  title: string;
  subtitle: string;
  emoji: string;
  amount?: number;
  // Extra metadata for purchase cards (to allow 1-click price update or undo)
  fruitId?: string;
  fruitName?: string;
  saleUnit?: SaleUnit;
  unitCost?: number | null;
  currentSalePrice?: number | null;
  suggestedSalePrice?: number | null;
  targetMarginPercent?: number;
  affectedCustomers?: AiAffectedCustomer[];
  // Extra metadata for weighed/separated order cards ("Mãos na Balança")
  customerName?: string;
  customerPhone?: string;
  orderBillWhatsappText?: string;
  canUndo?: boolean;
  undone?: boolean;
}

export interface AiConversationContext {
  lastFruitId?: string | null;
  lastFruitName?: string | null;
  lastBatchId?: string | null;
  lastOrderId?: string | null;
  lastCustomerName?: string | null;
  lastSuggestedPrice?: number | null;
  lastActionType?: AiActionType | null;
  lastActionEntityId?: string | null;
}

export interface AiChatHistoryTurn {
  role: "user" | "assistant";
  text: string;
}

export interface AiChatRequest {
  message: string;
  fairId?: string;
  imageDataUrl?: string | null;
  context?: AiConversationContext;
  history?: AiChatHistoryTurn[];
  previewBatchOnly?: boolean;
  confirmBatchItems?: AiBatchPreviewItem[];
}

export interface AiChatResponse {
  reply: string;
  engine: "gemini" | "native" | "ml_hybrid";
  activeModel?: string | null;
  mlConfidence?: number | null;
  mlPredictedIntent?: LearnedIntent | null;
  actions: AiExecutedAction[];
  disambiguationOptions?: AiDisambiguationOption[];
  batchPreview?: {
    items: AiBatchPreviewItem[];
    totalSpend: number;
  } | null;
  context: AiConversationContext;
  suggestions: string[];
}

export interface AiTeachRequest {
  phrase: string;
  intent?: LearnedIntent;
  fruitId?: string | null;
  alias?: string;
  expenseCategory?: ExtraExpense["category"];
  customNote?: string;
  boxConversion?: {
    fruitId: string;
    container: string;
    qtyPerContainer: number;
    targetUnit: "kg" | "unit";
  };
}
