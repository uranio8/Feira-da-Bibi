import {
  compareFruitsAlphabetically,
  computeOrderTotals,
  FairCycle,
  FruitItem,
  getEffectiveItemQty,
  isPendingScaleWeight,
  Order,
  PrepConversion,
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
  orderedKg: number;
  orderedUnits: number;
  neededForCutOrdersQty: number; // Extra kg/un of this whole fruit needed to fulfill "cortada" preorders!
  shoppingCheckedOk: boolean;
  orderedPreorderQty: number;
  orderedReadyStockQty: number;
  totalCommittedQty: number;
  plannedExtraQty: number;
  targetBuyQty: number;
  rawBoughtQtyInSaleUnit: number; // Original bought before pulling for cuts
  rawBatchSpend: number; // Original spend before transferring to cuts
  pulledForPrepQty: number; // How many kg/un were pulled from this whole fruit to make cut packs
  pulledForPrepCost: number; // Proportional R$ transferred to cut packs
  producedFromPrepQty: number; // How many cut packs were produced from whole fruit
  producedFromPrepCost: number; // Proportional R$ received from whole fruit
  boughtQtyInSaleUnit: number; // Net available stock base (bought + producedFromPrep - pulledForPrep)
  missingToBuyQty: number;
  wasteQty: number;
  wasteCost: number;
  availableReadyStockQty: number;
  batchCount: number;
  prepCount: number;
  totalBatchSpend: number; // Net cost allocated to this fruit (conserves 100% of fair spend!)
  soldCostTotal: number;
  totalChargedRevenue: number;
  soldProfit: number;
  fruitProfit: number;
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
  soldItemsCostTotal: number;
  pessoalBagsProfit: number;
  totalFruitPurchaseCost: number;
  totalExtraExpenses: number;
  totalInvested: number;
  totalWasteCost: number;
  remainingStockCostValue: number;
  remainingStockSaleValue: number;
  netProfit: number;
  cashInPocketNow: number;
  netMarginPercent: number;
  pessoalMarginPercent: number;
  roiOnSpendPercent: number;
  hasOrdersWithPendingPrice: boolean;
  hasOrdersWithPendingWeight: boolean;
  fruitsSoldWithoutCostCount: number;
}

