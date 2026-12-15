import crypto from "crypto";
import {
  AiLearningState,
  DatabaseState,
  ExtraExpense,
  FruitItem,
  LearnedFruitAlias,
  LearnedIntent,
  normalizeText,
  PurchaseBatch,
  SALE_UNIT_SHORT,
} from "../shared/schema.js";
import { AiTeachRequest } from "../shared/aiTypes.js";

export function createDefaultAiLearning(): AiLearningState {
  return {
    fruitAliases: [],
    trainingExamples: [],
    customNotes: [],
    stats: {
      totalInteractions: 0,
      confirmedActions: 0,
      undoneActions: 0,
      positiveFeedbackCount: 0,
      explicitTeachCount: 0,
    },
  };
}

export function ensureAiLearning(draft: DatabaseState): AiLearningState {
  if (!draft.aiLearning) {
    draft.aiLearning = createDefaultAiLearning();
  }
  if (!Array.isArray(draft.aiLearning.fruitAliases)) {
    draft.aiLearning.fruitAliases = [];
  }
  if (!Array.isArray(draft.aiLearning.trainingExamples)) {
    draft.aiLearning.trainingExamples = [];
  }
  if (!Array.isArray(draft.aiLearning.customNotes)) {
    draft.aiLearning.customNotes = [];
  }
  if (!draft.aiLearning.stats) {
    draft.aiLearning.stats = createDefaultAiLearning().stats;
  }
  return draft.aiLearning;
}

// ============================================================================
// FEATURE EXTRACTION & MULTINOMIAL NAIVE BAYES CLASSIFIER (UNIGRAMS + BIGRAMS)
// ============================================================================

const SEED_CORPUS: Array<{ text: string; intent: LearnedIntent }> = [
  // purchase
  { text: "comprei 4 bandejas de morango por 30 reais", intent: "purchase" },
  { text: "paguei 52,50 e deu 15 kg de banana", intent: "purchase" },
  { text: "peguei 2 caixas por 80 conto", intent: "purchase" },
  { text: "arrematei 10 unidades a 4 reais cada", intent: "purchase" },
  { text: "saiu por 45 reais o lote com 12 quilos", intent: "purchase" },
  { text: "fechei 3 sacos por 90 reais no galpao", intent: "purchase" },
  { text: "trouxe 8 kg custou 32", intent: "purchase" },
  // expense
  { text: "gastei 35 de gasolina pra ir na ceasa", intent: "expense" },
  { text: "paguei 20 reais de sacolas e embalagens", intent: "expense" },
  { text: "dei 50 conto pro ajudante carregar", intent: "expense" },
  { text: "estacionamento e pedagio deu 15 reais", intent: "expense" },
  { text: "comprei etiquetas adesivas e potes vazios 28 reais", intent: "expense" },
  { text: "frete do motoboy 40 reais", intent: "expense" },
  // waste
  { text: "estragou 2 kg de mamao maduro demais", intent: "waste" },
  { text: "perdemos 1 bandeja amassada no transporte", intent: "waste" },
  { text: "deu ruim em 3 unidades apodreceu", intent: "waste" },
  { text: "joguei fora 1,5 kg que mofou", intent: "waste" },
  { text: "tiramos 2 kg pra consumo de casa familia", intent: "waste" },
  // prep
  { text: "cortei 2 kg de manga e rendeu 3 potes", intent: "prep" },
  { text: "piquei 4 quilos e fizemos 7 pacotes cortados", intent: "prep" },
  { text: "descasquei 3 abacaxis viraram 6 potinhos", intent: "prep" },
  // out_of_stock
  { text: "nao tinha murici hoje na ceasa", intent: "out_of_stock" },
  { text: "faltou acerola nao achei em nenhum box", intent: "out_of_stock" },
  { text: "acabou o caqui esta em falta", intent: "out_of_stock" },
  { text: "nao encontrei goiaba boa hoje", intent: "out_of_stock" },
  { text: "sem kiwi na feira hoje", intent: "out_of_stock" },
  { text: "nao consegui comprar a banana prata do vitor davi", intent: "out_of_stock" },
  { text: "nao deu pra comprar pegar o morango da maria", intent: "out_of_stock" },
  { text: "da baixa na banana do davi nao consegui pegar", intent: "out_of_stock" },
  { text: "coloca em falta tira do pedido do cliente", intent: "out_of_stock" },
  { text: "ficou faltando a manga pra cristiane", intent: "out_of_stock" },
  // query_shopping
  { text: "o que falta comprar hoje na ceasa", intent: "query_shopping" },
  { text: "me mostra a lista de compras pendente", intent: "query_shopping" },
  { text: "quais frutas ainda preciso pegar", intent: "query_shopping" },
  // query_financial
  { text: "como ta o caixa e o lucro de hoje", intent: "query_financial" },
  { text: "quanto ja gastei ate agora na feira", intent: "query_financial" },
  { text: "qual o resumo financeiro e faturamento", intent: "query_financial" },
  // price_update
  { text: "pode subir o preco sugerido", intent: "price_update" },
  { text: "aplica esse novo valor no catalogo", intent: "price_update" },
  { text: "muda o preco de venda para 12 reais", intent: "price_update" },
  // undo
  { text: "desfaz esse ultimo lancamento errei", intent: "undo" },
  { text: "apaga o ultimo registro cancela", intent: "undo" },
];

