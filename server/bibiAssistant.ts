import crypto from "crypto";
import { storage } from "./storage.js";
import {
  DatabaseState,
  ExtraExpense,
  FairCycle,
  FruitItem,
  LearnedIntent,
  normalizeText,
  Order,
  OrderItem,
  PrepConversion,
  PurchaseBatch,
  roundCurrency,
  SALE_UNIT_SHORT,
  SaleUnit,
  WasteRecord,
} from "../shared/schema.js";
import { computeFairAnalytics } from "../shared/analytics.js";
import {
  AiAffectedCustomer,
  AiChatHistoryTurn,
  AiChatRequest,
  AiChatResponse,
  AiConversationContext,
  AiExecutedAction,
} from "../shared/aiTypes.js";
import {
  applyExplicitTeaching,
  buildGeminiLearningContext,
  checkHistoricalCostAnomaly,
  ensureAiLearning,
  penalizeUndoneLearning,
  predictIntentML,
  recordLearnedInteraction,
  resolveLearnedFruitAlias,
} from "./bibiLearning.js";
import { handleQuickFreightQuote } from "./deliveryRouter.js";

const STOPWORDS = new Set([
  "a",
  "o",
  "as",
  "os",
  "de",
  "da",
  "do",
  "das",
  "dos",
  "com",
  "por",
  "pra",
  "para",
  "pro",
  "na",
  "no",
  "nas",
  "nos",
  "em",
  "um",
  "uma",
  "uns",
  "umas",
  "comprei",
  "peguei",
  "paguei",
  "lance",
  "lanca",
  "lancar",
  "anota",
  "registra",
  "adiciona",
  "coloca",
  "bota",
  "foi",
  "foram",
  "deu",
  "tem",
  "tinha",
  "veio",
  "reais",
  "real",
  "conto",
  "contos",
  "cada",
  "total",
  "lote",
  "caixa",
  "caixas",
  "cx",
  "saco",
  "sacos",
  "bandeja",
  "bandejas",
  "band",
  "pacote",
  "pacotes",
  "pote",
  "potes",
  "kg",
  "kgs",
  "quilo",
  "quilos",
  "kilo",
  "kilos",
  "g",
  "gramas",
  "un",
  "und",
  "unidade",
  "unidades",
  "peca",
  "pecas",
  "maco",
  "macos",
  "penca",
  "pencas",
  "duzia",
  "duzias",
  "hoje",
  "agora",
  "ai",
  "aqui",
  "la",
  "ah",
  "oi",
  "bibi",
]);

function singularizeToken(tok: string): string {
  if (tok.endsWith("oes")) return tok.slice(0, -3) + "ao";
  if (tok.endsWith("aes")) return tok.slice(0, -3) + "ao";
  if (tok.endsWith("is") && tok.length > 4) return tok.slice(0, -2) + "l";
  if (tok.endsWith("s") && tok.length > 3 && !tok.endsWith("ss")) {
    return tok.slice(0, -1);
  }
  return tok;
}

function tokenizeClean(raw: string): string[] {
  const norm = normalizeText(raw)
    .replace(/r\$/g, " ")
    .replace(/[0-9]+[.,]?[0-9]*/g, " ")
    .replace(/[^a-z\s]/g, " ");
  return norm
    .split(/\s+/)
    .map((t) => singularizeToken(t.trim()))
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export function findBestFruitMatch(
  query: string,
  fruits: FruitItem[],
  preferCut = false
): FruitItem | null {
  const qNorm = normalizeText(query);
  if (!qNorm) return null;

  const activeFruits = fruits.filter((f) => f.active !== false);
  const pool = activeFruits.length > 0 ? activeFruits : fruits;

  // 1. Direct ID match
  const byId = pool.find((f) => f.id === query);
  if (byId) return byId;

  // 1b. Learned personal aliases / nicknames taught to Bibi IA
  const byLearnedAlias = resolveLearnedFruitAlias(
    query,
    pool,
    storage.getState().aiLearning
  );
  if (byLearnedAlias) return byLearnedAlias;

  const qTokens = tokenizeClean(query);
  if (qTokens.length === 0) return null;

  let best: { fruit: FruitItem; score: number } | null = null;

  for (const fruit of pool) {
    const fNorm = normalizeText(fruit.name);
    const fTokens = tokenizeClean(fruit.name);
    if (fTokens.length === 0) continue;

    let score = 0;

    if (fNorm === qNorm) score += 100;
    if (qNorm.includes(fNorm) && fNorm.length >= 4) score += 55;

    let matchedTokens = 0;
    for (const qt of qTokens) {
      if (fTokens.includes(qt)) {
        matchedTokens += 1;
        score += qt.length >= 4 ? 25 : 15;
      } else if (
        qt.length >= 4 &&
        fTokens.some((ft) => ft.startsWith(qt) || qt.startsWith(ft))
      ) {
        matchedTokens += 1;
        score += 16;
      }
    }

    if (matchedTokens === 0) continue;

    // Bonus when all fruit tokens match (e.g. "manga tommy" beats "manga kate")
    const coverage = matchedTokens / fTokens.length;
    score += coverage * 20;

    if (preferCut && fruit.saleUnit === "cortada") {
      score += 18;
    } else if (!preferCut && fruit.saleUnit === "cortada" && !qNorm.includes("cortad")) {
      score -= 15;
    }

    if (!best || score > best.score) {
      best = { fruit, score };
    }
  }

  return best && best.score >= 18 ? best.fruit : null;
}

function formatBRL(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(val);
}

function formatNumBR(val: number, maxDecimals = 2): string {
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(val);
}

export function getActiveGeminiKey(state: DatabaseState): {
  key: string | null;
  source: "env" | "settings" | "none";
} {
  const envKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    ""
  ).trim();
  if (envKey) return { key: envKey, source: "env" };
  const settingsKey = (state.settings.geminiApiKey || "").trim();
  if (settingsKey) return { key: settingsKey, source: "settings" };
  return { key: null, source: "none" };
}

// ============================================================================
// DETERMINISTIC TOOL EXECUTORS
// ============================================================================

interface ToolExecEnv {
  fairId: string;
  actions: AiExecutedAction[];
  context: AiConversationContext;
  rawUserMessage?: string;
  usedMl?: boolean;
  mlConfidence?: number | null;
  mlPredictedIntent?: LearnedIntent | null;
}

async function toolRegisterPurchase(
  env: ToolExecEnv,
  args: {
    fruitName?: string;
    quantityUnits?: number | null;
    weightKg?: number | null;
    totalPrice?: number | null;
    unitPrice?: number | null;
    supplier?: string;
  }
): Promise<string> {
  const stateBefore = storage.getState();
  let targetFruit: FruitItem | null = null;

  if (args.fruitName && args.fruitName.trim()) {
    targetFruit = findBestFruitMatch(args.fruitName, stateBefore.fruits);
  }
  if (!targetFruit && env.context.lastFruitId) {
    targetFruit =
      stateBefore.fruits.find((f) => f.id === env.context.lastFruitId) || null;
  }

  if (!targetFruit && args.fruitName && args.fruitName.trim().length >= 3) {
    // Auto-create new fruit in catalog so user isn't blocked in Ceasa!
    const cleanName =
      args.fruitName.trim().charAt(0).toUpperCase() +
      args.fruitName.trim().slice(1);
    const inferredUnit: SaleUnit =
      args.weightKg && args.weightKg > 0 ? "kg" : "un";
    let createdFruit!: FruitItem;
    await storage.update((draft) => {
      createdFruit = {
        id: crypto.randomUUID(),
        name: cleanName,
        emoji: "🍎",
        category: "frutas_dia",
        saleUnit: inferredUnit,
        stepQty: inferredUnit === "kg" ? 0.5 : 1,
        pricingMode: "after_purchase",
        salePrice: null,
        targetMarginPercent: null,
        availableInCatalog: true,
        notes: "Cadastrada via Bibi IA",
        active: true,
      };
      draft.fruits.push(createdFruit);
    });
    targetFruit = createdFruit;
  }

  if (!targetFruit) {
    return "Não identifiquei qual fruta foi comprada. Diga o nome da fruta (ex: 'morango', 'banana prata', 'manga tommy').";
  }

  const weightKg =
    args.weightKg && args.weightKg > 0 ? Number(args.weightKg) : null;
  const quantityUnits =
    args.quantityUnits && args.quantityUnits > 0
      ? Number(args.quantityUnits)
      : null;

  if (!weightKg && !quantityUnits) {
    env.context.lastFruitId = targetFruit.id;
    env.context.lastFruitName = targetFruit.name;
    return `Entendi a fruta ${targetFruit.name}, mas faltou a quantidade ou peso comprado (ex: '4 bandejas por 30 reais' ou '12 kg por 45 reais').`;
  }

  let totalPrice =
    args.totalPrice && args.totalPrice > 0 ? Number(args.totalPrice) : null;
  if (!totalPrice && args.unitPrice && args.unitPrice > 0) {
    const mult = weightKg ?? quantityUnits ?? 1;
    totalPrice = roundCurrency(Number(args.unitPrice) * mult);
  }

  if (!totalPrice || totalPrice <= 0) {
    env.context.lastFruitId = targetFruit.id;
    env.context.lastFruitName = targetFruit.name;
    return `Faltou o valor pago em ${targetFruit.name}. Quanto você pagou no total?`;
  }

  // Choose mode harmonized with shared/analytics.ts
  const mode: "kg" | "unit" =
    weightKg && (targetFruit.saleUnit === "kg" || !quantityUnits)
      ? "kg"
      : quantityUnits
      ? "unit"
      : "kg";

  let createdBatch!: PurchaseBatch;
  let suggestedPrice: number | null = null;
  let effectiveUnitCost: number | null = null;
  let targetMargin = 45;
  let anomalyAdvice: string | null = null;

  await storage.update((draft) => {
    const fruit = draft.fruits.find((f) => f.id === targetFruit!.id)!;
    targetMargin =
      fruit.targetMarginPercent ?? draft.settings.defaultMarginPercent ?? 45;

    const costPerKg =
      weightKg && weightKg > 0 ? roundCurrency(totalPrice! / weightKg) : null;
    const costPerUnit =
      quantityUnits && quantityUnits > 0
        ? roundCurrency(totalPrice! / quantityUnits)
        : null;

    createdBatch = {
      id: crypto.randomUUID(),
      fairId: env.fairId,
      fruitId: fruit.id,
      fruitName: fruit.name,
      saleUnit: fruit.saleUnit,
      mode,
      quantityUnits,
      weightKg,
      totalPrice: roundCurrency(totalPrice!),
      costPerKg,
      costPerUnit,
      supplier: (args.supplier || "").trim(),
      createdAt: new Date().toISOString(),
    };
    draft.batches.unshift(createdBatch);

    effectiveUnitCost =
      fruit.saleUnit === "kg"
        ? costPerKg
        : costPerUnit ?? costPerKg;

    if (effectiveUnitCost && effectiveUnitCost > 0) {
      suggestedPrice = roundCurrency(
        effectiveUnitCost * (1 + targetMargin / 100)
      );
    }

    anomalyAdvice = checkHistoricalCostAnomaly(
      draft.batches,
      fruit,
      effectiveUnitCost,
      createdBatch.id
    );

    if (env.rawUserMessage) {
      recordLearnedInteraction(draft, {
        text: env.rawUserMessage,
        intent: "purchase",
        fruitId: fruit.id,
        actionEntityId: createdBatch.id,
      });
    }
  });

  const qtyText =
    weightKg && quantityUnits
      ? `${formatNumBR(quantityUnits)} un (${formatNumBR(weightKg, 3)} kg)`
      : weightKg
      ? `${formatNumBR(weightKg, 3)} kg`
      : `${formatNumBR(quantityUnits || 0)} ${
          SALE_UNIT_SHORT[targetFruit.saleUnit] === "kg"
            ? "un"
            : SALE_UNIT_SHORT[targetFruit.saleUnit]
        }`;

  const unitShort =
    targetFruit.saleUnit === "kg" && !weightKg
      ? "un"
      : SALE_UNIT_SHORT[targetFruit.saleUnit];
  const displayUnitCost =
    effectiveUnitCost ??
    createdBatch.costPerKg ??
    createdBatch.costPerUnit ??
    null;

  env.context.lastFruitId = targetFruit.id;
  env.context.lastFruitName = targetFruit.name;
  env.context.lastBatchId = createdBatch.id;
  env.context.lastSuggestedPrice = suggestedPrice;
  env.context.lastActionType = "purchase_created";
  env.context.lastActionEntityId = createdBatch.id;

  env.actions.push({
    id: createdBatch.id,
    type: "purchase_created",
    title: `Compra: ${targetFruit.name}`,
    subtitle: `${qtyText} por ${formatBRL(createdBatch.totalPrice)}${
      displayUnitCost ? ` → Custo ${formatBRL(displayUnitCost)}/${unitShort}` : ""
    }`,
    emoji: targetFruit.emoji,
    amount: createdBatch.totalPrice,
    fruitId: targetFruit.id,
    fruitName: targetFruit.name,
    saleUnit: targetFruit.saleUnit,
    unitCost: effectiveUnitCost,
    currentSalePrice: targetFruit.salePrice,
    suggestedSalePrice: suggestedPrice,
    targetMarginPercent: targetMargin,
    canUndo: true,
  });

  let priceAdvice = "";
  if (targetFruit.saleUnit === "kg" && !weightKg) {
    priceAdvice = ` Como ${targetFruit.name} é vendida no kg, quando pesar o lote me diga "deu X kg" que já calculo o custo/kg!`;
  } else if (effectiveUnitCost && suggestedPrice) {
    if (!targetFruit.salePrice) {
      priceAdvice = ` Ela está sem preço de venda no catálogo. Com ${targetMargin}% de markup, sugiro vender a ${formatBRL(
        suggestedPrice
      )}/${SALE_UNIT_SHORT[targetFruit.saleUnit]}. Quer aplicar?`;
    } else if (targetFruit.salePrice < suggestedPrice * 0.94) {
      const curMarkup = Math.round(
        ((targetFruit.salePrice - effectiveUnitCost) / effectiveUnitCost) * 100
      );
      priceAdvice = ` Atenção: seu preço atual é ${formatBRL(
        targetFruit.salePrice
      )} (markup ${curMarkup}%, abaixo da meta de ${targetMargin}%). Sugiro ${formatBRL(
        suggestedPrice
      )}.`;
    } else {
      const curMarkup = Math.round(
        ((targetFruit.salePrice - effectiveUnitCost) / effectiveUnitCost) * 100
      );
      priceAdvice = ` Seu preço atual (${formatBRL(
        targetFruit.salePrice
      )}) dá ${curMarkup}% de markup — margem saudável!`;
    }
  }

  return `Lançado! ${targetFruit.emoji} ${targetFruit.name}: ${qtyText} por ${formatBRL(
    createdBatch.totalPrice
  )} (custo ${
    displayUnitCost ? `${formatBRL(displayUnitCost)}/${unitShort}` : "calculado"
  }).${priceAdvice}${anomalyAdvice ? `\n\n${anomalyAdvice}` : ""}`;
}

