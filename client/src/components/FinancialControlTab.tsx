import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  BarChart3,
  CheckCircle2,
  Flame,
  HelpCircle,
  Pencil,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { FairCycle } from "@shared/schema";
import {
  AbcClass,
  MenuAnalysisScope,
  MenuItemPerformance,
  MenuQuadrant,
  computeMenuEngineering,
} from "@shared/menuEngineering";
import {
  AdminStateResponse,
  apiRequest,
  formatCurrency,
  formatQty,
  parseDecimalInput,
} from "@/lib/api";

interface FinancialControlTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: "success" | "error") => void;
}

type SortKey =
  | "revenue"
  | "profit"
  | "orders"
  | "margin_asc"
  | "waste_desc";

const QUADRANT_META: Record<
  MenuQuadrant,
  {
    label: string;
    shortDesc: string;
    badgeClass: string;
    cardClass: string;
    emoji: string;
  }
> = {
  star: {
    label: "Estrelas",
    shortDesc: "Alta saída + Alto lucro. Mantenha o padrão e destaque!",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
    cardClass: "border-emerald-200 bg-emerald-50/60 hover:bg-emerald-50",
    emoji: "⭐",
  },
  workhorse: {
    label: "Campeões de Saída",
    shortDesc: "Vendem muito, mas margem menor. Atrai clientes!",
    badgeClass: "bg-sky-100 text-sky-800 border-sky-200",
    cardClass: "border-sky-200 bg-sky-50/60 hover:bg-sky-50",
    emoji: "🐎",
  },
  puzzle: {
    label: "Oportunidades",
    shortDesc: "Ótimo lucro por venda, mas pouca saída. Divulgue mais!",
    badgeClass: "bg-amber-100 text-amber-900 border-amber-200",
    cardClass: "border-amber-200 bg-amber-50/60 hover:bg-amber-50",
    emoji: "💎",
  },
  dog: {
    label: "Revisar / Cortar",
    shortDesc: "Baixa saída e baixo retorno. Avalie preço ou compra.",
    badgeClass: "bg-rose-100 text-rose-800 border-rose-200",
    cardClass: "border-rose-200 bg-rose-50/60 hover:bg-rose-50",
    emoji: "⚠️",
  },
  inactive: {
    label: "Sem Vendas",
    shortDesc: "Sem pedidos registrados neste período.",
    badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
    cardClass: "border-slate-200 bg-slate-50/60",
    emoji: "⏸️",
  },
};

const ABC_BADGE: Record<AbcClass, string> = {
  A: "bg-brand-leaf text-white",
  B: "bg-emerald-100 text-emerald-800",
  C: "bg-slate-100 text-slate-600",
  "-": "bg-slate-100 text-slate-400",
};