export function extractMLFeatures(rawText: string): string[] {
  let norm = normalizeText(rawText);

  // Semantic normalization of numeric entities so patterns generalize across numbers!
  norm = norm
    .replace(/r\$\s*\d+(?:[.,]\d+)?/g, " _money_ ")
    .replace(/\d+(?:[.,]\d+)?\s*(?:reais?|conto|contos|pila)\b/g, " _money_ ")
    .replace(/\d+(?:[.,]\d+)?\s*(?:kg|kgs|quilos?|kilos?)\b/g, " _kg_ ")
    .replace(
      /\d+(?:[.,]\d+)?\s*(?:bandejas?|band|un|und|unidades?|caixas?|cx|potes?|pacotes?|sacos?|macos?|pencas?)\b/g,
      " _unitqty_ "
    )
    .replace(/\b\d+(?:[.,]\d+)?\b/g, " _num_ ")
    .replace(/[^a-z_]+/g, " ")
    .trim();

  const tokens = norm.split(/\s+/).filter((t) => t.length >= 2);
  const features: string[] = [...tokens];

  // Add bigrams to capture expressions like "nao_tinha", "deu_ruim", "saiu_por", "gastei__money_"
  for (let i = 0; i < tokens.length - 1; i++) {
    features.push(`${tokens[i]}__${tokens[i + 1]}`);
  }

  return features;
}

export interface IntentPrediction {
  intent: LearnedIntent;
  confidence: number;
  runnerUpConfidence: number;
  matchedPersonalExample?: {
    text: string;
    fruitId?: string | null;
    expenseCategory?: ExtraExpense["category"] | null;
  };
}