async function toolUpdateLastPurchase(
  env: ToolExecEnv,
  args: {
    totalPrice?: number | null;
    weightKg?: number | null;
    quantityUnits?: number | null;
  }
): Promise<string> {
  const state = storage.getState();
  const batchToEdit =
    (env.context.lastBatchId
      ? state.batches.find((b) => b.id === env.context.lastBatchId)
      : null) || state.batches.find((b) => b.fairId === env.fairId);

  if (!batchToEdit) {
    return "Não encontrei nenhuma compra recente nesta feira para corrigir.";
  }

  let updatedBatch!: PurchaseBatch;
  let fruit!: FruitItem;
  let suggestedPrice: number | null = null;
  let effectiveUnitCost: number | null = null;
  let targetMargin = 45;

  await storage.update((draft) => {
    const b = draft.batches.find((x) => x.id === batchToEdit.id);
    if (!b) return;
    fruit = draft.fruits.find((f) => f.id === b.fruitId)!;
    targetMargin =
      fruit?.targetMarginPercent ?? draft.settings.defaultMarginPercent ?? 45;

    if (args.totalPrice && args.totalPrice > 0) {
      b.totalPrice = roundCurrency(args.totalPrice);
    }
    if (args.weightKg && args.weightKg > 0) {
      b.weightKg = Number(args.weightKg);
      if (fruit?.saleUnit === "kg") b.mode = "kg";
    }
    if (args.quantityUnits && args.quantityUnits > 0) {
      b.quantityUnits = Number(args.quantityUnits);
      if (fruit?.saleUnit !== "kg" && !b.weightKg) b.mode = "unit";
    }

    b.costPerKg =
      b.weightKg && b.weightKg > 0
        ? roundCurrency(b.totalPrice / b.weightKg)
        : null;
    b.costPerUnit =
      b.quantityUnits && b.quantityUnits > 0
        ? roundCurrency(b.totalPrice / b.quantityUnits)
        : null;

    effectiveUnitCost =
      fruit?.saleUnit === "kg" ? b.costPerKg : b.costPerUnit ?? b.costPerKg;
    if (effectiveUnitCost && effectiveUnitCost > 0) {
      suggestedPrice = roundCurrency(
        effectiveUnitCost * (1 + targetMargin / 100)
      );
    }
    updatedBatch = { ...b };
  });

  const qtyText = updatedBatch.weightKg
    ? `${formatNumBR(updatedBatch.weightKg, 3)} kg`
    : `${formatNumBR(updatedBatch.quantityUnits || 0)} ${
        SALE_UNIT_SHORT[fruit.saleUnit]
      }`;

  env.context.lastFruitId = fruit.id;
  env.context.lastFruitName = fruit.name;
  env.context.lastBatchId = updatedBatch.id;
  env.context.lastSuggestedPrice = suggestedPrice;

  env.actions.push({
    id: updatedBatch.id,
    type: "purchase_updated",
    title: `Compra Corrigida: ${fruit.name}`,
    subtitle: `${qtyText} por ${formatBRL(updatedBatch.totalPrice)}${
      effectiveUnitCost
        ? ` → Novo custo ${formatBRL(effectiveUnitCost)}/${
            SALE_UNIT_SHORT[fruit.saleUnit]
          }`
        : ""
    }`,
    emoji: fruit.emoji,
    amount: updatedBatch.totalPrice,
    fruitId: fruit.id,
    fruitName: fruit.name,
    saleUnit: fruit.saleUnit,
    unitCost: effectiveUnitCost,
    currentSalePrice: fruit.salePrice,
    suggestedSalePrice: suggestedPrice,
    targetMarginPercent: targetMargin,
    canUndo: false,
  });

  return `Corrigido! ${fruit.emoji} ${fruit.name} agora está com ${qtyText} por ${formatBRL(
    updatedBatch.totalPrice
  )}${
    effectiveUnitCost
      ? ` (custo ${formatBRL(effectiveUnitCost)}/${
          SALE_UNIT_SHORT[fruit.saleUnit]
        })`
      : ""
  }.`;
}

async function toolUpdateFruitPrice(
  env: ToolExecEnv,
  args: { fruitName?: string; newSalePrice?: number | null }
): Promise<string> {
  const state = storage.getState();
  let fruit = args.fruitName
    ? findBestFruitMatch(args.fruitName, state.fruits)
    : null;
  if (!fruit && env.context.lastFruitId) {
    fruit = state.fruits.find((f) => f.id === env.context.lastFruitId) || null;
  }
  if (!fruit) {
    return "Qual fruta você quer alterar o preço de venda?";
  }

  const price =
    args.newSalePrice && args.newSalePrice > 0
      ? roundCurrency(args.newSalePrice)
      : env.context.lastSuggestedPrice && env.context.lastSuggestedPrice > 0
      ? roundCurrency(env.context.lastSuggestedPrice)
      : null;

  if (!price) {
    return `Qual o novo preço de venda para ${fruit.name}?`;
  }

  await storage.update((draft) => {
    const f = draft.fruits.find((x) => x.id === fruit!.id);
    if (!f) return;
    f.salePrice = price;
    for (const order of draft.orders) {
      if (
        order.fairId === env.fairId &&
        order.status !== "cancelled" &&
        order.paymentStatus === "unpaid"
      ) {
        for (const item of order.items) {
          if (item.fruitId === f.id) {
            item.unitPrice = price;
          }
        }
      }
    }
  });

  env.actions.push({
    id: fruit.id,
    type: "price_updated",
    title: `Preço Atualizado: ${fruit.name}`,
    subtitle: `Novo valor: ${formatBRL(price)}/${
      SALE_UNIT_SHORT[fruit.saleUnit]
    } (sincronizado nos pedidos abertos)`,
    emoji: fruit.emoji,
    amount: price,
    fruitId: fruit.id,
    fruitName: fruit.name,
  });

  return `Pronto! Preço de venda de ${fruit.emoji} ${fruit.name} atualizado para ${formatBRL(
    price
  )}/${SALE_UNIT_SHORT[fruit.saleUnit]} no catálogo e nos pedidos em aberto.`;
}

async function toolRegisterExpense(
  env: ToolExecEnv,
  args: {
    description: string;
    amount: number;
    category?: "freight" | "packaging" | "helper" | "other";
  }
): Promise<string> {
  if (!args.amount || args.amount <= 0) {
    return "Qual foi o valor do gasto extra?";
  }
  const descNorm = normalizeText(args.description || "Despesa extra");
  let category: ExtraExpense["category"] = args.category || "other";
  if (!args.category) {
    if (
      /gasolina|combustivel|frete|uber|ceasa|pedagio|estacionamento/.test(
        descNorm
      )
    ) {
      category = "freight";
    } else if (/sacola|embalagem|bandeja|pote|etiqueta|filme|adesivo/.test(descNorm)) {
      category = "packaging";
    } else if (/ajudante|entregador|motoboy|diaria/.test(descNorm)) {
      category = "helper";
    }
  }

  let created!: ExtraExpense;
  await storage.update((draft) => {
    created = {
      id: crypto.randomUUID(),
      fairId: env.fairId,
      description: (args.description || "Gasto extra").trim(),
      category,
      amount: roundCurrency(args.amount),
      createdAt: new Date().toISOString(),
    };
    draft.expenses.unshift(created);
    if (env.rawUserMessage) {
      recordLearnedInteraction(draft, {
        text: env.rawUserMessage,
        intent: "expense",
        expenseCategory: category,
        actionEntityId: created.id,
      });
    }
  });

  env.context.lastActionType = "expense_created";
  env.context.lastActionEntityId = created.id;

  env.actions.push({
    id: created.id,
    type: "expense_created",
    title: `Gasto Extra: ${created.description}`,
    subtitle: `${formatBRL(created.amount)} registrado nas despesas da feira`,
    emoji: "💸",
    amount: created.amount,
    canUndo: true,
  });

  return `Despesa extra lançada: 💸 ${created.description} no valor de ${formatBRL(
    created.amount
  )}.`;
}

