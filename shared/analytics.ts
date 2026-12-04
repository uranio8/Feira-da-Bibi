import {
  computeOrderTotals,
  FairCycle,
  FruitItem,
  getEffectiveItemQty,
  isPendingScaleWeight,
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
  orderedKg: number; // Yellow column in Wesley's Excel: Quantidades/kg
  orderedUnits: number; // Blue column in Wesley's Excel: Quantidades/unidade
  shoppingCheckedOk: boolean; // "ok" column in Wesley's Excel!
  orderedPreorderQty: number;
  orderedReadyStockQty: number;
  totalCommittedQty: number; // Total weighed/effective qty in saleUnit
  plannedExtraQty: number;
  targetBuyQty: number;
  boughtQtyInSaleUnit: number;
  missingToBuyQty: number;
  wasteQty: number;
  wasteCost: number;
  availableReadyStockQty: number;
  batchCount: number;
  totalBatchSpend: number; // Total spent at CEASA on this fruit
  soldCostTotal: number; // Proportional cost of sold items (KG * CUSTO/KG, like aba Pessoal!)
  totalChargedRevenue: number; // Total sold value (KG * VENDA/KG, like aba Pessoal!)
  soldProfit: number; // Exact profit on sold items (Valor Total - Custo Total, like aba Pessoal!)
  fruitProfit: number; // Spread balance (Já Vendido - Gasto Total na Ceasa)
  missingCostWarning: boolean;
  missingSalePriceWarning: boolean;
  pendingScaleCount: number;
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
  soldItemsCostTotal: number; // Soma do CUSTO TOTAL das sacolas (aba Pessoal)
  pessoalBagsProfit: number; // Soma do LUCRO das sacolas (Valor Frutas - Custo Frutas, igual aba Pessoal!)
  totalFruitPurchaseCost: number; // Total gasto nos lotes da Ceasa
  totalExtraExpenses: number;
  totalInvested: number;
  totalWasteCost: number;
  remainingStockCostValue: number;
  remainingStockSaleValue: number;
  netProfit: number; // Saldo da Remessa inteira (Total Cobrado - Total Gasto na Ceasa)
  cashInPocketNow: number;
  netMarginPercent: number;
  pessoalMarginPercent: number;
  roiOnSpendPercent: number;
  hasOrdersWithPendingPrice: boolean;
  hasOrdersWithPendingWeight: boolean;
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
  avgCostByFruitId: Record<string, number | null>;
} {
  const fairBatches = batches.filter((b) => b.fairId === fair.id);
  const fairOrders = orders.filter((o) => o.fairId === fair.id);
  const activeOrders = fairOrders.filter((o) => o.status !== "cancelled");
  const fairWastes = wastes.filter((w) => w.fairId === fair.id);
  const fairExpenses = expenses.filter((e) => e.fairId === fair.id);

  // First pass: batch averages per fruit
  const avgCostByFruitId: Record<string, number | null> = {};
  for (const fruit of state.fruits) {
    const fBatches = fairBatches.filter((b) => b.fruitId === fruit.id);
    let boughtQty = 0;
    let spend = 0;
    for (const b of fBatches) {
      spend += b.totalPrice;
      if (fruit.saleUnit === "kg") {
        boughtQty += b.weightKg || 0;
      } else {
        boughtQty += b.quantityUnits || 0;
      }
    }
    avgCostByFruitId[fruit.id] = boughtQty > 0 ? roundCurrency(spend / boughtQty) : null;
  }

  const fruitSummaries: FruitFairSummary[] = state.fruits
    .filter(
      (f) =>
        f.active ||
        fairBatches.some((b) => b.fruitId === f.id) ||
        activeOrders.some((o) => o.items.some((i) => i.fruitId === f.id))
    )
    .map((fruit) => {
      let orderedKg = 0;
      let orderedUnits = 0;
      let orderedPreorderQty = 0;
      let orderedReadyStockQty = 0;
      let totalChargedRevenue = 0;
      let soldCostTotal = 0;
      let ordersCount = 0;
      let missingSalePriceWarning = false;
      let pendingScaleCount = 0;

      const defaultAvgCost = avgCostByFruitId[fruit.id] ?? null;

      for (const order of activeOrders) {
        let inThisOrder = false;
        for (const item of order.items) {
          if (item.fruitId === fruit.id) {
            inThisOrder = true;
            const reqUnit = item.orderUnit || item.unit;
            if (reqUnit === "kg") {
              orderedKg += item.orderedQty;
            } else {
              orderedUnits += item.orderedQty;
            }

            if (isPendingScaleWeight(item)) {
              pendingScaleCount++;
            }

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

            const itemUnitCost =
              item.customUnitCost !== null && item.customUnitCost !== undefined
                ? item.customUnitCost
                : defaultAvgCost;
            if (itemUnitCost !== null) {
              soldCostTotal += qty * itemUnitCost;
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
      const baseOrderedInSaleUnit =
        fruit.saleUnit === "kg" ? orderedKg : orderedUnits;
      const targetBuyQty = roundQty(baseOrderedInSaleUnit + plannedExtraQty);
      boughtQtyInSaleUnit = roundQty(boughtQtyInSaleUnit);

      const missingToBuyQty = Math.max(
        0,
        roundQty(targetBuyQty - boughtQtyInSaleUnit)
      );
      const availableReadyStockQty = Math.max(
        0,
        roundQty(boughtQtyInSaleUnit - totalCommittedQty - wasteQty)
      );

      const avgCostInSaleUnit = defaultAvgCost;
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
      soldCostTotal = roundCurrency(soldCostTotal);
      const soldProfit = roundCurrency(totalChargedRevenue - soldCostTotal);
      const fruitProfit = roundCurrency(totalChargedRevenue - totalBatchSpend);
      const missingCostWarning =
        totalCommittedQty > 0 && fBatches.length === 0 && soldCostTotal === 0;

      return {
        fruit,
        orderedKg: roundQty(orderedKg),
        orderedUnits: roundQty(orderedUnits),
        shoppingCheckedOk: Boolean(fair.shoppingChecked?.[fruit.id]),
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
        soldCostTotal,
        totalChargedRevenue,
        soldProfit,
        fruitProfit,
        missingCostWarning,
        missingSalePriceWarning,
        pendingScaleCount,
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
  let soldItemsCostTotal = 0;
  let deliveryRevenue = 0;
  let discountsTotal = 0;
  let grossOrdersRevenue = 0;
  let paidRevenue = 0;
  let unpaidRevenue = 0;
  let hasOrdersWithPendingPrice = false;
  let hasOrdersWithPendingWeight = false;

  for (const order of activeOrders) {
    const totals = computeOrderTotals(order, avgCostByFruitId);
    fruitsRevenue += totals.itemsSubtotal;
    soldItemsCostTotal += totals.itemsCostTotal;
    deliveryRevenue += totals.deliveryFee;
    discountsTotal += totals.discount;
    grossOrdersRevenue += totals.total;
    if (totals.hasPendingPrices) hasPendingPriceHelper();
    if (totals.hasPendingWeights) hasOrdersWithPendingWeight = true;

    if (order.paymentStatus === "paid") {
      paidRevenue += totals.total;
    } else {
      unpaidRevenue += totals.total;
    }

    function hasPendingPriceHelper() {
      hasOrdersWithPendingPrice = true;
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

  fruitsRevenue = roundCurrency(fruitsRevenue);
  soldItemsCostTotal = roundCurrency(soldItemsCostTotal);
  grossOrdersRevenue = roundCurrency(grossOrdersRevenue);
  paidRevenue = roundCurrency(paidRevenue);
  unpaidRevenue = roundCurrency(unpaidRevenue);

  const pessoalBagsProfit = roundCurrency(
    fruitsRevenue - discountsTotal - soldItemsCostTotal
  );
  const netProfit = roundCurrency(grossOrdersRevenue - totalInvested);
  const cashInPocketNow = roundCurrency(paidRevenue - totalInvested);

  const netMarginPercent =
    grossOrdersRevenue > 0
      ? Math.round((netProfit / grossOrdersRevenue) * 1000) / 10
      : 0;
  const pessoalMarginPercent =
    fruitsRevenue > 0
      ? Math.round((pessoalBagsProfit / fruitsRevenue) * 1000) / 10
      : 0;
  const roiOnSpendPercent =
    totalInvested > 0 ? Math.round((netProfit / totalInvested) * 1000) / 10 : 0;

  const fruitsSoldWithoutCostCount = fruitSummaries.filter(
    (s) => s.missingCostWarning
  ).length;

  return {
    fruitSummaries,
    avgCostByFruitId,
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
      fruitsRevenue,
      deliveryRevenue: roundCurrency(deliveryRevenue),
      discountsTotal: roundCurrency(discountsTotal),
      grossOrdersRevenue,
      paidRevenue,
      unpaidRevenue,
      soldItemsCostTotal,
      pessoalBagsProfit,
      totalFruitPurchaseCost,
      totalExtraExpenses,
      totalInvested,
      totalWasteCost,
      remainingStockCostValue: roundCurrency(remainingStockCostValue),
      remainingStockSaleValue: roundCurrency(remainingStockSaleValue),
      netProfit,
      cashInPocketNow,
      netMarginPercent,
      pessoalMarginPercent,
      roiOnSpendPercent,
      hasOrdersWithPendingPrice,
      hasOrdersWithPendingWeight,
      fruitsSoldWithoutCostCount,
    },
  };
}
