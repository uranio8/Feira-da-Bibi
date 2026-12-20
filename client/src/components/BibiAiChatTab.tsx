import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Brain,
  Camera,
  Check,
  ClipboardCheck,
  ExternalLink,
  GraduationCap,
  KeyRound,
  Loader2,
  Mic,
  MicOff,
  Package,
  RotateCcw,
  Scale,
  Send,
  ShoppingCart,
  Sparkles,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import {
  FairCycle,
  GeminiModelTier,
  isPendingScaleWeight,
  LearnedIntent,
  roundCurrency,
  SALE_UNIT_SHORT,
} from "@shared/schema";
import { FruitFairSummary } from "@shared/analytics";
import {
  AiBatchPreviewItem,
  AiChatHistoryTurn,
  AiChatResponse,
  AiConversationContext,
  AiDisambiguationOption,
  AiExecutedAction,
} from "@shared/aiTypes";
import {
  AdminStateResponse,
  apiRequest,
  compressImageToDataUrl,
  formatCurrency,
  formatQty,
  openWhatsAppChat,
} from "@/lib/api";

interface BibiAiChatTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  fruitSummaries: FruitFairSummary[];
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: "success" | "error") => void;
}

interface ChatUiMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  imagePreview?: string | null;
  engine?: "gemini" | "native" | "ml_hybrid";
  activeModel?: string | null;
  mlPredictedIntent?: LearnedIntent | null;
  userPromptForFeedback?: string;
  feedbackGiven?: "up" | "taught";
  actions?: AiExecutedAction[];
  disambiguationOptions?: AiDisambiguationOption[];
  batchPreview?: {
    items: AiBatchPreviewItem[];
    totalSpend: number;
    confirmed?: boolean;
  } | null;
  createdAt: string;
}

const INTENT_LABELS: Record<LearnedIntent, string> = {
  purchase: "Compra na Ceasa",
  expense: "Gasto Extra (Frete/Sacola/etc.)",
  waste: "Quebra / Perda de Estoque",
  prep: "Corte / Potes Cortados",
  out_of_stock: "Faltou na Ceasa (Em falta)",
  weigh_order: "Pesagem na Balança (Separar Pedido)",
  payment_status: "Baixa de Pagamento Pix / Entrega",
  query_shopping: "Consultar O Que Falta Comprar",
  query_financial: "Consultar Caixa e Lucro",
  price_update: "Atualizar Preço de Venda",
  undo: "Desfazer Último Lançamento",
};

const GEMINI_TIER_LABELS: Record<
  GeminiModelTier,
  { title: string; desc: string }
> = {
  auto_best: {
    title: "🚀 Automático Inteligente (Recomendado)",
    desc: "Usa Gemini 3.1 Pro / Gemini 3 Flash automaticamente com cache de 0ms e fallback imediato.",
  },
  pro_reasoning: {
    title: "🧠 Máximo Raciocínio (Gemini 3.1 Pro / 2.5 Pro)",
    desc: "Prioriza modelos Pro para textos complexos do WhatsApp, listas longas e fotos manuscritas.",
  },
  flash_fast: {
    title: "⚡ Ultra-Rápido na Ceasa (Gemini 3 Flash)",
    desc: "Menor tempo de resposta possível ao caminhar entre os boxes da Ceasa.",
  },
};

const WELCOME_MESSAGE = (fairName: string): ChatUiMessage => ({
  id: "welcome",
  role: "assistant",
  text: [
    `Olá! Sou a **Bibi IA**, sua copiloto inteligente da **${fairName}** (**Compras + Balança + Pedidos WhatsApp + Aprendizado Fonético 🧠**):`,
    `• **Compras & Caixas:** *"Comprei 4 bandejas de morango por 30"* ou *"Aprende que 1 caixa de morango vem 4 bandejas"*`,
    `• **Correção Natural:** *"Errei, foram 5 bandejas e não 4"* ou *"Não foi 30, foi 28"*`,
    `• **Mãos na Balança:** *"A manga tommy do Vitor Davi deu 1,840 kg"* (pesa, separa e gera botão da conta + Pix!)`,
    `• **Baixa Rápida:** *"O Marcelo já pagou no Pix"* ou *"Pedido da Maria entregue"*`,
    `• **Importar do WhatsApp:** *"Pedido da Maria: 2kg laranja, 10 bananas prata não muito maduras, meio quilo de limão"*`,
    `• **Consultora Ceasa:** *"O que falta comprar hoje?"* (já mostra o **preço-teto** p/ manter sua margem e observações dos clientes!)`,
  ].join("\n"),
  createdAt: new Date().toISOString(),
});

function renderFormattedText(text: string) {
  const lines = text.split("\n");
  return lines.map((line, idx) => {
    const parts = line.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
    return (
      <p key={idx} className={idx > 0 ? "mt-1.5" : ""}>
        {parts.map((part, i) => {
          if (part.startsWith("**") && part.endsWith("**")) {
            return (
              <strong key={i} className="font-extrabold">
                {part.slice(2, -2)}
              </strong>
            );
          }
          if (part.startsWith("*") && part.endsWith("*")) {
            return (
              <em key={i} className="italic opacity-90">
                {part.slice(1, -1)}
              </em>
            );
          }
          return <React.Fragment key={i}>{part}</React.Fragment>;
        })}
      </p>
    );
  });
}