async function toolRegisterWaste(
  env: ToolExecEnv,
  args: {
    fruitName?: string;
    quantity: number;
    reason?: WasteRecord["reason"];
    notes?: string;
  }
): Promise<string> {
  const state = storage.getState();
  let fruit = args.fruitName
    ? findBestFruitMatch(args.fruitName, state.fruits)
    : null;
  if (!fruit && env.context.lastFruitId) {
    fruit = state.fruits.find((f) => f.id === env.context.lastFruitId) || null;
  }
  if (!fruit) return "Qual fruta teve perda/quebra?";
  if (!args.quantity || args.quantity <= 0) {
    return `Qual a quantidade perdida de ${fruit.name}?`;
  }

  let created!: WasteRecord;
  await storage.update((draft) => {
    const fair =
      draft.fairs.find((f) => f.id === env.fairId) || draft.fairs[0];
    const { fruitSummaries } = computeFairAnalytics(
      draft,
      fair,
      draft.batches,
      draft.orders,
      draft.wastes,
      draft.expenses
    );
    const summary = fruitSummaries.find((s) => s.fruit.id === fruit!.id);
    const unitCost = summary?.avgCostInSaleUnit ?? 0;
    const estimatedCostLost = roundCurrency(args.quantity * unitCost);

    created = {
      id: crypto.randomUUID(),
      fairId: env.fairId,
      fruitId: fruit!.id,
      fruitName: fruit!.name,
      unit: fruit!.saleUnit,
      quantity: Number(args.quantity),
      reason: args.reason || "spoiled",
      estimatedCostLost,
      notes: (args.notes || "").trim(),
      createdAt: new Date().toISOString(),
    };
    draft.wastes.unshift(created);
    if (env.rawUserMessage) {
      recordLearnedInteraction(draft, {
        text: env.rawUserMessage,
        intent: "waste",
        fruitId: fruit!.id,
        actionEntityId: created.id,
      });
    }
  });

  env.context.lastActionType = "waste_created";
  env.context.lastActionEntityId = created.id;

  env.actions.push({
    id: created.id,
    type: "waste_created",
    title: `Quebra/Perda: ${fruit.name}`,
    subtitle: `${formatNumBR(created.quantity)} ${
      SALE_UNIT_SHORT[fruit.saleUnit]
    } (custo estimado ${formatBRL(created.estimatedCostLost)})`,
    emoji: "🥀",
    amount: created.estimatedCostLost,
    canUndo: true,
  });

  return `Quebra registrada: ${fruit.emoji} ${fruit.name} — ${formatNumBR(
    created.quantity
  )} ${SALE_UNIT_SHORT[fruit.saleUnit]} (custo estimado: ${formatBRL(
    created.estimatedCostLost
  )}).`;
}

async function toolRegisterPrepCut(
  env: ToolExecEnv,
  args: {
    sourceFruitName: string;
    sourceQtyUsed: number;
    yieldQty: number;
    portionDesc?: string;
  }
): Promise<string> {
  const state = storage.getState();
  const srcFruit =
    findBestFruitMatch(args.sourceFruitName, state.fruits, false) ||
    (env.context.lastFruitId
      ? state.fruits.find((f) => f.id === env.context.lastFruitId) || null
      : null);

  if (!srcFruit) {
    return "Qual fruta inteira você usou para cortar?";
  }
  if (!args.sourceQtyUsed || args.sourceQtyUsed <= 0 || !args.yieldQty || args.yieldQty <= 0) {
    return "Informe quanto da fruta inteira usou e quantos potes/pacotes renderam (ex: 'cortei 2kg de manga tommy e rendeu 3 potes').";
  }

  let createdPrep!: PrepConversion;
  let targetCutFruit!: FruitItem;

  await storage.update((draft) => {
    let tgt = draft.fruits.find(
      (f) =>
        f.saleUnit === "cortada" &&
        (f.sourceFruitId === srcFruit.id ||
          normalizeText(f.name).includes(normalizeText(srcFruit.name)))
    );

    if (!tgt) {
      tgt = {
        id: crypto.randomUUID(),
        name: `${srcFruit.name} Cortada`,
        emoji: srcFruit.emoji,
        category: srcFruit.category,
        saleUnit: "cortada",
        stepQty: 1,
        pricingMode: "after_purchase",
        salePrice: null,
        targetMarginPercent: null,
        availableInCatalog: true,
        notes: args.portionDesc || "",
        active: true,
        sourceFruitId: srcFruit.id,
        sourceQtyPerYield: args.sourceQtyUsed,
        yieldQty: args.yieldQty,
        portionDesc: args.portionDesc || "",
      };
      draft.fruits.push(tgt);
    }

    targetCutFruit = tgt;
    if (!draft.prepConversions) draft.prepConversions = [];
    createdPrep = {
      id: crypto.randomUUID(),
      fairId: env.fairId,
      sourceFruitId: srcFruit.id,
      sourceFruitName: srcFruit.name,
      sourceUnit: srcFruit.saleUnit,
      sourceQtyUsed: Number(args.sourceQtyUsed),
      targetFruitId: tgt.id,
      targetFruitName: tgt.name,
      yieldQty: Number(args.yieldQty),
      portionDesc: (args.portionDesc || "").trim(),
      notes: "Registrado via Bibi IA",
      createdAt: new Date().toISOString(),
    };
    draft.prepConversions.unshift(createdPrep);
  });

  env.context.lastFruitId = targetCutFruit.id;
  env.context.lastFruitName = targetCutFruit.name;
  env.context.lastActionType = "prep_created";
  env.context.lastActionEntityId = createdPrep.id;

  env.actions.push({
    id: createdPrep.id,
    type: "prep_created",
    title: `Corte: ${targetCutFruit.name}`,
    subtitle: `Puxou ${formatNumBR(args.sourceQtyUsed)} ${
      SALE_UNIT_SHORT[srcFruit.saleUnit]
    } de ${srcFruit.name} → rendeu ${formatNumBR(args.yieldQty)} potes/pcts`,
    emoji: "🔪",
    canUndo: true,
  });

  return `Corte registrado! 🔪 Puxei ${formatNumBR(args.sourceQtyUsed)} ${
    SALE_UNIT_SHORT[srcFruit.saleUnit]
  } de ${srcFruit.name} e adicionei ${formatNumBR(args.yieldQty)} unidades em ${
    targetCutFruit.name
  } (transferindo o custo proporcional automaticamente).`;
}

async function toolRegisterOrder(
  env: ToolExecEnv,
  args: {
    customerName: string;
    items: Array<{ fruitName: string; qty: number; unit?: string }>;
    fulfillmentType?: "delivery" | "pickup";
    notes?: string;
  }
): Promise<string> {
  const state = storage.getState();
  if (!args.customerName || !args.items || args.items.length === 0) {
    return "Informe o nome do cliente e pelo menos 1 fruta para criar o pedido.";
  }

  const matchedItems: OrderItem[] = [];
  const notFound: string[] = [];

  for (const raw of args.items) {
    const fruit = findBestFruitMatch(raw.fruitName, state.fruits);
    if (!fruit) {
      notFound.push(raw.fruitName);
      continue;
    }
    const reqUnitNorm = normalizeText(raw.unit || "");
    const orderUnit: SaleUnit =
      reqUnitNorm.startsWith("kg") || reqUnitNorm.startsWith("quilo")
        ? "kg"
        : reqUnitNorm.startsWith("un")
        ? "un"
        : reqUnitNorm.startsWith("band")
        ? "bandeja"
        : reqUnitNorm.startsWith("cort") || reqUnitNorm.startsWith("pot")
        ? "cortada"
        : fruit.saleUnit;

    matchedItems.push({
      id: crypto.randomUUID(),
      fruitId: fruit.id,
      fruitName: fruit.name,
      emoji: fruit.emoji,
      unit: fruit.saleUnit,
      orderUnit,
      orderedQty: Number(raw.qty) || 1,
      actualQty: null,
      customUnitCost: null,
      unitPrice: fruit.salePrice,
      separated: false,
      itemNotes: "",
    });
  }

  if (matchedItems.length === 0) {
    return `Não encontrei essas frutas no catálogo: ${notFound.join(", ")}.`;
  }

  let createdOrder!: Order;
  await storage.update((draft) => {
    const existingCustomer = draft.customers.find(
      (c) => normalizeText(c.name) === normalizeText(args.customerName)
    );
    const customerId = existingCustomer ? existingCustomer.id : crypto.randomUUID();
    if (!existingCustomer) {
      draft.customers.unshift({
        id: customerId,
        name: args.customerName.trim(),
        phone: "",
        address: "",
        neighborhood: "",
        defaultDeliveryFee: draft.settings.defaultDeliveryFee,
        notes: "",
        createdAt: new Date().toISOString(),
      });
    }

    const fulfillment = args.fulfillmentType || "delivery";
    createdOrder = {
      id: crypto.randomUUID(),
      fairId: env.fairId,
      customerId,
      customerName: args.customerName.trim(),
      customerPhone: existingCustomer?.phone || "",
      source: "manual",
      orderType: "preorder",
      fulfillmentType: fulfillment,
      address: existingCustomer?.address || "",
      neighborhood: existingCustomer?.neighborhood || "",
      deliveryFee:
        fulfillment === "delivery"
          ? existingCustomer?.defaultDeliveryFee ??
            draft.settings.defaultDeliveryFee
          : 0,
      discount: 0,
      status: "confirmed",
      paymentStatus: "unpaid",
      paymentMethod: null,
      notes: (args.notes || "Criado via Bibi IA").trim(),
      items: matchedItems,
      createdAt: new Date().toISOString(),
    };
    draft.orders.unshift(createdOrder);
  });

  env.context.lastActionType = "order_created";
  env.context.lastActionEntityId = createdOrder.id;

  const summaryItems = matchedItems
    .map(
      (i) =>
        `${formatNumBR(i.orderedQty)} ${SALE_UNIT_SHORT[i.orderUnit || i.unit]} ${
          i.fruitName
        }`
    )
    .join(", ");

  env.actions.push({
    id: createdOrder.id,
    type: "order_created",
    title: `Pedido: ${createdOrder.customerName}`,
    subtitle: summaryItems,
    emoji: "🛍️",
    canUndo: true,
  });

  const warn =
    notFound.length > 0
      ? ` (Obs: não encontrei no catálogo: ${notFound.join(", ")})`
      : "";
  return `Pedido criado para 🛍️ ${createdOrder.customerName}: ${summaryItems}.${warn}`;
}

const NON_CUSTOMER_WORDS = new Set([
  "ceasa",
  "feira",
  "hoje",
  "catalogo",
  "cardapio",
  "sistema",
  "lista",
  "banca",
  "galpao",
  "box",
  "fornecedor",
  "estoque",
  "todo",
  "todos",
  "toda",
  "todas",
  "mundo",
  "geral",
  "cliente",
  "clientes",
  "pedido",
  "pedidos",
  "ninguem",
  "polpa",
  "consumo",
  "grande",
  "pequena",
  "madura",
  "maduro",
  "verde",
  "primeira",
  "cortada",
  "cortado",
]);

function resolveCustomerTargetForOutOfStock(
  fairOrders: Order[],
  fruit: FruitItem,
  explicitCustomerName?: string,
  rawMessage?: string
):
  | { mode: "all" }
  | { mode: "customer"; orders: Order[] }
  | { mode: "not_found"; attemptedName: string; ordersWithFruit: Order[] } {
  const fruitWords = new Set(
    normalizeText(fruit.name)
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 2)
  );

  const searchSource = (explicitCustomerName || rawMessage || "").trim();
  const normSource = normalizeText(searchSource).replace(/[^a-z0-9\s]/g, " ");
  const sourceWords = new Set(
    normSource.split(/\s+/).filter((w) => w.length >= 2)
  );

  const scored: Array<{ order: Order; score: number; hasFruit: boolean }> = [];

  for (const order of fairOrders) {
    const custNorm = normalizeText(order.customerName)
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!custNorm) continue;

    const custTokens = custNorm
      .split(/\s+/)
      .filter(
        (t) =>
          t.length >= 3 &&
          !fruitWords.has(t) &&
          !NON_CUSTOMER_WORDS.has(t) &&
          !STOPWORDS.has(t)
      );

    let score = 0;
    if (custNorm.length >= 3 && ` ${normSource} `.includes(` ${custNorm} `)) {
      score += 100 + custNorm.length;
    } else if (custTokens.length > 0) {
      let matched = 0;
      for (const ct of custTokens) {
        if (sourceWords.has(ct)) {
          matched += 1;
          score += 35;
        }
      }
      if (matched === custTokens.length && matched > 1) {
        score += 30;
      }
    }

    if (score > 0) {
      const hasFruit = order.items.some((i) => i.fruitId === fruit.id);
      if (hasFruit) score += 25;
      scored.push({ order, score, hasFruit });
    }
  }

  if (scored.length > 0) {
    scored.sort((a, b) => b.score - a.score);
    const bestScore = scored[0].score;
    // Keep tied top matches (e.g. same customer with 2 orders)
    const topMatches = scored
      .filter((s) => s.score >= bestScore - 10)
      .map((s) => s.order);
    return { mode: "customer", orders: topMatches };
  }

  // Check if user explicitly named a person who doesn't have an order in this fair
  let attemptedName = (explicitCustomerName || "").trim();
  if (!attemptedName && rawMessage) {
    const tailMatch = normalizeText(rawMessage).match(
      /(?:pedido\s+(?:do|da|de)|pro|pra|para\s+o|para\s+a|\bdo|\bda)\s+([a-z]{3,}(?:\s+[a-z]{2,}){0,2})\s*[.!?]*$/
    );
    if (tailMatch) {
      const candWords = tailMatch[1]
        .split(/\s+/)
        .filter(
          (w) =>
            w.length >= 3 &&
            !fruitWords.has(w) &&
            !NON_CUSTOMER_WORDS.has(w) &&
            !STOPWORDS.has(w)
        );
      if (candWords.length > 0) {
        attemptedName = candWords.join(" ");
      }
    }
  }

  if (attemptedName) {
    const cleanAttempt = normalizeText(attemptedName);
    const isGeneric = cleanAttempt
      .split(/\s+/)
      .every((w) => NON_CUSTOMER_WORDS.has(w) || fruitWords.has(w));
    if (!isGeneric) {
      const ordersWithFruit = fairOrders.filter((o) =>
        o.items.some((i) => i.fruitId === fruit.id)
      );
      return {
        mode: "not_found",
        attemptedName,
        ordersWithFruit,
      };
    }
  }

  return { mode: "all" };
}

