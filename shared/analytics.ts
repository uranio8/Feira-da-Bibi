import {
  computeOrderTotals,
  FairCycle,
  FruitItem,
  getEffectiveItemQty,
  Order,
  PublicSettings,
  PurchaseBatch,
  roundCurrency,
  WasteRecord,
  ExtraExpense,
} from "./schema.js";

export function roundQty(val: number): number {
  return Math.round((val + Number.EPSILON) * 1000) / 1000;
}

export interface FruitFairSummary {
  fruit: FruitItem;
  orderedPreorderQty: number;
  orderedReadyStockQty: number;
  totalCommittedQty: number;
  plannedExtraQty: number;
  targetBuyQty: number;
  boughtQtyInSaleUnit: number;
  missingToBuyQty: number;
  wasteQty: number;
  wasteCost: number;
  availableReadyStockQty: number;
  batchCount: number;
  totalBatchSpend: number;
  totalChargedRevenue: number;
  fruitProfit: number;
  missingCostWarning: boolean;
  missingSalePriceWarning: boolean;
  totalWeightKg: number;
  totalUnits: number;
  avgCostInSaleUnit: number | null;
  avgCostPerKg: number | null;
  avgCostPerUnit: number | null;
  targetMarginPercent: number;
  suggestedSalePrice: number | null;
  activeSalePrice: number | null;
  unitProfit: number | null;
  realMarginOnSalePercent: number | null;
  ordersCount: number;
}

export interface FairFinancialSummary {
  fair: FairCycle;
  ordersCount: number;
  activeOrdersCount: number;
  pendingOnlineOrdersCount: number;
  separatedOrdersCount: number;
  deliveredOrdersCount: number;
  paidOrdersCount: number;
  unpaidOrdersCount: number;
  fruitsRevenue: number;
  deliveryRevenue: number;
  discountsTotal: number;
  grossOrdersRevenue: number;
  paidRevenue: number;
  unpaidRevenue: number;
  totalFruitPurchaseCost: number;
  totalExtraExpenses: number;
  totalInvested: number;
  totalWasteCost: number;
  remainingStockCostValue: number;
  remainingStockSaleValue: number;
  netProfit: number; // Quanto Cobrei - Quanto Gastei (Lucro total da feira)
  cashInPocketNow: number; // Quanto Já Recebi - Quanto Gastei (Caixa real no bolso agora)
  netMarginPercent: number;
  roiOnSpendPercent: number;
  hasOrdersWithPendingPrice: boolean;
  fruitsSoldWithoutCostCount: number;
}

