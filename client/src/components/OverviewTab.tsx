import React, { useState } from "react";
import {
  TrendingUp,
  ShoppingBag,
  ShoppingCart,
  Plus,
  Copy,
  Check,
  ExternalLink,
  Download,
  AlertTriangle,
  Calendar,
  ArrowRight,
  Sparkles,
  Trash2,
  ChevronDown,
  ChevronUp,
  FileText,
  Upload,
  Eye,
  EyeOff,
  X,
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  buildExecutiveSummaryWhatsApp,
  compressImageToDataUrl,
  formatCurrency,
  formatDateBR,
  formatQty,
  getNextTuesdayFrom,
} from "@/lib/api";
import {
  computeFairAnalytics,
  FairFinancialSummary,
  FruitFairSummary,
} from "@shared/analytics";
import {
  FairCycle,
  FlyerMeta,
  computeOrderTotals,
  getEffectiveItemQty,
  SALE_UNIT_SHORT,
} from "@shared/schema";

interface OverviewTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  financial: FairFinancialSummary;
  fruitSummaries: FruitFairSummary[];
  avgCostByFruitId?: Record<string, number | null>;
  onRefresh: () => Promise<void>;
  onSwitchFair?: (fairId: string) => void;
  onMutateState?: <T = any>(
    optimisticUpdater: (prev: AdminStateResponse) => AdminStateResponse,
    serverCall: () => Promise<T>,
    reconcileUpdater?: (prev: AdminStateResponse, result: T) => AdminStateResponse
  ) => Promise<T | undefined>;
  onNavigateTab: (tab: string, subAction?: string) => void;
  notify: (msg: string, type?: "success" | "error") => void;
}