export async function markFruitOutOfStockInState(
  fruitId: string,
  fairId: string,
  hideFromCatalog = true,
  targetOrderIds?: string[]
): Promise<{
  fruit: FruitItem;
  affectedCustomers: Array<AiAffectedCustomer & { isPaid?: boolean }>;
  hiddenFromCatalog: boolean;
}> {
  let updatedFruit!: FruitItem;
  const affectedCustomers: Array<AiAffectedCustomer & { isPaid?: boolean }> = [];
  const targetSet =
    targetOrderIds && targetOrderIds.length > 0
      ? new Set(targetOrderIds)
      : null;

  await storage.update((draft) => {
    const fruit = draft.fruits.find((f) => f.id === fruitId);
    if (!fruit) throw new Error("Fruta não encontrada.");
    if (hideFromCatalog) {
      fruit.availableInCatalog = false;
    }
    updatedFruit = { ...fruit };

    for (const order of draft.orders) {
      if (order.fairId !== fairId || order.status === "cancelled") continue;
      if (targetSet && !targetSet.has(order.id)) continue;

      let touched = false;
      for (const item of order.items) {
        if (item.fruitId === fruit.id && !item.outOfStock) {
          item.outOfStock = true;
          item.separated = true;
          touched = true;
        }
      }
      if (touched) {
        const firstName = order.customerName.trim().split(/\s+/)[0] || "cliente";
        const isPaid = order.paymentStatus === "paid";
        const whatsappText = isPaid
          ? `Olá ${firstName}! 😊 Passando pra avisar que hoje na Ceasa infelizmente não conseguimos *${fruit.name}* suficiente/no ponto ideal para o seu pedido. Como seu pedido já está pago, me avisa se prefere que a gente devolva o valor dela no Pix, deixe de crédito pra próxima terça ou substitua por outra fruta! 🍓`
          : targetSet
          ? `Olá ${firstName}! 😊 Passando pra avisar que hoje na Ceasa infelizmente não conseguimos *${fruit.name}* suficiente/no ponto ideal para o seu pedido, então colocamos esse item como *Em falta* (não será cobrado). Se quiser substituir por outra fruta, é só me responder por aqui! 🍓`
          : `Olá ${firstName}! 😊 Passando pra avisar que hoje na Ceasa não conseguimos encontrar *${fruit.name}* disponível/em boa qualidade, então colocamos esse item como *Em falta* (não será cobrado no seu pedido). Se quiser substituir por outra fruta, é só me responder por aqui! 🍓`;

        affectedCustomers.push({
          orderId: order.id,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          whatsappText,
          isPaid,
        });
      }
    }
  });

  return {
    fruit: updatedFruit,
    affectedCustomers,
    hiddenFromCatalog: hideFromCatalog,
  };
}

async function toolMarkFruitOutOfStock(
  env: ToolExecEnv,
  args: {
    fruitName?: string;
    customerName?: string;
    hideFromCatalog?: boolean;
  }
): Promise<string> {
  const state = storage.getState();
  let fruit = args.fruitName
    ? findBestFruitMatch(args.fruitName, state.fruits)
    : null;
  if (!fruit && env.context.lastFruitId) {
    fruit = state.fruits.find((f) => f.id === env.context.lastFruitId) || null;
  }
  if (!fruit) {
    return "Qual fruta faltou? (ex: 'não tinha murici na ceasa' ou 'não consegui comprar a banana prata do Vitor Davi').";
  }

  const fairOrders = state.orders.filter(
    (o) => o.fairId === env.fairId && o.status !== "cancelled"
  );

  const targetResolution = resolveCustomerTargetForOutOfStock(
    fairOrders,
    fruit,
    args.customerName,
    env.rawUserMessage
  );

  if (targetResolution.mode === "not_found") {
    const whoHas = targetResolution.ordersWithFruit
      .map((o) => o.customerName)
      .join(", ");
    return whoHas
      ? `Não encontrei pedido aberto de **"${targetResolution.attemptedName}"** nesta feira. Quem pediu ${fruit.emoji} **${fruit.name}** hoje foi: **${whoHas}**. Para qual deles você quer marcar em falta?`
      : `Não encontrei pedido de **"${targetResolution.attemptedName}"** e nenhum cliente pediu **${fruit.name}** nesta feira.`;
  }

  const isSingleCustomer = targetResolution.mode === "customer";
  const targetOrderIds = isSingleCustomer
    ? targetResolution.orders.map((o) => o.id)
    : undefined;

  if (isSingleCustomer) {
    const anyHasFruit = targetResolution.orders.some((o) =>
      o.items.some((i) => i.fruitId === fruit!.id)
    );
    if (!anyHasFruit) {
      const custNames = targetResolution.orders
        .map((o) => o.customerName)
        .join(", ");
      return `Encontrei o pedido de **${custNames}**, mas não há **${fruit.name}** nesse pedido.`;
    }
  }

  // When giving write-off for a specific customer, keep fruit visible in catalog by default!
  const shouldHideCatalog =
    args.hideFromCatalog !== undefined
      ? args.hideFromCatalog
      : !isSingleCustomer;

  const res = await markFruitOutOfStockInState(
    fruit.id,
    env.fairId,
    shouldHideCatalog,
    targetOrderIds
  );

  if (env.rawUserMessage) {
    await storage.update((draft) => {
      recordLearnedInteraction(draft, {
        text: env.rawUserMessage!,
        intent: "out_of_stock",
        fruitId: fruit!.id,
      });
    });
  }

  env.context.lastFruitId = fruit.id;
  env.context.lastFruitName = fruit.name;

  const affectedCount = res.affectedCustomers.length;
  const actionEntityId = isSingleCustomer
    ? `oos_orders:${env.fairId}:${fruit.id}:${(targetOrderIds || []).join(",")}`
    : `oos_all:${env.fairId}:${fruit.id}`;

  env.context.lastActionType = "fruit_out_of_stock";
  env.context.lastActionEntityId = actionEntityId;

  const names = res.affectedCustomers.map((c) => c.customerName).join(", ");
  const paidCustomers = res.affectedCustomers.filter((c) => c.isPaid);

  env.actions.push({
    id: actionEntityId,
    type: "fruit_out_of_stock",
    title: isSingleCustomer
      ? `Em falta p/ ${names || "cliente"}: ${fruit.name}`
      : `Em falta geral: ${fruit.name}`,
    subtitle: isSingleCustomer
      ? `Baixa dada somente no pedido de ${names} (R$ 0,00 — demais pedidos e cardápio mantidos)`
      : affectedCount > 0
      ? `Marcado como "Em falta" em ${affectedCount} ${
          affectedCount === 1 ? "pedido" : "pedidos"
        } (não cobrado) e ocultado do Cardápio Online`
      : `Ocultado do Cardápio Online (nenhum pedido aberto tinha essa fruta)`,
    emoji: "🚫",
    fruitId: fruit.id,
    fruitName: fruit.name,
    affectedCustomers: res.affectedCustomers,
    canUndo: true,
  });

  if (affectedCount === 0) {
    return isSingleCustomer
      ? `Esse item já estava marcado como **"Em falta"** no pedido selecionado.`
      : `Pronto! ${fruit.emoji} **${fruit.name}** foi ocultada do Cardápio Online para ninguém pedir hoje. Nenhum cliente tinha pedido ela ainda.`;
  }

  const paidNotice =
    paidCustomers.length > 0
      ? `\n\n⚠️ *Atenção:* o pedido de **${paidCustomers
          .map((p) => p.customerName)
          .join(
            ", "
          )}** já estava marcado como **Pago ✓** — a mensagem abaixo já pergunta se prefere estorno no Pix, crédito ou troca por outra fruta!`
      : "";

  if (isSingleCustomer) {
    return `Pronto! Dei baixa em ${fruit.emoji} **${fruit.name}** (**"Em falta"**, R$ 0,00) **somente no pedido de ${names}** — os pedidos dos outros clientes e o Cardápio Online continuam normais.${paidNotice}\n\nAbaixo já está o botão para avisar no WhatsApp!`;
  }

  return `Feito! ${fruit.emoji} **${fruit.name}** foi marcada como **"Em falta"** (R$ 0,00, sem apagar do pedido) para **${affectedCount} ${
    affectedCount === 1 ? "cliente" : "clientes"
  }** (${names}) e já foi ocultada do Cardápio Online.${paidNotice}\n\nAbaixo já deixei o botão pronto para avisar cada cliente no WhatsApp!`;
}

export async function undoBibiAction(
  actionType: AiExecutedAction["type"],
  entityId: string
): Promise<{ ok: boolean; message: string }> {
  let removed = false;
  await storage.update((draft) => {
    if (actionType === "purchase_created") {
      const before = draft.batches.length;
      draft.batches = draft.batches.filter((b) => b.id !== entityId);
      removed = draft.batches.length < before;
    } else if (actionType === "expense_created") {
      const before = draft.expenses.length;
      draft.expenses = draft.expenses.filter((e) => e.id !== entityId);
      removed = draft.expenses.length < before;
    } else if (actionType === "waste_created") {
      const before = draft.wastes.length;
      draft.wastes = draft.wastes.filter((w) => w.id !== entityId);
      removed = draft.wastes.length < before;
    } else if (actionType === "prep_created") {
      const before = (draft.prepConversions || []).length;
      draft.prepConversions = (draft.prepConversions || []).filter(
        (p) => p.id !== entityId
      );
      removed = (draft.prepConversions || []).length < before;
    } else if (actionType === "order_created") {
      const before = draft.orders.length;
      draft.orders = draft.orders.filter((o) => o.id !== entityId);
      removed = draft.orders.length < before;
    } else if (actionType === "fruit_out_of_stock") {
      if (entityId.startsWith("oos_orders:")) {
        const [, fairId, fruitId, ordersCsv] = entityId.split(":");
        const ids = new Set((ordersCsv || "").split(",").filter(Boolean));
        for (const order of draft.orders) {
          if (order.fairId === fairId && ids.has(order.id)) {
            for (const item of order.items) {
              if (item.fruitId === fruitId && item.outOfStock) {
                item.outOfStock = false;
                removed = true;
              }
            }
          }
        }
      } else if (entityId.startsWith("oos_all:")) {
        const [, fairId, fruitId] = entityId.split(":");
        const f = draft.fruits.find((x) => x.id === fruitId);
        if (f) {
          f.availableInCatalog = true;
          removed = true;
        }
        for (const order of draft.orders) {
          if (order.fairId === fairId) {
            for (const item of order.items) {
              if (item.fruitId === fruitId && item.outOfStock) {
                item.outOfStock = false;
                removed = true;
              }
            }
          }
        }
      }
    }
    if (removed) {
      penalizeUndoneLearning(draft, entityId);
    }
  });

  return removed
    ? { ok: true, message: "Último lançamento desfeito com sucesso!" }
    : { ok: false, message: "Esse lançamento já foi removido ou não pôde ser desfeito." };
}

