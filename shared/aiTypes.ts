import { SaleUnit } from "./schema";

export type AiActionType =
  | "purchase_created"
  | "purchase_updated"
  | "expense_created"
  | "waste_created"
  | "prep_created"
  | "price_updated"
  | "order_created"
  | "fruit_out_of_stock"
  | "undone";

export interface AiAffectedCustomer {
  orderId: string;
  customerName: string;
  customerPhone: string;
  whatsappText: string;
}

export interface AiExecutedAction {
  id: string; // entity id (batchId, expenseId, wasteId, prepId, fruitId, orderId)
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
  canUndo?: boolean;
  undone?: boolean;
}

export interface AiConversationContext {
  lastFruitId?: string | null;
  lastFruitName?: string | null;
  lastBatchId?: string | null;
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
}

export interface AiChatResponse {
  reply: string;
  engine: "gemini" | "native";
  actions: AiExecutedAction[];
  context: AiConversationContext;
  suggestions: string[];
}
