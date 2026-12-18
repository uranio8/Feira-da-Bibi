import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Brain,
  Camera,
  Check,
  ExternalLink,
  GraduationCap,
  KeyRound,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShoppingCart,
  Sparkles,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { FairCycle, LearnedIntent, SALE_UNIT_SHORT } from "@shared/schema";
import { FruitFairSummary } from "@shared/analytics";
import {
  AiChatHistoryTurn,
  AiChatResponse,
  AiConversationContext,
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
  mlPredictedIntent?: LearnedIntent | null;
  userPromptForFeedback?: string;
  feedbackGiven?: "up" | "taught";
  actions?: AiExecutedAction[];
  createdAt: string;
}

const INTENT_LABELS: Record<LearnedIntent, string> = {
  purchase: "Compra na Ceasa",
  expense: "Gasto Extra (Frete/Sacola/etc.)",
  waste: "Quebra / Perda de Estoque",
  prep: "Corte / Potes Cortados",
  out_of_stock: "Faltou na Ceasa (Em falta)",
  query_shopping: "Consultar O Que Falta Comprar",
  query_financial: "Consultar Caixa e Lucro",
  price_update: "Atualizar Preço de Venda",
  undo: "Desfazer Último Lançamento",
};

const WELCOME_MESSAGE = (fairName: string): ChatUiMessage => ({
  id: "welcome",
  role: "assistant",
  text: [
    `Olá! Sou a **Bibi IA**, sua assistente da **${fairName}** com **Aprendizado Contínuo 🧠**. Quanto mais conversamos, mais aprendo o jeito de vocês falarem:`,
    `• *"Comprei 4 bandejas de morango por 30 reais"*`,
    `• *"Paguei 52,50 e deu 15 kg de banana prata"*`,
    `• *"Não tinha murici na ceasa"* (marca Em falta + gera aviso pro WhatsApp)`,
    `• *"Aprende que quando eu falar pratinha é banana prata"* (ensina gírias e apelidos!)`,
    `• *"Gastei 35 de gasolina"* ou *"Cortei 2kg de manga tommy e rendeu 3 potes"*`,
    `• *"O que falta comprar hoje?"*`,
  ].join("\n"),
  createdAt: new Date().toISOString(),
});