function buildShoppingAndFinancialSummary(
  state: DatabaseState,
  fair: FairCycle,
  mode: "shopping" | "financial" | "fruit",
  fruitQuery?: string
): { text: string; matchedFruit?: FruitItem } {
  const { fruitSummaries, financial } = computeFairAnalytics(
    state,
    fair,
    state.batches,
    state.orders,
    state.wastes,
    state.expenses
  );

  if (mode === "fruit" && fruitQuery) {
    const fruit = findBestFruitMatch(fruitQuery, state.fruits);
    if (!fruit) {
      return { text: `Não encontrei "${fruitQuery}" no catálogo atual.` };
    }
    const s = fruitSummaries.find((x) => x.fruit.id === fruit.id);
    if (!s) return { text: `Sem dados para ${fruit.name} nesta feira.` };
    const unit = SALE_UNIT_SHORT[fruit.saleUnit];
    const parts = [
      `${fruit.emoji} **${fruit.name}** (${fair.name}):`,
      `• Encomendado/ Comprometido: **${formatNumBR(s.totalCommittedQty)} ${unit}** (${s.ordersCount} pedidos)`,
      s.neededForCutOrdersQty > 0
        ? `• Extra p/ pacotes cortados: **+${formatNumBR(s.neededForCutOrdersQty)} ${unit}**`
        : "",
      `• Já comprado: **${formatNumBR(s.boughtQtyInSaleUnit)} ${unit}** (Gasto: ${formatBRL(s.totalBatchSpend)})`,
      s.missingToBuyQty > 0
        ? `• ⚠️ Falta comprar: **${formatNumBR(s.missingToBuyQty)} ${unit}**`
        : `• ✅ Compra coberta! Sobra pronta-entrega: **${formatNumBR(s.availableReadyStockQty)} ${unit}**`,
      `• Custo médio: **${formatBRL(s.avgCostInSaleUnit)}/${unit}** | Preço venda: **${formatBRL(fruit.salePrice)}/${unit}**`,
    ].filter(Boolean);
    return { text: parts.join("\n"), matchedFruit: fruit };
  }

  if (mode === "shopping") {
    const missing = fruitSummaries.filter((s) => s.missingToBuyQty > 0);
    const bought = fruitSummaries.filter((s) => s.rawBoughtQtyInSaleUnit > 0);
    if (missing.length === 0) {
      return {
        text:
          bought.length > 0
            ? `✅ Tudo comprado para cobrir os pedidos de **${fair.name}**! Você já lançou ${bought.length} frutas (${formatBRL(
                financial.totalFruitPurchaseCost
              )} gastos na Ceasa).`
            : `Ainda não há itens pendentes de compra em **${fair.name}** (nenhum pedido registrado ou tudo zerado).`,
      };
    }
    const lines = missing.map((s) => {
      const u = SALE_UNIT_SHORT[s.fruit.saleUnit];
      return `• ${s.fruit.emoji} **${s.fruit.name}**: falta **${formatNumBR(
        s.missingToBuyQty
      )} ${u}** (pedido: ${formatNumBR(s.targetBuyQty)} ${u} | comprado: ${formatNumBR(
        s.boughtQtyInSaleUnit
      )} ${u})`;
    });
    return {
      text: `📋 **O que ainda falta comprar na Ceasa (${fair.name}):**\n${lines.join(
        "\n"
      )}`,
    };
  }

  // financial
  return {
    text: [
      `💰 **Resumo Financeiro (${fair.name}):**`,
      `• Gastei nas Frutas (Ceasa): **${formatBRL(financial.totalFruitPurchaseCost)}**`,
      `• Gastos Extras (frete/embalagens): **${formatBRL(financial.totalExtraExpenses)}**`,
      `• Total Investido: **${formatBRL(financial.totalInvested)}**`,
      `• Faturamento dos Pedidos (${financial.activeOrdersCount}): **${formatBRL(financial.grossOrdersRevenue)}**`,
      `• Lucro Líquido Atual: **${formatBRL(financial.netProfit)}** (Margem: ${financial.netMarginPercent.toFixed(1)}%)`,
    ].join("\n"),
  };
}

// ============================================================================
// GEMINI 2.5 FLASH MULTIMODAL + FUNCTION CALLING ENGINE
// ============================================================================

const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "register_purchase",
        description:
          "Registra uma compra de fruta feita na Ceasa/fornecedor. Chame uma vez para cada fruta comprada (inclusive múltiplos itens de uma nota ou mensagem).",
        parameters: {
          type: "OBJECT",
          properties: {
            fruitName: {
              type: "STRING",
              description:
                "Nome da fruta comprada (ex: Morango, Banana Prata, Manga Tommy). Se o usuário omitiu porque já estava falando dela, deixe vazio.",
            },
            weightKg: {
              type: "NUMBER",
              description: "Peso total comprado em quilos (kg), se informado.",
            },
            quantityUnits: {
              type: "NUMBER",
              description:
                "Quantidade de unidades, bandejas, maços ou pacotes comprados, se informado.",
            },
            totalPrice: {
              type: "NUMBER",
              description: "Valor TOTAL pago no lote em reais (R$).",
            },
            unitPrice: {
              type: "NUMBER",
              description:
                "Use APENAS se o usuário informou preço por unidade/kg ('a 4,50 cada') em vez do valor total.",
            },
            supplier: {
              type: "STRING",
              description: "Fornecedor ou box da Ceasa, se mencionado.",
            },
          },
        },
      },
      {
        name: "update_last_purchase",
        description:
          "Corrige o valor pago, peso em kg ou quantidade da última compra recém-lançada na conversa (ex: 'na verdade paguei 28', 'pesou 4,5 kg').",
        parameters: {
          type: "OBJECT",
          properties: {
            totalPrice: { type: "NUMBER" },
            weightKg: { type: "NUMBER" },
            quantityUnits: { type: "NUMBER" },
          },
        },
      },
      {
        name: "update_fruit_price",
        description:
          "Atualiza o preço de venda de uma fruta no catálogo e nos pedidos abertos (ex: 'pode subir', 'coloca morango a 12,50').",
        parameters: {
          type: "OBJECT",
          properties: {
            fruitName: { type: "STRING" },
            newSalePrice: {
              type: "NUMBER",
              description:
                "Novo preço de venda em R$. Se o usuário apenas aceitou a sugestão ('pode aplicar'), omita para usar o último preço sugerido.",
            },
          },
        },
      },
      {
        name: "register_expense",
        description:
          "Registra despesa operacional extra da feira (gasolina, frete, sacolas, embalagens, ajudante).",
        parameters: {
          type: "OBJECT",
          properties: {
            description: { type: "STRING" },
            amount: { type: "NUMBER" },
            category: {
              type: "STRING",
              enum: ["freight", "packaging", "helper", "other"],
            },
          },
          required: ["description", "amount"],
        },
      },
      {
        name: "register_waste",
        description:
          "Registra quebra/perda de estoque (fruta estragada, amassada, consumo próprio ou doação).",
        parameters: {
          type: "OBJECT",
          properties: {
            fruitName: { type: "STRING" },
            quantity: { type: "NUMBER" },
            reason: {
              type: "STRING",
              enum: ["spoiled", "damaged", "weight_loss", "own_use", "donation"],
            },
            notes: { type: "STRING" },
          },
          required: ["quantity"],
        },
      },
      {
        name: "register_prep_cut",
        description:
          "Registra corte de fruta inteira já comprada para gerar potes/pacotes de fruta cortada (ex: 'cortei 2kg de manga tommy e rendeu 3 potes de 500g').",
        parameters: {
          type: "OBJECT",
          properties: {
            sourceFruitName: { type: "STRING" },
            sourceQtyUsed: { type: "NUMBER" },
            yieldQty: { type: "NUMBER" },
            portionDesc: { type: "STRING" },
          },
          required: ["sourceFruitName", "sourceQtyUsed", "yieldQty"],
        },
      },
      {
        name: "register_order",
        description:
          "Cria um pedido/encomenda de cliente (ex: texto colado do WhatsApp com nome do cliente e frutas pedidas).",
        parameters: {
          type: "OBJECT",
          properties: {
            customerName: { type: "STRING" },
            fulfillmentType: {
              type: "STRING",
              enum: ["delivery", "pickup"],
            },
            notes: { type: "STRING" },
            items: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  fruitName: { type: "STRING" },
                  qty: { type: "NUMBER" },
                  unit: { type: "STRING" },
                },
                required: ["fruitName", "qty"],
              },
            },
          },
          required: ["customerName", "items"],
        },
      },
      {
        name: "mark_fruit_out_of_stock",
        description:
          "Marca uma fruta como 'Em falta' (baixa por falta na Ceasa). Se o usuário mencionar um cliente específico (ex: 'não consegui comprar a banana prata do Vitor Davi', 'dá baixa no morango da Maria'), preencha customerName para dar baixa SOMENTE no pedido daquele cliente sem ocultar do cardápio geral. Se faltou geral na Ceasa ('não tinha murici hoje'), deixe customerName vazio.",
        parameters: {
          type: "OBJECT",
          properties: {
            fruitName: { type: "STRING" },
            customerName: {
              type: "STRING",
              description:
                "Nome do cliente específico caso a falta seja apenas para o pedido dele (ex: 'Vitor Davi'). Deixe vazio se faltou geral na Ceasa.",
            },
          },
        },
      },
      {
        name: "undo_last_action",
        description:
          "Desfaz/apaga o último lançamento feito pelo assistente quando o usuário pede 'desfaz', 'apaga esse último', 'cancele'.",
        parameters: {
          type: "OBJECT",
          properties: {},
        },
      },
      {
        name: "teach_vocabulary",
        description:
          "Ensina à Bibi IA um novo apelido/gíria de fruta ou preferência personalizada do casal (ex: 'aprende que pratinha é banana prata', 'lembra que...').",
        parameters: {
          type: "OBJECT",
          properties: {
            alias: {
              type: "STRING",
              description: "Apelido, gíria ou abreviação falada pelo usuário.",
            },
            targetFruitName: {
              type: "STRING",
              description: "Nome da fruta real no catálogo.",
            },
            customNote: {
              type: "STRING",
              description: "Regra ou preferência geral ensinada pelo usuário.",
            },
          },
        },
      },
      {
        name: "quote_delivery_fee",
        description:
          "Calcula cotação rápida de frete/taxa de entrega honesta para um endereço, rua, CEP ou bairro informado (ex: 'quanto fica o frete pra Rua Padre Valdevino 500 Aldeota?', 'calcula entrega pro Conjunto Ceará').",
        parameters: {
          type: "OBJECT",
          properties: {
            address: {
              type: "STRING",
              description: "Endereço completo, rua, número, CEP ou bairro do cliente.",
            },
            neighborhood: {
              type: "STRING",
              description: "Bairro, se identificado separadamente.",
            },
          },
          required: ["address"],
        },
      },
      {
        name: "query_status",
        description:
          "Consulta lista do que falta comprar na Ceasa, resumo financeiro/caixa da feira ou status de uma fruta específica.",
        parameters: {
          type: "OBJECT",
          properties: {
            queryType: {
              type: "STRING",
              enum: ["shopping", "financial", "fruit"],
            },
            fruitName: { type: "STRING" },
          },
          required: ["queryType"],
        },
      },
    ],
  },
];

