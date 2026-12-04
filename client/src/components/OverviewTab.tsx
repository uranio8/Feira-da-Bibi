import React, { useState } from "react";
import {
  TrendingUp,
  ShoppingBag,
  ShoppingCart,
  PackageCheck,
  Wallet,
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
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  buildExecutiveSummaryWhatsApp,
  formatCurrency,
  formatDateBR,
  formatQty,
  getNextTuesdayFrom,
} from "@/lib/api";
import { computeFairAnalytics, FairFinancialSummary, FruitFairSummary } from "@shared/analytics";
import { FairCycle, computeOrderTotals, getEffectiveItemQty } from "@shared/schema";

interface OverviewTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  financial: FairFinancialSummary;
  fruitSummaries: FruitFairSummary[];
  onRefresh: () => Promise<void>;
  onNavigateTab: (tab: string) => void;
  notify: (msg: string, type?: "success" | "error") => void;
}

const FAIR_STATUS_STEPS: Array<{ value: FairCycle["status"]; label: string; desc: string }> = [
  { value: "planning", label: "1. Encomendas", desc: "Recebendo pedidos" },
  { value: "buying", label: "2. Compras", desc: "CEASA & Lotes" },
  { value: "separating", label: "3. Separação", desc: "Balança & Entregas" },
  { value: "completed", label: "4. Concluída", desc: "Feira fechada" },
];