export function OverviewTab({
  state,
  activeFair,
  financial,
  fruitSummaries,
  avgCostByFruitId,
  onRefresh,
  onSwitchFair,
  onMutateState,
  onNavigateTab,
  notify,
}: OverviewTabProps) {
  const [showNewFairModal, setShowNewFairModal] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const nextTue = getNextTuesdayFrom(activeFair.date);
  const [newFairName, setNewFairName] = useState(nextTue.label);
  const [newFairDate, setNewFairDate] = useState(nextTue.dateStr);
  const [copyExtras, setCopyExtras] = useState(true);
  const [resetDynamicPrices, setResetDynamicPrices] = useState(true);
  const [copiedExec, setCopiedExec] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [selectedFlyerId, setSelectedFlyerId] = useState<string>("default");
  const [uploadingFlyer, setUploadingFlyer] = useState(false);

  const allFlyers: FlyerMeta[] = [
    ...(state.flyers || []),
    {
      id: "default",
      title: "Arte Oficial Padrão",
      url: "/arte-feira-da-bibi.jpg",
      visibleInCatalog: state.settings.showDefaultFlyerInCatalog !== false,
      isDefault: true,
      createdAt: "",
    },
  ];
  const currentFlyer =
    allFlyers.find((f) => f.id === selectedFlyerId) || allFlyers[0];

  const handleUploadFlyer = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFlyer(true);
    try {
      const cleanTitle = file.name.replace(/\.[^.]+$/, "").slice(0, 40);
      const dataUrl = await compressImageToDataUrl(file, 1280, 0.85);
      const created = await apiRequest<FlyerMeta>("/api/admin/flyers", {
        method: "POST",
        body: JSON.stringify({
          title: cleanTitle || "Nova Arte",
          dataUrl,
          visibleInCatalog: true,
        }),
      });
      await onRefresh();
      setSelectedFlyerId(created.id);
      notify("Nova arte enviada e adicionada ao Cardápio Online!");
    } catch (err: any) {
      notify(err?.message || "Erro ao enviar a arte.", "error");
    } finally {
      setUploadingFlyer(false);
      e.target.value = "";
    }
  };

  const handleToggleFlyerCatalog = async (flyer: FlyerMeta) => {
    try {
      await apiRequest(`/api/admin/flyers/${flyer.id}`, {
        method: "PATCH",
        body: JSON.stringify({ visibleInCatalog: !flyer.visibleInCatalog }),
      });
      await onRefresh();
      notify(
        !flyer.visibleInCatalog
          ? "Arte ativada no Cardápio Online!"
          : "Arte ocultada do Cardápio Online."
      );
    } catch (err: any) {
      notify(err.message, "error");
    }
  };

  const handleDeleteFlyer = async (flyer: FlyerMeta) => {
    if (flyer.isDefault) return;
    if (!window.confirm(`Excluir a arte "${flyer.title}"?`)) return;
    try {
      await apiRequest(`/api/admin/flyers/${flyer.id}`, { method: "DELETE" });
      setSelectedFlyerId("default");
      await onRefresh();
      notify("Arte removida.");
    } catch (err: any) {
      notify(err.message, "error");
    }
  };

  const catalogUrl = `${window.location.origin}/cardapio`;
  const paidPercent =
    financial.grossOrdersRevenue > 0
      ? Math.min(100, Math.round((financial.paidRevenue / financial.grossOrdersRevenue) * 100))
      : 0;

  const fruitsWithMovement = fruitSummaries
    .filter((s) => s.batchCount > 0 || s.totalCommittedQty > 0 || s.wasteQty > 0)
    .sort((a, b) => b.totalChargedRevenue - a.totalChargedRevenue);

  const handleCatalogModeChange = async (
    catalogStatus: "open" | "ready_stock_only" | "closed"
  ) => {
    if (onMutateState) {
      await onMutateState(
        (prev) => ({
          ...prev,
          settings: { ...prev.settings, catalogStatus },
        }),
        () =>
          apiRequest("/api/admin/settings", {
            method: "PATCH",
            body: JSON.stringify({ catalogStatus }),
          })
      );
      notify("Status do Cardápio Online atualizado!");
      return;
    }
    try {
      await apiRequest("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({ catalogStatus }),
      });
      await onRefresh();
      notify("Status do Cardápio Online atualizado!");
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleCreateFair = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiRequest<FairCycle>("/api/admin/fairs", {
        method: "POST",
        body: JSON.stringify({
          name: newFairName,
          date: newFairDate,
          copyPlannedExtras: copyExtras,
          resetAfterPurchasePrices: resetDynamicPrices,
        }),
      });
      setShowNewFairModal(false);
      if (onMutateState && created?.id) {
        await onMutateState(
          (prev) => ({
            ...prev,
            activeFairId: created.id,
            fairs: [created, ...prev.fairs],
          }),
          async () => created
        );
      } else {
        await onRefresh();
      }
      notify("Nova feira criada e selecionada!");
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleDeleteFair = async (fairId: string, name: string) => {
    if (state.fairs.length <= 1) return;
    if (
      !window.confirm(
        `Tem certeza que deseja excluir "${name}" e todos os lançamentos dela?`
      )
    ) {
      return;
    }
    try {
      await apiRequest(`/api/admin/fairs/${fairId}`, { method: "DELETE" });
      await onRefresh();
      notify("Feira removida.");
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const copyExecutiveSummary = () => {
    const text = buildExecutiveSummaryWhatsApp(
      financial,
      fruitSummaries,
      state.settings
    );
    navigator.clipboard.writeText(text).then(() => {
      setCopiedExec(true);
      notify("Resumo copiado para colar no WhatsApp!");
      setTimeout(() => setCopiedExec(false), 2500);
    });
  };

  const copyCatalogLink = () => {
    navigator.clipboard.writeText(catalogUrl).then(() => {
      setCopiedLink(true);
      notify("Link do Cardápio Online copiado!");
      setTimeout(() => setCopiedLink(false), 2500);
    });
  };

  const handleDownloadStatementPdf = async () => {
    setGeneratingPdf(true);
    try {
      const { generateFairStatementPdf } = await import("@/lib/pdfStatement");
      generateFairStatementPdf({
        state,
        activeFair,
        financial,
        fruitSummaries,
        avgCostByFruitId,
      });
      notify("Extrato em PDF baixado com sucesso!");
    } catch (err: any) {
      notify(err?.message || "Erro ao gerar o PDF do extrato.", "error");
    } finally {
      setGeneratingPdf(false);
    }
  };

  const exportCsvOrders = () => {
    const fairOrders = state.orders.filter(
      (o) => o.fairId === activeFair.id && o.status !== "cancelled"
    );
    const rows: string[][] = [
      [
        "Cliente",
        "WhatsApp",
        "Tipo",
        "Entrega/Retirada",
        "Bairro",
        "Itens",
        "Subtotal Frutas (R$)",
        "Taxa Entrega (R$)",
        "Desconto (R$)",
        "Total Cobrado (R$)",
        "Pagamento",
        "Status Pedido",
      ],
    ];
    for (const o of fairOrders) {
      const t = computeOrderTotals(o);
      const itemsStr = o.items
        .map(
          (i) => `${i.fruitName} (${formatQty(getEffectiveItemQty(i), i.unit)})`
        )
        .join(" | ");
      rows.push([
        o.customerName,
        o.customerPhone,
        o.orderType === "ready_stock" ? "Pronta Entrega" : "Encomenda",
        o.fulfillmentType === "delivery" ? "Entrega" : "Retirada",
        o.neighborhood,
        itemsStr,
        t.itemsSubtotal.toFixed(2).replace(".", ","),
        t.deliveryFee.toFixed(2).replace(".", ","),
        t.discount.toFixed(2).replace(".", ","),
        t.total.toFixed(2).replace(".", ","),
        o.paymentStatus === "paid" ? "Pago" : "Pendente",
        o.status,
      ]);
    }
    const csvContent =
      "\uFEFF" +
      rows
        .map((r) =>
          r.map((cell) => `"${String(cell || "").replace(/"/g, '""')}"`).join(";")
        )
        .join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `relatorio-${activeFair.date}-feira-da-bibi.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Fair Cycle Bar (Clean & Mobile Friendly) */}
      <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200/90 shadow-xs p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Calendar size={19} className="text-brand-red shrink-0" />
          <select
            value={activeFair.id}
            onChange={async (e) => {
              const nextId = e.target.value;
              if (onSwitchFair) {
                onSwitchFair(nextId);
                return;
              }
              await apiRequest(`/api/admin/fairs/${nextId}`, {
                method: "PATCH",
                body: JSON.stringify({ activate: true }),
              });
              await onRefresh();
            }}
            className="flex-1 sm:flex-initial min-w-0 h-10 px-3 rounded-xl border border-slate-300 bg-slate-50 font-display font-bold text-slate-900 text-sm sm:text-base focus:outline-none focus:ring-2 focus:ring-brand-emerald"
          >
            {state.fairs.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} ({formatDateBR(f.date)})
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              const next = getNextTuesdayFrom(activeFair.date);
              setNewFairName(next.label);
              setNewFairDate(next.dateStr);
              setShowNewFairModal(true);
            }}
            className="h-10 px-3 rounded-xl bg-brand-leafSoft hover:bg-brand-emerald/20 text-brand-leaf font-bold text-xs flex items-center gap-1 shrink-0 transition"
          >
            <Plus size={15} />
            <span>Nova Feira</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <button
            onClick={() => onNavigateTab("spread")}
            className="h-9 px-3 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
          >
            <ArrowRight size={14} />
            <span>Extrair p/ Planilha (Spread)</span>
          </button>
          <button
            onClick={handleDownloadStatementPdf}
            disabled={generatingPdf}
            className="h-9 px-3 rounded-xl bg-brand-redSoft border border-brand-red/30 text-brand-red hover:bg-brand-red hover:text-white text-xs font-extrabold flex items-center justify-center gap-1.5 transition disabled:opacity-60"
            title="Baixar extrato completo desta terça em PDF"
          >
            <FileText size={14} />
            <span>{generatingPdf ? "Gerando..." : "Extrato PDF"}</span>
          </button>
          <button
            onClick={copyExecutiveSummary}
            className="h-9 px-3 rounded-xl border border-brand-leaf/25 text-brand-leaf hover:bg-brand-leafSoft text-xs font-bold flex items-center justify-center gap-1.5 transition"
          >
            {copiedExec ? <Check size={14} /> : <Copy size={14} />}
            <span>{copiedExec ? "Copiado!" : "Copiar WhatsApp"}</span>
          </button>
          <button
            onClick={exportCsvOrders}
            className="h-9 px-3 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
          >
            <Download size={14} />
            <span>Pedidos CSV</span>
          </button>
        </div>
      </div>

      {/* Actionable Alerts */}
      {financial.pendingOnlineOrdersCount > 0 && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-400/30 text-amber-950 flex items-center justify-center shrink-0">
              <Sparkles size={18} />
            </div>
            <div>
              <p className="font-bold text-amber-950 text-sm">
                {financial.pendingOnlineOrdersCount}{" "}
                {financial.pendingOnlineOrdersCount === 1
                  ? "novo pedido chegou"
                  : "novos pedidos chegaram"}{" "}
                pelo Cardápio Online!
              </p>
              <p className="text-xs text-amber-800">
                Toque ao lado para conferir e confirmar.
              </p>
            </div>
          </div>
          <button
            onClick={() => onNavigateTab("orders")}
            className="w-full sm:w-auto h-10 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0"
          >
            Ver Pedidos <ArrowRight size={14} />
          </button>
        </div>
      )}

      {financial.fruitsSoldWithoutCostCount > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <AlertTriangle size={18} className="text-brand-red shrink-0 mt-0.5 sm:mt-0" />
            <p className="text-xs sm:text-sm text-rose-950">
              Você tem pedidos em <strong>{financial.fruitsSoldWithoutCostCount} fruta(s)</strong> sem compra lançada ainda. Lance quanto pagou no fornecedor para o lucro ficar exato!
            </p>
          </div>
          <button
            onClick={() => onNavigateTab("purchases")}
            className="w-full sm:w-auto h-9 px-3.5 rounded-xl bg-brand-red hover:bg-brand-redDark text-white text-xs font-bold shrink-0"
          >
            Lançar Compra
          </button>
        </div>
      )}

      {financial.hasOrdersWithPendingPrice && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <AlertTriangle size={18} className="text-blue-700 shrink-0 mt-0.5 sm:mt-0" />
            <p className="text-xs sm:text-sm text-blue-950">
              Há pedidos com fruta marcada como <strong>"Preço após compra"</strong> ainda sem valor fechado.
            </p>
          </div>
          <button
            onClick={() => onNavigateTab("more")}
            className="w-full sm:w-auto h-9 px-3.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold shrink-0"
          >
            Definir Preços
          </button>
        </div>
      )}

      {/* =========================================================
          THE 3-PILLAR HERO SCOREBOARD: GASTEI × COBREI × LUCRO
         ========================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. QUANTO EU GASTEI COMPRANDO */}
        <div className="bg-white rounded-3xl p-5 border-2 border-rose-100 shadow-sm flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-rose-700 bg-rose-50 px-2.5 py-1 rounded-full">
                1. Quanto Gastei Comprando
              </span>
              <div className="w-9 h-9 rounded-xl bg-rose-50 text-brand-red flex items-center justify-center shrink-0">
                <ShoppingCart size={18} />
              </div>
            </div>

            <div>
              <p className="font-mono text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
                {formatCurrency(financial.totalInvested)}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                Total saído do caixa nas compras desta feira
              </p>
            </div>

            <div className="bg-slate-50 rounded-2xl p-3 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-700">
                <span>🍎 Frutas compradas (lotes):</span>
                <span className="font-mono font-bold">
                  {formatCurrency(financial.totalFruitPurchaseCost)}
                </span>
              </div>
              <div className="flex justify-between text-slate-700">
                <span>⛽ Gasolina / sacolas / extras:</span>
                <span className="font-mono font-bold">
                  {formatCurrency(financial.totalExtraExpenses)}
                </span>
              </div>
              {financial.totalWasteCost > 0 && (
                <div className="flex justify-between text-amber-800 pt-1 border-t border-slate-200/70">
                  <span>⚠️ Perdas / quebras anotadas:</span>
                  <span className="font-mono font-bold">
                    {formatCurrency(financial.totalWasteCost)}
                  </span>
                </div>
              )}
            </div>
          </div>

          <button
            onClick={() => onNavigateTab("purchases")}
            className="w-full h-10 rounded-xl bg-rose-50 hover:bg-rose-100 text-brand-red font-bold text-xs flex items-center justify-center gap-1.5 transition"
          >
            <Plus size={15} /> Lançar Compra de Fruta / Gasto
          </button>
        </div>

        {/* 2. QUANTO EU COBREI DOS CLIENTES */}
        <div className="bg-white rounded-3xl p-5 border-2 border-blue-100 shadow-sm flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-blue-800 bg-blue-50 px-2.5 py-1 rounded-full">
                2. Quanto Cobrei (Vendas)
              </span>
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                <ShoppingBag size={18} />
              </div>
            </div>

            <div>
              <p className="font-mono text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
                {formatCurrency(financial.grossOrdersRevenue)}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                Soma de {financial.activeOrdersCount}{" "}
                {financial.activeOrdersCount === 1 ? "pedido" : "pedidos"} (frutas + entregas)
              </p>
            </div>

            {/* Paid vs Unpaid visual bar */}
            <div className="bg-slate-50 rounded-2xl p-3 space-y-2 text-xs">
              <div className="w-full h-2.5 bg-amber-200/80 rounded-full overflow-hidden">
                <div
                  className="h-full bg-brand-emerald transition-all duration-500"
                  style={{ width: `${paidPercent}%` }}
                />
              </div>
              <div className="flex justify-between text-emerald-800 font-semibold">
                <span>✅ Já pagaram ({financial.paidOrdersCount}):</span>
                <span className="font-mono font-bold">
                  {formatCurrency(financial.paidRevenue)}
                </span>
              </div>
              <div className="flex justify-between text-amber-900 font-semibold">
                <span>⏳ Falta pagar ({financial.unpaidOrdersCount}):</span>
                <span className="font-mono font-bold">
                  {formatCurrency(financial.unpaidRevenue)}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => onNavigateTab("orders")}
              className="h-10 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 font-bold text-xs flex items-center justify-center gap-1 transition"
            >
              <Plus size={14} /> Novo Pedido
            </button>
            <button
              onClick={() => onNavigateTab("separation")}
              className="h-10 rounded-xl bg-amber-100/80 hover:bg-amber-200/80 text-amber-950 font-bold text-xs flex items-center justify-center gap-1 transition"
            >
              Cobrar Pix <ArrowRight size={13} />
            </button>
          </div>
        </div>

        {/* 3. QUANTO TIVE DE LUCRO */}
        <div
          className={`rounded-3xl p-5 border-2 shadow-sm flex flex-col justify-between gap-4 ${
            financial.netProfit >= 0
              ? "bg-gradient-to-br from-emerald-50 via-white to-lime-50/70 border-emerald-300"
              : "bg-gradient-to-br from-amber-50 via-white to-orange-50/60 border-amber-300"
          }`}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full ${
                  financial.netProfit >= 0
                    ? "bg-emerald-200/70 text-emerald-950"
                    : "bg-amber-200/80 text-amber-950"
                }`}
              >
                3. Quanto Tive de Lucro
              </span>
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  financial.netProfit >= 0
                    ? "bg-brand-emerald text-white"
                    : "bg-amber-500 text-white"
                }`}
              >
                <TrendingUp size={18} />
              </div>
            </div>

            <div>
              <p
                className={`font-mono text-3xl sm:text-4xl font-extrabold tracking-tight ${
                  financial.netProfit >= 0 ? "text-brand-leaf" : "text-amber-900"
                }`}
              >
                {financial.netProfit > 0 ? "+" : ""}
                {formatCurrency(financial.netProfit)}
              </p>
              <p className="text-xs text-slate-600 mt-0.5 font-medium">
                {financial.netProfit >= 0
                  ? `Quanto Cobrei (${formatCurrency(
                      financial.grossOrdersRevenue
                    )}) − Quanto Gastei (${formatCurrency(financial.totalInvested)})`
                  : `Falta vender ${formatCurrency(
                      Math.abs(financial.netProfit)
                    )} para empatar o que gastou nas compras`}
              </p>
            </div>

            <div className="bg-white/90 border border-slate-200/80 rounded-2xl p-3 space-y-1.5 text-xs">
              <div className="flex justify-between items-center">
                <span className="text-slate-600">🧺 Lucro nas sacolas (Aba Pessoal):</span>
                <span
                  className={`font-mono font-extrabold ${
                    financial.pessoalBagsProfit >= 0
                      ? "text-emerald-700"
                      : "text-amber-800"
                  }`}
                >
                  {financial.pessoalBagsProfit > 0 ? "+" : ""}
                  {formatCurrency(financial.pessoalBagsProfit)}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600">💵 Já no bolso agora (Pago − Gasto):</span>
                <span
                  className={`font-mono font-extrabold ${
                    financial.cashInPocketNow >= 0
                      ? "text-emerald-700"
                      : "text-amber-800"
                  }`}
                >
                  {financial.cashInPocketNow > 0 ? "+" : ""}
                  {formatCurrency(financial.cashInPocketNow)}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600">📈 Retorno sobre o gasto:</span>
                <span className="font-mono font-bold text-slate-900">
                  {financial.totalInvested > 0 ? `${financial.roiOnSpendPercent}%` : "—"}
                </span>
              </div>
              {financial.remainingStockSaleValue > 0 && (
                <div className="flex justify-between items-center pt-1 border-t border-slate-100 text-brand-leaf font-semibold">
                  <span>🧺 Frutas ainda na Pronta Entrega:</span>
                  <span className="font-mono font-bold">
                    +{formatCurrency(financial.remainingStockSaleValue)}
                  </span>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="w-full h-10 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 transition"
          >
            {showDetails ? (
              <>
                Ocultar detalhamento contábil <ChevronUp size={15} />
              </>
            ) : (
              <>
                Ver detalhamento completo (entregas/descontos) <ChevronDown size={15} />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Collapsible Extra Accounting Breakdown */}
      {showDetails && (
        <div className="bg-white rounded-3xl border border-slate-200 p-4 sm:p-5 text-xs sm:text-sm space-y-2 shadow-xs">
          <p className="font-display font-bold text-slate-900 mb-2">
            Detalhamento Completo da Conta
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-1.5">
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Venda somente das frutas:</span>
              <span className="font-mono font-semibold">
                {formatCurrency(financial.fruitsRevenue)}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">(+) Taxas de entrega cobradas:</span>
              <span className="font-mono font-semibold">
                {formatCurrency(financial.deliveryRevenue)}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">(−) Descontos dados a clientes:</span>
              <span className="font-mono font-semibold text-amber-700">
                -{formatCurrency(financial.discountsTotal)}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Margem líquida sobre as vendas:</span>
              <span className="font-mono font-semibold">
                {financial.netMarginPercent}%
              </span>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          PER-FRUIT SCOREBOARD: GASTEI × COBREI × LUCRO POR FRUTA
         ========================================================= */}
      <div className="bg-white rounded-3xl border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <div>
            <h3 className="font-display font-extrabold text-base sm:text-lg text-slate-900">
              Gastei × Cobrei × Lucro por Fruta
            </h3>
            <p className="text-xs text-slate-500">
              Veja exatamente quanto cada fruta custou, quanto já rendeu nos pedidos e se sobrou pronta entrega.
            </p>
          </div>
        </div>

        {fruitsWithMovement.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-600">
              Ainda não há pedidos nem compras lançadas nesta feira.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                onClick={() => onNavigateTab("orders")}
                className="px-4 h-10 rounded-xl bg-brand-red text-white text-xs font-bold"
              >
                + Anotar 1º Pedido
              </button>
              <button
                onClick={() => onNavigateTab("purchases")}
                className="px-4 h-10 rounded-xl bg-brand-leaf text-white text-xs font-bold"
              >
                + Lançar 1ª Compra
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {fruitsWithMovement.map((s) => (
              <div
                key={s.fruit.id}
                className="rounded-2xl border border-slate-200/90 p-3.5 sm:p-4 bg-slate-50/50 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-display font-bold text-sm sm:text-base text-slate-900 truncate">
                      {s.fruit.emoji} {s.fruit.name}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {s.avgCostInSaleUnit !== null
                        ? `Custo médio: ${formatCurrency(s.avgCostInSaleUnit)}/${
                            SALE_UNIT_SHORT[s.fruit.saleUnit]
                          }`
                        : "Compra ainda não lançada"}{" "}
                      ·{" "}
                      {s.activeSalePrice !== null
                        ? `Venda: ${formatCurrency(s.activeSalePrice)}/${
                            SALE_UNIT_SHORT[s.fruit.saleUnit]
                          }`
                        : "Preço a definir"}
                    </p>
                  </div>

                  {s.availableReadyStockQty > 0 && (
                    <span className="shrink-0 px-2 py-0.5 rounded-full bg-lime-100 text-brand-leaf text-[11px] font-extrabold">
                      Sobrou {formatQty(s.availableReadyStockQty, s.fruit.saleUnit)}
                    </span>
                  )}
                </div>

                {/* 3 Clear Mini Pillars */}
                <div className="grid grid-cols-3 gap-2 bg-white rounded-xl p-2.5 border border-slate-200/70 text-center">
                  <div>
                    <span className="block text-[10px] uppercase font-bold text-rose-700">
                      Gastei
                    </span>
                    <span className="font-mono text-xs sm:text-sm font-extrabold text-slate-900">
                      {formatCurrency(s.totalBatchSpend)}
                    </span>
                    <span className="block text-[10px] text-slate-400">
                      {formatQty(s.boughtQtyInSaleUnit, s.fruit.saleUnit)}
                    </span>
                  </div>

                  <div className="border-x border-slate-100">
                    <span className="block text-[10px] uppercase font-bold text-blue-700">
                      Cobrei
                    </span>
                    <span className="font-mono text-xs sm:text-sm font-extrabold text-slate-900">
                      {formatCurrency(s.totalChargedRevenue)}
                    </span>
                    <span className="block text-[10px] text-slate-400">
                      {formatQty(s.totalCommittedQty, s.fruit.saleUnit)}
                    </span>
                  </div>

                  <div>
                    <span className="block text-[10px] uppercase font-bold text-slate-500">
                      Lucro
                    </span>
                    <span
                      className={`font-mono text-xs sm:text-sm font-extrabold ${
                        s.missingCostWarning
                          ? "text-amber-700"
                          : s.fruitProfit >= 0
                          ? "text-brand-emerald"
                          : "text-amber-800"
                      }`}
                    >
                      {s.missingCostWarning
                        ? "Falta custo"
                        : `${s.fruitProfit > 0 ? "+" : ""}${formatCurrency(s.fruitProfit)}`}
                    </span>
                    {s.unitProfit !== null && !s.missingCostWarning && (
                      <span className="block text-[10px] text-emerald-700 font-medium">
                        {s.unitProfit >= 0 ? "+" : ""}
                        {formatCurrency(s.unitProfit)}/{SALE_UNIT_SHORT[s.fruit.saleUnit]}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Online Catalog Control Card (Mobile-Responsive) */}
      <div className="bg-gradient-to-r from-brand-leaf to-[#185f29] rounded-3xl p-4 sm:p-5 text-white shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-brand-lime text-brand-leaf">
              Link dos Clientes
            </span>
            <h3 className="font-display font-bold text-base sm:text-lg">
              Cardápio Online de Pedidos
            </h3>
          </div>
          <p className="text-white/85 text-xs">
            Mande no WhatsApp para seus clientes escolherem as frutas sozinhos.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <select
            value={state.settings.catalogStatus}
            onChange={(e) => handleCatalogModeChange(e.target.value as any)}
            className="h-10 px-3 rounded-xl bg-white/15 border border-white/25 text-white text-xs font-bold focus:outline-none"
          >
            <option value="open" className="text-slate-900">
              🟢 Aberto (Encomendas + Pronta Entrega)
            </option>
            <option value="ready_stock_only" className="text-slate-900">
              🟡 Só Pronta Entrega (Saldos restantes)
            </option>
            <option value="closed" className="text-slate-900">
              🔴 Fechado no momento
            </option>
          </select>

          <div className="grid grid-cols-2 sm:flex gap-2">
            <button
              onClick={copyCatalogLink}
              className="h-10 px-3.5 rounded-xl bg-white text-brand-leaf hover:bg-brand-lime font-bold text-xs flex items-center justify-center gap-1.5 transition"
            >
              {copiedLink ? <Check size={15} /> : <Copy size={15} />}
              <span>{copiedLink ? "Copiado!" : "Copiar Link"}</span>
            </button>

            <a
              href="/cardapio"
              target="_blank"
              rel="noreferrer"
              className="h-10 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition"
            >
              <ExternalLink size={15} />
              <span>Abrir</span>
            </a>
          </div>
        </div>
      </div>

      {/* Artes de Divulgação (Com Upload de Novas Artes!) */}
      <div className="bg-white rounded-3xl border border-slate-200/90 p-4 sm:p-5 shadow-xs grid grid-cols-1 sm:grid-cols-4 gap-4 items-center">
        <div className="space-y-2 sm:col-span-1">
          <img
            src={currentFlyer.url}
            alt={currentFlyer.title}
            className="w-full max-w-[220px] mx-auto rounded-2xl border border-slate-200 shadow-sm object-cover"
          />
          {allFlyers.length > 1 && (
            <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
              {allFlyers.map((fl) => (
                <button
                  key={fl.id}
                  type="button"
                  onClick={() => setSelectedFlyerId(fl.id)}
                  className={`relative w-12 h-14 rounded-xl overflow-hidden border-2 transition ${
                    fl.id === currentFlyer.id
                      ? "border-brand-red ring-2 ring-brand-red/25"
                      : "border-slate-200 opacity-70 hover:opacity-100"
                  }`}
                  title={fl.title}
                >
                  <img
                    src={fl.url}
                    alt={fl.title}
                    className="w-full h-full object-cover"
                  />
                  {fl.visibleInCatalog && (
                    <span className="absolute bottom-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-brand-emerald border border-white" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="sm:col-span-3 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display font-extrabold text-base sm:text-lg text-slate-900">
                  Artes de Divulgação
                </h3>
                <span
                  className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                    currentFlyer.visibleInCatalog
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {currentFlyer.visibleInCatalog
                    ? "Visível no Cardápio ✓"
                    : "Oculta no Cardápio"}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Selecionada: <strong>{currentFlyer.title}</strong>. Envie novas artes promocionais ou tabelas da semana — todas as marcadas como visíveis aparecem no Cardápio Online!
              </p>
            </div>

            <label className="h-10 px-3.5 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 shadow-2xs transition">
              <Upload size={14} />
              <span>{uploadingFlyer ? "Enviando..." : "+ Enviar Outra Arte"}</span>
              <input
                type="file"
                accept="image/*"
                disabled={uploadingFlyer}
                onChange={handleUploadFlyer}
                className="hidden"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <a
              href={currentFlyer.url}
              download={`${currentFlyer.title.replace(/\s+/g, "-").toLowerCase()}.jpg`}
              className="h-10 px-3 rounded-xl bg-brand-red hover:bg-brand-redDark text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Download size={14} /> Baixar Esta Arte
            </a>
            <button
              type="button"
              onClick={async () => {
                const text = `🍃 ${state.settings.storeName} — Frutas sob encomenda toda terça-feira! Faça seu pedido: ${catalogUrl}`;
                try {
                  const blob = await (await fetch(currentFlyer.url)).blob();
                  const file = new File([blob], "arte-feira-da-bibi.jpg", {
                    type: blob.type || "image/jpeg",
                  });
                  const nav: any = navigator;
                  if (nav.canShare && nav.canShare({ files: [file] })) {
                    await nav.share({ files: [file], text });
                    return;
                  }
                } catch {
                  /* fallback abaixo */
                }
                window.open(
                  `https://wa.me/?text=${encodeURIComponent(text)}`,
                  "_blank",
                  "noopener,noreferrer"
                );
              }}
              className="h-10 px-3 rounded-xl bg-[#1FAF5A] hover:bg-[#17944A] text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <ExternalLink size={14} /> Compartilhar Arte + Link
            </button>
            <button
              type="button"
              onClick={copyCatalogLink}
              className="h-10 px-3 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              {copiedLink ? <Check size={14} /> : <Copy size={14} />}
              {copiedLink ? "Copiado!" : "Copiar Link"}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
            <button
              type="button"
              onClick={() => handleToggleFlyerCatalog(currentFlyer)}
              className="text-xs font-bold text-slate-600 hover:text-brand-leaf flex items-center gap-1.5"
            >
              {currentFlyer.visibleInCatalog ? (
                <>
                  <EyeOff size={14} /> Ocultar esta arte do Cardápio Online
                </>
              ) : (
                <>
                  <Eye size={14} /> Mostrar esta arte no Cardápio Online
                </>
              )}
            </button>

            {!currentFlyer.isDefault && (
              <button
                type="button"
                onClick={() => handleDeleteFlyer(currentFlyer)}
                className="text-xs font-bold text-red-600 hover:underline flex items-center gap-1"
              >
                <Trash2 size={13} /> Excluir esta arte
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Historical Fairs Comparison */}
      {state.fairs.length > 1 && (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3">
          <h3 className="font-display font-bold text-base text-slate-900">
            Histórico das Terças-feiras
          </h3>
          <div className="space-y-2 max-h-[300px] overflow-y-auto">
            {state.fairs.map((fair) => {
              const stats = computeFairAnalytics(
                state,
                fair,
                state.batches,
                state.orders,
                state.wastes,
                state.expenses
              ).financial;
              const isCurrent = fair.id === activeFair.id;

              return (
                <div
                  key={fair.id}
                  className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition ${
                    isCurrent
                      ? "border-brand-emerald bg-brand-leafSoft/60"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <div
                    className="cursor-pointer flex-1 min-w-0"
                    onClick={async () => {
                      if (!isCurrent) {
                        await apiRequest(`/api/admin/fairs/${fair.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ activate: true }),
                        });
                        await onRefresh();
                      }
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-sm text-slate-900 truncate">
                        {fair.name}
                      </p>
                      {isCurrent && (
                        <span className="text-[10px] font-extrabold uppercase bg-brand-emerald text-white px-2 py-0.5 rounded-full">
                          Selecionada
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Gastei: <strong>{formatCurrency(stats.totalInvested)}</strong> · Cobrei:{" "}
                      <strong>{formatCurrency(stats.grossOrdersRevenue)}</strong>
                    </p>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                    <div className="sm:text-right">
                      <span className="text-[10px] uppercase font-bold text-slate-400 mr-1.5 sm:mr-0 sm:block">
                        Lucro:
                      </span>
                      <span
                        className={`font-mono text-sm font-extrabold ${
                          stats.netProfit >= 0 ? "text-brand-emerald" : "text-amber-800"
                        }`}
                      >
                        {stats.netProfit > 0 ? "+" : ""}
                        {formatCurrency(stats.netProfit)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteFair(fair.id, fair.name)}
                      className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                      title="Excluir feira"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal Nova Feira (Mobile Bottom Sheet) */}
      {showNewFairModal && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg sm:text-xl font-extrabold text-slate-900">
                Nova Feira de Terça
              </h3>
              <button
                type="button"
                onClick={() => setShowNewFairModal(false)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X size={20} />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              A feira atual continua salva no histórico para vocês consultarem o lucro sempre que quiserem.
            </p>
            <form onSubmit={handleCreateFair} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nome da edição
                </label>
                <input
                  type="text"
                  required
                  value={newFairName}
                  onChange={(e) => setNewFairName(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Data da feira
                </label>
                <input
                  type="date"
                  required
                  value={newFairDate}
                  onChange={(e) => setNewFairDate(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={copyExtras}
                  onChange={(e) => setCopyExtras(e.target.checked)}
                  className="mt-0.5 rounded"
                />
                <span>Manter metas de compra extra planejada da semana anterior</span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetDynamicPrices}
                  onChange={(e) => setResetDynamicPrices(e.target.checked)}
                  className="mt-0.5 rounded"
                />
                <span>
                  Zerar preços das frutas marcadas como "Definir após compra" para recalcular no próximo CEASA
                </span>
              </label>

              <div className="grid grid-cols-2 gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewFairModal(false)}
                  className="h-11 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="h-11 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-bold"
                >
                  Criar e Abrir Feira
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
