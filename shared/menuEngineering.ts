import {
  ExtraExpense,
  FairCycle,
  FruitItem,
  Order,
  PrepConversion,
  PublicSettings,
  PurchaseBatch,
  WasteRecord,
  roundCurrency,
} from "./schema.js";
import { computeFairAnalytics } from "./analytics.js";

export type MenuAnalysisScope = "active_fair" | "all_fairs";
export type MenuQuadrant = "star" | "workhorse" | "puzzle" | "dog" | "inactive";
export type AbcClass = "A" | "B" | "C" | "-";
export type PriceVerdict =
  | "healthy"
  | "raise_price"
  | "promote_more"
  | "review_cost_or_cut"
  | "missing_cost"
  | "missing_price"
  | "no_sales";

export interface MenuItemPerformance {
  fruit: FruitItem;
  soldQty: number;
  boughtQty: number;
  wasteQty: number;
  wasteCost: number;
  wastePercent: number;
  totalBatchSpend: number;
  soldCostTotal: number;
  revenue: number;
  soldProfit: number;
  fruitProfit: number;
  ordersCount: number;
  fairsWithActivity: number;
  avgCostInSaleUnit: number | null;
  wasteAdjustedCost: number | null;
  activeSalePrice: number | null;
  targetMarginPercent: number;
  unitContributionMargin: number | null;
  realizedMarkupPercent: number | null;
  realizedMarginPercent: number | null;
  roiPercent: number | null;
  recommendedPrice: number | null;
  priceGapPercent: number | null;
  revenueSharePercent: number;
  cumulativeRevenuePercent: number;
  abcClass: AbcClass;
  quadrant: MenuQuadrant;
  verdict: PriceVerdict;
  verdictReason: string;
}

export interface MenuEngineeringOverview {
  scope: MenuAnalysisScope;
  fairsCount: number;
  totalRevenue: number;
  totalInvested: number;
  totalSoldCost: number;
  totalGrossProfit: number;
  totalNetProfit: number;
  totalWasteCost: number;
  totalExtraExpenses: number;
  avgMarkupPercent: number | null;
  grossMarginPercent: number | null;
  netMarginPercent: number | null;
  overallWastePercent: number;
  popularityThresholdOrders: number;
  avgContributionMargin: number;
  topSellerItem: MenuItemPerformance | null;
  topProfitItem: MenuItemPerformance | null;
  topRevenueItem: MenuItemPerformance | null;
  needsPriceRaiseCount: number;
  starsCount: number;
  workhorsesCount: number;
  puzzlesCount: number;
  dogsCount: number;
}

export interface MenuEngineeringResult {
  overview: MenuEngineeringOverview;
  items: MenuItemPerformance[];
}

export interface MenuEngineeringInputState {
  settings: PublicSettings;
  fruits: FruitItem[];
  fairs: FairCycle[];
  batches: PurchaseBatch[];
  orders: Order[];
  wastes: WasteRecord[];
  expenses: ExtraExpense[];
  prepConversions?: PrepConversion[];
}