export function OverviewTab({
  state,
  activeFair,
  financial,
  fruitSummaries,
  onRefresh,
  onNavigateTab,
  notify,
}: OverviewTabProps) {
  const [showNewFairModal, setShowNewFairModal] = useState(false);
  const nextTue = getNextTuesdayFrom(activeFair.date);
  const [newFairName, setNewFairName] = useState(nextTue.label);
  const [newFairDate, setNewFairDate] = useState(nextTue.dateStr);
  const [copyExtras, setCopyExtras] = useState(true);
  const [resetDynamicPrices, setResetDynamicPrices] = useState(true);
  const [copiedExec, setCopiedExec] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const catalogUrl = `${window.location.origin}/cardapio`;
  const readyStockCount = fruitSummaries.filter((s) => s.availableReadyStockQty > 0).length;
  const missingBuyCount = fruitSummaries.filter((s) => s.missingToBuyQty > 0).length;

  const handleStatusChange = async (status: FairCycle["status"]) => {
    try {
      await apiRequest(`/api/admin/fairs/${activeFair.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await onRefresh();
      notify("Etapa da feira atualizada!");
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleCatalogModeChange = async (
    catalogStatus: "open" | "ready_stock_only" | "closed"
  ) => {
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
      await apiRequest("/api/admin/fairs", {
        method: "POST",
        body: JSON.stringify({
          name: newFairName,
          date: newFairDate,
          copyPlannedExtras: copyExtras,
          resetAfterPurchasePrices: resetDynamicPrices,
        }),
      });
      setShowNewFairModal(false);
      await onRefresh();
      notify("Nova feira criada e selecionada!");
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleDeleteFair = async (fairId: string, name: string) => {
    if (state.fairs.length <= 1) return;
    if (!window.confirm(`Tem certeza que deseja excluir "${name}" e todos os lançamentos dela?`)) {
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
    const text = buildExecutiveSummaryWhatsApp(financial, fruitSummaries, state.settings);
    navigator.clipboard.writeText(text).then(() => {
      setCopiedExec(true);
      notify("Resumo financeiro copiado para colar no WhatsApp!");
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
        "Total (R$)",
        "Pagamento",
        "Status Pedido",
      ],
    ];
    for (const o of fairOrders) {
      const t = computeOrderTotals(o);
      const itemsStr = o.items
        .map((i) => `${i.fruitName} (${formatQty(getEffectiveItemQty(i), i.unit)})`)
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
        .map((r) => r.map((cell) => `"${String(cell || "").replace(/"/g, '""')}"`).join(";"))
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
    <div className="space-y-6">
      {/* Alert banners */}
      {financial.pendingOnlineOrdersCount > 0 && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400/25 text-amber-900 flex items-center justify-center shrink-0">
              <Sparkles size={20} />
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
                Confira os itens e confirme para entrar na separação.
              </p>
            </div>
          </div>
          <button
            onClick={() => onNavigateTab("orders")}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0"
          >
            Ver Pedidos <ArrowRight size={14} />
          </button>
        </div>
      )}

      {financial.hasOrdersWithPendingPrice && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AlertTriangle size={20} className="text-blue-700 shrink-0" />
            <p className="text-xs sm:text-sm text-blue-950 font-medium">
              Existem pedidos com frutas de <strong>preço definido após a compra</strong> ainda sem valor fechado. Lance o lote comprado ou defina o preço no Catálogo para fechar as contas!
            </p>
          </div>
          <button
            onClick={() => onNavigateTab("purchases")}
            className="px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold shrink-0"
          >
            Ir para Compras
          </button>
        </div>
      )}

      {/* Fair Cycle Bar & Workflow Stepper */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Calendar size={20} className="text-brand-red shrink-0" />
            <select
              value={activeFair.id}
              onChange={async (e) => {
                await apiRequest(`/api/admin/fairs/${e.target.value}`, {
                  method: "PATCH",
                  body: JSON.stringify({ activate: true }),
                });
                await onRefresh();
              }}
              className="h-10 px-3.5 rounded-xl border border-slate-300 bg-slate-50 font-display font-bold text-slate-900 text-base focus:outline-none focus:ring-2 focus:ring-brand-emerald"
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
              className="h-10 px-3.5 rounded-xl bg-brand-leafSoft hover:bg-brand-emerald/20 text-brand-leaf font-bold text-xs flex items-center gap-1.5 transition"
            >
              <Plus size={15} />
              Nova Feira de Terça
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={copyExecutiveSummary}
              className="h-9 px-3 rounded-xl border border-brand-leaf/25 text-brand-leaf hover:bg-brand-leafSoft text-xs font-bold flex items-center gap-1.5 transition"
            >
              {copiedExec ? <Check size={14} /> : <Copy size={14} />}
              {copiedExec ? "Copiado!" : "Resumo no WhatsApp"}
            </button>
            <button
              onClick={exportCsvOrders}
              className="h-9 px-3 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Download size={14} />
              Baixar Planilha (.csv)
            </button>
          </div>
        </div>

        {/* 4-Stage Fair Stepper */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
          {FAIR_STATUS_STEPS.map((step) => {
            const active = activeFair.status === step.value;
            return (
              <button
                key={step.value}
                onClick={() => handleStatusChange(step.value)}
                className={`text-left p-3 rounded-2xl border transition ${
                  active
                    ? "bg-brand-leaf text-white border-brand-leaf shadow-sm"
                    : "bg-slate-50/70 hover:bg-slate-100 text-slate-700 border-slate-200"
                }`}
              >
                <p className="text-xs font-extrabold">{step.label}</p>
                <p className={`text-[11px] ${active ? "text-white/80" : "text-slate-500"}`}>
                  {step.desc}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          onClick={() => onNavigateTab("orders")}
          className="cursor-pointer bg-white hover:border-brand-emerald/50 transition rounded-3xl p-5 border border-slate-200/80 shadow-sm"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Vendas / Pedidos
            </span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-brand-emerald flex items-center justify-center">
              <ShoppingBag size={18} />
            </div>
          </div>
          <p className="font-mono text-2xl font-extrabold text-slate-900">
            {formatCurrency(financial.grossOrdersRevenue)}
          </p>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
            <span>{financial.activeOrdersCount} pedidos ativos</span>
            <span className="font-semibold text-emerald-700">
              Pago: {formatCurrency(financial.paidRevenue)}
            </span>
          </div>
        </div>

        <div
          onClick={() => onNavigateTab("purchases")}
          className="cursor-pointer bg-white hover:border-brand-red/40 transition rounded-3xl p-5 border border-slate-200/80 shadow-sm"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Compras + Custos
            </span>
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-brand-red flex items-center justify-center">
              <ShoppingCart size={18} />
            </div>
          </div>
          <p className="font-mono text-2xl font-extrabold text-slate-900">
            {formatCurrency(financial.totalInvested)}
          </p>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
            <span>Frutas: {formatCurrency(financial.totalFruitPurchaseCost)}</span>
            {missingBuyCount > 0 ? (
              <span className="font-semibold text-amber-700">
                Faltam {missingBuyCount} itens
              </span>
            ) : (
              <span className="text-slate-500">Extras: {formatCurrency(financial.totalExtraExpenses)}</span>
            )}
          </div>
        </div>

        <div
          onClick={() => onNavigateTab("purchases")}
          className="cursor-pointer bg-white hover:border-brand-emerald/50 transition rounded-3xl p-5 border border-slate-200/80 shadow-sm"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Pronta Entrega (Sobra)
            </span>
            <div className="w-9 h-9 rounded-xl bg-lime-100 text-brand-leaf flex items-center justify-center">
              <PackageCheck size={18} />
            </div>
          </div>
          <p className="font-mono text-2xl font-extrabold text-brand-leaf">
            {readyStockCount} {readyStockCount === 1 ? "fruta" : "frutas"}
          </p>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
            <span>Potencial venda: {formatCurrency(financial.remainingStockSaleValue)}</span>
          </div>
        </div>

        <div
          onClick={() => onNavigateTab("separation")}
          className="cursor-pointer bg-white hover:border-brand-emerald/50 transition rounded-3xl p-5 border border-slate-200/80 shadow-sm"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Lucro Líquido Atual
            </span>
            <div className="w-9 h-9 rounded-xl bg-brand-leafSoft text-brand-leaf flex items-center justify-center">
              <TrendingUp size={18} />
            </div>
          </div>
          <p
            className={`font-mono text-2xl font-extrabold ${
              financial.netProfit >= 0 ? "text-brand-emerald" : "text-red-600"
            }`}
          >
            {formatCurrency(financial.netProfit)}
          </p>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
            <span>Margem: {financial.netMarginPercent}%</span>
            <span className="font-semibold text-amber-700">
              A receber: {formatCurrency(financial.unpaidRevenue)}
            </span>
          </div>
        </div>
      </div>

      {/* Online Catalog Quick Control Card */}
      <div className="bg-gradient-to-r from-brand-leaf to-[#185f29] rounded-3xl p-5 text-white shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase bg-brand-lime text-brand-leaf">
              Link dos Clientes
            </span>
            <h3 className="font-display font-bold text-lg">
              Cardápio Online de Pedidos
            </h3>
          </div>
          <p className="text-white/85 text-xs sm:text-sm max-w-xl">
            Envie este link no WhatsApp ou coloque na bio do Instagram para os clientes montarem o pedido sozinhos (cai direto na aba Pedidos!).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

          <button
            onClick={copyCatalogLink}
            className="h-10 px-3.5 rounded-xl bg-white text-brand-leaf hover:bg-brand-lime font-bold text-xs flex items-center gap-1.5 transition"
          >
            {copiedLink ? <Check size={15} /> : <Copy size={15} />}
            {copiedLink ? "Link Copiado!" : "Copiar Link"}
          </button>

          <a
            href="/cardapio"
            target="_blank"
            rel="noreferrer"
            className="h-10 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs flex items-center gap-1.5 transition"
          >
            <ExternalLink size={15} />
            Ver Cardápio
          </a>
        </div>
      </div>

      {/* Detailed Financial Breakdown + Fair History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
              <Wallet size={18} className="text-brand-emerald" />
              Raio-X Financeiro ({activeFair.name})
            </h3>
          </div>

          <div className="divide-y divide-slate-100 text-sm">
            <div className="py-2 flex justify-between">
              <span className="text-slate-600">Venda de Frutas</span>
              <span className="font-mono font-semibold text-slate-900">
                {formatCurrency(financial.fruitsRevenue)}
              </span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-slate-600">(+) Taxas de Entrega cobradas</span>
              <span className="font-mono font-semibold text-slate-900">
                {formatCurrency(financial.deliveryRevenue)}
              </span>
            </div>
            {financial.discountsTotal > 0 && (
              <div className="py-2 flex justify-between">
                <span className="text-slate-600">(−) Descontos concedidos</span>
                <span className="font-mono font-semibold text-amber-700">
                  -{formatCurrency(financial.discountsTotal)}
                </span>
              </div>
            )}
            <div className="py-2 flex justify-between font-bold">
              <span className="text-slate-800">(=) Faturamento Bruto</span>
              <span className="font-mono text-emerald-700">
                {formatCurrency(financial.grossOrdersRevenue)}
              </span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-slate-600">(−) Compra de Lotes (CEASA/Fornecedor)</span>
              <span className="font-mono font-semibold text-red-600">
                -{formatCurrency(financial.totalFruitPurchaseCost)}
              </span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-slate-600">(−) Combustível / Sacolas / Extras</span>
              <span className="font-mono font-semibold text-red-600">
                -{formatCurrency(financial.totalExtraExpenses)}
              </span>
            </div>
            <div className="py-2.5 flex justify-between text-base font-extrabold bg-slate-50 px-3 rounded-xl">
              <span className="text-slate-900">(=) Lucro de Caixa da Feira</span>
              <span
                className={`font-mono ${
                  financial.netProfit >= 0 ? "text-brand-emerald" : "text-red-600"
                }`}
              >
                {formatCurrency(financial.netProfit)}
              </span>
            </div>
            <div className="pt-3 grid grid-cols-2 gap-3 text-xs">
              <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/70">
                <p className="text-amber-800 font-semibold">Quebras / Perdas registradas</p>
                <p className="font-mono font-bold text-amber-950 text-sm mt-0.5">
                  {formatCurrency(financial.totalWasteCost)}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/70">
                <p className="text-emerald-800 font-semibold">Estoque ainda disponível</p>
                <p className="font-mono font-bold text-emerald-950 text-sm mt-0.5">
                  {formatCurrency(financial.remainingStockSaleValue)} (venda)
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Fair History List */}
        <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm space-y-3">
          <h3 className="font-display font-bold text-base text-slate-900">
            Histórico de Feiras (Terças-feiras)
          </h3>
          <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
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
                  className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 transition ${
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
                      <p className="font-bold text-sm text-slate-900 truncate">{fair.name}</p>
                      {isCurrent && (
                        <span className="text-[10px] font-extrabold uppercase bg-brand-emerald text-white px-2 py-0.5 rounded-full">
                          Aberta
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      {formatDateBR(fair.date)} · {stats.activeOrdersCount} pedidos · Investido:{" "}
                      {formatCurrency(stats.totalInvested)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                      <p className="text-[10px] uppercase font-bold text-slate-400">Lucro</p>
                      <p
                        className={`font-mono text-sm font-bold ${
                          stats.netProfit >= 0 ? "text-brand-emerald" : "text-red-600"
                        }`}
                      >
                        {formatCurrency(stats.netProfit)}
                      </p>
                    </div>
                    {state.fairs.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteFair(fair.id, fair.name)}
                        className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                        title="Excluir feira"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Modal Nova Feira */}
      {showNewFairModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <h3 className="font-display text-xl font-extrabold text-slate-900">
              Criar Nova Feira de Terça
            </h3>
            <p className="text-xs text-slate-600">
              Os dados da feira atual ficam salvos no histórico para vocês consultarem quando quiserem.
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
                  Data da feira (Terça-feira)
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

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewFairModal(false)}
                  className="px-4 h-10 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 h-10 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-bold"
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