async function runGeminiAssistant(
  apiKey: string,
  req: AiChatRequest,
  env: ToolExecEnv
): Promise<string> {
  const state = storage.getState();
  const fair =
    state.fairs.find((f) => f.id === env.fairId) || state.fairs[0];

  const catalogList = state.fruits
    .filter((f) => f.active !== false)
    .map(
      (f) =>
        `${f.name} (venda: ${SALE_UNIT_SHORT[f.saleUnit]}, preço: ${
          f.salePrice !== null ? `R$${f.salePrice}` : "a definir"
        })`
    )
    .join("; ");

  const systemInstruction = `Você é a Bibi IA, assistente financeira e de compras na Ceasa do negócio "Feira da Bibi" (venda de frutas sob encomenda toda terça-feira).
Feira ativa: "${fair.name}" (${fair.date}).
Frutas cadastradas no catálogo: ${catalogList}.
Contexto recente da conversa: última fruta falada="${
    env.context.lastFruitName || "nenhuma"
  }", último preço sugerido="${
    env.context.lastSuggestedPrice
      ? `R$${env.context.lastSuggestedPrice}`
      : "nenhum"
  }".

REGRAS OBRIGATÓRIAS:
1. Sempre use as ferramentas (tools) para lançar compras, corrigir valores, atualizar preços, registrar gastos extras, quebras, cortes, pedidos, ensinar apelidos ou consultar o sistema. NUNCA invente que lançou algo sem chamar a tool!
2. Se o usuário enviar foto de recibo, cupom ou anotação em papel da Ceasa, leia todos os itens legíveis e chame register_purchase (ou register_expense) para cada item encontrado.
3. Entenda expressões brasileiras naturais da Ceasa: "comprei 4 bandeja por 30 reais" (quantityUnits=4, totalPrice=30), "paguei 45 e deu 12,5 kg" (weightKg=12.5, totalPrice=45), "1 caixa de banana prata de 18kg por 65" (fruitName="Banana Prata", weightKg=18, quantityUnits=1, totalPrice=65).
4. Responda em português brasileiro, de forma curta, direta, amigável e prática para quem está com pressa no celular.${buildGeminiLearningContext(
    state.aiLearning
  )}`;

  const contents: any[] = [];
  const recentHistory = (req.history || []).slice(-6);
  for (const h of recentHistory) {
    if (!h.text?.trim()) continue;
    contents.push({
      role: h.role === "assistant" ? "model" : "user",
      parts: [{ text: h.text }],
    });
  }

  const userParts: any[] = [];
  if (req.message?.trim()) {
    userParts.push({ text: req.message.trim() });
  } else if (req.imageDataUrl) {
    userParts.push({
      text: "Analise esta foto de nota/anotação da Ceasa e faça os lançamentos das compras encontradas.",
    });
  }

  if (req.imageDataUrl) {
    const match = req.imageDataUrl.match(
      /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/
    );
    if (match) {
      userParts.push({
        inlineData: {
          mimeType: match[1],
          data: match[2],
        },
      });
    }
  }

  contents.push({ role: "user", parts: userParts });

  const modelsToTry = ["gemini-2.5-flash", "gemini-2.0-flash"];
  let lastErr = "";

  for (const modelName of modelsToTry) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;

    let loopContents = [...contents];
    for (let step = 0; step < 3; step++) {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: loopContents,
          tools: GEMINI_TOOLS,
          generationConfig: {
            temperature: 0.2,
          },
        }),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        lastErr = `Gemini HTTP ${resp.status}: ${errText.slice(0, 200)}`;
        break; // try fallback model or exit
      }

      const data: any = await resp.json();
      const candidate = data?.candidates?.[0];
      const modelParts: any[] = candidate?.content?.parts || [];
      const functionCalls = modelParts.filter((p) => p.functionCall);

      if (functionCalls.length === 0) {
        const textReply = modelParts
          .map((p) => p.text || "")
          .join("\n")
          .trim();
        return (
          textReply ||
          "Pronto! Se precisar lançar mais alguma compra é só falar."
        );
      }

      loopContents.push({
        role: "model",
        parts: modelParts,
      });

      const responseParts: any[] = [];
      for (const part of functionCalls) {
        const fc = part.functionCall;
        const name = fc.name as string;
        const args = fc.args || {};
        let toolResult = "";

        if (name === "register_purchase") {
          toolResult = await toolRegisterPurchase(env, args);
        } else if (name === "update_last_purchase") {
          toolResult = await toolUpdateLastPurchase(env, args);
        } else if (name === "update_fruit_price") {
          toolResult = await toolUpdateFruitPrice(env, args);
        } else if (name === "register_expense") {
          toolResult = await toolRegisterExpense(env, args);
        } else if (name === "register_waste") {
          toolResult = await toolRegisterWaste(env, args);
        } else if (name === "register_prep_cut") {
          toolResult = await toolRegisterPrepCut(env, args);
        } else if (name === "register_order") {
          toolResult = await toolRegisterOrder(env, args);
        } else if (name === "mark_fruit_out_of_stock") {
          toolResult = await toolMarkFruitOutOfStock(env, args);
        } else if (name === "teach_vocabulary") {
          const curState = storage.getState();
          const targetFruit = args.targetFruitName
            ? findBestFruitMatch(args.targetFruitName, curState.fruits)
            : null;
          let summary = "";
          await storage.update((draft) => {
            const res = applyExplicitTeaching(draft, {
              phrase: "",
              alias: args.alias,
              fruitId: targetFruit?.id || null,
              customNote: args.customNote,
            });
            summary = res.summary;
          });
          env.actions.push({
            id: `learn_${Date.now()}`,
            type: "learned_rule",
            title: "Novo Aprendizado Salvo",
            subtitle: args.alias
              ? `"${args.alias}" → ${targetFruit?.name || args.targetFruitName}`
              : args.customNote || "Preferência registrada",
            emoji: "🧠",
            canUndo: false,
          });
          toolResult = summary;
        } else if (name === "undo_last_action") {
          if (env.context.lastActionType && env.context.lastActionEntityId) {
            const res = await undoBibiAction(
              env.context.lastActionType,
              env.context.lastActionEntityId
            );
            toolResult = res.message;
            if (res.ok) {
              env.context.lastActionType = null;
              env.context.lastActionEntityId = null;
            }
          } else {
            toolResult = "Não há lançamento recente para desfazer.";
          }
        } else if (name === "quote_delivery_fee") {
          try {
            const qRes = await handleQuickFreightQuote({
              address: args.address || "",
              neighborhood: args.neighborhood || "",
            });
            toolResult = `🚚 **Cotação de Entrega — ${
              qRes.address || qRes.neighborhood
            }:**\n• Distância da base: **${qRes.oneWayKm
              .toFixed(2)
              .replace(".", ",")} km** (~${qRes.oneWayMin} min)\n• Gasto gasolina (ida/volta): **${formatBRL(
              qRes.fuelCostRoundTripBRL
            )}**\n• **Taxa Sugerida Honesta: ${formatBRL(
              qRes.suggestedFeeBRL
            )}**\n• Mensagem p/ cliente: _"${qRes.whatsappQuoteText}"_`;
          } catch (e: any) {
            toolResult = e?.message || "Não consegui cotar o endereço.";
          }
        } else if (name === "query_status") {
          const curState = storage.getState();
          const curFair =
            curState.fairs.find((f) => f.id === env.fairId) ||
            curState.fairs[0];
          const q = buildShoppingAndFinancialSummary(
            curState,
            curFair,
            args.queryType || "shopping",
            args.fruitName
          );
          if (q.matchedFruit) {
            env.context.lastFruitId = q.matchedFruit.id;
            env.context.lastFruitName = q.matchedFruit.name;
          }
          toolResult = q.text;
        } else {
          toolResult = "Ferramenta desconhecida.";
        }

        responseParts.push({
          functionResponse: {
            name,
            response: { result: toolResult },
          },
        });
      }

      loopContents.push({
        role: "user",
        parts: responseParts,
      });
    }
  }

  throw new Error(lastErr || "Falha ao comunicar com a API do Gemini.");
}

// ============================================================================
// NATIVE CONVERSATIONAL PORTUGUESE ENGINE (ZERO-KEY, INSTANT, DETERMINISTIC)
// ============================================================================