export function computeMenuEngineering(
  state: MenuEngineeringInputState,
  activeFair: FairCycle,
  scope: MenuAnalysisScope
): MenuEngineeringResult {
  const targetFairs =
    scope === "active_fair"
      ? [activeFair]
      : state.fairs.length > 0
      ? state.fairs
      : [activeFair];

  const aggMap = new Map<
    string,
    {
      fruit: FruitItem;
      soldQty: number;
      boughtQty: number;
      wasteQty: number;
      wasteCost: number;
      totalBatchSpend: number;
      soldCostTotal: number;
      revenue: number;
      soldProfit: number;
      fruitProfit: number;
      ordersCount: number;
      fairsWithActivity: number;
      latestCost: number | null;
      latestCostWeight: number;
    }
  >();

  for (const fruit of state.fruits) {
    aggMap.set(fruit.id, {
      fruit,
      soldQty: 0,
      boughtQty: 0,
      wasteQty: 0,
      wasteCost: 0,
      totalBatchSpend: 0,
      soldCostTotal: 0,
      revenue: 0,
      soldProfit: 0,
      fruitProfit: 0,
      ordersCount: 0,
      fairsWithActivity: 0,
      latestCost: null,
      latestCostWeight: 0,
    });
  }

  let totalRevenue = 0;
  let totalInvested = 0;
  let totalSoldCost = 0;
  let totalWasteCost = 0;
  let totalExtraExpenses = 0;
  let totalBatchSpendAll = 0;
  let totalNetProfit = 0;

  for (const fair of targetFairs) {
    const fairBatches = state.batches.filter((b) => b.fairId === fair.id);
    const fairOrders = state.orders.filter((o) => o.fairId === fair.id);
    const fairWastes = state.wastes.filter((w) => w.fairId === fair.id);
    const fairExpenses = state.expenses.filter((e) => e.fairId === fair.id);
    const fairPreps = (state.prepConversions || []).filter(
      (p) => p.fairId === fair.id
    );

    const analytics = computeFairAnalytics(
      state,
      fair,
      fairBatches,
      fairOrders,
      fairWastes,
      fairExpenses,
      fairPreps
    );

    totalRevenue += analytics.financial.grossOrdersRevenue;
    totalInvested += analytics.financial.totalInvested;
    totalWasteCost += analytics.financial.totalWasteCost;
    totalExtraExpenses += analytics.financial.totalExtraExpenses;
    totalBatchSpendAll += analytics.financial.totalFruitPurchaseCost;
    totalNetProfit += analytics.financial.netProfit;

    for (const s of analytics.fruitSummaries) {
      const agg = aggMap.get(s.fruit.id);
      if (!agg) continue;

      agg.soldQty += s.totalCommittedQty;
      agg.boughtQty += s.boughtQtyInSaleUnit;
      agg.wasteQty += s.wasteQty;
      agg.wasteCost += s.wasteCost;
      agg.totalBatchSpend += s.totalBatchSpend;
      agg.soldCostTotal += s.soldCostTotal;
      agg.revenue += s.totalChargedRevenue;
      agg.soldProfit += s.soldProfit;
      agg.fruitProfit += s.fruitProfit;
      agg.ordersCount += s.ordersCount;

      if (s.totalCommittedQty > 0 || s.boughtQtyInSaleUnit > 0) {
        agg.fairsWithActivity += 1;
      }

      if (s.avgCostInSaleUnit !== null && s.avgCostInSaleUnit > 0) {
        if (fair.id === activeFair.id || agg.latestCost === null) {
          agg.latestCost = s.avgCostInSaleUnit;
        }
      }

      totalSoldCost += s.soldCostTotal;
    }
  }

  // First pass: build raw performance objects
  const rawItems: MenuItemPerformance[] = [];
  for (const agg of Array.from(aggMap.values())) {
    const { fruit } = agg;
    const activeSalePrice = fruit.salePrice;
    const targetMarginPercent =
      fruit.targetMarginPercent ?? state.settings.defaultMarginPercent ?? 45;

    let avgCostInSaleUnit: number | null = null;
    if (scope === "active_fair") {
      avgCostInSaleUnit = agg.latestCost;
    } else if (agg.soldQty > 0 && agg.soldCostTotal > 0) {
      avgCostInSaleUnit = roundCurrency(agg.soldCostTotal / agg.soldQty);
    } else if (agg.boughtQty > 0 && agg.totalBatchSpend > 0) {
      avgCostInSaleUnit = roundCurrency(agg.totalBatchSpend / agg.boughtQty);
    } else {
      avgCostInSaleUnit = agg.latestCost;
    }

    const wastePercent =
      agg.boughtQty > 0
        ? Math.min(100, Math.max(0, (agg.wasteQty / agg.boughtQty) * 100))
        : 0;

    const wasteAdjustedCost =
      avgCostInSaleUnit !== null && avgCostInSaleUnit > 0
        ? wastePercent > 0 && wastePercent < 95
          ? roundCurrency(avgCostInSaleUnit / (1 - wastePercent / 100))
          : avgCostInSaleUnit
        : null;

    const unitContributionMargin =
      activeSalePrice !== null && avgCostInSaleUnit !== null
        ? roundCurrency(activeSalePrice - avgCostInSaleUnit)
        : null;

    const realizedMarkupPercent =
      avgCostInSaleUnit !== null &&
      avgCostInSaleUnit > 0 &&
      activeSalePrice !== null
        ? ((activeSalePrice - avgCostInSaleUnit) / avgCostInSaleUnit) * 100
        : null;

    const realizedMarginPercent =
      activeSalePrice !== null &&
      activeSalePrice > 0 &&
      avgCostInSaleUnit !== null
        ? ((activeSalePrice - avgCostInSaleUnit) / activeSalePrice) * 100
        : null;

    const roiPercent =
      agg.totalBatchSpend > 0
        ? (agg.fruitProfit / agg.totalBatchSpend) * 100
        : agg.soldCostTotal > 0
        ? (agg.soldProfit / agg.soldCostTotal) * 100
        : null;

    const recommendedPrice =
      wasteAdjustedCost !== null && wasteAdjustedCost > 0
        ? roundCurrency(wasteAdjustedCost * (1 + targetMarginPercent / 100))
        : null;

    const priceGapPercent =
      recommendedPrice !== null &&
      activeSalePrice !== null &&
      activeSalePrice > 0
        ? ((recommendedPrice - activeSalePrice) / activeSalePrice) * 100
        : null;

    rawItems.push({
      fruit,
      soldQty: roundCurrency(agg.soldQty),
      boughtQty: roundCurrency(agg.boughtQty),
      wasteQty: roundCurrency(agg.wasteQty),
      wasteCost: roundCurrency(agg.wasteCost),
      wastePercent: Number(wastePercent.toFixed(1)),
      totalBatchSpend: roundCurrency(agg.totalBatchSpend),
      soldCostTotal: roundCurrency(agg.soldCostTotal),
      revenue: roundCurrency(agg.revenue),
      soldProfit: roundCurrency(agg.soldProfit),
      fruitProfit: roundCurrency(agg.fruitProfit),
      ordersCount: agg.ordersCount,
      fairsWithActivity: agg.fairsWithActivity,
      avgCostInSaleUnit,
      wasteAdjustedCost,
      activeSalePrice,
      targetMarginPercent,
      unitContributionMargin,
      realizedMarkupPercent:
        realizedMarkupPercent !== null
          ? Number(realizedMarkupPercent.toFixed(1))
          : null,
      realizedMarginPercent:
        realizedMarginPercent !== null
          ? Number(realizedMarginPercent.toFixed(1))
          : null,
      roiPercent: roiPercent !== null ? Number(roiPercent.toFixed(1)) : null,
      recommendedPrice,
      priceGapPercent:
        priceGapPercent !== null ? Number(priceGapPercent.toFixed(1)) : null,
      revenueSharePercent: 0,
      cumulativeRevenuePercent: 0,
      abcClass: "-",
      quadrant: "inactive",
      verdict: "no_sales",
      verdictReason: "",
    });
  }

  // Curva ABC (Pareto by revenue descending)
  const sortedByRevenue = [...rawItems].sort((a, b) => b.revenue - a.revenue);
  let runningRevenue = 0;
  for (const item of sortedByRevenue) {
    if (totalRevenue > 0 && item.revenue > 0) {
      item.revenueSharePercent = Number(
        ((item.revenue / totalRevenue) * 100).toFixed(1)
      );
      runningRevenue += item.revenue;
      const cumPct = (runningRevenue / totalRevenue) * 100;
      item.cumulativeRevenuePercent = Number(cumPct.toFixed(1));
      if (cumPct <= 80.5) {
        item.abcClass = "A";
      } else if (cumPct <= 95.5) {
        item.abcClass = "B";
      } else {
        item.abcClass = "C";
      }
    } else {
      item.abcClass = "-";
    }
  }

  // Kasavana & Smith Matrix thresholds (among items with sales)
  const soldItems = rawItems.filter((i) => i.ordersCount > 0 || i.soldQty > 0);
  const totalOrdersSum = soldItems.reduce((acc, i) => acc + i.ordersCount, 0);
  const avgOrders =
    soldItems.length > 0 ? totalOrdersSum / soldItems.length : 0;
  const popularityThresholdOrders = Number((avgOrders * 0.7).toFixed(1));

  const itemsWithMargin = soldItems.filter(
    (i) => i.unitContributionMargin !== null
  );
  const avgContributionMargin =
    itemsWithMargin.length > 0
      ? roundCurrency(
          itemsWithMargin.reduce(
            (acc, i) => acc + (i.unitContributionMargin || 0),
            0
          ) / itemsWithMargin.length
        )
      : 0;

  let starsCount = 0;
  let workhorsesCount = 0;
  let puzzlesCount = 0;
  let dogsCount = 0;
  let needsPriceRaiseCount = 0;

  for (const item of rawItems) {
    const hasSales = item.ordersCount > 0 || item.soldQty > 0;
    if (hasSales) {
      const highVolume = item.ordersCount >= popularityThresholdOrders;
      const marginVal = item.unitContributionMargin ?? 0;
      const highMargin =
        marginVal > 0 && marginVal >= Math.max(0.01, avgContributionMargin);

      if (highVolume && highMargin) {
        item.quadrant = "star";
        starsCount += 1;
      } else if (highVolume && !highMargin) {
        item.quadrant = "workhorse";
        workhorsesCount += 1;
      } else if (!highVolume && highMargin) {
        item.quadrant = "puzzle";
        puzzlesCount += 1;
      } else {
        item.quadrant = "dog";
        dogsCount += 1;
      }
    } else {
      item.quadrant = "inactive";
    }

    // Verdict & recommendation
    if (item.activeSalePrice === null) {
      item.verdict = "missing_price";
      item.verdictReason = "Sem preço de venda definido no catálogo.";
    } else if (
      item.avgCostInSaleUnit === null &&
      (hasSales || item.boughtQty > 0)
    ) {
      item.verdict = "missing_cost";
      item.verdictReason =
        "Falta lançar compra no Ceasa para calcular custo real e markup.";
    } else if (
      item.realizedMarginPercent !== null &&
      (item.realizedMarginPercent < 12 ||
        (item.recommendedPrice !== null &&
          item.activeSalePrice < item.recommendedPrice * 0.92))
    ) {
      item.verdict = "raise_price";
      needsPriceRaiseCount += 1;
      if (item.realizedMarginPercent <= 0) {
        item.verdictReason = `Prejuízo por unidade (${item.realizedMarginPercent.toFixed(
          0
        )}% de margem). Reajuste urgente!`;
      } else if (item.wastePercent >= 15) {
        item.verdictReason = `Quebra alta (${item.wastePercent}%) corroendo a margem. Suba o preço para cobrir perdas.`;
      } else {
        item.verdictReason = `Markup (${item.realizedMarkupPercent?.toFixed(
          0
        )}%) abaixo da meta de ${item.targetMarginPercent}%. Vale reajustar.`;
      }
    } else if (!hasSales && item.boughtQty > 0) {
      item.verdict = "review_cost_or_cut";
      item.verdictReason =
        "Comprou estoque, mas ainda não teve saída em pedidos.";
    } else if (!hasSales) {
      item.verdict = "no_sales";
      item.verdictReason = "Sem pedidos registrados neste período.";
    } else if (item.quadrant === "dog" || item.wastePercent >= 25) {
      item.verdict = "review_cost_or_cut";
      item.verdictReason =
        item.wastePercent >= 25
          ? `Perda de ${item.wastePercent}% no estoque. Compre menor quantidade ou substitua.`
          : "Baixa saída e lucro unitário baixo. Avalie manter ou trocar fornecedor.";
    } else if (item.quadrant === "puzzle") {
      item.verdict = "promote_more";
      item.verdictReason =
        "Ótima margem por venda, mas pouca saída. Destaque no WhatsApp/Instagram!";
    } else if (item.quadrant === "workhorse") {
      item.verdict = "healthy";
      item.verdictReason =
        "Campeão de saída! Gira muito rápido e atrai clientes (cuidado ao subir muito).";
    } else {
      item.verdict = "healthy";
      item.verdictReason =
        "Item Estrela: alta saída e excelente retorno financeiro!";
    }
  }

  // Sort default: revenue desc, then boughtQty desc, then name
  const items = [...rawItems].sort((a, b) => {
    if (b.revenue !== a.revenue) return b.revenue - a.revenue;
    if (b.ordersCount !== a.ordersCount) return b.ordersCount - a.ordersCount;
    if (b.totalBatchSpend !== a.totalBatchSpend)
      return b.totalBatchSpend - a.totalBatchSpend;
    return a.fruit.name.localeCompare(b.fruit.name, "pt-BR");
  });

  const topSellerItem =
    soldItems.length > 0
      ? [...soldItems].sort((a, b) =>
          b.ordersCount !== a.ordersCount
            ? b.ordersCount - a.ordersCount
            : b.soldQty - a.soldQty
        )[0]
      : null;

  const topProfitItem =
    soldItems.length > 0
      ? [...soldItems].sort((a, b) => b.soldProfit - a.soldProfit)[0]
      : null;

  const topRevenueItem =
    soldItems.length > 0
      ? [...soldItems].sort((a, b) => b.revenue - a.revenue)[0]
      : null;

  const totalGrossProfit = roundCurrency(totalRevenue - totalSoldCost);
  const avgMarkupPercent =
    totalSoldCost > 0
      ? Number((((totalRevenue - totalSoldCost) / totalSoldCost) * 100).toFixed(1))
      : null;
  const grossMarginPercent =
    totalRevenue > 0
      ? Number((((totalRevenue - totalSoldCost) / totalRevenue) * 100).toFixed(1))
      : null;
  const netMarginPercent =
    totalRevenue > 0
      ? Number(((totalNetProfit / totalRevenue) * 100).toFixed(1))
      : null;
  const overallWastePercent =
    totalBatchSpendAll > 0
      ? Number(((totalWasteCost / totalBatchSpendAll) * 100).toFixed(1))
      : 0;

  return {
    overview: {
      scope,
      fairsCount: targetFairs.length,
      totalRevenue: roundCurrency(totalRevenue),
      totalInvested: roundCurrency(totalInvested),
      totalSoldCost: roundCurrency(totalSoldCost),
      totalGrossProfit,
      totalNetProfit: roundCurrency(totalNetProfit),
      totalWasteCost: roundCurrency(totalWasteCost),
      totalExtraExpenses: roundCurrency(totalExtraExpenses),
      avgMarkupPercent,
      grossMarginPercent,
      netMarginPercent,
      overallWastePercent,
      popularityThresholdOrders,
      avgContributionMargin,
      topSellerItem,
      topProfitItem,
      topRevenueItem,
      needsPriceRaiseCount,
      starsCount,
      workhorsesCount,
      puzzlesCount,
      dogsCount,
    },
    items,
  };
}