export function computeFairAnalytics(
  state: { settings: PublicSettings; fruits: FruitItem[] },
  fair: FairCycle,
  batches: PurchaseBatch[],
  orders: Order[],
  wastes: WasteRecord[],
  expenses: ExtraExpense[]
): {
  fruitSummaries: FruitFairSummary[];
  financial: FairFinancialSummary;
} {
  const fairBatches = batches.filter((b) => b.fairId === fair.id);
  const fairOrders = orders.filter((o) => o.fairId === fair.id);
  const activeOrders = fairOrders.filter((o) => o.status !== "cancelled");
  const fairWastes = wastes.filter((w) => w.fairId === fair.id);
  const fairExpenses = expenses.filter((e) => e.fairId === fair.id);

  const fruitSummaries: FruitFairSummary[] = state.fruits
    .filter(
      (f) =>
        f.active ||
        fairBatches.some((b) => b.fruitId === f.id) ||
        activeOrders.some((o) => o.items.some((i) => i.fruitId === f.id))
    )
    .map((fruit) => {
      let orderedPreorderQty = 0;
      let orderedReadyStockQty = 0;
      let totalChargedRevenue = 0;
      let ordersCount = 0;
      let missingSalePriceWarning = false;

      for (const order of activeOrders) {
        let inThisOrder = false;
        for (const item of order.items) {
          if (item.fruitId === fruit.id) {
            inThisOrder = true;
            const qty = getEffectiveItemQty(item);
            if (order.orderType === "ready_stock") {
              orderedReadyStockQty += qty;
            } else {
              orderedPreorderQty += qty;
            }
            if (item.unitPrice !== null && item.unitPrice !== undefined) {
              totalChargedRevenue += qty * item.unitPrice;
            } else {
              missingSalePriceWarning = true;
            }
          }
        }
        if (inThisOrder) ordersCount++;
      }

      const fBatches = fairBatches.filter((b) => b.fruitId === fruit.id);
      let boughtQtyInSaleUnit = 0;
      let totalBatchSpend = 0;
      let totalWeightKg = 0;
      let totalUnits = 0;

      for (const b of fBatches) {
        totalBatchSpend += b.totalPrice;
        if (b.weightKg) totalWeightKg += b.weightKg;
        if (b.quantityUnits) totalUnits += b.quantityUnits;

        if (fruit.saleUnit === "kg") {
          boughtQtyInSaleUnit += b.weightKg || 0;
        } else {
          boughtQtyInSaleUnit += b.quantityUnits || 0;
        }
      }

      const fWastes = fairWastes.filter((w) => w.fruitId === fruit.id);
      const wasteQty = roundQty(fWastes.reduce((acc, w) => acc + w.quantity, 0));
      const wasteCost = roundCurrency(
        fWastes.reduce((acc, w) => acc + w.estimatedCostLost, 0)
      );

      const plannedExtraQty = roundQty(fair.plannedExtras?.[fruit.id] || 0);
      const totalCommittedQty = roundQty(orderedPreorderQty + orderedReadyStockQty);
      const targetBuyQty = roundQty(orderedPreorderQty + plannedExtraQty);
      boughtQtyInSaleUnit = roundQty(boughtQtyInSaleUnit);

      const missingToBuyQty = Math.max(
        0,
        roundQty(targetBuyQty - boughtQtyInSaleUnit)
      );
      const availableReadyStockQty = Math.max(
        0,
        roundQty(boughtQtyInSaleUnit - totalCommittedQty - wasteQty)
      );

      const avgCostInSaleUnit =
        boughtQtyInSaleUnit > 0
          ? roundCurrency(totalBatchSpend / boughtQtyInSaleUnit)
          : null;
      const avgCostPerKg =
        totalWeightKg > 0 ? roundCurrency(totalBatchSpend / totalWeightKg) : null;
      const avgCostPerUnit =
        totalUnits > 0 ? roundCurrency(totalBatchSpend / totalUnits) : null;

      const targetMarginPercent =
        fruit.targetMarginPercent !== null && fruit.targetMarginPercent !== undefined
          ? fruit.targetMarginPercent
          : state.settings.defaultMarginPercent;

      const suggestedSalePrice =
        avgCostInSaleUnit !== null
          ? roundCurrency(avgCostInSaleUnit * (1 + targetMarginPercent / 100))
          : null;

      const activeSalePrice = fruit.salePrice;
      const unitProfit =
        activeSalePrice !== null && avgCostInSaleUnit !== null
          ? roundCurrency(activeSalePrice - avgCostInSaleUnit)
          : null;
      const realMarginOnSalePercent =
        activeSalePrice !== null && activeSalePrice > 0 && unitProfit !== null
          ? Math.round((unitProfit / activeSalePrice) * 1000) / 10
          : null;

      totalChargedRevenue = roundCurrency(totalChargedRevenue);
      totalBatchSpend = roundCurrency(totalBatchSpend);
      const fruitProfit = roundCurrency(totalChargedRevenue - totalBatchSpend);
      const missingCostWarning = totalCommittedQty > 0 && fBatches.length === 0;

      return {
        fruit,
        orderedPreorderQty: roundQty(orderedPreorderQty),
        orderedReadyStockQty: roundQty(orderedReadyStockQty),
        totalCommittedQty,
        plannedExtraQty,
        targetBuyQty,
        boughtQtyInSaleUnit,
        missingToBuyQty,
        wasteQty,
        wasteCost,
        availableReadyStockQty,
        batchCount: fBatches.length,
        totalBatchSpend,
        totalChargedRevenue,
        fruitProfit,
        missingCostWarning,
        missingSalePriceWarning,
        totalWeightKg: roundQty(totalWeightKg),
        totalUnits: roundQty(totalUnits),
        avgCostInSaleUnit,
        avgCostPerKg,
        avgCostPerUnit,
        targetMarginPercent,
        suggestedSalePrice,
        activeSalePrice,
        unitProfit,
        realMarginOnSalePercent,
        ordersCount,
      };
    });

  let fruitsRevenue = 0;
  let deliveryRevenue = 0;
  let discountsTotal = 0;
  let grossOrdersRevenue = 0;
  let paidRevenue = 0;
  let unpaidRevenue = 0;
  let hasOrdersWithPendingPrice = false;

  for (const order of activeOrders) {
    const totals = computeOrderTotals(order);
    fruitsRevenue += totals.itemsSubtotal;
    deliveryRevenue += totals.deliveryFee;
    discountsTotal += totals.discount;
    grossOrdersRevenue += totals.total;
    if (totals.hasPendingPrices) hasOrdersWithPendingPrice = true;

    if (order.paymentStatus === "paid") {
      paidRevenue += totals.total;
    } else {
      unpaidRevenue += totals.total;
    }
  }

  const totalFruitPurchaseCost = roundCurrency(
    fairBatches.reduce((acc, b) => acc + b.totalPrice, 0)
  );
  const totalExtraExpenses = roundCurrency(
    fairExpenses.reduce((acc, e) => acc + e.amount, 0)
  );
  const totalInvested = roundCurrency(totalFruitPurchaseCost + totalExtraExpenses);
  const totalWasteCost = roundCurrency(
    fairWastes.reduce((acc, w) => acc + w.estimatedCostLost, 0)
  );

  let remainingStockCostValue = 0;
  let remainingStockSaleValue = 0;
  for (const s of fruitSummaries) {
    if (s.availableReadyStockQty > 0) {
      if (s.avgCostInSaleUnit !== null) {
        remainingStockCostValue += s.availableReadyStockQty * s.avgCostInSaleUnit;
      }
      const price = s.activeSalePrice ?? s.suggestedSalePrice ?? 0;
      remainingStockSaleValue += s.availableReadyStockQty * price;
    }
  }

  grossOrdersRevenue = roundCurrency(grossOrdersRevenue);
  paidRevenue = roundCurrency(paidRevenue);
  unpaidRevenue = roundCurrency(unpaidRevenue);

  const netProfit = roundCurrency(grossOrdersRevenue - totalInvested);
  const cashInPocketNow = roundCurrency(paidRevenue - totalInvested);
  const netMarginPercent =
    grossOrdersRevenue > 0
      ? Math.round((netProfit / grossOrdersRevenue) * 1000) / 10
      : 0;
  const roiOnSpendPercent =
    totalInvested > 0 ? Math.round((netProfit / totalInvested) * 1000) / 10 : 0;

  const fruitsSoldWithoutCostCount = fruitSummaries.filter(
    (s) => s.missingCostWarning
  ).length;

  return {
    fruitSummaries,
    financial: {
      fair,
      ordersCount: fairOrders.length,
      activeOrdersCount: activeOrders.length,
      pendingOnlineOrdersCount: activeOrders.filter(
        (o) => o.source === "online_catalog" && o.status === "pending"
      ).length,
      separatedOrdersCount: activeOrders.filter(
        (o) => o.status === "separated" || o.status === "delivered"
      ).length,
      deliveredOrdersCount: activeOrders.filter((o) => o.status === "delivered")
        .length,
      paidOrdersCount: activeOrders.filter((o) => o.paymentStatus === "paid")
        .length,
      unpaidOrdersCount: activeOrders.filter((o) => o.paymentStatus === "unpaid")
        .length,
      fruitsRevenue: roundCurrency(fruitsRevenue),
      deliveryRevenue: roundCurrency(deliveryRevenue),
      discountsTotal: roundCurrency(discountsTotal),
      grossOrdersRevenue,
      paidRevenue,
      unpaidRevenue,
      totalFruitPurchaseCost,
      totalExtraExpenses,
      totalInvested,
      totalWasteCost,
      remainingStockCostValue: roundCurrency(remainingStockCostValue),
      remainingStockSaleValue: roundCurrency(remainingStockSaleValue),
      netProfit,
      cashInPocketNow,
      netMarginPercent,
      roiOnSpendPercent,
      hasOrdersWithPendingPrice,
      fruitsSoldWithoutCostCount,
    },
  };
}