function parseBRNumber(raw: string): number | null {
  const clean = raw.trim().replace(",", ".");
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

interface ExtractedPurchaseNumbers {
  weightKg: number | null;
  quantityUnits: number | null;
  totalPrice: number | null;
  unitPrice: number | null;
}

function extractNumbersFromClause(clause: string): ExtractedPurchaseNumbers {
  const norm = normalizeText(clause);
  let weightKg: number | null = null;
  let quantityUnits: number | null = null;
  let totalPrice: number | null = null;
  let unitPrice: number | null = null;

  const usedSpans: Array<[number, number]> = [];
  const markSpan = (start: number, len: number) => {
    usedSpans.push([start, start + len]);
  };
  const overlaps = (start: number, len: number) => {
    const end = start + len;
    return usedSpans.some(([s, e]) => !(end <= s || start >= e));
  };

  // 1. Unit price ("a 4,50 cada", "R$ 5,00 cada", "4,50 a unidade", "3,50 o quilo")
  const unitPriceRegex =
    /(?:a\s+|por\s+)?(?:r\$\s*)?(\d+(?:[.,]\d+)?)\s*(?:reais?\s*)?(?:cada|a\s+unidade|o\s+kg|o\s+quilo|por\s+kg|por\s+bandeja)/g;
  let m: RegExpExecArray | null;
  while ((m = unitPriceRegex.exec(norm)) !== null) {
    if (!overlaps(m.index, m[0].length)) {
      unitPrice = parseBRNumber(m[1]);
      markSpan(m.index, m[0].length);
    }
  }

  // 2. Explicit total money ("por 30 reais", "paguei 45,50", "R$ 30", "30 reais", "deu 65 conto")
  const moneyPatterns = [
    /(?:paguei|custou|saiu\s+por|saiu\s+a|por|valor\s+de)\s*(?:r\$\s*)?(\d+(?:[.,]\d+)?)(?:\s*(?:reais?|conto|contos|pila))?(?!\s*(?:kg|quilo|g\b|un|bandeja|caixa|pote|pacote|maco|duzia))/g,
    /r\$\s*(\d+(?:[.,]\d+)?)/g,
    /(\d+(?:[.,]\d+)?)\s*(?:reais?|conto|contos|pila)\b/g,
  ];
  for (const pat of moneyPatterns) {
    while ((m = pat.exec(norm)) !== null) {
      if (!overlaps(m.index, m[0].length) && totalPrice === null) {
        totalPrice = parseBRNumber(m[1]);
        markSpan(m.index, m[0].length);
      }
    }
  }

  // 3. Explicit weight in kg or grams ("15kg", "12,5 quilos", "500g")
  const kgRegex = /(\d+(?:[.,]\d+)?)\s*(?:kg|kgs|quilo|quilos|kilo|kilos)\b/g;
  while ((m = kgRegex.exec(norm)) !== null) {
    if (!overlaps(m.index, m[0].length) && weightKg === null) {
      weightKg = parseBRNumber(m[1]);
      markSpan(m.index, m[0].length);
    }
  }

  const gramsRegex = /(\d+(?:[.,]\d+)?)\s*(?:g|gramas)\b/g;
  while ((m = gramsRegex.exec(norm)) !== null) {
    if (!overlaps(m.index, m[0].length) && weightKg === null) {
      const g = parseBRNumber(m[1]);
      if (g) {
        // Only treat as lote weight if >= 1000g or no other qty; 200g/500g in fruit name like "Maracujá 200g" shouldn't hijack lote weight
        if (g >= 1000) {
          weightKg = g / 1000;
          markSpan(m.index, m[0].length);
        }
      }
    }
  }

  // 4. Explicit units ("4 bandejas", "10 unidades", "3 caixas", "5 un", "2 pencas")
  const unitQtyRegex =
    /(\d+(?:[.,]\d+)?)\s*(?:bandejas?|band|unidades?|und|un|caixas?|cx|pacotes?|pct|potes?|macos?|pencas?|duzias?|dz|pecas?)\b/g;
  while ((m = unitQtyRegex.exec(norm)) !== null) {
    if (!overlaps(m.index, m[0].length) && quantityUnits === null) {
      quantityUnits = parseBRNumber(m[1]);
      markSpan(m.index, m[0].length);
    }
  }

  // 5. Bare numbers left over (e.g. "comprei 10 abacaxi por 40" -> 10 wasn't followed by "un")
  const bareRegex = /\b(\d+(?:[.,]\d+)?)\b/g;
  const leftoverNums: number[] = [];
  while ((m = bareRegex.exec(norm)) !== null) {
    if (!overlaps(m.index, m[0].length)) {
      // Ignore "1" from "prata 1a" or "200" from "200g"
      const after = norm.slice(m.index + m[0].length, m.index + m[0].length + 2);
      if (after.startsWith("a") || after.startsWith("g")) continue;
      const val = parseBRNumber(m[1]);
      if (val !== null && val > 0) leftoverNums.push(val);
    }
  }

  if (leftoverNums.length > 0) {
    if (quantityUnits === null && weightKg === null && totalPrice !== null) {
      quantityUnits = leftoverNums[0];
    } else if (
      totalPrice === null &&
      unitPrice === null &&
      (quantityUnits !== null || weightKg !== null)
    ) {
      totalPrice = leftoverNums[0];
    } else if (
      quantityUnits === null &&
      weightKg === null &&
      totalPrice === null &&
      leftoverNums.length >= 2
    ) {
      quantityUnits = leftoverNums[0];
      totalPrice = leftoverNums[1];
    }
  }

  return { weightKg, quantityUnits, totalPrice, unitPrice };
}

async function runNativeAssistant(
  req: AiChatRequest,
  env: ToolExecEnv
): Promise<string> {
  const rawMsg = (req.message || "").trim();
  const norm = normalizeText(rawMsg);
  const state = storage.getState();
  const fair =
    state.fairs.find((f) => f.id === env.fairId) || state.fairs[0];

  if (!rawMsg) {
    return "Pode falar ou digitar sua compra! Ex: *\"Comprei 4 bandejas de morango por 30 reais\"* ou *\"O que falta comprar hoje?\"*";
  }

  // 0. Conversational Teaching ("aprende que quando eu falar pratinha é banana prata", "lembra que...")
  const teachAliasMatch =
    rawMsg.match(
      /(?:aprende|aprenda|ensina|entenda|saiba)\s+(?:que\s+)?(?:quando\s+(?:eu|a\s+gente|nos)\s+(?:falar|escrever|mandar|disser)\s+)?["']?([^"':=]+?)["']?\s+(?:e|é|significa|quer\s+dizer|seja|=)\s+["']?([^"'.!\n]+)["']?/i
    ) ||
    rawMsg.match(
      /chama\s+(?:a\s+|o\s+)?["']?([^"']+?)["']?\s+de\s+["']?([^"'.!\n]+)["']?/i
    );

  if (teachAliasMatch) {
    const isChama = /^chama\s+/i.test(rawMsg.trim());
    const rawAlias = (isChama ? teachAliasMatch[2] : teachAliasMatch[1]).trim();
    const rawTarget = (isChama ? teachAliasMatch[1] : teachAliasMatch[2]).trim();
    const targetFruit = findBestFruitMatch(rawTarget, state.fruits);

    if (targetFruit && rawAlias.length >= 2) {
      let summary = "";
      await storage.update((draft) => {
        const out = applyExplicitTeaching(draft, {
          phrase: "",
          alias: rawAlias,
          fruitId: targetFruit.id,
        });
        summary = out.summary;
      });
      env.actions.push({
        id: `learn_${Date.now()}`,
        type: "learned_rule",
        title: `Novo Apelido Aprendido`,
        subtitle: `"${rawAlias}" → ${targetFruit.emoji} ${targetFruit.name}`,
        emoji: "🧠",
        canUndo: false,
      });
      return `${summary}\nPode testar falando por exemplo: *"Comprei 5 ${SALE_UNIT_SHORT[targetFruit.saleUnit]} de ${rawAlias} por 25 reais"*.`;
    }
  }

  const teachNoteMatch = rawMsg.match(
    /^(?:bibi[, ]+)?(?:aprende|aprenda|lembra|lembre(?:-se)?)\s*(?:que|:)\s*(.+)$/i
  );
  if (teachNoteMatch) {
    const noteText = teachNoteMatch[1].trim();
    let summary = "";
    await storage.update((draft) => {
      const out = applyExplicitTeaching(draft, {
        phrase: "",
        customNote: noteText,
      });
      summary = out.summary;
    });
    env.actions.push({
      id: `note_${Date.now()}`,
      type: "learned_rule",
      title: "Preferência Memorizada",
      subtitle: noteText,
      emoji: "🧠",
      canUndo: false,
    });
    return summary;
  }

  // Run Online Naive Bayes ML Classifier on incoming message
  const mlPred = predictIntentML(rawMsg, state.aiLearning);
  env.mlConfidence = mlPred.confidence;
  env.mlPredictedIntent = mlPred.intent;
  if (resolveLearnedFruitAlias(rawMsg, state.fruits, state.aiLearning)) {
    env.usedMl = true;
  }

  // 1. Undo intent ("desfaz", "apaga esse ultimo", "cancela ultimo")
  if (
    /\b(desfaz|desfazer|apaga\s+esse|apaga\s+o\s+ultimo|apagar\s+ultimo|cancela\s+esse|remove\s+esse)\b/.test(
      norm
    )
  ) {
    if (env.context.lastActionType && env.context.lastActionEntityId) {
      const res = await undoBibiAction(
        env.context.lastActionType,
        env.context.lastActionEntityId
      );
      if (res.ok) {
        env.context.lastActionType = null;
        env.context.lastActionEntityId = null;
      }
      return res.message;
    }
    return "Não encontrei nenhum lançamento recente nesta conversa para desfazer.";
  }

  // 2. Apply suggested price or explicit price update ("pode subir", "pode aplicar", "atualiza o preco", "coloca morango a 12,50")
  if (
    /^(pode\s+(subir|aplicar|atualizar|mudar|colocar)|sim\s+pode|aplica(\s+ai)?|atualiza\s+o\s+preco)\b/.test(
      norm
    )
  ) {
    return await toolUpdateFruitPrice(env, {});
  }
  const priceChangeMatch = norm.match(
    /(?:muda|altera|atualiza|coloca|bota|sobe)\s+(?:o\s+preco\s+(?:de|da|do)\s+|a\s+|o\s+)?([a-z\s]+?)\s+(?:para|pra|a)\s+(?:r\$\s*)?(\d+(?:[.,]\d+)?)/
  );
  if (
    priceChangeMatch &&
    (norm.includes("preco") || norm.includes("vender") || norm.includes("venda"))
  ) {
    const pVal = parseBRNumber(priceChangeMatch[2]);
    return await toolUpdateFruitPrice(env, {
      fruitName: priceChangeMatch[1],
      newSalePrice: pVal,
    });
  }

  // 3. Correction of last purchase ("na verdade foi 28", "errei paguei 28", "pesou 4,5 kg", "deu 5 kg")
  const isCorrection =
    /\b(na\s+verdade|corrige|corrigir|errei|ops|ajuste|ajusta)\b/.test(norm) ||
    (/^(foi|foram|paguei|deu|pesou|tem)\s+/.test(norm) &&
      !findBestFruitMatch(rawMsg, state.fruits) &&
      Boolean(env.context.lastBatchId));

  if (isCorrection && env.context.lastBatchId) {
    // Make sure it's not a new purchase with a new fruit or both qty+price when no correction keyword
    const hasCorrectionWord = /\b(na\s+verdade|corrige|corrigir|errei|ops)\b/.test(
      norm
    );
    const nums = extractNumbersFromClause(rawMsg);
    const countFields = [nums.totalPrice, nums.weightKg, nums.quantityUnits].filter(
      (x) => x !== null
    ).length;

    if (hasCorrectionWord || countFields === 1) {
      // Single bare number after "na verdade foi 28" -> treat as totalPrice if lastBatch existed
      let { totalPrice, weightKg, quantityUnits } = nums;
      if (!totalPrice && !weightKg && !quantityUnits) {
        const single = norm.match(/(\d+(?:[.,]\d+)?)/);
        if (single) totalPrice = parseBRNumber(single[1]);
      }
      if (totalPrice || weightKg || quantityUnits) {
        return await toolUpdateLastPurchase(env, {
          totalPrice,
          weightKg,
          quantityUnits,
        });
      }
    }
  }

  // 4. Shopping list / Financial status / Freight Quote queries
  const freightQuoteMatch = rawMsg.match(
    /(?:quanto\s+(?:fica|da|dá|custa|e|é)\s+(?:o\s+frete|a\s+entrega|a\s+taxa(?:\s+de\s+entrega)?)|(?:calcula|calcular|cotar|cota|simula)\s+(?:o\s+frete|a\s+entrega|a\s+taxa(?:\s+de\s+entrega)?))\s*(?:para|pra|pro|na|no|em|:)?\s+(.+)$/i
  );
  if (freightQuoteMatch && freightQuoteMatch[1].trim().length >= 3) {
    try {
      const targetAddr = freightQuoteMatch[1].replace(/[?!.]+$/, "").trim();
      const qRes = await handleQuickFreightQuote({ address: targetAddr });
      return [
        `🚚 **Cotação de Entrega (${targetAddr}):**`,
        `• Localizado: ${qRes.resolvedDisplayName}`,
        `• Distância da base: **${qRes.oneWayKm.toFixed(2).replace(".", ",")} km** (~${qRes.oneWayMin} min de carro)`,
        `• Combustível real: **${formatBRL(qRes.fuelCostOneWayBRL)}** (só ida) | **${formatBRL(qRes.fuelCostRoundTripBRL)}** (ida + volta)`,
        `• ✅ **Taxa Sugerida Honesta: ${formatBRL(qRes.suggestedFeeBRL)}**`,
        `\n📲 *Mensagem pronta:* "${qRes.whatsappQuoteText}"`,
      ].join("\n");
    } catch (e: any) {
      return `⚠️ ${e?.message || "Não consegui calcular o frete para esse endereço."}`;
    }
  }
  if (
    /\b(o\s+que\s+falta|falta\s+comprar|lista\s+da\s+ceasa|lista\s+de\s+compras|preciso\s+comprar|pendente\s+comprar)\b/.test(
      norm
    )
  ) {
    return buildShoppingAndFinancialSummary(state, fair, "shopping").text;
  }

  if (
    /\b(como\s+(ta|esta)\s+o\s+caixa|resumo\s+do\s+caixa|quanto\s+(ja\s+)?gastei|quanto\s+lucramos|lucro\s+de\s+hoje|saldo\s+da\s+feira)\b/.test(
      norm
    )
  ) {
    return buildShoppingAndFinancialSummary(state, fair, "financial").text;
  }

  if (
    /\b(quanto\s+pediram|quantos\s+pedidos|como\s+(ta|esta)\s+(a|o)|estoque\s+de|encomendas?\s+de)\b/.test(
      norm
    )
  ) {
    const q = buildShoppingAndFinancialSummary(state, fair, "fruit", rawMsg);
    if (q.matchedFruit) {
      env.context.lastFruitId = q.matchedFruit.id;
      env.context.lastFruitName = q.matchedFruit.name;
      return q.text;
    }
  }

  // 4b. Out of stock at Ceasa — general OR for a specific customer ("não consegui comprar a banana prata do Vitor Davi", "dá baixa na banana do davi", "faltou murici")
  if (
    /\b(nao\s+tinha|nao\s+achei|nao\s+encontrei|nao\s+consegui\s+(?:comprar|pegar|achar|encontrar|trazer)|nao\s+deu\s+(?:pra|para)\s+(?:comprar|pegar|achar|encontrar|trazer)|nao\s+comprei|ficou\s+faltando|faltou|em\s+falta|acabou\s+o|acabou\s+a|da\s+baixa|dar\s+baixa|baixa\s+na|baixa\s+no|tira\s+(?:a|o)|retira\s+(?:a|o)|sem\s+[a-z]+(?:\s+hoje|\s+na\s+ceasa|\s+pro|\s+pra|\s+do|\s+da)?)\b/.test(
      norm
    ) &&
    !norm.includes("o que falta") &&
    !norm.includes("falta comprar")
  ) {
    const matched = findBestFruitMatch(rawMsg, state.fruits);
    if (matched || env.context.lastFruitId) {
      return await toolMarkFruitOutOfStock(env, {
        fruitName: matched ? matched.name : undefined,
      });
    }
  }

  // 5. Prep / Cut conversion ("cortei 2kg de manga tommy e rendeu 3 potes")
  if (/\b(cortei|cortamos|picamos|piquei)\b/.test(norm) && /\b(rendeu|deu|viraram|fiz|fizemos)\b/.test(norm)) {
    const parts = norm.split(/\b(?:rendeu|deu|viraram|fiz|fizemos)\b/);
    const leftNums = extractNumbersFromClause(parts[0]);
    const rightNums = extractNumbersFromClause(parts[1] || "");
    const srcQty = leftNums.weightKg ?? leftNums.quantityUnits;
    const yieldQty =
      rightNums.quantityUnits ??
      parseBRNumber((parts[1] || "").match(/(\d+(?:[.,]\d+)?)/)?.[1] || "");
    const portionMatch = rawMsg.match(/(\d+\s*g\b)/i);

    if (srcQty && yieldQty) {
      return await toolRegisterPrepCut(env, {
        sourceFruitName: parts[0],
        sourceQtyUsed: srcQty,
        yieldQty,
        portionDesc: portionMatch ? portionMatch[1] : "",
      });
    }
  }

  // 6. Waste / Loss ("estragou 2kg de mamao", "perdemos 1 bandeja de morango")
  if (/\b(estragou|estragaram|apodreceu|amassou|perdi|perdemos|quebra\s+de|descartei)\b/.test(norm)) {
    const nums = extractNumbersFromClause(rawMsg);
    const qty = nums.weightKg ?? nums.quantityUnits ?? nums.totalPrice;
    if (qty) {
      const reason: WasteRecord["reason"] = norm.includes("amass")
        ? "damaged"
        : "spoiled";
      return await toolRegisterWaste(env, {
        fruitName: rawMsg,
        quantity: qty,
        reason,
      });
    }
  }

  // 7. Extra Expense ("gastei 35 de gasolina", "paguei 20 de sacola", "50 reais pro ajudante")
  if (
    /\b(gasolina|combustivel|frete|uber|estacionamento|sacolas?|embalagens?|etiquetas?|ajudante|entregador|motoboy|gelo)\b/.test(
      norm
    )
  ) {
    const nums = extractNumbersFromClause(rawMsg);
    const amount =
      nums.totalPrice ??
      parseBRNumber(norm.match(/(\d+(?:[.,]\d+)?)/)?.[1] || "");
    if (amount && amount > 0) {
      const cleanDesc = rawMsg
        .replace(/^(gastei|paguei|lance|anota)\s+/i, "")
        .trim();
      return await toolRegisterExpense(env, {
        description: cleanDesc,
        amount,
      });
    }
  }

  // 8. Quick Order ("pedido da Maria: 2kg de banana prata, 1 melancia")
  const orderHeaderMatch = rawMsg.match(
    /^pedido\s+(?:da|do|de|para|pro|pra)\s+([^:,\-\n]+)[:,\-\n]\s*([\s\S]+)$/i
  );
  if (orderHeaderMatch) {
    const customerName = orderHeaderMatch[1].trim();
    const itemsBlob = orderHeaderMatch[2];
    const segments = itemsBlob
      .split(/[,;\n]+|\s+e\s+(?=\d)/i)
      .map((s) => s.trim())
      .filter(Boolean);

    const parsedItems: Array<{ fruitName: string; qty: number; unit?: string }> =
      [];
    for (const seg of segments) {
      const m = seg.match(
        /(\d+(?:[.,]\d+)?)\s*(kg|quilos?|un|unidades?|bandejas?|band|potes?|pacotes?|cortadas?)?\s*(?:de\s+)?(.+)/i
      );
      if (m) {
        const qty = parseBRNumber(m[1]) || 1;
        parsedItems.push({
          qty,
          unit: m[2] || undefined,
          fruitName: m[3].trim(),
        });
      }
    }
    if (parsedItems.length > 0) {
      return await toolRegisterOrder(env, {
        customerName,
        items: parsedItems,
      });
    }
  }

  // 8b. Machine Learning Classifier Routing for user-taught / colloquial expressions!
  const hasExplicitBuyVerb =
    /\b(comprei|peguei|arrematei)\b/.test(norm) &&
    !/\bnao\s+(?:consegui\s+)?(?:comprei|comprar|peguei|pegar)\b/.test(norm);
  if (
    !hasExplicitBuyVerb &&
    (mlPred.confidence >= 0.52 || Boolean(mlPred.matchedPersonalExample))
  ) {
    if (mlPred.intent === "out_of_stock") {
      const matched = findBestFruitMatch(rawMsg, state.fruits);
      if (matched || env.context.lastFruitId) {
        env.usedMl = true;
        return await toolMarkFruitOutOfStock(env, {
          fruitName: matched ? matched.name : undefined,
        });
      }
    } else if (mlPred.intent === "waste") {
      const nums = extractNumbersFromClause(rawMsg);
      const qty = nums.weightKg ?? nums.quantityUnits ?? nums.totalPrice;
      const matched = findBestFruitMatch(rawMsg, state.fruits);
      if (qty && (matched || env.context.lastFruitId)) {
        env.usedMl = true;
        return await toolRegisterWaste(env, {
          fruitName: matched ? matched.name : undefined,
          quantity: qty,
        });
      }
    } else if (mlPred.intent === "expense") {
      const matchedFruit = findBestFruitMatch(rawMsg, state.fruits);
      if (!matchedFruit || mlPred.matchedPersonalExample?.expenseCategory) {
        const nums = extractNumbersFromClause(rawMsg);
        const amount =
          nums.totalPrice ??
          parseBRNumber(norm.match(/(\d+(?:[.,]\d+)?)/)?.[1] || "");
        if (amount && amount > 0) {
          env.usedMl = true;
          return await toolRegisterExpense(env, {
            description: rawMsg.trim(),
            amount,
            category: mlPred.matchedPersonalExample?.expenseCategory || undefined,
          });
        }
      }
    } else if (mlPred.intent === "query_shopping" && mlPred.confidence >= 0.65) {
      env.usedMl = true;
      return buildShoppingAndFinancialSummary(state, fair, "shopping").text;
    } else if (mlPred.intent === "query_financial" && mlPred.confidence >= 0.65) {
      env.usedMl = true;
      return buildShoppingAndFinancialSummary(state, fair, "financial").text;
    } else if (mlPred.intent === "undo" && mlPred.confidence >= 0.7) {
      if (env.context.lastActionType && env.context.lastActionEntityId) {
        env.usedMl = true;
        const res = await undoBibiAction(
          env.context.lastActionType,
          env.context.lastActionEntityId
        );
        if (res.ok) {
          env.context.lastActionType = null;
          env.context.lastActionEntityId = null;
        }
        return res.message;
      }
    }
  }

  // 9. Multi-clause or single-clause Purchase Entries!
  // Split on ";", "\n", or " e " when followed by a number or purchase verb
  const clauses = rawMsg
    .split(/[;\n]+|\s+e\s+(?=(?:comprei|peguei|paguei|\d+\s*(?:kg|band|un|cx|caix|saco|maco|penca)))/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const replies: string[] = [];
  for (const clause of clauses) {
    const fruit = findBestFruitMatch(clause, state.fruits);
    const nums = extractNumbersFromClause(clause);
    const hasQtyOrPrice =
      nums.weightKg !== null ||
      nums.quantityUnits !== null ||
      nums.totalPrice !== null ||
      nums.unitPrice !== null;

    if (fruit && !hasQtyOrPrice) {
      // User just mentioned a fruit ("tô olhando o morango" / "manga tommy") -> set context & show status!
      env.context.lastFruitId = fruit.id;
      env.context.lastFruitName = fruit.name;
      const q = buildShoppingAndFinancialSummary(state, fair, "fruit", fruit.name);
      replies.push(
        `${q.text}\n\n💡 *Pode falar quanto pagou e a quantidade (ex: "paguei 30 em 4 bandejas") que já lanço direto nela!*`
      );
      continue;
    }

    if (hasQtyOrPrice && (fruit || env.context.lastFruitId)) {
      const res = await toolRegisterPurchase(env, {
        fruitName: fruit ? fruit.name : undefined,
        weightKg: nums.weightKg,
        quantityUnits: nums.quantityUnits,
        totalPrice: nums.totalPrice,
        unitPrice: nums.unitPrice,
      });
      replies.push(res);
    }
  }

  if (replies.length > 0) {
    return replies.join("\n\n");
  }

  return [
    "Não consegui entender todos os dados do lançamento. Você pode falar comigo assim:",
    "• **Compra por unidade/bandeja:** *\"Comprei 4 bandejas de morango por 30 reais\"*",
    "• **Compra por quilo:** *\"Paguei 52,50 e deu 15 kg de banana prata\"*",
    "• **Gasto extra:** *\"Gastei 35 de gasolina\"*",
    "• **Corte:** *\"Cortei 2kg de manga tommy e rendeu 3 potes\"*",
    "• **Consulta rápida:** *\"O que falta comprar hoje?\"* ou *\"Como tá o caixa?\"*",
  ].join("\n");
}

// ============================================================================
// MAIN ENTRYPOINT
// ============================================================================

export async function handleBibiAssistantChat(
  req: AiChatRequest
): Promise<AiChatResponse> {
  const state = storage.getState();
  const activeFair =
    state.fairs.find((f) => f.id === (req.fairId || state.activeFairId)) ||
    state.fairs[0];

  const env: ToolExecEnv = {
    fairId: activeFair.id,
    actions: [],
    context: { ...(req.context || {}) },
    rawUserMessage: req.message,
    usedMl: false,
    mlConfidence: null,
    mlPredictedIntent: null,
  };

  const { key: geminiKey } = getActiveGeminiKey(state);
  let reply = "";
  let engine: "gemini" | "native" | "ml_hybrid" = "native";

  if (req.imageDataUrl && !geminiKey) {
    reply =
      "📸 Para ler **fotos de notas e anotações em papel (OCR com Visão)**, ative sua chave gratuita do **Google Gemini** clicando no botão **\"Configurar Gemini (Grátis)\"** no topo desta aba! Enquanto isso, você já pode digitar ou usar o **microfone de voz** normalmente.";
  } else if (geminiKey) {
    try {
      reply = await runGeminiAssistant(geminiKey, req, env);
      engine = "gemini";
    } catch (err: any) {
      console.warn("[Bibi IA] Gemini fallback to native:", err?.message);
      if (req.imageDataUrl) {
        reply = `Não foi possível ler a imagem com a chave Gemini configurada (${
          err?.message || "erro de conexão"
        }). Verifique a chave nas configurações da Bibi IA ou dite os itens pelo microfone.`;
      } else {
        reply = await runNativeAssistant(req, env);
        engine = "native";
      }
    }
  } else {
    reply = await runNativeAssistant(req, env);
    engine = env.usedMl ? "ml_hybrid" : "native";
  }

  // Dynamic smart suggestions based on current context
  const suggestions: string[] = [];
  if (
    env.context.lastSuggestedPrice &&
    env.actions.some(
      (a) =>
        a.type === "purchase_created" &&
        (!a.currentSalePrice ||
          a.currentSalePrice < (a.suggestedSalePrice || 0) * 0.95)
    )
  ) {
    suggestions.push(
      `Pode aplicar ${formatBRL(env.context.lastSuggestedPrice)}`
    );
  }
  if (env.actions.length > 0) {
    suggestions.push("Desfaz esse último");
  }
  suggestions.push("O que falta comprar hoje?");
  suggestions.push("Como tá o caixa de hoje?");

  return {
    reply,
    engine: engine === "native" && env.usedMl ? "ml_hybrid" : engine,
    mlConfidence: env.mlConfidence,
    mlPredictedIntent: env.mlPredictedIntent,
    actions: env.actions,
    context: env.context,
    suggestions: suggestions.slice(0, 4),
  };
}