export function BibiAiChatTab({
  state,
  activeFair,
  fruitSummaries,
  onRefresh,
  notify,
}: BibiAiChatTabProps) {
  const storageKey = `bibi_ai_chat_v2_${activeFair.id}`;

  const [messages, setMessages] = useState<ChatUiMessage[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.messages) && parsed.messages.length > 0) {
          return parsed.messages;
        }
      }
    } catch {}
    return [WELCOME_MESSAGE(activeFair.name)];
  });

  const [aiContext, setAiContext] = useState<AiConversationContext>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.context) return parsed.context;
      }
    } catch {}
    return {};
  });

  const [suggestions, setSuggestions] = useState<string[]>([
    "O que falta comprar hoje?",
    "Como tá o caixa de hoje?",
    "Comprei 4 bandejas de morango por 30 reais",
  ]);

  const [input, setInput] = useState("");
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [autoSendVoice, setAutoSendVoice] = useState(true);
  const [previewBatchOnly, setPreviewBatchOnly] = useState(false);
  const [showKeyConfig, setShowKeyConfig] = useState(false);
  const [showBrainPanel, setShowBrainPanel] = useState(false);

  // Explicit teaching form states
  const [teachAlias, setTeachAlias] = useState("");
  const [teachFruitId, setTeachFruitId] = useState("");
  const [teachPhrase, setTeachPhrase] = useState("");
  const [teachIntent, setTeachIntent] = useState<LearnedIntent>("purchase");
  const [boxContainer, setBoxContainer] = useState("caixa");
  const [boxFruitId, setBoxFruitId] = useState("");
  const [boxQtyStr, setBoxQtyStr] = useState("");
  const [boxTargetUnit, setBoxTargetUnit] = useState<"kg" | "unit">("unit");
  const [savingTeach, setSavingTeach] = useState(false);

  const [apiKeyInput, setApiKeyInput] = useState("");
  const [modelTier, setModelTier] = useState<GeminiModelTier>(
    state.settings.geminiModelPreference || "auto_best"
  );
  const [savingKey, setSavingKey] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    setModelTier(state.settings.geminiModelPreference || "auto_best");
  }, [state.settings.geminiModelPreference]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.messages) && parsed.messages.length > 0) {
          setMessages(parsed.messages);
          setAiContext(parsed.context || {});
          return;
        }
      }
    } catch {}
    setMessages([WELCOME_MESSAGE(activeFair.name)]);
    setAiContext({});
  }, [storageKey, activeFair.name]);

  useEffect(() => {
    try {
      const lightMessages = messages.slice(-40).map((m) => ({
        ...m,
        imagePreview: m.imagePreview ? "[foto enviada]" : null,
      }));
      localStorage.setItem(
        storageKey,
        JSON.stringify({ messages: lightMessages, context: aiContext })
      );
    } catch {}
  }, [messages, aiContext, storageKey]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const defaultMargin = state.settings.defaultMarginPercent ?? 45;

  const missingToBuy = useMemo(
    () => fruitSummaries.filter((s) => s.missingToBuyQty > 0),
    [fruitSummaries]
  );

  // Customer notes per fruit for active fair
  const customerNotesByFruitId = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const o of state.orders) {
      if (o.fairId !== activeFair.id || o.status === "cancelled") continue;
      const firstName = o.customerName.trim().split(/\s+/)[0] || o.customerName;
      for (const it of o.items) {
        if (!it.outOfStock && it.itemNotes?.trim()) {
          if (!map[it.fruitId]) map[it.fruitId] = [];
          map[it.fruitId].push(`"${it.itemNotes.trim()}" (${firstName})`);
        }
      }
    }
    return map;
  }, [state.orders, activeFair.id]);

  // Pending scale weighing items across active orders ("Mãos na Balança" radar)
  const pendingScaleItems = useMemo(() => {
    const list: Array<{
      orderId: string;
      customerName: string;
      fruitName: string;
      emoji: string;
      orderedDesc: string;
    }> = [];
    for (const o of state.orders) {
      if (o.fairId !== activeFair.id || o.status === "cancelled") continue;
      for (const it of o.items) {
        if (it.outOfStock) continue;
        if (
          isPendingScaleWeight(it) ||
          (it.unit === "kg" && it.actualQty === null && !it.separated)
        ) {
          list.push({
            orderId: o.id,
            customerName: o.customerName,
            fruitName: it.fruitName,
            emoji: it.emoji,
            orderedDesc: `${it.orderedQty} ${
              SALE_UNIT_SHORT[it.orderUnit || it.unit]
            }`,
          });
        }
      }
    }
    return list.slice(0, 8);
  }, [state.orders, activeFair.id]);

  const recentBatches = useMemo(
    () =>
      state.batches
        .filter((b) => b.fairId === activeFair.id)
        .slice(0, 6),
    [state.batches, activeFair.id]
  );

  const hasGemini = Boolean(state.aiConfig?.hasGeminiKey);

  async function sendChatMessage(
    overrideText?: string,
    confirmBatch?: { msgId: string; items: AiBatchPreviewItem[] }
  ) {
    const textToSend = confirmBatch
      ? `✅ Confirmar lançamento de ${confirmBatch.items.length} itens`
      : (overrideText !== undefined ? overrideText : input).trim();
    const imgToSend =
      overrideText !== undefined || confirmBatch ? null : imagePreview;

    if ((!textToSend && !imgToSend) || sending) return;

    const userMsg: ChatUiMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      text: textToSend || "📸 Foto de nota / anotação enviada",
      imagePreview: imgToSend,
      createdAt: new Date().toISOString(),
    };

    const historyForApi: AiChatHistoryTurn[] = messages
      .filter((m) => m.id !== "welcome")
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) =>
      confirmBatch
        ? [
            ...prev.map((m) =>
              m.id === confirmBatch.msgId && m.batchPreview
                ? {
                    ...m,
                    batchPreview: { ...m.batchPreview, confirmed: true },
                  }
                : m
            ),
            userMsg,
          ]
        : [...prev, userMsg]
    );
    if (overrideText === undefined && !confirmBatch) {
      setInput("");
      setImagePreview(null);
    }
    setSending(true);

    try {
      const res = await apiRequest<AiChatResponse>("/api/admin/ai/chat", {
        method: "POST",
        body: JSON.stringify({
          message: confirmBatch ? "" : textToSend,
          fairId: activeFair.id,
          imageDataUrl: imgToSend,
          context: aiContext,
          history: historyForApi,
          previewBatchOnly:
            !confirmBatch && overrideText === undefined && previewBatchOnly,
          confirmBatchItems: confirmBatch?.items,
        }),
      });

      const assistantMsg: ChatUiMessage = {
        id: `a_${Date.now()}`,
        role: "assistant",
        text: res.reply,
        engine: res.engine,
        activeModel: res.activeModel || null,
        mlPredictedIntent: res.mlPredictedIntent || null,
        userPromptForFeedback: confirmBatch ? undefined : textToSend || undefined,
        actions: res.actions,
        disambiguationOptions: res.disambiguationOptions,
        batchPreview: res.batchPreview || null,
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, assistantMsg]);
      setAiContext(res.context || {});
      if (res.suggestions && res.suggestions.length > 0) {
        setSuggestions(res.suggestions);
      }
      if (previewBatchOnly && !confirmBatch) {
        setPreviewBatchOnly(false);
      }

      if (res.actions && res.actions.length > 0) {
        await onRefresh();
      }
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: "assistant",
          text: `⚠️ Ocorreu um erro ao processar: ${
            err?.message || "Verifique sua conexão."
          }`,
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  function toggleVoiceRecording() {
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      notify(
        "Seu navegador não suporta ditado por voz. Use o Chrome ou Safari no celular.",
        "error"
      );
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "pt-BR";
    recognition.interimResults = true;
    recognition.continuous = false;

    let finalTranscript = "";

    recognition.onstart = () => {
      setListening(true);
    };

    recognition.onresult = (event: any) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const tr = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTranscript += tr + " ";
        } else {
          interim += tr;
        }
      }
      setInput((finalTranscript + interim).trim());
    };

    recognition.onerror = (event: any) => {
      setListening(false);
      if (event.error !== "no-speech" && event.error !== "aborted") {
        notify(`Microfone: ${event.error}`, "error");
      }
    };

    recognition.onend = () => {
      setListening(false);
      const clean = finalTranscript.trim();
      if (clean && autoSendVoice) {
        sendChatMessage(clean);
        setInput("");
      }
    };

    recognitionRef.current = recognition;
    recognition.start();
  }

  async function handleImageSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file, 1280, 0.84);
      setImagePreview(compressed);
    } catch (err: any) {
      notify(err?.message || "Erro ao preparar foto.", "error");
    }
  }

  async function handleUndoAction(msgId: string, action: AiExecutedAction) {
    if (busyActionId) return;
    setBusyActionId(action.id);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        "/api/admin/ai/undo",
        {
          method: "POST",
          body: JSON.stringify({ type: action.type, id: action.id }),
        }
      );
      if (res.ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id !== msgId
              ? m
              : {
                  ...m,
                  actions: m.actions?.map((a) =>
                    a.id === action.id ? { ...a, undone: true } : a
                  ),
                }
          )
        );
        await onRefresh();
        notify(res.message);
      } else {
        notify(res.message, "error");
      }
    } catch (err: any) {
      notify(err?.message || "Erro ao desfazer lançamento.", "error");
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleApplySuggestedPrice(action: AiExecutedAction) {
    if (!action.fruitId || !action.suggestedSalePrice || busyActionId) return;
    setBusyActionId(`price_${action.id}`);
    try {
      await apiRequest(`/api/admin/fruits/${action.fruitId}`, {
        method: "PATCH",
        body: JSON.stringify({
          salePrice: action.suggestedSalePrice,
          syncOpenOrdersPrice: true,
          fairId: activeFair.id,
        }),
      });
      await onRefresh();
      notify(
        `Preço de ${action.fruitName} atualizado para ${formatCurrency(
          action.suggestedSalePrice
        )}!`
      );
    } catch (err: any) {
      notify(err?.message || "Erro ao aplicar preço.", "error");
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleSaveGeminiConfig(clearKey = false) {
    setSavingKey(true);
    try {
      const payload: Record<string, any> = {
        geminiModelPreference: modelTier,
      };
      if (clearKey) {
        payload.geminiApiKey = "";
      } else if (apiKeyInput.trim()) {
        payload.geminiApiKey = apiKeyInput.trim();
      }
      await apiRequest("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      await onRefresh();
      setApiKeyInput("");
      setShowKeyConfig(false);
      notify(
        clearKey
          ? "Chave Gemini removida. Usando motor inteligente nativo + ML."
          : "Configuração do Motor Gemini (3.1 Pro / 3 Flash) salva com sucesso!"
      );
    } catch (err: any) {
      notify(err?.message || "Erro ao salvar configuração Gemini.", "error");
    } finally {
      setSavingKey(false);
    }
  }

  function clearConversation() {
    const reset = [WELCOME_MESSAGE(activeFair.name)];
    setMessages(reset);
    setAiContext({});
    localStorage.removeItem(storageKey);
    notify(
      "Histórico da conversa limpo (os lançamentos e o aprendizado continuam salvos)."
    );
  }

  const aiLearning = state.aiLearning;
  const totalMemories =
    (aiLearning?.fruitAliases?.length || 0) +
    (aiLearning?.boxConversions?.length || 0) +
    (aiLearning?.trainingExamples?.length || 0) +
    (aiLearning?.customNotes?.length || 0);
  const confirmedCount = aiLearning?.stats?.confirmedActions || 0;
  const undoneCount = aiLearning?.stats?.undoneActions || 0;
  const accuracyPct =
    confirmedCount + undoneCount > 0
      ? Math.round((confirmedCount / (confirmedCount + undoneCount)) * 100)
      : 100;

  async function handlePositiveFeedback(msg: ChatUiMessage) {
    if (msg.feedbackGiven) return;
    setMessages((prev) =>
      prev.map((m) => (m.id === msg.id ? { ...m, feedbackGiven: "up" } : m))
    );
    try {
      await apiRequest("/api/admin/ai/feedback", {
        method: "POST",
        body: JSON.stringify({
          phrase: msg.userPromptForFeedback || "",
          intent: msg.mlPredictedIntent || undefined,
          fruitId: msg.actions?.[0]?.fruitId || null,
          positive: true,
        }),
      });
      await onRefresh();
      notify("🧠 Bibi IA reforçou esse padrão de mensagem na memória!");
    } catch {}
  }

  async function handleSaveExplicitTeach() {
    const parsedBoxQty = Number(boxQtyStr.replace(",", "."));
    const hasBox = Boolean(boxFruitId && parsedBoxQty > 0);
    if (!teachAlias.trim() && !teachPhrase.trim() && !hasBox) {
      notify(
        "Preencha um apelido, uma conversão de caixa ou uma frase de exemplo.",
        "error"
      );
      return;
    }
    if (teachAlias.trim() && !teachFruitId) {
      notify("Selecione a qual fruta pertence esse apelido.", "error");
      return;
    }
    setSavingTeach(true);
    try {
      const res = await apiRequest<{ summary: string }>("/api/admin/ai/teach", {
        method: "POST",
        body: JSON.stringify({
          alias: teachAlias.trim() || undefined,
          fruitId: teachFruitId || null,
          phrase: teachPhrase.trim() || "",
          intent: teachPhrase.trim() ? teachIntent : undefined,
          boxConversion: hasBox
            ? {
                fruitId: boxFruitId,
                container: boxContainer,
                qtyPerContainer: parsedBoxQty,
                targetUnit: boxTargetUnit,
              }
            : undefined,
        }),
      });
      setTeachAlias("");
      setTeachPhrase("");
      setBoxQtyStr("");
      await onRefresh();
      notify(res.summary.replace(/\*\*/g, ""));
    } catch (err: any) {
      notify(err?.message || "Erro ao ensinar Bibi IA.", "error");
    } finally {
      setSavingTeach(false);
    }
  }

  async function handleDeleteAlias(alias: string) {
    try {
      await apiRequest("/api/admin/ai/learning/alias", {
        method: "DELETE",
        body: JSON.stringify({ alias }),
      });
      await onRefresh();
      notify("Apelido removido da memória.");
    } catch (err: any) {
      notify(err?.message || "Erro ao remover apelido.", "error");
    }
  }

  async function handleDeleteBoxConversion(id: string) {
    try {
      await apiRequest(`/api/admin/ai/learning/box/${id}`, {
        method: "DELETE",
      });
      await onRefresh();
      notify("Conversão de embalagem removida.");
    } catch (err: any) {
      notify(err?.message || "Erro ao remover conversão.", "error");
    }
  }

  const sortedActiveFruits = useMemo(
    () =>
      [...state.fruits]
        .filter((f) => f.active !== false)
        .sort((a, b) =>
          a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" })
        ),
    [state.fruits]
  );

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-brand-leaf text-white flex items-center justify-center shrink-0 shadow-xs">
            <Bot size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
                Bibi IA — Copiloto Ceasa, Balança & Pedidos
              </h2>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                  hasGemini
                    ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                    : "bg-sky-50 text-sky-800 border-sky-200"
                }`}
              >
                {hasGemini
                  ? `✨ ${
                      modelTier === "pro_reasoning"
                        ? "Gemini 3.1 Pro"
                        : modelTier === "flash_fast"
                        ? "Gemini 3 Flash"
                        : "Gemini 3.1 Pro / 3 Flash"
                    } + Visão OCR Ativo`
                  : "⚡ Motor Fonético PT-BR + ML + Voz Ativo"}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Compras na Ceasa, pesagem na balança, baixa de Pix e pedidos
              colados do WhatsApp em{" "}
              <strong className="text-slate-700">{activeFair.name}</strong>.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap self-end sm:self-auto shrink-0">
          <button
            onClick={() => setShowBrainPanel((v) => !v)}
            className={`h-8 px-2.5 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition ${
              showBrainPanel
                ? "bg-brand-leaf text-white border-brand-leaf"
                : "border-emerald-200 bg-emerald-50/80 text-brand-leaf hover:bg-emerald-100"
            }`}
          >
            <Brain size={14} />
            <span>Cérebro ({totalMemories})</span>
          </button>
          <button
            onClick={() => setShowKeyConfig((v) => !v)}
            className="h-8 px-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition"
          >
            <KeyRound size={13} className="text-brand-leaf" />
            <span>
              {hasGemini ? "Motor Gemini 3.1" : "Ativar Gemini 3.1 + OCR"}
            </span>
          </button>
          <button
            onClick={clearConversation}
            title="Limpar conversa"
            className="h-8 px-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-500 text-xs font-bold flex items-center gap-1 transition"
          >
            <Trash2 size={13} />
            <span className="hidden sm:inline">Limpar</span>
          </button>
        </div>
      </div>

      {/* Machine Learning & Adaptive Memory Panel ("Cérebro da Bibi IA") */}
      {showBrainPanel && (
        <div className="bg-white border border-emerald-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Brain size={18} className="text-brand-leaf" />
                Cérebro, Fonética & Memória de Caixas da Bibi IA
              </h3>
              <p className="text-slate-500 mt-0.5">
                Tolerante a barulho de voz na Ceasa (fonética PT-BR), aprende
                apelidos, memoriza quantas bandejas/kg vêm em cada caixa e
                detecta preços fora da média histórica.
              </p>
            </div>
            <button
              onClick={() => setShowBrainPanel(false)}
              className="p-1 text-slate-400 hover:bg-slate-100 rounded-lg"
            >
              <X size={16} />
            </button>
          </div>

          {/* Learning KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
              <span className="text-[11px] text-slate-500 block">
                Frases Aprendidas
              </span>
              <strong className="font-mono text-lg font-extrabold text-slate-900">
                {aiLearning?.trainingExamples?.length || 0}
              </strong>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
              <span className="text-[11px] text-slate-500 block">
                Apelidos & Caixas
              </span>
              <strong className="font-mono text-lg font-extrabold text-brand-leaf">
                {(aiLearning?.fruitAliases?.length || 0) +
                  (aiLearning?.boxConversions?.length || 0)}
              </strong>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
              <span className="text-[11px] text-slate-500 block">
                Taxa de Precisão
              </span>
              <strong className="font-mono text-lg font-extrabold text-emerald-700">
                {accuracyPct}%
              </strong>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
              <span className="text-[11px] text-slate-500 block">
                Treinos Diretos / 👍
              </span>
              <strong className="font-mono text-lg font-extrabold text-slate-900">
                {(aiLearning?.stats?.explicitTeachCount || 0) +
                  (aiLearning?.stats?.positiveFeedbackCount || 0)}
              </strong>
            </div>
          </div>

          {/* Interactive Teaching Forms */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* 1. Teach Fruit Alias */}
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 bg-slate-50/50">
              <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
                <GraduationCap size={15} className="text-brand-leaf" />
                1. Apelido / Gíria de Fruta
              </div>
              <input
                type="text"
                value={teachAlias}
                onChange={(e) => setTeachAlias(e.target.value)}
                placeholder='Ex: "pratinha" ou "tommyzinha"'
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
              />
              <select
                value={teachFruitId}
                onChange={(e) => setTeachFruitId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
              >
                <option value="">Qual fruta é?</option>
                {sortedActiveFruits.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.emoji} {f.name}
                  </option>
                ))}
              </select>
            </div>

            {/* 2. Teach Box / Package Conversion */}
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 bg-slate-50/50">
              <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
                <Package size={15} className="text-brand-leaf" />
                2. Conversão de Caixa / Saco Ceasa
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={boxContainer}
                  onChange={(e) => setBoxContainer(e.target.value)}
                  className="px-2 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold"
                >
                  <option value="caixa">1 Caixa</option>
                  <option value="saco">1 Saco</option>
                  <option value="cacho">1 Cacho</option>
                  <option value="fardo">1 Fardo</option>
                </select>
                <select
                  value={boxFruitId}
                  onChange={(e) => setBoxFruitId(e.target.value)}
                  className="px-2 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                >
                  <option value="">Da fruta...</option>
                  {sortedActiveFruits.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.emoji} {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  inputMode="decimal"
                  value={boxQtyStr}
                  onChange={(e) => setBoxQtyStr(e.target.value)}
                  placeholder="Vem quanto? Ex: 4"
                  className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-mono"
                />
                <select
                  value={boxTargetUnit}
                  onChange={(e) =>
                    setBoxTargetUnit(e.target.value as "kg" | "unit")
                  }
                  className="px-2 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold"
                >
                  <option value="unit">Bandejas / Unid.</option>
                  <option value="kg">Quilos (kg)</option>
                </select>
              </div>
            </div>

            {/* 3. Teach Phrase Intent */}
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 bg-slate-50/50">
              <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
                <Sparkles size={15} className="text-brand-leaf" />
                3. Treinar Frase (ML)
              </div>
              <input
                type="text"
                value={teachPhrase}
                onChange={(e) => setTeachPhrase(e.target.value)}
                placeholder='Ex: "dei 10 conto pro flanelinha"'
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
              />
              <div className="flex items-center gap-2">
                <select
                  value={teachIntent}
                  onChange={(e) =>
                    setTeachIntent(e.target.value as LearnedIntent)
                  }
                  className="flex-1 px-2 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                >
                  {(Object.keys(INTENT_LABELS) as LearnedIntent[]).map((k) => (
                    <option key={k} value={k}>
                      {INTENT_LABELS[k]}
                    </option>
                  ))}
                </select>
                <button
                  disabled={savingTeach}
                  onClick={handleSaveExplicitTeach}
                  className="px-3.5 py-2 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white font-extrabold text-xs shrink-0 disabled:opacity-50 transition"
                >
                  {savingTeach ? "..." : "Salvar"}
                </button>
              </div>
            </div>
          </div>

          {/* Active Learned Aliases & Box Conversions */}
          {((aiLearning?.fruitAliases?.length || 0) > 0 ||
            (aiLearning?.boxConversions?.length || 0) > 0) && (
            <div className="space-y-2">
              <span className="text-[11px] font-extrabold text-slate-700">
                Memórias ativas (apelidos e conversões de caixas):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {aiLearning?.fruitAliases?.map((al) => (
                  <span
                    key={al.alias}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-950 font-bold text-[11px]"
                  >
                    <span>
                      "{al.displayAlias}" → {al.fruitName}
                    </span>
                    <button
                      onClick={() => handleDeleteAlias(al.alias)}
                      className="text-emerald-700 hover:text-rose-600"
                      title="Remover apelido"
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
                {aiLearning?.boxConversions?.map((bx) => (
                  <span
                    key={bx.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-950 font-bold text-[11px]"
                  >
                    <span>
                      📦 1 {bx.container} {bx.fruitName} = {bx.qtyPerContainer}{" "}
                      {bx.targetUnit === "kg" ? "kg" : "un/band."}
                    </span>
                    <button
                      onClick={() => handleDeleteBoxConversion(bx.id)}
                      className="text-amber-700 hover:text-rose-600"
                      title="Remover conversão"
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Upgraded Multi-Tier Gemini 3.1 Pro / 3 Flash Configuration Drawer */}
      {showKeyConfig && (
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 space-y-3.5 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="font-extrabold text-emerald-950 text-sm">
                ✨ Motor Google Gemini 3.1 Pro & Gemini 3 Flash + Visão OCR
              </h3>
              <p className="text-emerald-900/80 mt-0.5">
                Escolha o nível de raciocínio generativo da Bibi IA e configure
                sua chave do Google AI Studio para leitura de fotos de notas
                manuscritas e compreensão avançada.
              </p>
            </div>
            <button
              onClick={() => setShowKeyConfig(false)}
              className="p-1 text-emerald-800 hover:bg-emerald-100 rounded-lg"
            >
              <X size={15} />
            </button>
          </div>

          {/* Model Tier Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(Object.keys(GEMINI_TIER_LABELS) as GeminiModelTier[]).map((t) => {
              const active = modelTier === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setModelTier(t)}
                  className={`text-left p-3 rounded-xl border transition ${
                    active
                      ? "bg-white border-brand-leaf ring-2 ring-brand-leaf/25"
                      : "bg-white/60 border-emerald-200 hover:bg-white"
                  }`}
                >
                  <div className="font-extrabold text-slate-900 text-xs">
                    {GEMINI_TIER_LABELS[t].title}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">
                    {GEMINI_TIER_LABELS[t].desc}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                hasGemini
                  ? "Chave já ativa (deixe em branco para manter ou cole outra)"
                  : "Cole aqui sua chave AIzaSy... do Google AI Studio"
              }
              className="flex-1 px-3 py-2 rounded-xl border border-emerald-300 bg-white text-xs font-mono"
            />
            <button
              disabled={savingKey || (!hasGemini && !apiKeyInput.trim())}
              onClick={() => handleSaveGeminiConfig(false)}
              className="px-4 py-2 rounded-xl bg-brand-leaf text-white font-extrabold hover:bg-brand-emerald disabled:opacity-50 transition"
            >
              {savingKey ? "Salvando..." : "Salvar Motor Gemini"}
            </button>
            {hasGemini && state.aiConfig?.source === "settings" && (
              <button
                disabled={savingKey}
                onClick={() => handleSaveGeminiConfig(true)}
                className="px-3 py-2 rounded-xl border border-rose-200 bg-white text-rose-700 font-bold hover:bg-rose-50 transition"
              >
                Remover Chave
              </button>
            )}
          </div>

          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-extrabold text-brand-leaf underline"
          >
            Gerar chave no Google AI Studio <ExternalLink size={12} />
          </a>
        </div>
      )}

      {/* Main Grid: Chat + Live Ceasa & Scale Side Radar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Chat Column */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-col h-[70vh] min-h-[500px] max-h-[760px]">
          {/* Context Bar */}
          {(aiContext.lastFruitName || aiContext.lastCustomerName) && (
            <div className="px-4 py-2 bg-brand-cream/80 border-b border-slate-100 flex items-center justify-between text-[11px] gap-2">
              <div className="flex items-center gap-3 flex-wrap text-slate-600">
                {aiContext.lastFruitName && (
                  <span>
                    🎯 Fruta:{" "}
                    <strong className="text-brand-leaf">
                      {aiContext.lastFruitName}
                    </strong>
                  </span>
                )}
                {aiContext.lastCustomerName && (
                  <span>
                    👤 Cliente:{" "}
                    <strong className="text-slate-900">
                      {aiContext.lastCustomerName}
                    </strong>
                  </span>
                )}
              </div>
              <button
                onClick={() =>
                  setAiContext((prev) => ({
                    ...prev,
                    lastFruitId: null,
                    lastFruitName: null,
                    lastOrderId: null,
                    lastCustomerName: null,
                  }))
                }
                className="text-slate-400 hover:text-slate-700 font-bold shrink-0"
              >
                Limpar foco
              </button>
            </div>
          )}

          {/* Messages Scroll Area */}
          <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3.5">
            {messages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    isUser ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[92%] sm:max-w-[84%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed shadow-2xs ${
                      isUser
                        ? "bg-brand-leaf text-white rounded-br-sm"
                        : "bg-slate-100 text-slate-800 rounded-bl-sm border border-slate-200/60"
                    }`}
                  >
                    {msg.imagePreview &&
                      msg.imagePreview.startsWith("data:image/") && (
                        <img
                          src={msg.imagePreview}
                          alt="Nota enviada"
                          className="max-h-44 rounded-xl mb-2 border border-white/20 object-contain"
                        />
                      )}
                    <div>{renderFormattedText(msg.text)}</div>
                  </div>

                  {/* 1-Tap Disambiguation Buttons (Zero Wrong Launches!) */}
                  {msg.disambiguationOptions &&
                    msg.disambiguationOptions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5 max-w-[92%]">
                        {msg.disambiguationOptions.map((opt, idx) => (
                          <button
                            key={idx}
                            disabled={sending}
                            onClick={() => sendChatMessage(opt.commandText)}
                            className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 text-xs font-extrabold flex items-center gap-1.5 shadow-2xs transition"
                          >
                            {opt.emoji && <span>{opt.emoji}</span>}
                            <span>{opt.label}</span>
                          </button>
                        ))}
                      </div>
                    )}

                  {/* Batch List Pre-Check Card */}
                  {msg.batchPreview && msg.batchPreview.items.length > 0 && (
                    <div className="mt-2 w-full max-w-[94%] sm:max-w-[86%] rounded-2xl border border-amber-300 bg-amber-50/70 p-3.5 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-amber-950 flex items-center gap-1.5">
                          <ClipboardCheck size={15} />
                          Conferência de Lote ({msg.batchPreview.items.length}{" "}
                          itens)
                        </span>
                        <span className="font-mono font-extrabold text-slate-900">
                          Total: {formatCurrency(msg.batchPreview.totalSpend)}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {msg.batchPreview.items.map((it, idx) => {
                          const qtyLabel = it.weightKg
                            ? `${it.weightKg} kg`
                            : `${it.quantityUnits} ${
                                SALE_UNIT_SHORT[it.saleUnit]
                              }`;
                          return (
                            <div
                              key={idx}
                              className="bg-white rounded-xl border border-amber-200/80 px-3 py-2 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 truncate">
                                  {it.emoji} {it.fruitName} • {qtyLabel}
                                </div>
                                {it.anomalyNote && (
                                  <div className="text-[10px] text-rose-700 font-bold mt-0.5">
                                    {it.anomalyNote}
                                  </div>
                                )}
                              </div>
                              <div className="text-right font-mono shrink-0">
                                <div className="font-extrabold text-slate-900">
                                  {formatCurrency(it.totalPrice)}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {it.unitCost
                                    ? `${formatCurrency(it.unitCost)}/${
                                        SALE_UNIT_SHORT[it.saleUnit]
                                      }`
                                    : ""}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {!msg.batchPreview.confirmed ? (
                        <button
                          disabled={sending}
                          onClick={() =>
                            sendChatMessage(undefined, {
                              msgId: msg.id,
                              items: msg.batchPreview!.items,
                            })
                          }
                          className="w-full py-2.5 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-xs transition"
                        >
                          <Check size={15} />
                          Confirmar e Lançar Todos os{" "}
                          {msg.batchPreview.items.length} Itens
                        </button>
                      ) : (
                        <div className="text-center text-[11px] font-extrabold text-emerald-800 py-1">
                          ✓ Lote confirmado e lançado!
                        </div>
                      )}
                    </div>
                  )}

                  {/* Executed Action Cards (Receipts) */}
                  {msg.actions && msg.actions.length > 0 && (
                    <div className="mt-2 w-full max-w-[94%] sm:max-w-[84%] space-y-2">
                      {msg.actions.map((act) => (
                        <div
                          key={act.id}
                          className={`rounded-xl border p-3 text-xs transition ${
                            act.undone
                              ? "bg-slate-50 border-slate-200 opacity-60 line-through"
                              : "bg-emerald-50/70 border-emerald-200"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                                <span>{act.emoji}</span>
                                <span className="truncate">{act.title}</span>
                                {!act.undone && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.2 rounded-full bg-emerald-200/70 text-emerald-900">
                                    <Check size={10} /> Salvo
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-700 mt-0.5">
                                {act.subtitle}
                              </p>
                            </div>

                            {act.canUndo && !act.undone && (
                              <button
                                disabled={busyActionId === act.id}
                                onClick={() => handleUndoAction(msg.id, act)}
                                className="shrink-0 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-[11px] font-bold flex items-center gap-1 transition"
                              >
                                <RotateCcw size={11} />
                                Desfazer
                              </button>
                            )}
                          </div>

                          {/* 1-Click Price Update Suggestion on Purchase Cards */}
                          {!act.undone &&
                            act.suggestedSalePrice &&
                            act.fruitId &&
                            (!act.currentSalePrice ||
                              Math.abs(
                                act.currentSalePrice - act.suggestedSalePrice
                              ) >= 0.1) && (
                              <div className="mt-2 pt-2 border-t border-emerald-200/70 flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] text-emerald-950">
                                  Venda atual:{" "}
                                  <strong>
                                    {act.currentSalePrice
                                      ? formatCurrency(act.currentSalePrice)
                                      : "Sem preço"}
                                  </strong>{" "}
                                  • Sugerido ({act.targetMarginPercent}% mkp):{" "}
                                  <strong>
                                    {formatCurrency(act.suggestedSalePrice)}
                                  </strong>
                                </span>
                                <button
                                  disabled={
                                    busyActionId === `price_${act.id}`
                                  }
                                  onClick={() =>
                                    handleApplySuggestedPrice(act)
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-brand-leaf hover:bg-brand-emerald text-white text-[11px] font-extrabold flex items-center gap-1 transition"
                                >
                                  <Sparkles size={11} />
                                  Vender a{" "}
                                  {formatCurrency(act.suggestedSalePrice)}
                                </button>
                              </div>
                            )}

                          {/* 1-Click Send Bill + Pix on WhatsApp after Scale Weighing ("Mãos na Balança") */}
                          {!act.undone &&
                            act.type === "order_weighed" &&
                            act.orderBillWhatsappText && (
                              <div className="mt-2 pt-2 border-t border-emerald-200/70 flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-emerald-950">
                                  📲 Conta + Chave Pix pronta:
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard.writeText(
                                        act.orderBillWhatsappText!
                                      );
                                      notify(
                                        `Conta de ${act.customerName} copiada!`
                                      );
                                    }}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                                  >
                                    Copiar Conta
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const opened = openWhatsAppChat(
                                        act.customerPhone || "",
                                        act.orderBillWhatsappText!
                                      );
                                      if (!opened) {
                                        navigator.clipboard.writeText(
                                          act.orderBillWhatsappText!
                                        );
                                        notify(
                                          "Cliente sem telefone cadastrado — conta copiada!"
                                        );
                                      }
                                    }}
                                    className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold"
                                  >
                                    Enviar Conta + Pix no WhatsApp
                                  </button>
                                </div>
                              </div>
                            )}

                          {/* WhatsApp notification buttons for "Em falta na Ceasa" */}
                          {!act.undone &&
                            act.type === "fruit_out_of_stock" &&
                            act.affectedCustomers &&
                            act.affectedCustomers.length > 0 && (
                              <div className="mt-2 pt-2 border-t border-emerald-200/70 space-y-1.5">
                                <p className="text-[11px] font-extrabold text-slate-800">
                                  📲 Avisar clientes afetados (mensagem pronta):
                                </p>
                                {act.affectedCustomers.map((cust) => (
                                  <div
                                    key={cust.orderId}
                                    className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-lg border border-slate-200 px-2.5 py-1.5"
                                  >
                                    <span className="font-bold text-slate-800 text-[11px]">
                                      {cust.customerName}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        onClick={() => {
                                          navigator.clipboard.writeText(
                                            cust.whatsappText
                                          );
                                          notify(
                                            `Aviso de ${cust.customerName} copiado!`
                                          );
                                        }}
                                        className="px-2 py-1 rounded-md border border-slate-200 text-[10px] font-bold text-slate-700 hover:bg-slate-50"
                                      >
                                        Copiar
                                      </button>
                                      <button
                                        onClick={() => {
                                          const opened = openWhatsAppChat(
                                            cust.customerPhone,
                                            cust.whatsappText
                                          );
                                          if (!opened) {
                                            navigator.clipboard.writeText(
                                              cust.whatsappText
                                            );
                                            notify(
                                              "Cliente sem telefone com DDD — mensagem copiada!"
                                            );
                                          }
                                        }}
                                        className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                                      >
                                        Enviar WhatsApp
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Continuous Learning & Active Engine Footer */}
                  {!isUser && msg.id !== "welcome" && (
                    <div className="mt-1 flex items-center gap-2 px-1 text-[10px] text-slate-400 flex-wrap">
                      {msg.engine === "gemini" && msg.activeModel && (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.2 rounded-md">
                          <Sparkles size={10} /> {msg.activeModel}
                        </span>
                      )}
                      {msg.engine === "ml_hybrid" && (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.2 rounded-md">
                          <Brain size={10} /> Memória ML
                        </span>
                      )}
                      <button
                        onClick={() => handlePositiveFeedback(msg)}
                        disabled={Boolean(msg.feedbackGiven)}
                        className={`inline-flex items-center gap-1 hover:text-brand-leaf transition ${
                          msg.feedbackGiven === "up"
                            ? "text-brand-leaf font-extrabold"
                            : ""
                        }`}
                        title="Confirmar que a Bibi IA entendeu certinho"
                      >
                        <ThumbsUp size={11} />
                        <span>
                          {msg.feedbackGiven === "up" ? "Aprendido!" : "Acertou"}
                        </span>
                      </button>
                      {msg.userPromptForFeedback && (
                        <button
                          onClick={() => {
                            setTeachPhrase(msg.userPromptForFeedback || "");
                            if (msg.mlPredictedIntent) {
                              setTeachIntent(msg.mlPredictedIntent);
                            }
                            setShowBrainPanel(true);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          className="inline-flex items-center gap-1 hover:text-amber-700 transition"
                          title="Ensinar à Bibi IA o que essa frase significava"
                        >
                          <GraduationCap size={11} />
                          <span>Ensinar / Corrigir</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {sending && (
              <div className="flex items-center gap-2 text-xs text-slate-500 px-2">
                <Loader2 size={15} className="animate-spin text-brand-leaf" />
                <span>Bibi IA está analisando...</span>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>

          {/* Quick Suggestion Chips */}
          <div className="px-3 py-2 border-t border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {suggestions.map((sug, i) => (
              <button
                key={i}
                disabled={sending}
                onClick={() => sendChatMessage(sug)}
                className="shrink-0 px-2.5 py-1 rounded-full bg-slate-100 hover:bg-brand-leaf/10 hover:text-brand-leaf text-slate-700 text-[11px] font-bold transition"
              >
                {sug}
              </button>
            ))}
          </div>

          {/* Attached Image Preview */}
          {imagePreview && (
            <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <img
                  src={imagePreview}
                  alt="Preview"
                  className="w-10 h-10 rounded-lg object-cover border border-slate-300"
                />
                <span className="text-xs font-bold text-slate-700">
                  Foto anexada pronta para leitura OCR
                </span>
              </div>
              <button
                onClick={() => setImagePreview(null)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-200"
              >
                <X size={15} />
              </button>
            </div>
          )}

          {/* Voice Auto-send, Batch Preview Toggle & Input */}
          <div className="p-3 border-t border-slate-200 bg-slate-50/60 rounded-b-2xl space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2 text-[11px] text-slate-500 px-1">
              <div className="flex items-center gap-3 flex-wrap">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoSendVoice}
                    onChange={(e) => setAutoSendVoice(e.target.checked)}
                    className="rounded text-brand-leaf focus:ring-brand-leaf"
                  />
                  <span>Voz automática</span>
                </label>
                <label
                  className={`inline-flex items-center gap-1.5 cursor-pointer select-none ${
                    previewBatchOnly ? "text-amber-800 font-extrabold" : ""
                  }`}
                  title="Monta uma tabela de conferência antes de gravar quando você colar várias compras de uma vez"
                >
                  <input
                    type="checkbox"
                    checked={previewBatchOnly}
                    onChange={(e) => setPreviewBatchOnly(e.target.checked)}
                    className="rounded text-amber-600 focus:ring-amber-500"
                  />
                  <span>📋 Pré-conferir lista em lote</span>
                </label>
              </div>
              {listening && (
                <span className="text-rose-600 font-extrabold animate-pulse">
                  🎙️ Ouvindo você em português...
                </span>
              )}
            </div>

            <div className="flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageSelect}
                className="hidden"
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Enviar foto de nota ou anotação da Ceasa"
                className="h-10 w-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 transition"
              >
                <Camera size={18} />
              </button>

              <button
                type="button"
                onClick={toggleVoiceRecording}
                title="Falar compra ou pesagem pelo microfone"
                className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 transition ${
                  listening
                    ? "bg-rose-600 text-white animate-pulse shadow-md"
                    : "border border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
                }`}
              >
                {listening ? <MicOff size={18} /> : <Mic size={18} />}
              </button>

              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendChatMessage();
                  }
                }}
                placeholder={
                  previewBatchOnly
                    ? 'Cole várias compras (ex: "banana prata 15kg 52; morango 4 bandejas 30")'
                    : 'Ex: "Comprei 2 caixas de morango por 56" ou "A manga do Davi deu 1,84 kg"'
                }
                className="flex-1 min-h-[40px] max-h-28 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-brand-leaf/30 resize-none"
              />

              <button
                type="button"
                disabled={sending || (!input.trim() && !imagePreview)}
                onClick={() => sendChatMessage()}
                className="h-10 px-4 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white font-extrabold text-xs flex items-center gap-1.5 shrink-0 disabled:opacity-40 transition"
              >
                <Send size={15} />
                <span className="hidden sm:inline">
                  {previewBatchOnly ? "Conferir" : "Enviar"}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Ceasa Consultant + Scale Radar + Recent Purchases */}
        <div className="space-y-4">
          {/* 1. Ceasa Consultant: Missing to Buy + Price Ceiling + Customer Ripeness Notes */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <ShoppingCart size={15} className="text-brand-red" />
                Consultoria Ceasa (Teto & Obs)
              </h3>
              <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                {missingToBuy.length}
              </span>
            </div>

            {missingToBuy.length === 0 ? (
              <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-3 font-semibold">
                ✅ Todas as encomendas desta feira já estão cobertas pelas
                compras lançadas!
              </p>
            ) : (
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                {missingToBuy.map((s) => {
                  const targetMkp =
                    s.fruit.targetMarginPercent ?? defaultMargin;
                  const maxCeiling =
                    s.fruit.salePrice && s.fruit.salePrice > 0
                      ? roundCurrency(
                          s.fruit.salePrice / (1 + targetMkp / 100)
                        )
                      : null;
                  const notes = customerNotesByFruitId[s.fruit.id] || [];
                  return (
                    <button
                      key={s.fruit.id}
                      onClick={() => {
                        setAiContext((prev) => ({
                          ...prev,
                          lastFruitId: s.fruit.id,
                          lastFruitName: s.fruit.name,
                        }));
                        setInput(
                          `Comprei ${s.missingToBuyQty} ${
                            SALE_UNIT_SHORT[s.fruit.saleUnit]
                          } de ${s.fruit.name} por `
                        );
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl border border-slate-200/80 hover:border-brand-leaf hover:bg-brand-cream/50 space-y-1 transition"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800 truncate">
                          {s.fruit.emoji} {s.fruit.name}
                        </span>
                        <span className="text-[11px] font-mono font-extrabold text-brand-red shrink-0">
                          Falta {formatQty(s.missingToBuyQty, s.fruit.saleUnit)}
                        </span>
                      </div>
                      {maxCeiling && (
                        <div className="text-[10px] font-semibold text-emerald-800">
                          🎯 Teto ({targetMkp}% mkp): pague até{" "}
                          <strong className="font-mono">
                            {formatCurrency(maxCeiling)}/
                            {SALE_UNIT_SHORT[s.fruit.saleUnit]}
                          </strong>
                        </div>
                      )}
                      {notes.length > 0 && (
                        <div className="text-[10px] text-amber-800 truncate">
                          📝 {notes.slice(0, 2).join(" • ")}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 2. "Mãos na Balança" Quick-Tap Pending Scale Weighing */}
          {pendingScaleItems.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                  <Scale size={15} className="text-brand-leaf" />
                  Aguardando Balança (1 Toque)
                </h3>
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                  {pendingScaleItems.length}
                </span>
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {pendingScaleItems.map((p, idx) => (
                  <button
                    key={`${p.orderId}_${idx}`}
                    type="button"
                    onClick={() => {
                      setAiContext((prev) => ({
                        ...prev,
                        lastOrderId: p.orderId,
                        lastCustomerName: p.customerName,
                      }));
                      setInput(
                        `A ${p.fruitName} de ${p.customerName} pesou `
                      );
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl border border-slate-200/80 hover:border-brand-leaf hover:bg-emerald-50/40 flex items-center justify-between gap-2 text-xs transition"
                  >
                    <span className="font-bold text-slate-800 truncate">
                      {p.emoji} {p.fruitName} •{" "}
                      <span className="text-slate-600">{p.customerName}</span>
                    </span>
                    <span className="text-[10px] font-mono font-bold text-amber-800 shrink-0">
                      {p.orderedDesc}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 3. Live Feed of Last Purchases */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs space-y-3">
            <h3 className="font-display text-sm font-extrabold text-slate-900">
              ✨ Últimas Compras Lançadas Hoje
            </h3>

            {recentBatches.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nenhuma compra lançada ainda nesta feira. Fale no chat ao lado
                para estrear!
              </p>
            ) : (
              <div className="space-y-2">
                {recentBatches.map((b) => {
                  const unitCost =
                    b.saleUnit === "kg"
                      ? b.costPerKg
                      : b.costPerUnit ?? b.costPerKg;
                  const qtyStr = b.weightKg
                    ? `${b.weightKg} kg`
                    : `${b.quantityUnits} ${SALE_UNIT_SHORT[b.saleUnit]}`;
                  return (
                    <div
                      key={b.id}
                      className="rounded-xl bg-slate-50 border border-slate-200/70 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">
                          {b.fruitName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {qtyStr} • Pago {formatCurrency(b.totalPrice)}
                        </div>
                      </div>
                      <div className="text-right font-mono shrink-0">
                        <div className="font-extrabold text-brand-leaf">
                          {unitCost ? formatCurrency(unitCost) : "—"}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          por {SALE_UNIT_SHORT[b.saleUnit]}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
