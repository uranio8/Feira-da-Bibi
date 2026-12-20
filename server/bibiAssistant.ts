import crypto from "crypto";
import { storage } from "./storage.js";
import {
  computeCatalogDeliveryFee,
  computeOrderTotals,
  DatabaseState,
  DeliveryShift,
  ExtraExpense,
  FairCycle,
  FruitItem,
  GeminiModelTier,
  getEffectiveItemQty,
  isPendingScaleWeight,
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
  AiBatchPreviewItem,
  AiChatRequest,
  AiChatResponse,
  AiConversationContext,
  AiDisambiguationOption,
  AiExecutedAction,
} from "../shared/aiTypes.js";
import {
  applyExplicitTeaching,
  buildGeminiLearningContext,
  checkHistoricalCostAnomaly,
  penalizeUndoneLearning,
  predictIntentML,
  recordLearnedInteraction,
  resolveLearnedBoxConversion,
  resolveLearnedFruitAlias,
  tokenSimilarityPT,
  upsertLearnedBoxConversion,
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
  "cacho",
  "cachos",
  "fardo",
  "fardos",
  "hoje",
  "agora",
  "ai",
  "aqui",
  "la",
  "ah",
  "oi",
  "bibi",
  "pesou",
  "balanca",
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

export interface RankedFruitCandidate {
  fruit: FruitItem;
  score: number;
  matchedTokens: number;
  totalFruitTokens: number;
}

export function findFruitCandidates(
  query: string,
  fruits: FruitItem[],
  preferCut = false
): RankedFruitCandidate[] {
  const qNorm = normalizeText(query);
  if (!qNorm) return [];

  const activeFruits = fruits.filter((f) => f.active !== false);
  const pool = activeFruits.length > 0 ? activeFruits : fruits;

  const byId = pool.find((f) => f.id === query);
  if (byId) {
    return [{ fruit: byId, score: 200, matchedTokens: 2, totalFruitTokens: 2 }];
  }

  const byLearnedAlias = resolveLearnedFruitAlias(
    query,
    pool,
    storage.getState().aiLearning
  );
  if (byLearnedAlias) {
    return [
      {
        fruit: byLearnedAlias,
        score: 180,
        matchedTokens: 2,
        totalFruitTokens: 2,
      },
    ];
  }

  const qTokens = tokenizeClean(query);
  if (qTokens.length === 0) return [];

  const ranked: RankedFruitCandidate[] = [];

  for (const fruit of pool) {
    const fNorm = normalizeText(fruit.name);
    const fTokens = tokenizeClean(fruit.name);
    if (fTokens.length === 0) continue;

    let score = 0;
    if (fNorm === qNorm) score += 100;
    if (qNorm.includes(fNorm) && fNorm.length >= 4) score += 55;

    let matchedTokens = 0;
    for (const qt of qTokens) {
      let bestSim = 0;
      for (const ft of fTokens) {
        const sim = tokenSimilarityPT(qt, ft);
        if (sim > bestSim) bestSim = sim;
      }
      if (bestSim >= 0.99) {
        matchedTokens += 1;
        score += qt.length >= 4 ? 25 : 15;
      } else if (bestSim >= 0.94) {
        // Phonetic match ("tome" -> "tommy", "paloma" -> "paluma", "murissi" -> "murici")
        matchedTokens += 1;
        score += 23;
      } else if (bestSim >= 0.84) {
        // 1-typo fuzzy or prefix ("morago" -> "morango", "abacxi" -> "abacaxi")
        matchedTokens += 1;
        score += 18;
      } else if (bestSim >= 0.75) {
        matchedTokens += 1;
        score += 14;
      }
    }

    if (matchedTokens === 0) continue;

    const coverage = matchedTokens / fTokens.length;
    score += coverage * 20;

    if (preferCut && fruit.saleUnit === "cortada") {
      score += 18;
    } else if (
      !preferCut &&
      fruit.saleUnit === "cortada" &&
      !qNorm.includes("cortad")
    ) {
      score -= 15;
    }

    if (score >= 16) {
      ranked.push({
        fruit,
        score,
        matchedTokens,
        totalFruitTokens: fTokens.length,
      });
    }
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

export function findBestFruitMatch(
  query: string,
  fruits: FruitItem[],
  preferCut = false
): FruitItem | null {
  const candidates = findFruitCandidates(query, fruits, preferCut);
  return candidates.length > 0 ? candidates[0].fruit : null;
}

/**
 * Checks if a purchase/action query refers to an ambiguous generic fruit family
 * (e.g. "banana" when both "Banana (prata 1ª)" and "Banana (maçã)" exist, or "manga" when Tommy & Kate exist).
 */
function detectFruitDisambiguation(
  rawClause: string,
  fruits: FruitItem[],
  preferCut = false
): FruitItem[] | null {
  const candidates = findFruitCandidates(rawClause, fruits, preferCut).filter(
    (c) => preferCut || c.fruit.saleUnit !== "cortada"
  );
  if (candidates.length < 2) return null;

  const top = candidates[0];
  const second = candidates[1];

  // If the top match already matched ALL tokens of the fruit name (e.g. "Manga Tommy"), it's specific!
  if (top.matchedTokens >= top.totalFruitTokens) return null;
  if (top.score >= 100) return null;

  // If top and second are within 5.5 points of each other, user only gave the generic family word!
  if (top.score - second.score <= 5.5) {
    const closeOnes = candidates
      .filter((c) => top.score - c.score <= 6)
      .slice(0, 4)
      .map((c) => c.fruit);
    if (closeOnes.length >= 2) return closeOnes;
  }
  return null;
}

function buildDisambiguatedClause(
  originalClause: string,
  candidates: FruitItem[],
  chosen: FruitItem
): string {
  // Find the shared generic word (e.g. "banana", "manga", "goiaba", "mamao")
  const firstTokens = tokenizeClean(candidates[0].name);
  const genericWord = firstTokens[0] || "";
  if (genericWord) {
    const regex = new RegExp(`\\b${genericWord}s?\\b`, "i");
    if (regex.test(normalizeText(originalClause))) {
      // Replace the generic token in originalClause (preserving numbers/prices around it)
      const rawRegex = new RegExp(
        `\\b${genericWord.slice(0, 3)}[a-zà-ú]*\\b`,
        "i"
      );
      if (rawRegex.test(originalClause)) {
        return originalClause.replace(rawRegex, chosen.name);
      }
    }
  }
  return `${originalClause.trim()} (${chosen.name})`;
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

function buildOrderWhatsappBillText(
  order: Order,
  state: DatabaseState
): string {
  const totals = computeOrderTotals(order);
  const firstName = order.customerName.trim().split(/\s+/)[0] || "cliente";
  const lines: string[] = [
    `Olá *${firstName}*! Tudo bem? 😊`,
    `Seu pedido da *${state.settings.storeName}* já foi pesado e separado com todo carinho! 🍓🍃`,
    "",
    "*Resumo do seu pedido:*",
  ];

  for (const item of order.items) {
    if (item.outOfStock) {
      lines.push(`• ~${item.emoji} ${item.fruitName}~ — *Em falta hoje (R$ 0,00)*`);
      continue;
    }
    const qty = getEffectiveItemQty(item);
    const reqUnit = item.orderUnit || item.unit;
    const pendingScale = isPendingScaleWeight(item);
    const qtyDesc =
      reqUnit !== item.unit && item.unit === "kg" && !pendingScale
        ? `${formatNumBR(item.orderedQty)} ${SALE_UNIT_SHORT[reqUnit]} → *${formatNumBR(
            qty,
            3
          )} kg*`
        : `*${formatNumBR(qty, 3)} ${SALE_UNIT_SHORT[item.unit]}*`;
    const priceStr =
      item.unitPrice !== null ? formatBRL(qty * item.unitPrice) : "a definir";
    lines.push(`• ${item.emoji} ${item.fruitName} (${qtyDesc}): *${priceStr}*`);
  }

  lines.push("");
  if (order.fulfillmentType === "delivery") {
    lines.push(
      `🚚 Taxa de entrega: *${
        totals.deliveryFee > 0 ? formatBRL(totals.deliveryFee) : "Grátis 🎉"
      }*`
    );
  }
  if (totals.discount > 0) {
    lines.push(`🎁 Desconto: -${formatBRL(totals.discount)}`);
  }
  lines.push(`💰 *Total a pagar: ${formatBRL(totals.total)}*`);

  if (state.settings.pixKey) {
    lines.push("");
    lines.push(`🔑 *Chave Pix:* ${state.settings.pixKey}`);
    if (state.settings.pixReceiver) {
      lines.push(`👤 *Favorecido:* ${state.settings.pixReceiver}`);
    }
  }
  lines.push("");
  lines.push("Assim que fizer o Pix, pode me enviar o comprovante por aqui. Muito obrigado! 🙏");
  return lines.join("\n");
}

// ============================================================================
// DETERMINISTIC TOOL EXECUTORS
// ============================================================================

interface ToolExecEnv {
  fairId: string;
  actions: AiExecutedAction[];
  disambiguationOptions: AiDisambiguationOption[];
  context: AiConversationContext;
  rawUserMessage?: string;
  usedMl?: boolean;
  mlConfidence?: number | null;
  mlPredictedIntent?: LearnedIntent | null;
  activeModel?: string | null;
}

// Undo snapshots for in-place order edits (weighing / payment status)
const orderUndoSnapshots = new Map<
  string,
  {
    orderId: string;
    prevStatus: Order["status"];
    prevPaymentStatus: Order["paymentStatus"];
    prevPaymentMethod: Order["paymentMethod"];
    prevItems: Array<{
      id: string;
      actualQty: number | null;
      separated: boolean;
    }>;
  }
>();

async function toolRegisterPurchase(
  env: ToolExecEnv,
  args: {
    fruitName?: string;
    quantityUnits?: number | null;
    weightKg?: number | null;
    containerCount?: number | null;
    containerName?: string | null;
    totalPrice?: number | null;
    unitPrice?: number | null;
    supplier?: string;
  }
): Promise<string> {
  const stateBefore = storage.getState();
  let targetFruit: FruitItem | null = null;

  if (args.fruitName && args.fruitName.trim()) {
    // Check variety ambiguity first when called from free text
    const ambig = detectFruitDisambiguation(args.fruitName, stateBefore.fruits);
    if (ambig && ambig.length >= 2) {
      const baseClause = env.rawUserMessage || `Comprei ${args.fruitName}`;
      for (const cand of ambig) {
        env.disambiguationOptions.push({
          emoji: cand.emoji,
          label: cand.name,
          commandText: buildDisambiguatedClause(baseClause, ambig, cand),
        });
      }
      return `🤔 Encontrei **${ambig.length} variedades** parecidas no catálogo (${ambig
        .map((f) => `${f.emoji} **${f.name}**`)
        .join(" ou ")}). Toque abaixo em qual delas você comprou para eu lançar sem erro:`;
    }
    targetFruit = findBestFruitMatch(args.fruitName, stateBefore.fruits);
  }

  if (!targetFruit && env.context.lastFruitId) {
    targetFruit =
      stateBefore.fruits.find((f) => f.id === env.context.lastFruitId) || null;
  }

  if (!targetFruit && args.fruitName && args.fruitName.trim().length >= 3) {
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

  let weightKg =
    args.weightKg && args.weightKg > 0 ? Number(args.weightKg) : null;
  let quantityUnits =
    args.quantityUnits && args.quantityUnits > 0
      ? Number(args.quantityUnits)
      : null;

  let appliedBoxNote = "";
  const containerCount =
    args.containerCount && args.containerCount > 0
      ? Number(args.containerCount)
      : null;
  const containerName = (args.containerName || "").trim();

  // Apply learned box/crate conversion if user only mentioned containers (e.g. "2 caixas de morango por 56")
  if (containerCount && containerName) {
    const learnedBox = resolveLearnedBoxConversion(
      targetFruit.id,
      containerName,
      stateBefore.aiLearning
    );
    if (learnedBox) {
      if (learnedBox.targetUnit === "kg" && !weightKg) {
        weightKg = Number((containerCount * learnedBox.qtyPerContainer).toFixed(3));
        appliedBoxNote = ` *(📦 Conversão automática: ${formatNumBR(
          containerCount
        )} ${learnedBox.container}${containerCount > 1 ? "s" : ""} × ${formatNumBR(
          learnedBox.qtyPerContainer
        )} kg = ${formatNumBR(weightKg)} kg)*`;
      } else if (
        learnedBox.targetUnit === "unit" &&
        (!quantityUnits || quantityUnits === containerCount)
      ) {
        quantityUnits = Number(
          (containerCount * learnedBox.qtyPerContainer).toFixed(2)
        );
        appliedBoxNote = ` *(📦 Conversão automática: ${formatNumBR(
          containerCount
        )} ${learnedBox.container}${containerCount > 1 ? "s" : ""} × ${formatNumBR(
          learnedBox.qtyPerContainer
        )} = ${formatNumBR(quantityUnits)} ${SALE_UNIT_SHORT[targetFruit.saleUnit]})*`;
      }
    }
  }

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

    // Auto-learn box conversion when BOTH container and explicit weight/inner units were provided!
    if (containerCount && containerName && !appliedBoxNote) {
      if (weightKg && weightKg > 0) {
        upsertLearnedBoxConversion(draft, {
          fruitId: fruit.id,
          container: containerName,
          qtyPerContainer: weightKg / containerCount,
          targetUnit: "kg",
          source: "auto",
        });
      } else if (
        quantityUnits &&
        quantityUnits > containerCount &&
        quantityUnits % containerCount === 0
      ) {
        upsertLearnedBoxConversion(draft, {
          fruitId: fruit.id,
          container: containerName,
          qtyPerContainer: quantityUnits / containerCount,
          targetUnit: "unit",
          source: "auto",
        });
      }
    }

    effectiveUnitCost =
      fruit.saleUnit === "kg" ? costPerKg : costPerUnit ?? costPerKg;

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

  // Check if user might have stated unit price instead of total price (e.g. "6 bandejas de morango por 7,50" -> R$ 1,25/bandeja!)
  const qtyForEachCheck = weightKg ?? quantityUnits ?? 1;
  if (
    !args.unitPrice &&
    qtyForEachCheck >= 3 &&
    effectiveUnitCost !== null &&
    targetFruit.salePrice &&
    effectiveUnitCost < targetFruit.salePrice * 0.25 &&
    totalPrice >= 1.5 &&
    totalPrice <= targetFruit.salePrice * 1.15
  ) {
    const eachTotal = roundCurrency(totalPrice * qtyForEachCheck);
    env.disambiguationOptions.push({
      emoji: "💡",
      label: `Foi ${formatBRL(totalPrice)} CADA? (Corrigir total p/ ${formatBRL(eachTotal)})`,
      commandText: `Na verdade paguei ${String(eachTotal).replace(".", ",")} reais`,
    });
  }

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
  }).${appliedBoxNote}${priceAdvice}${anomalyAdvice ? `\n\n${anomalyAdvice}` : ""}`;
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
    customerPhone?: string;
    address?: string;
    neighborhood?: string;
    deliveryShift?: DeliveryShift;
    items: Array<{
      fruitName: string;
      qty: number;
      unit?: string;
      itemNotes?: string;
    }>;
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
    const preferCut = /cortad|pote|picad/i.test(raw.fruitName + " " + (raw.unit || ""));
    const fruit = findBestFruitMatch(raw.fruitName, state.fruits, preferCut);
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
        : reqUnitNorm.startsWith("duz") || reqUnitNorm === "dz"
        ? fruit.saleUnit === "duzia"
          ? "duzia"
          : "un"
        : reqUnitNorm.startsWith("pct") || reqUnitNorm.startsWith("pac")
        ? fruit.saleUnit === "fatia"
          ? "fatia"
          : fruit.saleUnit
        : fruit.saleUnit;

    let finalQty = Number(raw.qty) || 1;
    if (
      (reqUnitNorm.startsWith("duz") || reqUnitNorm === "dz") &&
      fruit.saleUnit !== "duzia" &&
      finalQty <= 3
    ) {
      finalQty = Math.round(finalQty * 12);
    }

    matchedItems.push({
      id: crypto.randomUUID(),
      fruitId: fruit.id,
      fruitName: fruit.name,
      emoji: fruit.emoji,
      unit: fruit.saleUnit,
      orderUnit,
      orderedQty: finalQty,
      actualQty: null,
      customUnitCost: null,
      unitPrice: fruit.salePrice,
      separated: false,
      itemNotes: (raw.itemNotes || "").trim(),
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
    const resolvedPhone = (args.customerPhone || existingCustomer?.phone || "").trim();
    const resolvedAddress = (args.address || existingCustomer?.address || "").trim();
    const resolvedNeigh = (
      args.neighborhood ||
      existingCustomer?.neighborhood ||
      ""
    ).trim();

    if (!existingCustomer) {
      draft.customers.unshift({
        id: customerId,
        name: args.customerName.trim(),
        phone: resolvedPhone,
        address: resolvedAddress,
        neighborhood: resolvedNeigh,
        defaultDeliveryFee: draft.settings.defaultDeliveryFee,
        notes: "",
        createdAt: new Date().toISOString(),
      });
    } else {
      if (resolvedPhone && !existingCustomer.phone) existingCustomer.phone = resolvedPhone;
      if (resolvedAddress && !existingCustomer.address)
        existingCustomer.address = resolvedAddress;
      if (resolvedNeigh && !existingCustomer.neighborhood)
        existingCustomer.neighborhood = resolvedNeigh;
    }

    const fulfillment = args.fulfillmentType || "delivery";
    const subtotalEst = matchedItems.reduce(
      (acc, it) =>
        acc + (it.unitPrice !== null && it.orderUnit === it.unit ? it.orderedQty * it.unitPrice : 0),
      0
    );

    const { adminPin: _p, geminiApiKey: _g, ...publicSettings } = draft.settings;
    const feeCalc = computeCatalogDeliveryFee({
      fulfillmentType: fulfillment,
      subtotal: subtotalEst,
      neighborhood: resolvedNeigh,
      settings: publicSettings,
      neighborhoodFees: draft.neighborhoodFees,
    });

    const computedFee =
      fulfillment !== "delivery"
        ? 0
        : feeCalc.matchedNeighborhood || feeCalc.freeApplied
        ? feeCalc.fee
        : existingCustomer?.defaultDeliveryFee ?? draft.settings.defaultDeliveryFee;

    createdOrder = {
      id: crypto.randomUUID(),
      fairId: env.fairId,
      customerId,
      customerName: args.customerName.trim(),
      customerPhone: resolvedPhone,
      source: "manual",
      orderType: "preorder",
      fulfillmentType: fulfillment,
      deliveryShift: args.deliveryShift || "any",
      address: resolvedAddress,
      neighborhood: resolvedNeigh,
      deliveryFee: roundCurrency(computedFee),
      discount: 0,
      status: "confirmed",
      paymentStatus: "unpaid",
      paymentMethod: null,
      notes: (args.notes || "Importado via Bibi IA").trim(),
      items: matchedItems,
      createdAt: new Date().toISOString(),
    };
    draft.orders.unshift(createdOrder);
  });

  env.context.lastOrderId = createdOrder.id;
  env.context.lastCustomerName = createdOrder.customerName;
  env.context.lastActionType = "order_created";
  env.context.lastActionEntityId = createdOrder.id;

  const summaryItems = matchedItems
    .map(
      (i) =>
        `${formatNumBR(i.orderedQty)} ${SALE_UNIT_SHORT[i.orderUnit || i.unit]} ${
          i.fruitName
        }${i.itemNotes ? ` (${i.itemNotes})` : ""}`
    )
    .join(", ");

  env.actions.push({
    id: createdOrder.id,
    type: "order_created",
    title: `Pedido Criado: ${createdOrder.customerName}`,
    subtitle: `${summaryItems}${
      createdOrder.fulfillmentType === "delivery"
        ? ` • Entrega${
            createdOrder.neighborhood ? ` (${createdOrder.neighborhood})` : ""
          }: ${formatBRL(createdOrder.deliveryFee)}`
        : " • Retirada"
    }`,
    emoji: "🛍️",
    customerName: createdOrder.customerName,
    canUndo: true,
  });

  const warn =
    notFound.length > 0
      ? `\n⚠️ *Não encontrei no catálogo:* ${notFound.join(", ")}.`
      : "";
  return `Pedido criado para 🛍️ **${createdOrder.customerName}** (${
    matchedItems.length
  } ${matchedItems.length === 1 ? "item" : "itens"}): ${summaryItems}.${warn}`;
}

function findBestOrderForCustomer(
  fairOrders: Order[],
  customerQuery?: string,
  fallbackOrderId?: string | null,
  preferredFruitNames?: string[]
): { order: Order | null; candidates: Order[] } {
  const qNorm = normalizeText(customerQuery || "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!qNorm && fallbackOrderId) {
    const byFallback = fairOrders.find((o) => o.id === fallbackOrderId) || null;
    return { order: byFallback, candidates: byFallback ? [byFallback] : [] };
  }
  if (!qNorm) return { order: null, candidates: [] };

  const qTokens = qNorm
    .split(/\s+/)
    .filter(
      (t) =>
        t.length >= 3 && !NON_CUSTOMER_WORDS.has(t) && !STOPWORDS.has(t)
    );

  const scored: Array<{ order: Order; score: number }> = [];
  for (const o of fairOrders) {
    const cNorm = normalizeText(o.customerName)
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cNorm) continue;
    let score = 0;
    if (cNorm === qNorm) score += 200 + cNorm.length * 4;
    else if (` ${qNorm} `.includes(` ${cNorm} `)) score += 110 + cNorm.length * 4;
    else {
      const cTokens = cNorm.split(/\s+/).filter((t) => t.length >= 3);
      let matched = 0;
      for (const ct of cTokens) {
        if (qTokens.some((qt) => tokenSimilarityPT(qt, ct) >= 0.85)) {
          matched += 1;
          score += 35;
        }
      }
      if (matched > 0 && matched === cTokens.length) score += 25;
    }
    if (score > 0) scored.push({ order: o, score });
  }

  scored.sort((a, b) => b.score - a.score);
  if (scored.length === 0) return { order: null, candidates: [] };
  const top = scored[0];
  const close = scored
    .filter((s) => top.score - s.score <= 8)
    .map((s) => s.order);

  // Deduplicate by normalized customer name: only disambiguate when DIFFERENT people tie!
  const byDistinctName = new Map<string, Order>();
  for (const ord of close) {
    const key = normalizeText(ord.customerName);
    if (!byDistinctName.has(key)) {
      byDistinctName.set(key, ord);
    }
  }
  if (byDistinctName.size > 1) {
    return { order: null, candidates: Array.from(byDistinctName.values()) };
  }

  // Same customer has 1 or more orders in this fair: prefer the order containing the weighed fruit (unweighed first), else newest active order!
  if (preferredFruitNames && preferredFruitNames.length > 0 && close.length > 1) {
    const normFruits = preferredFruitNames.map((f) => normalizeText(f));
    const withUnweighedFruit = close.find((o) =>
      o.items.some(
        (it) =>
          it.actualQty === null &&
          normFruits.some(
            (nf) =>
              normalizeText(it.fruitName).includes(nf) ||
              nf.includes(normalizeText(it.fruitName))
          )
      )
    );
    if (withUnweighedFruit) {
      return { order: withUnweighedFruit, candidates: [withUnweighedFruit] };
    }
  }

  return { order: top.order, candidates: [top.order] };
}

async function toolWeighOrderItems(
  env: ToolExecEnv,
  args: {
    customerName?: string;
    weights: Array<{ fruitName: string; weightKg: number }>;
  }
): Promise<string> {
  const state = storage.getState();
  const fairOrders = state.orders.filter(
    (o) => o.fairId === env.fairId && o.status !== "cancelled"
  );

  const { order: targetOrder, candidates } = findBestOrderForCustomer(
    fairOrders,
    args.customerName || env.rawUserMessage,
    env.context.lastOrderId
  );

  if (!targetOrder) {
    if (candidates.length > 1) {
      for (const c of candidates.slice(0, 4)) {
        const wDesc = args.weights
          .map((w) => `${w.fruitName} ${String(w.weightKg).replace(".", ",")} kg`)
          .join(", ");
        env.disambiguationOptions.push({
          emoji: "⚖️",
          label: `Pedido de ${c.customerName}`,
          commandText: `Pesagem de ${c.customerName}: ${wDesc}`,
        });
      }
      return `Encontrei mais de um cliente com esse nome (${candidates
        .map((c) => `**${c.customerName}**`)
        .join(" ou ")}). Qual deles você está pesando?`;
    }
    return "Não encontrei o pedido desse cliente nesta feira para lançar o peso da balança.";
  }

  if (!args.weights || args.weights.length === 0) {
    return `Informe a fruta e o peso na balança para o pedido de **${targetOrder.customerName}** (ex: *"A manga do ${targetOrder.customerName} deu 1,840 kg"*).`;
  }

  const snapKey = `weigh_snap:${crypto.randomUUID()}`;
  orderUndoSnapshots.set(snapKey, {
    orderId: targetOrder.id,
    prevStatus: targetOrder.status,
    prevPaymentStatus: targetOrder.paymentStatus,
    prevPaymentMethod: targetOrder.paymentMethod,
    prevItems: targetOrder.items.map((it) => ({
      id: it.id,
      actualQty: it.actualQty,
      separated: it.separated,
    })),
  });

  const updatedDescriptions: string[] = [];
  const missingInOrder: string[] = [];
  let updatedOrderSnapshot!: Order;

  await storage.update((draft) => {
    const order = draft.orders.find((o) => o.id === targetOrder.id);
    if (!order) return;

    for (const w of args.weights) {
      if (!w.weightKg || w.weightKg <= 0) continue;
      // Match against the items actually inside this customer's order first!
      const orderFruits = order.items
        .map((it) => draft.fruits.find((f) => f.id === it.fruitId))
        .filter(Boolean) as FruitItem[];
      const matchedInOrder =
        findBestFruitMatch(w.fruitName, orderFruits) ||
        findBestFruitMatch(w.fruitName, draft.fruits);

      const item = matchedInOrder
        ? order.items.find((it) => it.fruitId === matchedInOrder.id)
        : null;

      if (!item) {
        missingInOrder.push(w.fruitName);
        continue;
      }

      item.actualQty = Number(w.weightKg.toFixed(3));
      item.separated = true;
      item.outOfStock = false;
      const lineTotal =
        item.unitPrice !== null ? formatBRL(item.actualQty * item.unitPrice) : "preço a definir";
      updatedDescriptions.push(
        `${item.emoji} **${item.fruitName}** → **${formatNumBR(
          item.actualQty,
          3
        )} ${SALE_UNIT_SHORT[item.unit]}** (${lineTotal})`
      );
    }

    const allDone = order.items.every((it) => it.separated || it.outOfStock);
    if (allDone && order.status === "confirmed") {
      order.status = "separated";
    }
    updatedOrderSnapshot = JSON.parse(JSON.stringify(order));

    if (env.rawUserMessage && updatedDescriptions.length > 0) {
      recordLearnedInteraction(draft, {
        text: env.rawUserMessage,
        intent: "weigh_order",
        actionEntityId: snapKey,
      });
    }
  });

  if (updatedDescriptions.length === 0) {
    orderUndoSnapshots.delete(snapKey);
    const orderFruitList = targetOrder.items.map((i) => i.fruitName).join(", ");
    return `Não encontrei **${missingInOrder.join(", ")}** no pedido de **${
      targetOrder.customerName
    }** (itens do pedido: ${orderFruitList}).`;
  }

  const latestState = storage.getState();
  const totals = computeOrderTotals(updatedOrderSnapshot);
  const billText = buildOrderWhatsappBillText(updatedOrderSnapshot, latestState);
  const remainingUnseparated = updatedOrderSnapshot.items.filter(
    (it) => !it.separated && !it.outOfStock
  );

  env.context.lastOrderId = updatedOrderSnapshot.id;
  env.context.lastCustomerName = updatedOrderSnapshot.customerName;
  env.context.lastActionType = "order_weighed";
  env.context.lastActionEntityId = snapKey;

  env.actions.push({
    id: snapKey,
    type: "order_weighed",
    title: `Balança & Separação: ${updatedOrderSnapshot.customerName}`,
    subtitle: `${
      remainingUnseparated.length === 0
        ? "✅ Pedido 100% separado!"
        : `Falta separar ${remainingUnseparated.length} item(ns)`
    } • Total atual: ${formatBRL(totals.total)}`,
    emoji: "⚖️",
    amount: totals.total,
    customerName: updatedOrderSnapshot.customerName,
    customerPhone: updatedOrderSnapshot.customerPhone,
    orderBillWhatsappText: billText,
    canUndo: true,
  });

  const remNote =
    remainingUnseparated.length === 0
      ? `\n✅ **Pedido de ${updatedOrderSnapshot.customerName} 100% pesado e separado!** Total da conta: **${formatBRL(
          totals.total
        )}** — clique no botão abaixo para enviar a conta + Pix no WhatsApp!`
      : `\n⏳ Ainda falta pesar/separar neste pedido: ${remainingUnseparated
          .map((i) => `${i.emoji} ${i.fruitName}`)
          .join(", ")}.`;

  return `⚖️ Pesagem lançada no pedido de **${
    updatedOrderSnapshot.customerName
  }**:\n• ${updatedDescriptions.join("\n• ")}${remNote}`;
}

async function toolUpdateOrderPaymentOrStatus(
  env: ToolExecEnv,
  args: {
    customerName?: string;
    markPaid?: boolean;
    markUnpaid?: boolean;
    paymentMethod?: Order["paymentMethod"];
    markDelivered?: boolean;
    markSeparated?: boolean;
  }
): Promise<string> {
  const state = storage.getState();
  const fairOrders = state.orders.filter(
    (o) => o.fairId === env.fairId && o.status !== "cancelled"
  );

  const { order: targetOrder, candidates } = findBestOrderForCustomer(
    fairOrders,
    args.customerName || env.rawUserMessage,
    env.context.lastOrderId
  );

  if (!targetOrder) {
    if (candidates.length > 1) {
      for (const c of candidates.slice(0, 4)) {
        env.disambiguationOptions.push({
          emoji: "💰",
          label: c.customerName,
          commandText: `${args.markPaid ? "Pedido pago" : "Pedido entregue"} de ${
            c.customerName
          }`,
        });
      }
      return `Encontrei mais de um pedido (${candidates
        .map((c) => `**${c.customerName}**`)
        .join(" ou ")}). Qual deles deseja atualizar?`;
    }
    return "Não encontrei pedido aberto desse cliente nesta feira.";
  }

  const snapKey = `pay_snap:${crypto.randomUUID()}`;
  orderUndoSnapshots.set(snapKey, {
    orderId: targetOrder.id,
    prevStatus: targetOrder.status,
    prevPaymentStatus: targetOrder.paymentStatus,
    prevPaymentMethod: targetOrder.paymentMethod,
    prevItems: targetOrder.items.map((it) => ({
      id: it.id,
      actualQty: it.actualQty,
      separated: it.separated,
    })),
  });

  const changes: string[] = [];
  let updatedOrder!: Order;

  await storage.update((draft) => {
    const o = draft.orders.find((x) => x.id === targetOrder.id);
    if (!o) return;
    if (args.markPaid) {
      o.paymentStatus = "paid";
      o.paymentMethod = args.paymentMethod || o.paymentMethod || "pix";
      changes.push(
        `Pago ✓ (${
          o.paymentMethod === "pix"
            ? "Pix"
            : o.paymentMethod === "cash"
            ? "Dinheiro"
            : o.paymentMethod === "card"
            ? "Cartão"
            : "Pago"
        })`
      );
    } else if (args.markUnpaid) {
      o.paymentStatus = "unpaid";
      changes.push("Marcado como A pagar");
    }
    if (args.markDelivered) {
      o.status = "delivered";
      for (const it of o.items) {
        if (!it.outOfStock) it.separated = true;
      }
      changes.push("Entregue ✓");
    } else if (args.markSeparated) {
      o.status = "separated";
      for (const it of o.items) {
        if (!it.outOfStock) it.separated = true;
      }
      changes.push("Separado ✓");
    }
    updatedOrder = JSON.parse(JSON.stringify(o));

    if (env.rawUserMessage && changes.length > 0) {
      recordLearnedInteraction(draft, {
        text: env.rawUserMessage,
        intent: "payment_status",
        actionEntityId: snapKey,
      });
    }
  });

  const totals = computeOrderTotals(updatedOrder);
  env.context.lastOrderId = updatedOrder.id;
  env.context.lastCustomerName = updatedOrder.customerName;
  env.context.lastActionType = "order_payment_updated";
  env.context.lastActionEntityId = snapKey;

  env.actions.push({
    id: snapKey,
    type: "order_payment_updated",
    title: `Baixa no Pedido: ${updatedOrder.customerName}`,
    subtitle: `${changes.join(" • ")} • Valor: ${formatBRL(totals.total)}`,
    emoji: "✅",
    amount: totals.total,
    customerName: updatedOrder.customerName,
    canUndo: true,
  });

  return `Pronto! Pedido de **${updatedOrder.customerName}** (${formatBRL(
    totals.total
  )}) atualizado: **${changes.join(" e ")}**.`;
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
  "pix",
  "dinheiro",
  "cartao",
  "pago",
  "paga",
  "pagou",
  "entregue",
  "entreguei",
  "separado",
  "balanca",
  "pesagem",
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
    const topMatches = scored
      .filter((s) => s.score >= bestScore - 10)
      .map((s) => s.order);
    return { mode: "customer", orders: topMatches };
  }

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
    } else if (
      actionType === "order_weighed" ||
      actionType === "order_payment_updated"
    ) {
      const snap = orderUndoSnapshots.get(entityId);
      if (snap) {
        const order = draft.orders.find((o) => o.id === snap.orderId);
        if (order) {
          order.status = snap.prevStatus;
          order.paymentStatus = snap.prevPaymentStatus;
          order.paymentMethod = snap.prevPaymentMethod;
          for (const prevIt of snap.prevItems) {
            const it = order.items.find((x) => x.id === prevIt.id);
            if (it) {
              it.actualQty = prevIt.actualQty;
              it.separated = prevIt.separated;
            }
          }
          orderUndoSnapshots.delete(entityId);
          removed = true;
        }
      }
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

function getFruitOrderCustomerNotes(
  orders: Order[],
  fairId: string,
  fruitId: string
): string[] {
  const notes: string[] = [];
  for (const o of orders) {
    if (o.fairId !== fairId || o.status === "cancelled") continue;
    for (const it of o.items) {
      if (it.fruitId === fruitId && !it.outOfStock && it.itemNotes?.trim()) {
        const firstName = o.customerName.trim().split(/\s+/)[0] || o.customerName;
        notes.push(`"${it.itemNotes.trim()}" (${firstName})`);
      }
    }
  }
  return notes.slice(0, 4);
}

function computeCeasaMaxBuyCeiling(
  fruit: FruitItem,
  defaultMarginPercent: number
): number | null {
  if (!fruit.salePrice || fruit.salePrice <= 0) return null;
  const margin = fruit.targetMarginPercent ?? defaultMarginPercent ?? 45;
  return roundCurrency(fruit.salePrice / (1 + margin / 100));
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
  const defaultMargin = state.settings.defaultMarginPercent ?? 45;

  if (mode === "fruit" && fruitQuery) {
    const fruit = findBestFruitMatch(fruitQuery, state.fruits);
    if (!fruit) {
      return { text: `Não encontrei "${fruitQuery}" no catálogo atual.` };
    }
    const s = fruitSummaries.find((x) => x.fruit.id === fruit.id);
    if (!s) return { text: `Sem dados para ${fruit.name} nesta feira.` };
    const unit = SALE_UNIT_SHORT[fruit.saleUnit];
    const maxBuy = computeCeasaMaxBuyCeiling(fruit, defaultMargin);
    const custNotes = getFruitOrderCustomerNotes(state.orders, fair.id, fruit.id);
    const targetMkp = fruit.targetMarginPercent ?? defaultMargin;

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
      maxBuy
        ? `• 🎯 **Preço-teto na Ceasa (${targetMkp}% mkp):** compre por até **${formatBRL(
            maxBuy
          )}/${unit}**`
        : "",
      custNotes.length > 0
        ? `• 📝 **Observações dos clientes:** ${custNotes.join("; ")}`
        : "",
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
      const maxBuy = computeCeasaMaxBuyCeiling(s.fruit, defaultMargin);
      const custNotes = getFruitOrderCustomerNotes(
        state.orders,
        fair.id,
        s.fruit.id
      );
      const ceilingTxt = maxBuy ? ` • 🎯 *teto ${formatBRL(maxBuy)}/${u}*` : "";
      const noteTxt =
        custNotes.length > 0 ? `\n  ↳ 📝 *Obs clientes:* ${custNotes.join("; ")}` : "";
      return `• ${s.fruit.emoji} **${s.fruit.name}**: falta **${formatNumBR(
        s.missingToBuyQty
      )} ${u}** (pedido: ${formatNumBR(s.targetBuyQty)} ${u} | comprado: ${formatNumBR(
        s.boughtQtyInSaleUnit
      )} ${u})${ceilingTxt}${noteTxt}`;
    });
    return {
      text: `📋 **Consultoria Ceasa — O que falta comprar (${fair.name}):**\n${lines.join(
        "\n"
      )}`,
    };
  }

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
// MULTI-TIER GEMINI PRO / GEMINI 3 MULTIMODAL + FUNCTION CALLING ENGINE
// ============================================================================

const GEMINI_MODEL_CASCADES: Record<GeminiModelTier, string[]> = {
  auto_best: [
    "gemini-3.1-pro-preview",
    "gemini-3-flash-preview",
    "gemini-2.5-pro",
    "gemini-2.5-flash",
  ],
  pro_reasoning: [
    "gemini-3.1-pro-preview",
    "gemini-2.5-pro",
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
  ],
  flash_fast: [
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
  ],
};

// 30-min cache of working flagship model per (keyPrefix + tier) so subsequent turns have 0ms discovery overhead
const workingGeminiModelCache = new Map<
  string,
  { model: string; expiresAt: number }
>();

function getOrderedModelsForTier(apiKey: string, tier: GeminiModelTier): string[] {
  const baseList = GEMINI_MODEL_CASCADES[tier] || GEMINI_MODEL_CASCADES.auto_best;
  const cacheKey = `${apiKey.slice(0, 10)}:${tier}`;
  const cached = workingGeminiModelCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && baseList.includes(cached.model)) {
    return [cached.model, ...baseList.filter((m) => m !== cached.model)];
  }
  return baseList;
}

const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "register_purchase",
        description:
          "Registra uma compra de fruta feita na Ceasa/fornecedor. Chame uma vez para cada fruta comprada (inclusive múltiplos itens de uma nota, foto ou mensagem).",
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
            containerCount: {
              type: "NUMBER",
              description:
                "Quantidade de caixas/sacos/cachos caso o usuário tenha falado em caixas ou sacos (ex: '2 caixas de morango').",
            },
            containerName: {
              type: "STRING",
              description:
                "Tipo de embalagem atacado caso mencionada ('caixa', 'saco', 'cacho', 'fardo').",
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
          "Corrige o valor pago, peso em kg ou quantidade da última compra recém-lançada na conversa (ex: 'na verdade paguei 28', 'errei, foram 5 bandejas e não 4').",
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
          "Cria um pedido/encomenda completa de cliente a partir de mensagem colada do WhatsApp ou ditada (com frutas, observações de maturação, endereço, bairro e turno).",
        parameters: {
          type: "OBJECT",
          properties: {
            customerName: { type: "STRING" },
            customerPhone: { type: "STRING" },
            address: { type: "STRING" },
            neighborhood: { type: "STRING" },
            deliveryShift: {
              type: "STRING",
              enum: ["any", "morning", "afternoon", "evening"],
            },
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
                  itemNotes: {
                    type: "STRING",
                    description:
                      "Observação de maturação/preferência da fruta (ex: 'madura mas não muito', 'de vez').",
                  },
                },
                required: ["fruitName", "qty"],
              },
            },
          },
          required: ["customerName", "items"],
        },
      },
      {
        name: "weigh_order_items",
        description:
          "Lança o peso real na balança e separa itens do pedido de um cliente ('A manga do Vitor Davi deu 1,840 kg e a laranja deu 2,050 kg'), gerando o link da conta + Pix pronta pro WhatsApp.",
        parameters: {
          type: "OBJECT",
          properties: {
            customerName: { type: "STRING" },
            weights: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  fruitName: { type: "STRING" },
                  weightKg: { type: "NUMBER" },
                },
                required: ["fruitName", "weightKg"],
              },
            },
          },
          required: ["weights"],
        },
      },
      {
        name: "update_order_payment_or_status",
        description:
          "Dá baixa no pagamento (Pix, dinheiro, cartão) e/ou marca como separado ou entregue o pedido de um cliente ('O Marcelo já pagou no Pix', 'Pedido da Maria foi entregue').",
        parameters: {
          type: "OBJECT",
          properties: {
            customerName: { type: "STRING" },
            markPaid: { type: "BOOLEAN" },
            markUnpaid: { type: "BOOLEAN" },
            paymentMethod: {
              type: "STRING",
              enum: ["pix", "cash", "card", "other"],
            },
            markDelivered: { type: "BOOLEAN" },
            markSeparated: { type: "BOOLEAN" },
          },
        },
      },
      {
        name: "mark_fruit_out_of_stock",
        description:
          "Marca uma fruta como 'Em falta' (baixa por falta na Ceasa). Se o usuário mencionar um cliente específico (ex: 'não consegui comprar a banana prata do Vitor Davi'), preencha customerName para dar baixa SOMENTE no pedido dele. Se faltou geral na Ceasa, deixe customerName vazio.",
        parameters: {
          type: "OBJECT",
          properties: {
            fruitName: { type: "STRING" },
            customerName: { type: "STRING" },
          },
        },
      },
      {
        name: "teach_box_conversion",
        description:
          "Memoriza quantos kg ou bandejas/unidades vêm em 1 caixa/saco de uma fruta na Ceasa (ex: 'aprende que 1 caixa de morango vem 4 bandejas', 'a caixa de laranja tem 20 kg').",
        parameters: {
          type: "OBJECT",
          properties: {
            fruitName: { type: "STRING" },
            container: {
              type: "STRING",
              description: "Ex: caixa, saco, cacho, fardo",
            },
            qtyPerContainer: { type: "NUMBER" },
            targetUnit: {
              type: "STRING",
              enum: ["kg", "unit"],
            },
          },
          required: ["fruitName", "container", "qtyPerContainer", "targetUnit"],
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
            alias: { type: "STRING" },
            targetFruitName: { type: "STRING" },
            customNote: { type: "STRING" },
          },
        },
      },
      {
        name: "quote_delivery_fee",
        description:
          "Calcula cotação rápida de frete/taxa de entrega honesta para um endereço, rua, CEP ou bairro informado.",
        parameters: {
          type: "OBJECT",
          properties: {
            address: { type: "STRING" },
            neighborhood: { type: "STRING" },
          },
          required: ["address"],
        },
      },
      {
        name: "query_status",
        description:
          "Consulta lista do que falta comprar na Ceasa (com preço-teto de margem e observações dos clientes), resumo financeiro/caixa da feira ou status de uma fruta específica.",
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
  const defaultMargin = state.settings.defaultMarginPercent ?? 45;

  const catalogList = state.fruits
    .filter((f) => f.active !== false)
    .map((f) => {
      const ceiling = computeCeasaMaxBuyCeiling(f, defaultMargin);
      return `${f.name} (venda: ${SALE_UNIT_SHORT[f.saleUnit]}, preço: ${
        f.salePrice !== null ? `R$${f.salePrice}` : "a definir"
      }${ceiling ? `, teto-compra: R$${ceiling}` : ""})`;
    })
    .join("; ");

  const fairOrders = state.orders.filter(
    (o) => o.fairId === fair.id && o.status !== "cancelled"
  );
  const openOrdersSnapshot =
    fairOrders.length > 0
      ? fairOrders
          .slice(0, 25)
          .map(
            (o) =>
              `${o.customerName} [${o.paymentStatus === "paid" ? "Pago" : "A pagar"}, ${
                o.status
              }]: ${o.items
                .map(
                  (i) =>
                    `${i.orderedQty} ${SALE_UNIT_SHORT[i.orderUnit || i.unit]} ${
                      i.fruitName
                    }${i.actualQty !== null ? ` (pesado ${i.actualQty}kg)` : ""}`
                )
                .join(", ")}`
          )
          .join(" | ")
      : "nenhum pedido aberto ainda";

  const systemInstruction = `Você é a Bibi IA, assistente inteligente de operação, Ceasa, balança e finanças do negócio "Feira da Bibi" (venda de frutas frescas sob encomenda toda terça-feira).
Feira ativa: "${fair.name}" (${fair.date}).
Catálogo atual e tetos de compra p/ manter margem: ${catalogList}.
Pedidos abertos nesta feira: ${openOrdersSnapshot}.
Contexto recente da conversa: última fruta="${
    env.context.lastFruitName || "nenhuma"
  }", último cliente="${
    env.context.lastCustomerName || "nenhum"
  }", último preço sugerido="${
    env.context.lastSuggestedPrice
      ? `R$${env.context.lastSuggestedPrice}`
      : "nenhum"
  }".

REGRAS OBRIGATÓRIAS DE PRECISÃO:
1. Sempre use as ferramentas (tools) para lançar compras, corrigir valores, pesar pedidos na balança (weigh_order_items), dar baixa em Pix/entrega (update_order_payment_or_status), criar pedidos colados do WhatsApp (register_order), registrar gastos, quebras, cortes, ensinar conversões de caixas (teach_box_conversion) ou consultar o sistema. NUNCA diga que salvou algo sem chamar a tool!
2. Se o nome da fruta for genérico e existirem 2 variedades ativas no catálogo (ex: o usuário disse só "banana" e existem Banana Prata e Banana Maçã, ou disse só "manga" e existem Manga Tommy e Manga Kate), chame register_purchase com o termo exato falado ("banana" / "manga") para acionar os botões de confirmação de 1 toque, OU pergunte claramente qual variedade foi comprada antes de assumir!
3. Se o usuário enviar foto de recibo, cupom ou anotação manuscrita da Ceasa, extraia todos os itens legíveis e chame register_purchase (ou register_expense) para cada item.
4. Se o usuário colar mensagem de pedido de cliente do WhatsApp, extraia todas as frutas, quantidades ("meio quilo"=0.5 kg, "uma dúzia"=12 un), observações de maturação ("madura mas não muito" -> itemNotes), endereço, bairro e turno e chame register_order.
5. Responda em português brasileiro, de forma concisa, acolhedora e objetiva.${buildGeminiLearningContext(
    state.aiLearning
  )}`;

  const contents: any[] = [];
  const recentHistory = (req.history || []).slice(-12);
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

  const tier: GeminiModelTier =
    state.settings.geminiModelPreference || "auto_best";
  const modelsToTry = getOrderedModelsForTier(apiKey, tier);
  let lastErr = "";

  for (const modelName of modelsToTry) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;

    let loopContents = [...contents];
    for (let step = 0; step < 5; step++) {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: loopContents,
          tools: GEMINI_TOOLS,
          generationConfig: {
            temperature: 0.15,
          },
        }),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        lastErr = `Gemini (${modelName}) HTTP ${resp.status}: ${errText.slice(0, 180)}`;
        break; // try next model in cascade
      }

      // Cache successful model for this key+tier for 30 minutes!
      workingGeminiModelCache.set(`${apiKey.slice(0, 10)}:${tier}`, {
        model: modelName,
        expiresAt: Date.now() + 30 * 60 * 1000,
      });
      env.activeModel = modelName;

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
          "Pronto! Se precisar lançar mais alguma compra ou pesagem é só falar."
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
        } else if (name === "weigh_order_items") {
          toolResult = await toolWeighOrderItems(env, args);
        } else if (name === "update_order_payment_or_status") {
          toolResult = await toolUpdateOrderPaymentOrStatus(env, args);
        } else if (name === "mark_fruit_out_of_stock") {
          toolResult = await toolMarkFruitOutOfStock(env, args);
        } else if (name === "teach_box_conversion") {
          const curState = storage.getState();
          const targetFruit = findBestFruitMatch(
            args.fruitName || "",
            curState.fruits
          );
          if (!targetFruit) {
            toolResult = `Não encontrei a fruta "${args.fruitName}" no catálogo.`;
          } else {
            let summary = "";
            await storage.update((draft) => {
              const out = applyExplicitTeaching(draft, {
                phrase: "",
                boxConversion: {
                  fruitId: targetFruit.id,
                  container: args.container || "caixa",
                  qtyPerContainer: Number(args.qtyPerContainer) || 1,
                  targetUnit: args.targetUnit === "kg" ? "kg" : "unit",
                },
              });
              summary = out.summary;
            });
            env.actions.push({
              id: `box_${Date.now()}`,
              type: "learned_rule",
              title: "Conversão de Embalagem Memorizada",
              subtitle: `1 ${args.container} de ${targetFruit.name} = ${args.qtyPerContainer} ${
                args.targetUnit === "kg" ? "kg" : SALE_UNIT_SHORT[targetFruit.saleUnit]
              }`,
              emoji: "📦",
              canUndo: false,
            });
            toolResult = summary;
          }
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

const PT_NUMBER_WORDS: Record<string, number> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  doze: 12,
};

function normalizeColloquialQuantities(raw: string): string {
  return raw
    .replace(/\bum\s+quilo\s+e\s+meio\b/gi, "1,5 kg")
    .replace(/\b1\s+quilo\s+e\s+meio\b/gi, "1,5 kg")
    .replace(/\bdois\s+quilos\s+e\s+meio\b/gi, "2,5 kg")
    .replace(/\b2\s+quilos\s+e\s+meio\b/gi, "2,5 kg")
    .replace(/\bmeio\s+(?:quilo|kg|kilo)\b/gi, "0,5 kg")
    .replace(/\b1\/2\s*(?:quilo|kg|kilo)\b/gi, "0,5 kg")
    .replace(/\bmeia\s+duzia\b/gi, "6 un")
    .replace(/\buma\s+duzia\b/gi, "12 un")
    .replace(/\b1\s+duzia\b/gi, "12 un");
}

interface ExtractedPurchaseNumbers {
  weightKg: number | null;
  quantityUnits: number | null;
  containerCount: number | null;
  containerName: string | null;
  totalPrice: number | null;
  unitPrice: number | null;
}

function extractNumbersFromClause(clause: string): ExtractedPurchaseNumbers {
  const prepped = normalizeColloquialQuantities(clause);
  const norm = normalizeText(prepped);
  let weightKg: number | null = null;
  let quantityUnits: number | null = null;
  let containerCount: number | null = null;
  let containerName: string | null = null;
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

  // 0. Detect wholesale containers ("2 caixas", "1 saco", "3 cx", "2 cachos")
  const containerRegex =
    /(\d+(?:[.,]\d+)?)\s*(caixas?|cx|caixotes?|sacos?|sc|cachos?|fardos?)\b/g;
  let m: RegExpExecArray | null;
  while ((m = containerRegex.exec(norm)) !== null) {
    if (containerCount === null) {
      containerCount = parseBRNumber(m[1]);
      containerName = m[2];
    }
  }

  // 1. Unit price ("a 4,50 cada", "R$ 5,00 cada", "3,50 o quilo")
  const unitPriceRegex =
    /(?:a\s+|por\s+)?(?:r\$\s*)?(\d+(?:[.,]\d+)?)\s*(?:reais?\s*)?(?:cada|a\s+unidade|o\s+kg|o\s+quilo|por\s+kg|por\s+bandeja)/g;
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

  // 3. Explicit weight in kg or grams ("15kg", "12,5 quilos", "1840g")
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
      if (g && g >= 1000) {
        weightKg = g / 1000;
        markSpan(m.index, m[0].length);
      }
    }
  }

  // 4. Explicit inner units first ("4 bandejas", "10 unidades", "3 pacotes"), then containers if no inner unit
  const innerUnitRegex =
    /(\d+(?:[.,]\d+)?)\s*(?:bandejas?|band|unidades?|und|un|pacotes?|pct|potes?|macos?|pencas?|duzias?|dz|pecas?)\b/g;
  while ((m = innerUnitRegex.exec(norm)) !== null) {
    if (!overlaps(m.index, m[0].length) && quantityUnits === null) {
      quantityUnits = parseBRNumber(m[1]);
      markSpan(m.index, m[0].length);
    }
  }

  const outerUnitRegex =
    /(\d+(?:[.,]\d+)?)\s*(?:caixas?|cx|caixotes?|sacos?|sc|cachos?|fardos?)\b/g;
  while ((m = outerUnitRegex.exec(norm)) !== null) {
    if (!overlaps(m.index, m[0].length)) {
      if (quantityUnits === null) {
        quantityUnits = parseBRNumber(m[1]);
      }
      markSpan(m.index, m[0].length);
    }
  }

  // 5. Bare numbers left over
  const bareRegex = /\b(\d+(?:[.,]\d+)?)\b/g;
  const leftoverNums: number[] = [];
  while ((m = bareRegex.exec(norm)) !== null) {
    if (!overlaps(m.index, m[0].length)) {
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

  return {
    weightKg,
    quantityUnits,
    containerCount,
    containerName,
    totalPrice,
    unitPrice,
  };
}

function parseWhatsAppOrderText(
  rawMsg: string,
  state: DatabaseState
): {
  customerName: string;
  customerPhone?: string;
  address?: string;
  neighborhood?: string;
  deliveryShift?: DeliveryShift;
  fulfillmentType?: "delivery" | "pickup";
  items: Array<{
    fruitName: string;
    qty: number;
    unit?: string;
    itemNotes?: string;
  }>;
} | null {
  const headerMatch =
    rawMsg.match(
      /^(?:cria(?:r)?\s+pedido|novo\s+pedido|importa(?:r)?\s+pedido|encomenda|pedido)\s+(?:da|do|de|para|pro|pra|:)?\s*([^\n:]+?)(?:\s*:\s*|\s+-\s+|\n)([\s\S]+)$/i
    ) ||
    rawMsg.match(
      /^cliente\s*:\s*([^\n(]+?)(?:\s*\(([^)]+)\))?\s*\n([\s\S]+)$/i
    );

  if (!headerMatch) return null;

  const isClienteHeader = /^cliente\s*:/i.test(rawMsg.trim());
  let customerName = headerMatch[1].trim();
  let customerPhone = isClienteHeader ? (headerMatch[2] || "").trim() : "";
  const bodyBlob = isClienteHeader ? headerMatch[3] : headerMatch[2];

  // Extract phone from customerName or body if present ("Maria (85 99988-7766)")
  const phoneInName = customerName.match(/\(?\b(\d{2}\s*9?\d{4}[-\s]?\d{4})\b\)?/);
  if (phoneInName) {
    customerPhone = customerPhone || phoneInName[1];
    customerName = customerName.replace(phoneInName[0], "").replace(/[()]/g, "").trim();
  }
  if (!customerPhone) {
    const phoneInBody = bodyBlob.match(/\b(\(?\d{2}\)?\s*9\d{4}[-\s]?\d{4})\b/);
    if (phoneInBody) customerPhone = phoneInBody[1];
  }

  const normBody = normalizeText(bodyBlob);
  let fulfillmentType: "delivery" | "pickup" | undefined;
  if (/\b(vou\s+(?:retirar|buscar|pegar)|retirada|retirar\s+ai)\b/.test(normBody)) {
    fulfillmentType = "pickup";
  } else if (/\b(entrega|entregar|manda\s+aqui|rua|av\.|avenida)\b/.test(normBody)) {
    fulfillmentType = "delivery";
  }

  let deliveryShift: DeliveryShift | undefined;
  if (/\b(de\s+manha|pela\s+manha|turno\s+da\s+manha|manha)\b/.test(normBody)) {
    deliveryShift = "morning";
  } else if (/\b(a\s+tarde|de\s+tarde|pela\s+tarde|turno\s+da\s+tarde|tarde)\b/.test(normBody)) {
    deliveryShift = "afternoon";
  } else if (/\b(a\s+noite|de\s+noite|turno\s+da\s+noite|noite)\b/.test(normBody)) {
    deliveryShift = "evening";
  }

  // Extract address if explicitly written ("Entrega na Rua Flores, 120 - Aldeota" or "Entrega à tarde na Rua...")
  let address: string | undefined;
  let neighborhood: string | undefined;
  const addrPattern =
    /(?:endere[cç]o\s*:\s*|entrega(?:r)?(?:\s+[aà]\s+tarde|\s+de\s+tarde|\s+de\s+manh[aã]|\s+pela\s+manh[aã]|\s+[aà]\s+noite|\s+aqui)*\s+(?:na|no|em)\s+)((?:rua|av\.?|avenida|travessa|alameda)[^\n;.!]+)/i;
  const addrMatch = bodyBlob.match(addrPattern);
  if (addrMatch) {
    const rawAddr = addrMatch[1].trim();
    const dashParts = rawAddr.split(/\s+-\s+|,\s*(?=[A-ZÀ-Ú][a-zà-ú]+$)/);
    address = dashParts[0].trim();
    if (dashParts[1]) neighborhood = dashParts[1].trim();
  }
  if (!neighborhood && state.neighborhoodFees?.length) {
    for (const nf of state.neighborhoodFees) {
      if (nf.key.length >= 4 && normBody.includes(nf.key)) {
        neighborhood = nf.neighborhood;
        break;
      }
    }
  }

  // Clean conversational greeting/address noise before splitting item segments
  const cleanedBlob = normalizeColloquialQuantities(bodyBlob)
    .replace(addrPattern, " ")
    .replace(/\b(?:oi|ol[aá])\s+bibi[!.,\s]*/gi, " ")
    .replace(
      /\b(?:pra\s+ter[cç]a(?:-feira)?|para\s+ter[cç]a(?:-feira)?|quero|gostaria\s+de|me\s+v[eê]|pode\s+mandar|manda|separa)\b/gi,
      " "
    );

  const segments = cleanedBlob
    .split(
      /(?:,(?!\d)|[;\n!]+|\.(?!\d))+|\s+e\s+(?=(?:\d|um\b|uma\b|dois\b|duas\b|tr[eê]s\b|quatro\b|cinco\b|seis\b|meio\b|meia\b))/i
    )
    .map((s) => s.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);

  const items: Array<{
    fruitName: string;
    qty: number;
    unit?: string;
    itemNotes?: string;
  }> = [];

  const ripenessRegex =
    /\(([^)]+)\)|\b((?:n[aã]o\s+muito\s+)?madur[ao]s?(?:\s+mas\s+n[aã]o\s+muito)?|mais\s+verd[ei]nh?[ao]s?|de\s+vez|bem\s+docinh[ao]s?|grandes?|pequen[ao]s?)\b/i;

  for (const seg of segments) {
    let working = seg;
    let itemNotes = "";
    const noteMatch = working.match(ripenessRegex);
    if (noteMatch) {
      const candidateNote = (noteMatch[1] || noteMatch[2] || "").trim();
      const matchesCatalogWithNote = findBestFruitMatch(working, state.fruits);
      const noteIsPartOfCatalogName =
        matchesCatalogWithNote &&
        normalizeText(matchesCatalogWithNote.name).includes(
          normalizeText(candidateNote)
        );
      if (!noteIsPartOfCatalogName && candidateNote) {
        itemNotes = candidateNote;
        working = working.replace(noteMatch[0], " ").replace(/\s+/g, " ").trim();
      }
    }

    // Replace Portuguese number words ("uma bandeja de morango", "dois abacaxis")
    working = working.replace(
      /\b(um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|doze)\b/gi,
      (word) => {
        const mapped = PT_NUMBER_WORDS[normalizeText(word)];
        return mapped ? String(mapped) : word;
      }
    );

    // Also handle "500g de limao" -> "0.5 kg de limao"
    const gramItem = working.match(/^(\d+)\s*g(?:ramas)?\s+(?:de\s+)?(.+)$/i);
    if (gramItem) {
      const gVal = Number(gramItem[1]);
      const restFruit = gramItem[2].trim();
      const matchedF = findBestFruitMatch(restFruit, state.fruits);
      if (matchedF && matchedF.saleUnit === "kg" && gVal > 0 && gVal < 1000) {
        items.push({
          qty: Number((gVal / 1000).toFixed(3)),
          unit: "kg",
          fruitName: restFruit,
          itemNotes,
        });
        continue;
      }
    }

    const m = working.match(
      /^(\d+(?:[.,]\d+)?)\s*(kg|quilos?|kilos?|un|und|unidades?|bandejas?|band|potes?|pacotes?|pct|cortadas?|duzias?|dz|macos?|pencas?)?\s*(?:de\s+)?(.+)$/i
    );
    if (m) {
      const qty = parseBRNumber(m[1]) || 1;
      const fruitCandidate = m[3].trim();
      if (findBestFruitMatch(fruitCandidate, state.fruits)) {
        items.push({
          qty,
          unit: m[2] || undefined,
          fruitName: fruitCandidate,
          itemNotes,
        });
      }
    }
  }

  if (items.length === 0) return null;
  return {
    customerName,
    customerPhone: customerPhone || undefined,
    address,
    neighborhood,
    deliveryShift,
    fulfillmentType,
    items,
  };
}

export function buildBatchPreviewItems(
  rawMsg: string,
  state: DatabaseState
): AiBatchPreviewItem[] {
  const defaultMargin = state.settings.defaultMarginPercent ?? 45;
  const clauses = rawMsg
    .replace(/^(?:conferir|simular|lista)\s*:?\s*/i, "")
    .split(/[;\n]+|\s+e\s+(?=(?:comprei|peguei|paguei|\d+\s*(?:kg|band|un|cx|caix|saco|maco|penca)))/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const preview: AiBatchPreviewItem[] = [];
  for (const clause of clauses) {
    const fruit = findBestFruitMatch(clause, state.fruits);
    if (!fruit) continue;
    const nums = extractNumbersFromClause(clause);
    let weightKg = nums.weightKg;
    let quantityUnits = nums.quantityUnits;

    if (nums.containerCount && nums.containerName) {
      const box = resolveLearnedBoxConversion(
        fruit.id,
        nums.containerName,
        state.aiLearning
      );
      if (box) {
        if (box.targetUnit === "kg" && !weightKg) {
          weightKg = Number((nums.containerCount * box.qtyPerContainer).toFixed(3));
        } else if (
          box.targetUnit === "unit" &&
          (!quantityUnits || quantityUnits === nums.containerCount)
        ) {
          quantityUnits = Number(
            (nums.containerCount * box.qtyPerContainer).toFixed(2)
          );
        }
      }
    }

    let totalPrice = nums.totalPrice;
    if (!totalPrice && nums.unitPrice) {
      totalPrice = roundCurrency(nums.unitPrice * (weightKg ?? quantityUnits ?? 1));
    }
    if ((!weightKg && !quantityUnits) || !totalPrice || totalPrice <= 0) continue;

    const unitCost =
      fruit.saleUnit === "kg"
        ? weightKg
          ? roundCurrency(totalPrice / weightKg)
          : null
        : quantityUnits
        ? roundCurrency(totalPrice / quantityUnits)
        : weightKg
        ? roundCurrency(totalPrice / weightKg)
        : null;

    const targetMargin = fruit.targetMarginPercent ?? defaultMargin;
    const suggestedSalePrice =
      unitCost && unitCost > 0
        ? roundCurrency(unitCost * (1 + targetMargin / 100))
        : null;
    const anomalyNote = checkHistoricalCostAnomaly(
      state.batches,
      fruit,
      unitCost
    );

    preview.push({
      fruitId: fruit.id,
      fruitName: fruit.name,
      emoji: fruit.emoji,
      saleUnit: fruit.saleUnit,
      quantityUnits,
      weightKg,
      totalPrice: roundCurrency(totalPrice),
      unitCost,
      suggestedSalePrice,
      currentSalePrice: fruit.salePrice,
      anomalyNote,
    });
  }
  return preview;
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
    return "Pode falar ou digitar sua compra, pesagem ou pedido! Ex: *\"Comprei 4 bandejas de morango por 30 reais\"*, *\"A manga do Vitor Davi deu 1,840 kg\"* ou *\"O que falta comprar hoje?\"*";
  }

  // 0a. Conversational Box Conversion Teaching ("aprende que 1 caixa de morango vem 4 bandejas", "lembra que a caixa de laranja tem 20 kg")
  const boxTeachMatch = rawMsg.match(
    /(?:aprende|aprenda|lembra|lembre(?:-se)?|memoriza|anota)?\s*(?:que\s+)?(?:1|uma|a|o)?\s*(caixa|cx|saco|cacho|fardo)\s+de\s+([a-zA-ZÀ-ÿ0-9\s()]+?)\s+(?:vem|tem|da|dá|rende|pesa|sao|são|=)\s*(\d+(?:[.,]\d+)?)\s*(kg|quilos?|kilos?|bandejas?|band|unidades?|un|pacotes?|potes?|macos?|duzias?)/i
  );
  if (boxTeachMatch && !/\b(comprei|peguei|paguei|por\s+\d)\b/i.test(rawMsg)) {
    const container = boxTeachMatch[1];
    const fruitRaw = boxTeachMatch[2].trim();
    const qtyVal = parseBRNumber(boxTeachMatch[3]) || 0;
    const unitRaw = normalizeText(boxTeachMatch[4]);
    const targetFruit = findBestFruitMatch(fruitRaw, state.fruits);
    if (targetFruit && qtyVal > 0) {
      const targetUnit: "kg" | "unit" =
        unitRaw.startsWith("kg") || unitRaw.startsWith("quil") || unitRaw.startsWith("kil")
          ? "kg"
          : "unit";
      let summary = "";
      await storage.update((draft) => {
        const out = applyExplicitTeaching(draft, {
          phrase: "",
          boxConversion: {
            fruitId: targetFruit.id,
            container,
            qtyPerContainer: qtyVal,
            targetUnit,
          },
        });
        summary = out.summary;
      });
      env.actions.push({
        id: `box_${Date.now()}`,
        type: "learned_rule",
        title: "Conversão de Caixa Memorizada",
        subtitle: `1 ${container} de ${targetFruit.name} = ${formatNumBR(qtyVal)} ${
          targetUnit === "kg" ? "kg" : SALE_UNIT_SHORT[targetFruit.saleUnit]
        }`,
        emoji: "📦",
        canUndo: false,
      });
      return `${summary}\nAgora você pode falar apenas *"Comprei 2 ${container}s de ${targetFruit.name} por X reais"* que eu já converto sozinha!`;
    }
  }

  // 0b. Conversational Alias Teaching ("aprende que quando eu falar pratinha é banana prata")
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

  // 2. Apply suggested price or explicit price update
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

  // 3. Natural Next-Turn Correction of last purchase ("errei, foram 5 bandejas e não 4", "não foi 30, foi 28", "na verdade paguei 28")
  const hasCorrectionWord =
    /\b(na\s+verdade|corrige|corrigir|errei|ops|ajuste|ajusta)\b/.test(norm) ||
    /\bnao\s+(?:foi|foram|era|eram)\s+\d/.test(norm);
  const isImplicitFollowUpCorrection =
    /^(foi|foram|paguei|deu|pesou|tem)\s+/.test(norm) &&
    !findBestFruitMatch(rawMsg, state.fruits) &&
    Boolean(env.context.lastBatchId);

  if ((hasCorrectionWord || isImplicitFollowUpCorrection) && env.context.lastBatchId) {
    // Strip negated old numbers ("e não 4", "não foi 30,") so we only extract the NEW corrected values!
    const cleanedCorrection = rawMsg
      .replace(
        /\b(?:e\s+)?n[aã]o\s+(?:foi|foram|era|eram)?\s*(?:r\$\s*)?\d+(?:[.,]\d+)?(?:\s*[a-zA-ZÀ-ÿ]+)?[,;\s]*/gi,
        " "
      )
      .trim();

    const nums = extractNumbersFromClause(cleanedCorrection);
    const countFields = [nums.totalPrice, nums.weightKg, nums.quantityUnits].filter(
      (x) => x !== null
    ).length;

    if (hasCorrectionWord || countFields === 1) {
      let { totalPrice, weightKg, quantityUnits } = nums;
      if (!totalPrice && !weightKg && !quantityUnits) {
        const single = normalizeText(cleanedCorrection).match(/(\d+(?:[.,]\d+)?)/);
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

  // 4. Freight Quote / Shopping list / Financial status queries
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
    /\b(quanto\s+pediram|quantos\s+pedidos|como\s+(ta|esta)\s+(a|o)|estoque\s+de|encomendas?\s+de|teto\s+(?:de|da|do))\b/.test(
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

  // 4b. Out of stock at Ceasa — general OR for a specific customer
  if (
    /\b(nao\s+tinha|nao\s+achei|nao\s+encontrei|nao\s+consegui\s+(?:comprar|pegar|achar|encontrar|trazer)|nao\s+deu\s+(?:pra|para)\s+(?:comprar|pegar|achar|encontrar|trazer)|nao\s+comprei|ficou\s+faltando|faltou|em\s+falta|acabou\s+o|acabou\s+a|da\s+baixa|dar\s+baixa|baixa\s+na|baixa\s+no|tira\s+(?:a|o)|retira\s+(?:a|o)|sem\s+[a-z]+(?:\s+hoje|\s+na\s+ceasa|\s+pro|\s+pra|\s+do|\s+da)?)\b/.test(
      norm
    ) &&
    !norm.includes("o que falta") &&
    !norm.includes("falta comprar") &&
    !/\b(pagou|pago|pix|entregue|entreguei)\b/.test(norm)
  ) {
    const matched = findBestFruitMatch(rawMsg, state.fruits);
    if (matched || env.context.lastFruitId) {
      return await toolMarkFruitOutOfStock(env, {
        fruitName: matched ? matched.name : undefined,
      });
    }
  }

  // 4c. "Mãos na Balança" — Weighing customer order items ("A manga tommy do Vitor Davi deu 1,840 kg", "Pesagem do Vitor Davi: laranja 2,05 kg e limão 0,52 kg")
  const fairOrders = state.orders.filter(
    (o) => o.fairId === env.fairId && o.status !== "cancelled"
  );
  const explicitScaleHeader = rawMsg.match(
    /^(?:pesagem|balan[cç]a)\s+(?:do|da|de)\s+([^\n:]+?)(?:\s*:\s*|\s+-\s+|\n)([\s\S]+)$/i
  );
  if (explicitScaleHeader) {
    const custName = explicitScaleHeader[1].trim();
    const itemsBlob = explicitScaleHeader[2];
    const segs = itemsBlob
      .split(/(?:,(?!\d)|[;\n])+|\s+e\s+(?=[a-zA-ZÀ-ÿ]+\s+(?:deu\s+|pesou\s+)?\d|\d)/i)
      .map((s) => s.trim())
      .filter(Boolean);
    const weights: Array<{ fruitName: string; weightKg: number }> = [];
    for (const seg of segs) {
      const f = findBestFruitMatch(seg, state.fruits);
      const kgM = normalizeText(seg).match(/(\d+(?:[.,]\d+)?)\s*(kg|quilos?|kilos?|g|gramas)?\b/);
      if (f && kgM) {
        let w = parseBRNumber(kgM[1]) || 0;
        if (kgM[2]?.startsWith("g") && w >= 50) w = w / 1000;
        if (w > 0) weights.push({ fruitName: f.name, weightKg: w });
      }
    }
    if (weights.length > 0) {
      return await toolWeighOrderItems(env, { customerName: custName, weights });
    }
  }

  // Natural sentence weighing ("A manga tommy do Vitor Davi deu 1,840 kg", "abacate da Maria pesou 1,35 kg")
  const hasMoneyCue = /\b(reais|real|conto|pila|paguei|custou|comprei|peguei)\b|r\$/.test(
    norm
  );
  const hasKgCue = /\b\d+(?:[.,]\d+)?\s*(?:kg|kgs|quilos?|kilos?)\b/.test(norm);
  if (
    !hasMoneyCue &&
    hasKgCue &&
    (/\b(pesou|balanca|pesagem)\b/.test(norm) ||
      (/\b(do|da|pro|pra)\s+[a-z]{3,}/.test(norm) && /\b(deu|ficou|deu\s+em)\b/.test(norm)))
  ) {
    const matchedCustomer = findBestOrderForCustomer(fairOrders, rawMsg, null);
    if (matchedCustomer.order || matchedCustomer.candidates.length > 1) {
      // Split if multiple items weighed in same sentence ("a manga do Vitor Davi deu 1,840 kg e o limao deu 0,520 kg")
      const clausesW = rawMsg.split(/\s+e\s+(?=(?:a\s+|o\s+)?[a-zA-ZÀ-ÿ])/i);
      const weights: Array<{ fruitName: string; weightKg: number }> = [];
      for (const cl of clausesW) {
        const f = findBestFruitMatch(cl, state.fruits);
        const kgM = normalizeText(cl).match(
          /(\d+(?:[.,]\d+)?)\s*(?:kg|kgs|quilos?|kilos?)\b/
        );
        if (f && kgM) {
          const w = parseBRNumber(kgM[1]) || 0;
          if (w > 0) weights.push({ fruitName: f.name, weightKg: w });
        }
      }
      if (weights.length > 0) {
        return await toolWeighOrderItems(env, {
          customerName: matchedCustomer.order?.customerName,
          weights,
        });
      }
    }
  }

  // 4d. Order Payment / Delivery Status Write-off ("O Marcelo já pagou no Pix", "Marca o pedido do Vitor Davi como pago e entregue", "Pedido da Maria entregue")
  const hasPayVerb =
    /\b(pagou|ta\s+pago|esta\s+pago|marcar?\s+(?:como\s+)?pago|baixa\s+no\s+pagamento|recebi\s+o\s+pix|fez\s+o\s+pix)\b/.test(
      norm
    );
  const hasDeliverVerb =
    /\b(ja\s+entreguei|foi\s+entregue|pedido\s+.+\s+entregue|marcar?\s+(?:como\s+)?entregue|entrega\s+concluida)\b/.test(
      norm
    );
  if (hasPayVerb || hasDeliverVerb) {
    const paymentMethod: Order["paymentMethod"] = /\bdinheiro|especie\b/.test(norm)
      ? "cash"
      : /\bcartao|credito|debito\b/.test(norm)
      ? "card"
      : "pix";
    return await toolUpdateOrderPaymentOrStatus(env, {
      customerName: rawMsg,
      markPaid: hasPayVerb,
      paymentMethod: hasPayVerb ? paymentMethod : undefined,
      markDelivered: hasDeliverVerb,
    });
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

  // 8. WhatsApp / Quick Order Importer ("Pedido da Maria: Oi Bibi! Quero 2kg de laranja, 10 bananas prata não muito madura...")
  const parsedWaOrder = parseWhatsAppOrderText(rawMsg, state);
  if (parsedWaOrder) {
    return await toolRegisterOrder(env, parsedWaOrder);
  }

  // 8b. Machine Learning Classifier Routing for user-taught / colloquial expressions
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
  const clauses = rawMsg
    .split(/[;\n]+|\s+e\s+(?=(?:comprei|peguei|paguei|\d+\s*(?:kg|band|un|cx|caix|saco|maco|penca)))/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const replies: string[] = [];
  for (const clause of clauses) {
    // Check variety disambiguation BEFORE auto-picking!
    const ambig = detectFruitDisambiguation(clause, state.fruits);
    const nums = extractNumbersFromClause(clause);
    const hasQtyOrPrice =
      nums.weightKg !== null ||
      nums.quantityUnits !== null ||
      nums.totalPrice !== null ||
      nums.unitPrice !== null;

    if (ambig && ambig.length >= 2 && hasQtyOrPrice) {
      for (const cand of ambig) {
        env.disambiguationOptions.push({
          emoji: cand.emoji,
          label: cand.name,
          commandText: buildDisambiguatedClause(clause, ambig, cand),
        });
      }
      replies.push(
        `🤔 Encontrei **${ambig.length} variedades** no catálogo (${ambig
          .map((f) => `${f.emoji} **${f.name}**`)
          .join(" ou ")}). Toque abaixo em qual delas você comprou para eu lançar certinho:`
      );
      continue;
    }

    const fruit = findBestFruitMatch(clause, state.fruits);

    if (fruit && !hasQtyOrPrice) {
      env.context.lastFruitId = fruit.id;
      env.context.lastFruitName = fruit.name;
      const q = buildShoppingAndFinancialSummary(state, fair, "fruit", fruit.name);
      replies.push(
        `${q.text}\n\n💡 *Pode falar quanto pagou e a quantidade (ex: "paguei 30 em 4 bandejas") que já lanço direto nela!*`
      );
      continue;
    }

    if (hasQtyOrPrice && (fruit || env.context.lastFruitId)) {
      const prevRaw = env.rawUserMessage;
      env.rawUserMessage = clause;
      const res = await toolRegisterPurchase(env, {
        fruitName: fruit ? fruit.name : undefined,
        weightKg: nums.weightKg,
        quantityUnits: nums.quantityUnits,
        containerCount: nums.containerCount,
        containerName: nums.containerName,
        totalPrice: nums.totalPrice,
        unitPrice: nums.unitPrice,
      });
      env.rawUserMessage = prevRaw;
      replies.push(res);
    }
  }

  if (replies.length > 0) {
    return replies.join("\n\n");
  }

  return [
    "Não consegui entender todos os dados do lançamento. Você pode falar comigo assim:",
    "• **Compra na Ceasa:** *\"Comprei 4 bandejas de morango por 30 reais\"* ou *\"2 caixas de morango por 56\"*",
    "• **Pesagem na Balança:** *\"A manga tommy do Vitor Davi deu 1,840 kg\"*",
    "• **Baixa de Pix / Entrega:** *\"O Marcelo já pagou no Pix\"* ou *\"Pedido da Maria entregue\"*",
    "• **Pedido do WhatsApp:** *\"Pedido da Maria: 2kg laranja, 10 bananas prata não muito madura\"*",
    "• **Consulta Ceasa c/ Teto:** *\"O que falta comprar hoje?\"* ou *\"Como tá o caixa?\"*",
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
    disambiguationOptions: [],
    context: { ...(req.context || {}) },
    rawUserMessage: req.message,
    usedMl: false,
    mlConfidence: null,
    mlPredictedIntent: null,
    activeModel: null,
  };

  // 1. Atomic Batch Confirmation Mode ("Confirmar e Lançar Todos" from Batch Preview Card)
  if (Array.isArray(req.confirmBatchItems) && req.confirmBatchItems.length > 0) {
    const replies: string[] = [];
    for (const item of req.confirmBatchItems) {
      const r = await toolRegisterPurchase(env, {
        fruitName: item.fruitId,
        quantityUnits: item.quantityUnits,
        weightKg: item.weightKg,
        totalPrice: item.totalPrice,
      });
      replies.push(r);
    }
    return {
      reply: `✅ **Lote confirmado! ${req.confirmBatchItems.length} compras lançadas de uma só vez:**\n\n${replies.join(
        "\n\n"
      )}`,
      engine: "native",
      activeModel: "batch_confirmed",
      actions: env.actions,
      context: env.context,
      suggestions: ["Como tá o caixa de hoje?", "O que falta comprar hoje?"],
    };
  }

  // 2. Batch Pre-Check / Simulation Mode ("conferir: ..." or previewBatchOnly toggle)
  const rawTrim = (req.message || "").trim();
  if (
    req.previewBatchOnly ||
    /^(?:conferir|simular|lista\s+ceasa)\s*:/i.test(rawTrim)
  ) {
    const items = buildBatchPreviewItems(rawTrim, state);
    if (items.length > 0) {
      const totalSpend = roundCurrency(
        items.reduce((acc, it) => acc + it.totalPrice, 0)
      );
      return {
        reply: `📋 **Pré-Conferência de Lote (${items.length} ${
          items.length === 1 ? "compra detectada" : "compras detectadas"
        } — Total ${formatBRL(
          totalSpend
        )}):**\nConfira os custos unitários calculados abaixo e toque em **Confirmar e Lançar Todos** para gravar na feira!`,
        engine: "native",
        activeModel: "batch_preview",
        actions: [],
        batchPreview: { items, totalSpend },
        context: env.context,
        suggestions: ["O que falta comprar hoje?", "Como tá o caixa de hoje?"],
      };
    }
  }

  const { key: geminiKey } = getActiveGeminiKey(state);
  let reply = "";
  let engine: "gemini" | "native" | "ml_hybrid" = "native";

  if (req.imageDataUrl && !geminiKey) {
    reply =
      "📸 Para ler **fotos de notas e anotações em papel (OCR com Visão)**, ative sua chave gratuita do **Google Gemini** clicando no botão **\"Motor Gemini\"** no topo desta aba! Enquanto isso, você já pode digitar ou usar o **microfone de voz** normalmente.";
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
        engine = env.usedMl ? "ml_hybrid" : "native";
      }
    }
  } else {
    reply = await runNativeAssistant(req, env);
    engine = env.usedMl ? "ml_hybrid" : "native";
  }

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
    activeModel:
      env.activeModel || (env.usedMl ? "ml_hybrid" : "native_pt_phonetic"),
    mlConfidence: env.mlConfidence,
    mlPredictedIntent: env.mlPredictedIntent,
    actions: env.actions,
    disambiguationOptions:
      env.disambiguationOptions.length > 0
        ? env.disambiguationOptions
        : undefined,
    context: env.context,
    suggestions: suggestions.slice(0, 4),
  };
}