export function predictIntentML(
  text: string,
  learning: AiLearningState | undefined
): IntentPrediction {
  const features = extractMLFeatures(text);
  const classes: LearnedIntent[] = [
    "purchase",
    "expense",
    "waste",
    "prep",
    "out_of_stock",
    "query_shopping",
    "query_financial",
    "price_update",
    "undo",
  ];

  const classDocWeights = new Map<LearnedIntent, number>();
  const classTokenCounts = new Map<LearnedIntent, Map<string, number>>();
  const classTotalTokens = new Map<LearnedIntent, number>();
  const vocab = new Set<string>();

  for (const c of classes) {
    classDocWeights.set(c, 0);
    classTokenCounts.set(c, new Map());
    classTotalTokens.set(c, 0);
  }

  const addDoc = (docText: string, intent: LearnedIntent, weight: number) => {
    if (!classDocWeights.has(intent) || weight <= 0) return;
    const feats = extractMLFeatures(docText);
    if (feats.length === 0) return;

    classDocWeights.set(intent, (classDocWeights.get(intent) || 0) + weight);
    const tMap = classTokenCounts.get(intent)!;
    for (const f of feats) {
      vocab.add(f);
      tMap.set(f, (tMap.get(f) || 0) + weight);
      classTotalTokens.set(intent, (classTotalTokens.get(intent) || 0) + weight);
    }
  };

  for (const s of SEED_CORPUS) {
    addDoc(s.text, s.intent, 1.0);
  }

  const userExamples = learning?.trainingExamples || [];
  let bestPersonalSim = 0;
  let matchedPersonalExample: IntentPrediction["matchedPersonalExample"];
  const inputSet = new Set(features);

  for (const ex of userExamples) {
    addDoc(ex.text, ex.intent, Math.max(0.5, ex.weight));

    // Jaccard similarity against personal taught examples to recover associated expenseCategory / fruitId
    const exFeats = extractMLFeatures(ex.text);
    if (exFeats.length > 0 && inputSet.size > 0) {
      let inter = 0;
      for (const f of exFeats) {
        if (inputSet.has(f)) inter++;
      }
      const sim = inter / (inputSet.size + exFeats.length - inter);
      if (sim > bestPersonalSim && sim >= 0.35) {
        bestPersonalSim = sim;
        matchedPersonalExample = {
          text: ex.text,
          fruitId: ex.fruitId,
          expenseCategory: ex.expenseCategory,
        };
      }
    }
  }

  const totalDocsWeight =
    Array.from(classDocWeights.values()).reduce((a, b) => a + b, 0) || 1;
  const vocabSize = Math.max(1, vocab.size);
  const alpha = 0.45; // Laplace smoothing

  const logScores: Array<{ intent: LearnedIntent; logScore: number }> = [];
  for (const c of classes) {
    const prior =
      ((classDocWeights.get(c) || 0) + alpha) /
      (totalDocsWeight + alpha * classes.length);
    let logProb = Math.log(prior);

    const tMap = classTokenCounts.get(c)!;
    const denom = (classTotalTokens.get(c) || 0) + alpha * vocabSize;

    for (const f of features) {
      const count = tMap.get(f) || 0;
      logProb += Math.log((count + alpha) / denom);
    }
    logScores.push({ intent: c, logScore: logProb });
  }

  logScores.sort((a, b) => b.logScore - a.logScore);
  const maxLog = logScores[0].logScore;
  const expScores = logScores.map((s) => ({
    intent: s.intent,
    exp: Math.exp(Math.max(-50, s.logScore - maxLog)),
  }));
  const sumExp = expScores.reduce((acc, s) => acc + s.exp, 0) || 1;

  const topProb = expScores[0].exp / sumExp;
  const secondProb = (expScores[1]?.exp || 0) / sumExp;

  return {
    intent: expScores[0].intent,
    confidence: Number(topProb.toFixed(3)),
    runnerUpConfidence: Number(secondProb.toFixed(3)),
    matchedPersonalExample,
  };
}

// ============================================================================
// LEARNED ALIASES & HISTORICAL PURCHASE ANOMALY DETECTOR
// ============================================================================