function renderFormattedText(text: string) {
  const lines = text.split("\n");
  return lines.map((line, idx) => {
    // Parse **bold** and *italic* safely without dangerouslySetInnerHTML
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
  const storageKey = `bibi_ai_chat_v1_${activeFair.id}`;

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
  const [showKeyConfig, setShowKeyConfig] = useState(false);
  const [showBrainPanel, setShowBrainPanel] = useState(false);
  const [teachAlias, setTeachAlias] = useState("");
  const [teachFruitId, setTeachFruitId] = useState("");
  const [teachPhrase, setTeachPhrase] = useState("");
  const [teachIntent, setTeachIntent] = useState<LearnedIntent>("purchase");
  const [savingTeach, setSavingTeach] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);

  // Reload chat when switching active fair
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

  // Persist chat in localStorage (without heavy base64 images)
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

  const missingToBuy = useMemo(
    () => fruitSummaries.filter((s) => s.missingToBuyQty > 0),
    [fruitSummaries]
  );

  const recentBatches = useMemo(
    () =>
      state.batches
        .filter((b) => b.fairId === activeFair.id)
        .slice(0, 6),
    [state.batches, activeFair.id]
  );

  const hasGemini = Boolean(state.aiConfig?.hasGeminiKey);

  async function sendChatMessage(overrideText?: string) {
    const textToSend = (overrideText !== undefined ? overrideText : input).trim();
    const imgToSend = overrideText !== undefined ? null : imagePreview;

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
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    if (overrideText === undefined) {
      setInput("");
      setImagePreview(null);
    }
    setSending(true);

    try {
      const res = await apiRequest<AiChatResponse>("/api/admin/ai/chat", {
        method: "POST",
        body: JSON.stringify({
          message: textToSend,
          fairId: activeFair.id,
          imageDataUrl: imgToSend,
          context: aiContext,
          history: historyForApi,
        }),
      });

      const assistantMsg: ChatUiMessage = {
        id: `a_${Date.now()}`,
        role: "assistant",
        text: res.reply,
        engine: res.engine,
        mlPredictedIntent: res.mlPredictedIntent || null,
        userPromptForFeedback: textToSend || undefined,
        actions: res.actions,
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, assistantMsg]);
      setAiContext(res.context || {});
      if (res.suggestions && res.suggestions.length > 0) {
        setSuggestions(res.suggestions);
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

  async function handleSaveGeminiKey(clear = false) {
    setSavingKey(true);
    try {
      await apiRequest("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          geminiApiKey: clear ? "" : apiKeyInput.trim(),
        }),
      });
      await onRefresh();
      setApiKeyInput("");
      setShowKeyConfig(false);
      notify(
        clear
          ? "Chave Gemini removida. Usando motor inteligente nativo."
          : "Chave Google Gemini ativada! Visão para fotos + IA Generativa liberadas."
      );
    } catch (err: any) {
      notify(err?.message || "Erro ao salvar chave.", "error");
    } finally {
      setSavingKey(false);
    }
  }

  function clearConversation() {
    const reset = [WELCOME_MESSAGE(activeFair.name)];
    setMessages(reset);
    setAiContext({});
    localStorage.removeItem(storageKey);
    notify("Histórico da conversa limpo (os lançamentos e o aprendizado continuam salvos).");
  }

  const aiLearning = state.aiLearning;
  const totalMemories =
    (aiLearning?.fruitAliases?.length || 0) +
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
    if (!teachAlias.trim() && !teachPhrase.trim()) {
      notify("Preencha um apelido de fruta ou uma frase de exemplo.", "error");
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
        }),
      });
      setTeachAlias("");
      setTeachPhrase("");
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
                Bibi IA — Copiloto de Compras & Caixa
              </h2>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                  hasGemini
                    ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                    : "bg-sky-50 text-sky-800 border-sky-200"
                }`}
              >
                {hasGemini
                  ? "✨ Gemini 2.5 + Leitura de Fotos Ativo"
                  : "⚡ Motor Conversacional + Voz Ativo"}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Fale ou digite suas compras na Ceasa, despesas, cortes e pedidos —
              tudo é calculado e lançado na hora em{" "}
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
            <span>Aprendizado ({totalMemories})</span>
          </button>
          <button
            onClick={() => setShowKeyConfig((v) => !v)}
            className="h-8 px-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition"
          >
            <KeyRound size={13} className="text-brand-leaf" />
            <span>{hasGemini ? "Chave Gemini" : "Ativar Foto/OCR (Grátis)"}</span>
          </button>
          <button
            onClick={clearConversation}
            title="Limpar conversa"
            className="h-8 px-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-500 text-xs font-bold flex items-center gap-1 transition"
          >
            <Trash2 size={13} />
            <span className="hidden sm:inline">Limpar Chat</span>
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
                Cérebro & Aprendizado Contínuo da Bibi IA
              </h3>
              <p className="text-slate-500 mt-0.5">
                A Bibi IA aprende automaticamente com cada lançamento confirmado,
                detecta preços fora da sua média histórica e memoriza as gírias e
                jeitos de falar de vocês.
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
                Apelidos / Gírias
              </span>
              <strong className="font-mono text-lg font-extrabold text-brand-leaf">
                {aiLearning?.fruitAliases?.length || 0}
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
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Teach Fruit Alias */}
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 bg-slate-50/50">
              <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
                <GraduationCap size={15} className="text-brand-leaf" />
                1. Ensinar Apelido ou Abreviação de Fruta
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={teachAlias}
                  onChange={(e) => setTeachAlias(e.target.value)}
                  placeholder='Ex: "pratinha" ou "tommyzinha"'
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                />
                <select
                  value={teachFruitId}
                  onChange={(e) => setTeachFruitId(e.target.value)}
                  className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                >
                  <option value="">Qual fruta é?</option>
                  {[...state.fruits]
                    .filter((f) => f.active !== false)
                    .sort((a, b) =>
                      a.name.localeCompare(b.name, "pt-BR", {
                        sensitivity: "base",
                      })
                    )
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.emoji} {f.name}
                      </option>
                    ))}
                </select>
              </div>
              <p className="text-[11px] text-slate-500">
                Dica: também dá pra ensinar conversando: *"aprende que pratinha é
                banana prata"*.
              </p>
            </div>

            {/* Teach Phrase Intent */}
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 bg-slate-50/50">
              <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
                <Sparkles size={15} className="text-brand-leaf" />
                2. Treinar Jeito de Falar (Classificador ML)
              </div>
              <input
                type="text"
                value={teachPhrase}
                onChange={(e) => setTeachPhrase(e.target.value)}
                placeholder='Ex: "dei 10 conto pro flanelinha" ou "murchou 2kg de goiaba"'
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
              />
              <div className="flex items-center gap-2">
                <select
                  value={teachIntent}
                  onChange={(e) =>
                    setTeachIntent(e.target.value as LearnedIntent)
                  }
                  className="flex-1 px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                >
                  {(Object.keys(INTENT_LABELS) as LearnedIntent[]).map((k) => (
                    <option key={k} value={k}>
                      Significa: {INTENT_LABELS[k]}
                    </option>
                  ))}
                </select>
                <button
                  disabled={savingTeach}
                  onClick={handleSaveExplicitTeach}
                  className="px-4 py-2 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white font-extrabold text-xs shrink-0 disabled:opacity-50 transition"
                >
                  {savingTeach ? "Salvando..." : "Ensinar IA"}
                </button>
              </div>
            </div>
          </div>

          {/* Active Learned Aliases */}
          {aiLearning && aiLearning.fruitAliases.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-extrabold text-slate-700">
                Apelidos memorizados:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {aiLearning.fruitAliases.map((al) => (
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
              </div>
            </div>
          )}
        </div>
      )}

      {/* Optional Gemini Free API Key Drawer */}
      {showKeyConfig && (
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 space-y-3 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="font-extrabold text-emerald-950 text-sm">
                ✨ Turbinar Bibi IA com Google Gemini (Plano Gratuito)
              </h3>
              <p className="text-emerald-900/80 mt-0.5">
                O chat por texto e voz já funciona sem chave! Mas colando uma
                chave gratuita do Google AI Studio você também libera{" "}
                <strong>leitura de fotos de notas e anotações de papel (OCR)</strong>{" "}
                e conversação generativa avançada.
              </p>
            </div>
            <button
              onClick={() => setShowKeyConfig(false)}
              className="p-1 text-emerald-800 hover:bg-emerald-100 rounded-lg"
            >
              <X size={15} />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                hasGemini
                  ? "Chave já configurada (cole outra para substituir)"
                  : "Cole aqui sua chave AIzaSy..."
              }
              className="flex-1 px-3 py-2 rounded-xl border border-emerald-300 bg-white text-xs font-mono"
            />
            <button
              disabled={!apiKeyInput.trim() || savingKey}
              onClick={() => handleSaveGeminiKey(false)}
              className="px-4 py-2 rounded-xl bg-brand-leaf text-white font-extrabold hover:bg-brand-emerald disabled:opacity-50 transition"
            >
              Salvar Chave
            </button>
            {hasGemini && state.aiConfig?.source === "settings" && (
              <button
                disabled={savingKey}
                onClick={() => handleSaveGeminiKey(true)}
                className="px-3 py-2 rounded-xl border border-rose-200 bg-white text-rose-700 font-bold hover:bg-rose-50 transition"
              >
                Remover
              </button>
            )}
          </div>

          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-extrabold text-brand-leaf underline"
          >
            Gerar chave gratuita no Google AI Studio <ExternalLink size={12} />
          </a>
        </div>
      )}

      {/* Main Grid: Chat + Live Ceasa Side Radar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Chat Column */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-col h-[68vh] min-h-[480px] max-h-[720px]">
          {/* Context Bar if talking about a fruit */}
          {aiContext.lastFruitName && (
            <div className="px-4 py-2 bg-brand-cream/80 border-b border-slate-100 flex items-center justify-between text-[11px]">
              <span className="text-slate-600">
                🎯 Fruta em foco na conversa:{" "}
                <strong className="text-brand-leaf">
                  {aiContext.lastFruitName}
                </strong>
              </span>
              <button
                onClick={() =>
                  setAiContext((prev) => ({
                    ...prev,
                    lastFruitId: null,
                    lastFruitName: null,
                  }))
                }
                className="text-slate-400 hover:text-slate-700 font-bold"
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
                    className={`max-w-[90%] sm:max-w-[82%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed shadow-2xs ${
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

                  {/* Executed Action Cards (Receipts) */}
                  {msg.actions && msg.actions.length > 0 && (
                    <div className="mt-2 w-full max-w-[92%] sm:max-w-[82%] space-y-2">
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

                  {/* Subtle Continuous Learning Feedback Bar on Assistant Replies */}
                  {!isUser && msg.id !== "welcome" && (
                    <div className="mt-1 flex items-center gap-2 px-1 text-[10px] text-slate-400">
                      {msg.engine === "ml_hybrid" && (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.2 rounded-md">
                          <Brain size={10} /> Memória aplicada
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
                <span>Bibi IA está calculando e lançando...</span>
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
                  Foto anexada pronta para leitura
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

          {/* Voice Auto-send Bar & Input */}
          <div className="p-3 border-t border-slate-200 bg-slate-50/60 rounded-b-2xl space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-500 px-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoSendVoice}
                  onChange={(e) => setAutoSendVoice(e.target.checked)}
                  className="rounded text-brand-leaf focus:ring-brand-leaf"
                />
                <span>Enviar voz automaticamente ao terminar de falar</span>
              </label>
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
                title="Falar compra pelo microfone"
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
                placeholder='Ex: "Comprei 4 bandejas de morango por 30 reais"'
                className="flex-1 min-h-[40px] max-h-28 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-brand-leaf/30 resize-none"
              />

              <button
                type="button"
                disabled={sending || (!input.trim() && !imagePreview)}
                onClick={() => sendChatMessage()}
                className="h-10 px-4 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white font-extrabold text-xs flex items-center gap-1.5 shrink-0 disabled:opacity-40 transition"
              >
                <Send size={15} />
                <span className="hidden sm:inline">Enviar</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Live Ceasa Radar */}
        <div className="space-y-4">
          {/* Missing to Buy Quick Tap */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <ShoppingCart size={15} className="text-brand-red" />
                Falta Comprar na Ceasa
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
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {missingToBuy.map((s) => (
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
                    className="w-full text-left px-3 py-2 rounded-xl border border-slate-200/80 hover:border-brand-leaf hover:bg-brand-cream/50 flex items-center justify-between gap-2 transition"
                  >
                    <span className="text-xs font-bold text-slate-800 truncate">
                      {s.fruit.emoji} {s.fruit.name}
                    </span>
                    <span className="text-[11px] font-mono font-extrabold text-brand-red shrink-0">
                      Falta {formatQty(s.missingToBuyQty, s.fruit.saleUnit)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {missingToBuy.length > 0 && (
              <p className="text-[11px] text-slate-400">
                Dica: toque em uma fruta acima para preencher a frase rapidinho!
              </p>
            )}
          </div>

          {/* Live Feed of Last Purchases */}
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