export function computeFairAnalytics(
  state: {
    settings: PublicSettings;
    fruits: FruitItem[];
    prepConversions?: PrepConversion[];
  },
  fair: FairCycle,
  batches: PurchaseBatch[],
  orders: Order[],
  wastes: WasteRecord[],
  expenses: ExtraExpense[],
  explicitPreps?: PrepConversion[]
): {
  fruitSummaries: FruitFairSummary[];
  financial: FairFinancialSummary;
  avgCostByFruitId: Record<string, number | null>;
} {
  const fairBatches = batches.filter((b) => b.fairId === fair.id);
  const allPreps = explicitPreps ?? state.prepConversions ?? [];
  const fairPreps = allPreps.filter((p) => p.fairId === fair.id);
  const fairOrders = orders.filter((o) => o.fairId === fair.id);
  const activeOrders = fairOrders.filter((o) => o.status !== "cancelled");
  const fairWastes = wastes.filter((w) => w.fairId === fair.id);
  const fairExpenses = expenses.filter((e) => e.fairId === fair.id);

  // Pass 1: Raw purchase totals per base fruit
  const rawStatsByFruit = new Map<
    string,
    { boughtQty: number; spend: number; rawAvgCost: number | null }
  >();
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
    rawStatsByFruit.set(fruit.id, {
      boughtQty: roundQty(boughtQty),
      spend: roundCurrency(spend),
      rawAvgCost: boughtQty > 0 ? spend / boughtQty : null,
    });
  }

  // Pass 2: Stock & Cost Transfers via PrepConversions (pulling kg from whole fruit -> cut packs)
  const pulledBySource = new Map<string, { qty: number; cost: number; count: number }>();
  const producedByTarget = new Map<string, { qty: number; cost: number; count: number }>();

  for (const prep of fairPreps) {
    const sourceRaw = rawStatsByFruit.get(prep.sourceFruitId);
    const sourceUnitCost = sourceRaw?.rawAvgCost ?? 0;
    const transferredCost = prep.sourceQtyUsed * sourceUnitCost;

    const prevPulled = pulledBySource.get(prep.sourceFruitId) || {
      qty: 0,
      cost: 0,
      count: 0,
    };
    prevPulled.qty += prep.sourceQtyUsed;
    prevPulled.cost += transferredCost;
    prevPulled.count += 1;
    pulledBySource.set(prep.sourceFruitId, prevPulled);

    const prevProd = producedByTarget.get(prep.targetFruitId) || {
      qty: 0,
      cost: 0,
      count: 0,
    };
    prevProd.qty += prep.yieldQty;
    prevProd.cost += transferredCost;
    prevProd.count += 1;
    producedByTarget.set(prep.targetFruitId, prevProd);
  }

  // Pass 3: Effective unit cost per fruit (direct batch + prep conversions + recipe fallback)
  const avgCostByFruitId: Record<string, number | null> = {};
  for (const fruit of state.fruits) {
    const raw = rawStatsByFruit.get(fruit.id)!;
    const prod = producedByTarget.get(fruit.id);

    const combinedInQty = raw.boughtQty + (prod?.qty || 0);
    const combinedInCost = raw.spend + (prod?.cost || 0);

    if (combinedInQty > 0 && combinedInCost > 0) {
      avgCostByFruitId[fruit.id] = roundCurrency(combinedInCost / combinedInQty);
    } else if (raw.rawAvgCost !== null) {
      avgCostByFruitId[fruit.id] = roundCurrency(raw.rawAvgCost);
    } else if (
      fruit.sourceFruitId &&
      fruit.sourceQtyPerYield &&
      fruit.yieldQty &&
      fruit.yieldQty > 0
    ) {
      // Recipe fallback: e.g. 2 kg of Manga Tommy (R$ 3.33/kg) -> 3 packs = R$ 2.22/pack!
      const baseRaw = rawStatsByFruit.get(fruit.sourceFruitId);
      if (baseRaw?.rawAvgCost !== null && baseRaw?.rawAvgCost !== undefined) {
        avgCostByFruitId[fruit.id] = roundCurrency(
          (fruit.sourceQtyPerYield * baseRaw.rawAvgCost) / fruit.yieldQty
        );
      } else {
        avgCostByFruitId[fruit.id] = null;
      }
    } else {
      avgCostByFruitId[fruit.id] = null;
    }
  }

  // Pass 4: Pre-compute how much raw whole fruit is needed by un-cut "cortada" orders (shopping list helper)
  const neededForCutBySource = new Map<string, number>();
  for (const fruit of state.fruits) {
    if (
      fruit.sourceFruitId &&
      fruit.sourceQtyPerYield &&
      fruit.yieldQty &&
      fruit.yieldQty > 0
    ) {
      let orderedCutPacks = 0;
      for (const order of activeOrders) {
        for (const item of order.items) {
          if (item.fruitId === fruit.id && !item.outOfStock) {
            orderedCutPacks += getEffectiveItemQty(item) || item.orderedQty;
          }
        }
      }
      const alreadyProducedPacks = producedByTarget.get(fruit.id)?.qty || 0;
      const uncoveredPacks = Math.max(0, orderedCutPacks - alreadyProducedPacks);
      if (uncoveredPacks > 0) {
        const rawNeeded = (uncoveredPacks * fruit.sourceQtyPerYield) / fruit.yieldQty;
        neededForCutBySource.set(
          fruit.sourceFruitId,
          roundQty((neededForCutBySource.get(fruit.sourceFruitId) || 0) + rawNeeded)
        );
      }
    }
  }

  const fruitSummaries: FruitFairSummary[] = state.fruits
    .filter(
      (f) =>
        f.active ||
        fairBatches.some((b) => b.fruitId === f.id) ||
        fairPreps.some((p) => p.sourceFruitId === f.id || p.targetFruitId === f.id) ||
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
          if (item.fruitId === fruit.id && !item.outOfStock) {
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
      const raw = rawStatsByFruit.get(fruit.id) || {
        boughtQty: 0,
        spend: 0,
        rawAvgCost: null,
      };
      const pulled = pulledBySource.get(fruit.id) || { qty: 0, cost: 0, count: 0 };
      const prod = producedByTarget.get(fruit.id) || { qty: 0, cost: 0, count: 0 };

      let totalWeightKg = 0;
      let totalUnits = 0;
      for (const b of fBatches) {
        if (b.weightKg) totalWeightKg += b.weightKg;
        if (b.quantityUnits) totalUnits += b.quantityUnits;
      }

      const fWastes = fairWastes.filter((w) => w.fruitId === fruit.id);
      const wasteQty = roundQty(fWastes.reduce((acc, w) => acc + w.quantity, 0));
      const wasteCost = roundCurrency(
        fWastes.reduce((acc, w) => acc + w.estimatedCostLost, 0)
      );

      const neededForCutOrdersQty = neededForCutBySource.get(fruit.id) || 0;
      const plannedExtraQty = roundQty(fair.plannedExtras?.[fruit.id] || 0);
      const totalCommittedQty = roundQty(orderedPreorderQty + orderedReadyStockQty);
      const baseOrderedInSaleUnit =
        (fruit.saleUnit === "kg" ? orderedKg : orderedUnits) + neededForCutOrdersQty;

      // Net stock & net spend after transfers to/from cut fruits
      const boughtQtyInSaleUnit = Math.max(
        0,
        roundQty(raw.boughtQty + prod.qty - pulled.qty)
      );
      const netBatchSpend = Math.max(
        0,
        roundCurrency(raw.spend + prod.cost - pulled.cost)
      );

      const targetBuyQty = roundQty(baseOrderedInSaleUnit + plannedExtraQty);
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
        totalWeightKg > 0 ? roundCurrency(raw.spend / totalWeightKg) : null;
      const avgCostPerUnit =
        totalUnits > 0 ? roundCurrency(raw.spend / totalUnits) : null;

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
      soldCostTotal = roundCurrency(soldCostTotal);
      const soldProfit = roundCurrency(totalChargedRevenue - soldCostTotal);
      const fruitProfit = roundCurrency(totalChargedRevenue - netBatchSpend);
      const missingCostWarning =
        totalCommittedQty > 0 &&
        fBatches.length === 0 &&
        prod.count === 0 &&
        soldCostTotal === 0;

      return {
        fruit,
        orderedKg: roundQty(orderedKg),
        orderedUnits: roundQty(orderedUnits),
        neededForCutOrdersQty,
        shoppingCheckedOk: Boolean(fair.shoppingChecked?.[fruit.id]),
        orderedPreorderQty: roundQty(orderedPreorderQty),
        orderedReadyStockQty: roundQty(orderedReadyStockQty),
        totalCommittedQty,
        plannedExtraQty,
        targetBuyQty,
        rawBoughtQtyInSaleUnit: raw.boughtQty,
        rawBatchSpend: raw.spend,
        pulledForPrepQty: roundQty(pulled.qty),
        pulledForPrepCost: roundCurrency(pulled.cost),
        producedFromPrepQty: roundQty(prod.qty),
        producedFromPrepCost: roundCurrency(prod.cost),
        boughtQtyInSaleUnit,
        missingToBuyQty,
        wasteQty,
        wasteCost,
        availableReadyStockQty,
        batchCount: fBatches.length + prod.count,
        prepCount: prod.count,
        totalBatchSpend: netBatchSpend,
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
    })
    .sort((a, b) => compareFruitsAlphabetically(a.fruit, b.fruit));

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
    if (totals.hasPendingPrices) hasOrdersWithPendingPrice = true;
    if (totals.hasPendingWeights) hasOrdersWithPendingWeight = true;

    if (order.paymentStatus === "paid") {
      paidRevenue += totals.total;
    } else {
      unpaidRevenue += totals.total;
    }
  }

  // Total spent at CEASA is ALWAYS the sum of real purchase batches (never double-counted by cuts!)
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