export function FinancialControlTab({
  state,
  activeFair,
  onRefresh,
  notify,
}: FinancialControlTabProps) {
  const [scope, setScope] = useState<MenuAnalysisScope>("active_fair");
  const [search, setSearch] = useState("");
  const [quadrantFilter, setQuadrantFilter] = useState<MenuQuadrant | "all">(
    "all"
  );
  const [abcFilter, setAbcFilter] = useState<AbcClass | "all">("all");
  const [sortBy, setSortBy] = useState<SortKey>("revenue");
  const [updatingFruitId, setUpdatingFruitId] = useState<string | null>(null);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [editingPriceValue, setEditingPriceValue] = useState<string>("");

  const engineering = useMemo(
    () => computeMenuEngineering(state, activeFair, scope),
    [state, activeFair, scope]
  );

  const { overview, items } = engineering;

  const raisePriceItems = useMemo(
    () =>
      items.filter(
        (item) =>
          item.verdict === "raise_price" &&
          item.recommendedPrice !== null &&
          item.recommendedPrice > (item.activeSalePrice || 0)
      ),
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = items.filter((item) => {
      if (q && !item.fruit.name.toLowerCase().includes(q)) return false;
      if (quadrantFilter !== "all" && item.quadrant !== quadrantFilter)
        return false;
      if (abcFilter !== "all" && item.abcClass !== abcFilter) return false;
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sortBy === "profit") return b.soldProfit - a.soldProfit;
      if (sortBy === "orders")
        return b.ordersCount !== a.ordersCount
          ? b.ordersCount - a.ordersCount
          : b.soldQty - a.soldQty;
      if (sortBy === "margin_asc") {
        const ma = a.realizedMarginPercent ?? 999;
        const mb = b.realizedMarginPercent ?? 999;
        return ma - mb;
      }
      if (sortBy === "waste_desc") return b.wastePercent - a.wastePercent;
      return b.revenue - a.revenue;
    });

    return list;
  }, [items, search, quadrantFilter, abcFilter, sortBy]);

  async function applyNewPrice(
    item: MenuItemPerformance,
    newPrice: number
  ) {
    if (!Number.isFinite(newPrice) || newPrice <= 0) {
      notify("Informe um preço de venda válido.", "error");
      return;
    }
    setUpdatingFruitId(item.fruit.id);
    try {
      await apiRequest(`/api/admin/fruits/${item.fruit.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          salePrice: newPrice,
          syncOpenOrdersPrice: true,
          fairId: activeFair.id,
        }),
      });
      await onRefresh();
      setEditingPriceId(null);
      notify(
        `Preço de ${item.fruit.name} atualizado para ${formatCurrency(
          newPrice
        )} (catálogo + pedidos em aberto).`
      );
    } catch (err: any) {
      notify(err?.message || "Erro ao atualizar preço.", "error");
    } finally {
      setUpdatingFruitId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header + Scope Toggle */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-brand-leaf/10 text-brand-leaf flex items-center justify-center">
              <BarChart3 size={18} />
            </span>
            <h2 className="font-display text-lg sm:text-xl font-extrabold text-slate-900">
              Controle Financeiro & Desempenho
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Analise markup real, retorno por fruta, Curva ABC, quebras e
            descubra onde ajustar preços para lucrar melhor.
          </p>
        </div>

        <div className="bg-slate-100 p-1 rounded-xl grid grid-cols-2 gap-1 shrink-0">
          <button
            onClick={() => setScope("active_fair")}
            className={`px-3 py-2 rounded-lg text-xs font-extrabold transition ${
              scope === "active_fair"
                ? "bg-white text-brand-leaf shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Feira Atual
          </button>
          <button
            onClick={() => setScope("all_fairs")}
            className={`px-3 py-2 rounded-lg text-xs font-extrabold transition ${
              scope === "all_fairs"
                ? "bg-white text-brand-leaf shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Todas as Feiras ({state.fairs.length})
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Markup Médio Realizado</span>
            <TrendingUp size={15} className="text-brand-leaf" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-extrabold text-slate-900">
              {overview.avgMarkupPercent !== null
                ? `${overview.avgMarkupPercent}%`
                : "—"}
            </span>
            {overview.grossMarginPercent !== null && (
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                Margem Bruta {overview.grossMarginPercent}%
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-1.5">
            Margem líquida (após extras/perdas):{" "}
            <strong className="text-slate-700">
              {overview.netMarginPercent !== null
                ? `${overview.netMarginPercent}%`
                : "—"}
            </strong>
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Campeão de Saída</span>
            <Flame size={15} className="text-orange-500" />
          </div>
          {overview.topSellerItem ? (
            <>
              <div className="mt-2 font-display text-base font-extrabold text-slate-900 truncate">
                {overview.topSellerItem.fruit.emoji}{" "}
                {overview.topSellerItem.fruit.name}
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                <strong className="text-slate-800">
                  {overview.topSellerItem.ordersCount}
                </strong>{" "}
                pedidos •{" "}
                {formatQty(
                  overview.topSellerItem.soldQty,
                  overview.topSellerItem.fruit.saleUnit
                )}
              </p>
            </>
          ) : (
            <p className="mt-2 text-xs text-slate-400">Sem vendas ainda</p>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Maior Retorno (Lucro)</span>
            <Award size={15} className="text-amber-500" />
          </div>
          {overview.topProfitItem ? (
            <>
              <div className="mt-2 font-display text-base font-extrabold text-slate-900 truncate">
                {overview.topProfitItem.fruit.emoji}{" "}
                {overview.topProfitItem.fruit.name}
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                Lucro{" "}
                <strong className="text-emerald-700">
                  {formatCurrency(overview.topProfitItem.soldProfit)}
                </strong>{" "}
                {overview.topProfitItem.roiPercent !== null &&
                  `• ROI ${overview.topProfitItem.roiPercent}%`}
              </p>
            </>
          ) : (
            <p className="mt-2 text-xs text-slate-400">Sem vendas ainda</p>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Quebra / Perda de Estoque</span>
            <TrendingDown
              size={15}
              className={
                overview.overallWastePercent > 8
                  ? "text-rose-600"
                  : "text-slate-400"
              }
            />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`font-mono text-2xl font-extrabold ${
                overview.overallWastePercent > 8
                  ? "text-rose-600"
                  : "text-slate-900"
              }`}
            >
              {overview.overallWastePercent}%
            </span>
            <span className="text-xs font-mono font-bold text-slate-600">
              ({formatCurrency(overview.totalWasteCost)})
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1.5">
            Referência saudável em hortifruti: abaixo de 5% a 8%.
          </p>
        </div>
      </div>

      {/* Actionable Price Adjustment Alerts */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {raisePriceItems.length > 0 ? (
              <AlertTriangle size={18} className="text-amber-600 shrink-0" />
            ) : (
              <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
            )}
            <div>
              <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900">
                Diagnóstico de Preços: Precisa Aumentar?
              </h3>
              <p className="text-xs text-slate-500">
                {raisePriceItems.length > 0
                  ? `${raisePriceItems.length} ${
                      raisePriceItems.length === 1
                        ? "item está"
                        : "itens estão"
                    } com markup abaixo da meta ou sendo corroídos por quebra.`
                  : "Todos os itens com custo lançado estão dentro da margem saudável!"}
              </p>
            </div>
          </div>
        </div>

        {raisePriceItems.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {raisePriceItems.map((item) => (
              <div
                key={item.fruit.id}
                className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-sm text-slate-900">
                      {item.fruit.emoji} {item.fruit.name}
                    </span>
                    <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-amber-200/70 text-amber-950">
                      Markup{" "}
                      {item.realizedMarkupPercent !== null
                        ? `${item.realizedMarkupPercent}%`
                        : "—"}
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-950 mt-1">
                    Custo real:{" "}
                    <strong>
                      {formatCurrency(item.wasteAdjustedCost ?? item.avgCostInSaleUnit)}
                    </strong>{" "}
                    • Atual:{" "}
                    <strong>{formatCurrency(item.activeSalePrice)}</strong>
                    {item.wastePercent > 0 && (
                      <> • Quebra {item.wastePercent}%</>
                    )}
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    {item.verdictReason}
                  </p>
                </div>

                {item.recommendedPrice !== null && (
                  <button
                    disabled={updatingFruitId === item.fruit.id}
                    onClick={() => applyNewPrice(item, item.recommendedPrice!)}
                    className="shrink-0 px-3 py-2 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-xs transition disabled:opacity-50"
                  >
                    <Sparkles size={13} />
                    Aplicar {formatCurrency(item.recommendedPrice)}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Menu Engineering 4 Quadrants */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900">
              Matriz de Engenharia de Cardápio
            </h3>
            <p className="text-xs text-slate-500">
              Toque em um quadrante para filtrar os itens abaixo (corte:{" "}
              {overview.popularityThresholdOrders} pedidos • margem média{" "}
              {formatCurrency(overview.avgContributionMargin)}/un).
            </p>
          </div>
          {quadrantFilter !== "all" && (
            <button
              onClick={() => setQuadrantFilter("all")}
              className="self-start sm:self-auto text-xs font-bold text-brand-red underline"
            >
              Mostrar todos os quadrantes
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {(
            [
              ["star", overview.starsCount],
              ["workhorse", overview.workhorsesCount],
              ["puzzle", overview.puzzlesCount],
              ["dog", overview.dogsCount],
            ] as [MenuQuadrant, number][]
          ).map(([key, count]) => {
            const meta = QUADRANT_META[key];
            const selected = quadrantFilter === key;
            return (
              <button
                key={key}
                onClick={() =>
                  setQuadrantFilter(selected ? "all" : key)
                }
                className={`text-left rounded-xl border p-3 transition ${
                  meta.cardClass
                } ${
                  selected
                    ? "ring-2 ring-brand-leaf ring-offset-1"
                    : ""
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-slate-900">
                    {meta.emoji} {meta.label}
                  </span>
                  <span className="font-mono text-sm font-extrabold text-slate-900">
                    {count}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-snug">
                  {meta.shortDesc}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filters + Detailed Performance Table / Cards */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar fruta no desempenho..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-brand-leaf/30"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* ABC Filter */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
              {(["all", "A", "B", "C"] as const).map((cls) => (
                <button
                  key={cls}
                  onClick={() => setAbcFilter(cls)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition ${
                    abcFilter === cls
                      ? "bg-white text-brand-leaf shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {cls === "all" ? "Curva: Todas" : `Classe ${cls}`}
                </button>
              ))}
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 bg-white"
            >
              <option value="revenue">Ordenar: Maior Faturamento</option>
              <option value="profit">Ordenar: Maior Lucro</option>
              <option value="orders">Ordenar: Maior Saída</option>
              <option value="margin_asc">Ordenar: Menor Margem</option>
              <option value="waste_desc">Ordenar: Maior Quebra</option>
            </select>
          </div>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-2.5 pr-3 font-extrabold">Item / ABC</th>
                <th className="py-2.5 px-2 font-extrabold">Saída</th>
                <th className="py-2.5 px-2 font-extrabold">Custo Méd.</th>
                <th className="py-2.5 px-2 font-extrabold">Preço Venda</th>
                <th className="py-2.5 px-2 font-extrabold">Markup / Margem</th>
                <th className="py-2.5 px-2 font-extrabold">Quebra</th>
                <th className="py-2.5 px-2 font-extrabold">Lucro / ROI</th>
                <th className="py-2.5 pl-2 font-extrabold">Diagnóstico</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredItems.map((item) => {
                const qMeta = QUADRANT_META[item.quadrant];
                const isEditing = editingPriceId === item.fruit.id;
                return (
                  <tr
                    key={item.fruit.id}
                    className="hover:bg-slate-50/80 transition"
                  >
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-6 h-6 rounded-lg text-[11px] font-extrabold flex items-center justify-center shrink-0 ${
                            ABC_BADGE[item.abcClass]
                          }`}
                          title={`Curva ABC: ${item.abcClass} (${item.revenueSharePercent}% do faturamento)`}
                        >
                          {item.abcClass}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">
                            {item.fruit.emoji} {item.fruit.name}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.2 rounded-md border ${qMeta.badgeClass}`}
                            >
                              {qMeta.emoji} {qMeta.label}
                            </span>
                            {item.revenueSharePercent > 0 && (
                              <span className="text-[10px] text-slate-400">
                                {item.revenueSharePercent}% fat.
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-2 font-mono">
                      <div className="font-bold text-slate-900">
                        {formatQty(item.soldQty, item.fruit.saleUnit)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {item.ordersCount} pedidos
                      </div>
                    </td>

                    <td className="py-3 px-2 font-mono">
                      <div className="font-bold text-slate-800">
                        {item.avgCostInSaleUnit !== null
                          ? formatCurrency(item.avgCostInSaleUnit)
                          : "—"}
                      </div>
                      {item.recommendedPrice !== null && (
                        <div className="text-[10px] text-slate-400">
                          Sug: {formatCurrency(item.recommendedPrice)}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-2 font-mono">
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={editingPriceValue}
                            onChange={(e) =>
                              setEditingPriceValue(e.target.value)
                            }
                            className="w-16 px-1.5 py-1 rounded-lg border border-brand-leaf text-xs font-mono"
                            autoFocus
                          />
                          <button
                            onClick={() =>
                              applyNewPrice(
                                item,
                                parseDecimalInput(editingPriceValue) ?? 0
                              )
                            }
                            className="px-2 py-1 rounded-lg bg-brand-leaf text-white text-[10px] font-bold"
                          >
                            OK
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-900">
                            {item.activeSalePrice !== null
                              ? formatCurrency(item.activeSalePrice)
                              : "—"}
                          </span>
                          <button
                            onClick={() => {
                              setEditingPriceId(item.fruit.id);
                              setEditingPriceValue(
                                item.activeSalePrice !== null
                                  ? String(item.activeSalePrice).replace(
                                      ".",
                                      ","
                                    )
                                  : ""
                              );
                            }}
                            title="Ajustar preço rápido"
                            className="p-1 rounded-lg text-slate-400 hover:text-brand-leaf hover:bg-slate-100"
                          >
                            <Pencil size={12} />
                          </button>
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-2 font-mono">
                      <div
                        className={`font-bold ${
                          item.realizedMarkupPercent === null
                            ? "text-slate-400"
                            : item.verdict === "raise_price"
                            ? "text-amber-700"
                            : "text-emerald-700"
                        }`}
                      >
                        {item.realizedMarkupPercent !== null
                          ? `${item.realizedMarkupPercent}% mkp`
                          : "—"}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {item.realizedMarginPercent !== null
                          ? `${item.realizedMarginPercent}% margem`
                          : `Meta ${item.targetMarginPercent}%`}
                      </div>
                    </td>

                    <td className="py-3 px-2 font-mono">
                      <div
                        className={`font-bold ${
                          item.wastePercent >= 15
                            ? "text-rose-600"
                            : item.wastePercent > 0
                            ? "text-amber-700"
                            : "text-slate-400"
                        }`}
                      >
                        {item.wastePercent > 0 ? `${item.wastePercent}%` : "0%"}
                      </div>
                      {item.wasteCost > 0 && (
                        <div className="text-[10px] text-rose-600">
                          -{formatCurrency(item.wasteCost)}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-2 font-mono">
                      <div
                        className={`font-extrabold ${
                          item.soldProfit > 0
                            ? "text-emerald-700"
                            : item.soldProfit < 0
                            ? "text-rose-600"
                            : "text-slate-400"
                        }`}
                      >
                        {formatCurrency(item.soldProfit)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {item.roiPercent !== null
                          ? `ROI ${item.roiPercent}%`
                          : "—"}
                      </div>
                    </td>

                    <td className="py-3 pl-2 max-w-[210px]">
                      <div className="text-[11px] text-slate-700 leading-snug">
                        {item.verdictReason}
                      </div>
                      {item.verdict === "raise_price" &&
                        item.recommendedPrice !== null && (
                          <button
                            disabled={updatingFruitId === item.fruit.id}
                            onClick={() =>
                              applyNewPrice(item, item.recommendedPrice!)
                            }
                            className="mt-1 inline-flex items-center gap-1 text-[11px] font-extrabold text-brand-leaf hover:underline"
                          >
                            Aplicar {formatCurrency(item.recommendedPrice)}
                            <ArrowUpRight size={12} />
                          </button>
                        )}
                    </td>
                  </tr>
                );
              })}
              {filteredItems.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="py-8 text-center text-xs text-slate-400"
                  >
                    Nenhuma fruta encontrada com esses filtros.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden space-y-2.5">
          {filteredItems.map((item) => {
            const qMeta = QUADRANT_META[item.quadrant];
            return (
              <div
                key={item.fruit.id}
                className="rounded-xl border border-slate-200 p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-lg text-[11px] font-extrabold flex items-center justify-center shrink-0 ${
                        ABC_BADGE[item.abcClass]
                      }`}
                    >
                      {item.abcClass}
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-slate-900 truncate">
                        {item.fruit.emoji} {item.fruit.name}
                      </div>
                      <span
                        className={`inline-block text-[10px] font-bold px-1.5 py-0.2 rounded-md border mt-0.5 ${qMeta.badgeClass}`}
                      >
                        {qMeta.emoji} {qMeta.label}
                      </span>
                    </div>
                  </div>
                  <div className="text-right font-mono shrink-0">
                    <div
                      className={`text-sm font-extrabold ${
                        item.soldProfit >= 0
                          ? "text-emerald-700"
                          : "text-rose-600"
                      }`}
                    >
                      {formatCurrency(item.soldProfit)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {item.ordersCount} ped. •{" "}
                      {formatQty(item.soldQty, item.fruit.saleUnit)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5 bg-slate-50 rounded-lg p-2 text-[11px] font-mono">
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      Custo
                    </span>
                    <strong>
                      {item.avgCostInSaleUnit !== null
                        ? formatCurrency(item.avgCostInSaleUnit)
                        : "—"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      Venda
                    </span>
                    <strong>
                      {item.activeSalePrice !== null
                        ? formatCurrency(item.activeSalePrice)
                        : "—"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      Markup
                    </span>
                    <strong>
                      {item.realizedMarkupPercent !== null
                        ? `${item.realizedMarkupPercent}%`
                        : "—"}
                    </strong>
                  </div>
                </div>

                <p className="text-[11px] text-slate-600 leading-snug">
                  {item.verdictReason}
                </p>

                {item.verdict === "raise_price" &&
                  item.recommendedPrice !== null && (
                    <button
                      disabled={updatingFruitId === item.fruit.id}
                      onClick={() =>
                        applyNewPrice(item, item.recommendedPrice!)
                      }
                      className="w-full py-2 rounded-xl bg-brand-leaf text-white text-xs font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <Sparkles size={13} />
                      Aplicar preço sugerido:{" "}
                      {formatCurrency(item.recommendedPrice)}
                    </button>
                  )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Quick Educational Legend */}
      <div className="bg-slate-50 rounded-2xl border border-slate-200/80 p-4 text-[11px] text-slate-600 grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="flex gap-2">
          <HelpCircle size={15} className="text-brand-leaf shrink-0 mt-0.5" />
          <div>
            <strong className="text-slate-800">Markup vs Margem:</strong> Markup
            é o quanto você soma em cima do custo (ex: comprou a R$ 4,00 e
            vendeu a R$ 6,00 = 50% de markup). Margem é quanto do preço de
            venda virou lucro (R$ 2,00 / R$ 6,00 = 33,3%).
          </div>
        </div>
        <div className="flex gap-2">
          <HelpCircle size={15} className="text-brand-leaf shrink-0 mt-0.5" />
          <div>
            <strong className="text-slate-800">Curva ABC (80/20):</strong>{" "}
            <strong>Classe A</strong> são as poucas frutas que trazem ~80% do
            seu faturamento (não pode faltar!). <strong>B</strong> são
            intermediárias e <strong>C</strong> completam o cardápio.
          </div>
        </div>
        <div className="flex gap-2">
          <HelpCircle size={15} className="text-brand-leaf shrink-0 mt-0.5" />
          <div>
            <strong className="text-slate-800">Preço com Quebra:</strong> O
            preço sugerido já embute a porcentagem de perda/sobra registrada na
            feira para proteger o seu lucro líquido.
          </div>
        </div>
      </div>
    </div>
  );
}