export function resolveLearnedFruitAlias(
  query: string,
  fruits: FruitItem[],
  learning: AiLearningState | undefined
): FruitItem | null {
  if (!learning || !learning.fruitAliases?.length) return null;
  const qNorm = ` ${normalizeText(query).replace(/[^a-z0-9\s]/g, " ")} `;

  // Check longest aliases first
  const sorted = [...learning.fruitAliases].sort(
    (a, b) => b.alias.length - a.alias.length
  );

  for (const entry of sorted) {
    if (!entry.alias) continue;
    const escaped = entry.alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}s?\\b`, "i");
    if (re.test(qNorm)) {
      const found = fruits.find(
        (f) => f.id === entry.fruitId && f.active !== false
      );
      if (found) return found;
    }
  }
  return null;
}

export function checkHistoricalCostAnomaly(
  batches: PurchaseBatch[],
  fruit: FruitItem,
  newUnitCost: number | null,
  excludeBatchId?: string
): string | null {
  if (!newUnitCost || newUnitCost <= 0) return null;

  const pastCosts: number[] = [];
  for (const b of batches) {
    if (b.fruitId !== fruit.id || b.id === excludeBatchId) continue;
    const c =
      fruit.saleUnit === "kg" ? b.costPerKg : b.costPerUnit ?? b.costPerKg;
    if (c && c > 0) pastCosts.push(c);
  }

  if (pastCosts.length < 2) return null;

  const avg = pastCosts.reduce((a, b) => a + b, 0) / pastCosts.length;
  if (avg <= 0) return null;

  const ratio = newUnitCost / avg;
  const unit = SALE_UNIT_SHORT[fruit.saleUnit];
  const fmt = (v: number) =>
    new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
    }).format(v);

  if (ratio >= 2.25) {
    return ` 🧠 *Alerta de aprendizado:* você costuma pagar em média **${fmt(
      avg
    )}/${unit}** em ${
      fruit.name
    }, e agora saiu a **${fmt(
      newUnitCost
    )}/${unit}** (${ratio.toFixed(
      1
    )}x acima do seu padrão). Se foi erro do microfone/digitação, diga *"na verdade foi X reais"*!`;
  }

  if (ratio <= 0.38) {
    return ` 🧠 *Nota:* custo de **${fmt(
      newUnitCost
    )}/${unit}** ficou bem abaixo da sua média histórica (**${fmt(
      avg
    )}/${unit}**). Excelente negócio — ou se faltou um zero, é só corrigir!`;
  }

  return null;
}

// ============================================================================
// CONTINUOUS ONLINE LEARNING MUTATORS
// ============================================================================

export function recordLearnedInteraction(
  draft: DatabaseState,
  params: {
    text: string;
    intent: LearnedIntent;
    fruitId?: string | null;
    expenseCategory?: ExtraExpense["category"] | null;
    actionEntityId?: string | null;
    weight?: number;
  }
) {
  const cleanText = (params.text || "").trim();
  if (cleanText.length < 3) return;

  const learning = ensureAiLearning(draft);
  learning.stats.totalInteractions += 1;
  learning.stats.confirmedActions += 1;

  const norm = normalizeText(cleanText);
  const existing = learning.trainingExamples.find(
    (ex) => normalizeText(ex.text) === norm && ex.intent === params.intent
  );

  if (existing) {
    existing.weight = Math.min(8, existing.weight + (params.weight ?? 0.5));
    existing.actionEntityId = params.actionEntityId ?? existing.actionEntityId;
    if (params.fruitId) existing.fruitId = params.fruitId;
  } else {
    learning.trainingExamples.unshift({
      id: crypto.randomUUID(),
      text: cleanText.slice(0, 220),
      intent: params.intent,
      fruitId: params.fruitId ?? null,
      expenseCategory: params.expenseCategory ?? null,
      weight: params.weight ?? 1.25,
      actionEntityId: params.actionEntityId ?? null,
      createdAt: new Date().toISOString(),
    });
  }

  // If an alias was used in this confirmed interaction, increment its usage count
  if (params.fruitId) {
    for (const al of learning.fruitAliases) {
      if (al.fruitId === params.fruitId && norm.includes(al.alias)) {
        al.usesCount += 1;
      }
    }
  }

  // Keep memory compact (top/most recent 280 examples)
  if (learning.trainingExamples.length > 280) {
    learning.trainingExamples.sort((a, b) => b.weight - a.weight);
    learning.trainingExamples = learning.trainingExamples.slice(0, 250);
  }
}

export function penalizeUndoneLearning(draft: DatabaseState, entityId: string) {
  const learning = ensureAiLearning(draft);
  learning.stats.undoneActions += 1;
  learning.trainingExamples = learning.trainingExamples.filter(
    (ex) => ex.actionEntityId !== entityId
  );
}

export function applyExplicitTeaching(
  draft: DatabaseState,
  req: AiTeachRequest
): { summary: string; learnedAlias?: LearnedFruitAlias } {
  const learning = ensureAiLearning(draft);
  learning.stats.explicitTeachCount += 1;
  const parts: string[] = [];
  let learnedAlias: LearnedFruitAlias | undefined;

  if (req.alias && req.fruitId) {
    const fruit = draft.fruits.find((f) => f.id === req.fruitId);
    const normAlias = normalizeText(req.alias)
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (fruit && normAlias.length >= 2) {
      const existing = learning.fruitAliases.find((a) => a.alias === normAlias);
      if (existing) {
        existing.fruitId = fruit.id;
        existing.fruitName = fruit.name;
        existing.displayAlias = req.alias.trim();
        existing.usesCount += 1;
        existing.source = "explicit";
        learnedAlias = existing;
      } else {
        learnedAlias = {
          alias: normAlias,
          displayAlias: req.alias.trim(),
          fruitId: fruit.id,
          fruitName: fruit.name,
          usesCount: 1,
          source: "explicit",
          createdAt: new Date().toISOString(),
        };
        learning.fruitAliases.unshift(learnedAlias);
      }
      parts.push(
        `apelido **"${req.alias.trim()}"** → ${fruit.emoji} **${fruit.name}**`
      );
    }
  }

  if (req.phrase && req.phrase.trim() && req.intent) {
    learning.trainingExamples.unshift({
      id: crypto.randomUUID(),
      text: req.phrase.trim().slice(0, 220),
      intent: req.intent,
      fruitId: req.fruitId ?? null,
      expenseCategory: req.expenseCategory ?? null,
      weight: 4.0, // High priority for human-taught examples!
      createdAt: new Date().toISOString(),
    });
    parts.push(`padrão de frase **"${req.phrase.trim()}"** (${req.intent})`);
  }

  if (req.customNote && req.customNote.trim()) {
    const note = req.customNote.trim().slice(0, 240);
    if (!learning.customNotes.includes(note)) {
      learning.customNotes.unshift(note);
      if (learning.customNotes.length > 30) {
        learning.customNotes = learning.customNotes.slice(0, 30);
      }
    }
    parts.push(`preferência **"${note}"**`);
  }

  return {
    summary:
      parts.length > 0
        ? `🧠 Aprendido e salvo na memória! Agora já sei: ${parts.join(" e ")}.`
        : "🧠 Memória da Bibi IA atualizada!",
    learnedAlias,
  };
}

export function buildGeminiLearningContext(
  learning: AiLearningState | undefined
): string {
  if (!learning) return "";
  const lines: string[] = [];

  if (learning.fruitAliases.length > 0) {
    const aliasText = learning.fruitAliases
      .slice(0, 30)
      .map((a) => `"${a.displayAlias}" = ${a.fruitName}`)
      .join("; ");
    lines.push(`Gírias/apelidos de frutas aprendidos com o casal: ${aliasText}.`);
  }

  if (learning.customNotes.length > 0) {
    lines.push(
      `Preferências e instruções ensinadas pelo casal: ${learning.customNotes
        .slice(0, 10)
        .join(" | ")}.`
    );
  }

  if (learning.trainingExamples.length > 0) {
    const topEx = [...learning.trainingExamples]
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 10)
      .map((e) => `"${e.text}" -> ${e.intent}`)
      .join("; ");
    lines.push(`Exemplos reais de como eles falam: ${topEx}.`);
  }

  return lines.length > 0
    ? `\nMEMÓRIA DE APRENDIZADO CONTÍNUO DO CASAL:\n${lines.join("\n")}\n`
    : "";
}
