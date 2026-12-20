import React, { useMemo, useState } from "react";
import {
  ShoppingCart,
  Calculator,
  PackageCheck,
  AlertOctagon,
  Receipt,
  Copy,
  Check,
  Trash2,
  Edit3,
  Plus,
  Scale,
  Package,
  Sparkles,
  Search,
  Scissors,
  X,
  Ban,
  ImageDown,
  Zap,
} from "lucide-react";
import { downloadReadyStockStoryPng } from "@/lib/routePdfAndStatusCard";
import {
  AdminStateResponse,
  apiRequest,
  buildReadyStockWhatsApp,
  buildShoppingListWhatsApp,
  formatCurrency,
  formatQty,
  formatWeightKg,
  openWhatsAppChat,
  parseDecimalInput,
} from "@/lib/api";
import {
  EXPENSE_CATEGORY_LABELS,
  ExtraExpense,
  FairCycle,
  normalizeText,
  PurchaseBatch,
  roundCurrency,
  SALE_UNIT_LABELS,
  SALE_UNIT_SHORT,
  SALE_UNITS,
  SaleUnit,
  sortFruitsAlphabetically,
  WASTE_REASON_LABELS,
  WasteRecord,
} from "@shared/schema";
import { FruitFairSummary } from "@shared/analytics";

interface PurchasesStockTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  fruitSummaries: FruitFairSummary[];
  onRefresh: () => Promise<void>;
  onMutateState?: <T = any>(
    optimisticUpdater: (prev: AdminStateResponse) => AdminStateResponse,
    serverCall: () => Promise<T>,
    reconcileUpdater?: (prev: AdminStateResponse, result: T) => AdminStateResponse
  ) => Promise<T | undefined>;
  notify: (msg: string, type?: "success" | "error") => void;
}

export function PurchasesStockTab({
  state,
  activeFair,
  fruitSummaries,
  onRefresh,
  onMutateState,
  notify,
}: PurchasesStockTabProps) {
  const [subTab, setSubTab] = useState<
    "shopping" | "calculator" | "ready_stock" | "losses"
  >("calculator");

  const activeFruits = useMemo(
    () => sortFruitsAlphabetically(state.fruits.filter((f) => f.active)),
    [state.fruits]
  );
  const [selectedFruitId, setSelectedFruitId] = useState<string>(
    activeFruits[0]?.id || ""
  );
  const [batchMode, setBatchMode] = useState<"unit" | "kg" | "cut">(
    activeFruits[0]?.saleUnit === "kg" ? "kg" : "unit"
  );
  const [fruitPickerSearch, setFruitPickerSearch] = useState("");
  const [shoppingSearch, setShoppingSearch] = useState("");
  const [qtyUnitsStr, setQtyUnitsStr] = useState("1");
  const [weightKgStr, setWeightKgStr] = useState("");
  const [tareKg, setTareKg] = useState<number>(0);
  const [totalPriceStr, setTotalPriceStr] = useState("");
  const [supplier, setSupplier] = useState("");
  const [applySuggestedOnSave, setApplySuggestedOnSave] = useState(true);
  const [savingBatch, setSavingBatch] = useState(false);

  // Shopping list sector filter + inline quick buy drawer
  const [shoppingCategory, setShoppingCategory] = useState<string>("all");
  const [onlyMissingFilter, setOnlyMissingFilter] = useState<boolean>(false);
  const [inlineBuyFruitId, setInlineBuyFruitId] = useState<string | null>(null);
  const [inlineBuyQtyStr, setInlineBuyQtyStr] = useState("");
  const [inlineBuyPriceStr, setInlineBuyPriceStr] = useState("");
  const [inlineBuySupplier, setInlineBuySupplier] = useState("");
  const [savingInlineBuy, setSavingInlineBuy] = useState(false);

  // Pronta Entrega Story PNG & 1-Click Flash Sale Modal
  const [generatingStoryPng, setGeneratingStoryPng] = useState(false);
  const [flashSaleSummary, setFlashSaleSummary] =
    useState<FruitFairSummary | null>(null);
  const [flashCustomerName, setFlashCustomerName] = useState("");
  const [flashCustomerPhone, setFlashCustomerPhone] = useState("");
  const [flashQtyStr, setFlashQtyStr] = useState("1");
  const [flashFulfillment, setFlashFulfillment] = useState<
    "pickup" | "delivery"
  >("pickup");
  const [flashPaidNow, setFlashPaidNow] = useState(false);
  const [savingFlashSale, setSavingFlashSale] = useState(false);

  // "Cortar Fruta Já Comprada" inline state
  const wholeFruits = useMemo(
    () => activeFruits.filter((f) => f.saleUnit !== "cortada"),
    [activeFruits]
  );
  const cutFruits = useMemo(
    () => activeFruits.filter((f) => f.saleUnit === "cortada"),
    [activeFruits]
  );
  const [cutSrcId, setCutSrcId] = useState<string>(wholeFruits[0]?.id || "");
  const [cutSrcQtyStr, setCutSrcQtyStr] = useState("2");
  const [cutTargetMode, setCutTargetMode] = useState<"existing" | "new">(
    cutFruits.length > 0 ? "existing" : "new"
  );
  const [cutTargetId, setCutTargetId] = useState<string>(cutFruits[0]?.id || "");
  const [cutNewName, setCutNewName] = useState("");
  const [cutYieldStr, setCutYieldStr] = useState("3");
  const [cutPortionStr, setCutPortionStr] = useState("500g");
  const [cutSalePriceStr, setCutSalePriceStr] = useState("");
  const [savingCut, setSavingCut] = useState(false);

  // Quick new fruit inline modal
  const [quickFruitOpen, setQuickFruitOpen] = useState(false);
  const [qfName, setQfName] = useState("");
  const [qfEmoji, setQfEmoji] = useState("🍎");
  const [qfUnit, setQfUnit] = useState<SaleUnit>("kg");

  // Edit existing batch modal
  const [editingBatch, setEditingBatch] = useState<PurchaseBatch | null>(null);
  const [siblingBatches, setSiblingBatches] = useState<PurchaseBatch[]>([]);
  const [editFruitId, setEditFruitId] = useState("");
  const [editMode, setEditMode] = useState<"unit" | "kg">("kg");
  const [editQtyStr, setEditQtyStr] = useState("");
  const [editWeightStr, setEditWeightStr] = useState("");
  const [editPriceStr, setEditPriceStr] = useState("");
  const [editSupplier, setEditSupplier] = useState("");
  const [editSalePriceStr, setEditSalePriceStr] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Copy states
  const [copiedShopList, setCopiedShopList] = useState(false);
  const [copiedReadyStock, setCopiedReadyStock] = useState(false);

  // Waste & Expense form states
  const [wasteFruitId, setWasteFruitId] = useState(activeFruits[0]?.id || "");
  const [wasteQtyStr, setWasteQtyStr] = useState("");
  const [wasteReason, setWasteReason] = useState<WasteRecord["reason"]>("spoiled");
  const [wasteNotes, setWasteNotes] = useState("");

  const [expDesc, setExpDesc] = useState("");
  const [expCat, setExpCat] = useState<ExtraExpense["category"]>("freight");
  const [expAmountStr, setExpAmountStr] = useState("");

  const selectedFruit =
    state.fruits.find((f) => f.id === selectedFruitId) || activeFruits[0];
  const selectedSummary = fruitSummaries.find(
    (s) => s.fruit.id === selectedFruit?.id
  );
  const selectedWasteSummary = fruitSummaries.find(
    (s) => s.fruit.id === wasteFruitId
  );

  // Historical supplier memory & past price benchmark for selectedFruit
  const knownSuppliers = useMemo(() => {
    const forSelected: string[] = [];
    const others: string[] = [];
    const seen = new Set<string>();
    for (const b of state.batches) {
      const sup = (b.supplier || "").trim();
      if (!sup) continue;
      const key = normalizeText(sup);
      if (seen.has(key)) continue;
      seen.add(key);
      if (b.fruitId === selectedFruit?.id) forSelected.push(sup);
      else others.push(sup);
    }
    return [...forSelected, ...others].slice(0, 20);
  }, [state.batches, selectedFruit?.id]);

  const selectedFruitHistoryAndCeiling = useMemo(() => {
    if (!selectedFruit) return null;
    const marginPct =
      selectedFruit.targetMarginPercent ?? state.settings.defaultMarginPercent;
    const maxBuyCeiling =
      selectedFruit.salePrice && selectedFruit.salePrice > 0
        ? roundCurrency(selectedFruit.salePrice / (1 + marginPct / 100))
        : null;

    const pastBatches = state.batches.filter(
      (b) => b.fruitId === selectedFruit.id
    );
    const unitCosts: Array<{ cost: number; supplier: string; fairId: string }> =
      [];
    for (const b of pastBatches) {
      const c =
        selectedFruit.saleUnit === "kg"
          ? b.costPerKg
          : b.costPerUnit ?? b.costPerKg;
      if (c && c > 0) {
        unitCosts.push({ cost: c, supplier: b.supplier, fairId: b.fairId });
      }
    }
    const lastEntry = unitCosts[0] || null;
    const recentSlice = unitCosts.slice(0, 4);
    const avgRecent =
      recentSlice.length > 0
        ? roundCurrency(
            recentSlice.reduce((acc, x) => acc + x.cost, 0) / recentSlice.length
          )
        : null;

    return {
      marginPct,
      maxBuyCeiling,
      lastEntry,
      avgRecent,
      samplesCount: unitCosts.length,
    };
  }, [selectedFruit, state.batches, state.settings.defaultMarginPercent]);

  const liveCalc = useMemo(() => {
    const price = parseDecimalInput(totalPriceStr);
    const rawWeight = parseDecimalInput(weightKgStr);
    const weight =
      rawWeight && rawWeight > 0
        ? Number(Math.max(0.05, rawWeight - tareKg).toFixed(3))
        : null;
    const units = parseDecimalInput(qtyUnitsStr);

    if (!price || price <= 0 || batchMode === "cut") return null;
    if (batchMode === "kg" && (!weight || weight <= 0)) return null;
    if (batchMode === "unit" && (!units || units <= 0)) return null;

    const costPerKg = weight && weight > 0 ? price / weight : null;
    const costPerUnit = units && units > 0 ? price / units : null;
    const avgWeightPerUnit =
      weight && weight > 0 && units && units > 0 ? weight / units : null;

    const marginPct =
      selectedFruit?.targetMarginPercent ?? state.settings.defaultMarginPercent;

    const baseCostForSaleUnit =
      selectedFruit?.saleUnit === "kg" ? costPerKg : costPerUnit;

    const suggestedPrice =
      baseCostForSaleUnit !== null && baseCostForSaleUnit !== undefined
        ? roundCurrency(baseCostForSaleUnit * (1 + marginPct / 100))
        : null;

    return {
      rawWeight,
      netWeight: weight,
      costPerKg: costPerKg !== null ? roundCurrency(costPerKg) : null,
      costPerUnit: costPerUnit !== null ? roundCurrency(costPerUnit) : null,
      avgWeightPerUnit,
      marginPct,
      suggestedPrice,
    };
  }, [
    totalPriceStr,
    weightKgStr,
    tareKg,
    qtyUnitsStr,
    batchMode,
    selectedFruit,
    state.settings.defaultMarginPercent,
  ]);

  const [outOfStockModal, setOutOfStockModal] = useState<{
    fruitName: string;
    fruitEmoji: string;
    affectedCustomers: Array<{
      orderId: string;
      customerName: string;
      customerPhone: string;
      whatsappText: string;
    }>;
  } | null>(null);
  const [markingOutOfStockId, setMarkingOutOfStockId] = useState<string | null>(
    null
  );

  const fairBatches = useMemo(
    () => state.batches.filter((b) => b.fairId === activeFair.id),
    [state.batches, activeFair.id]
  );
  const fairPreps = useMemo(
    () => (state.prepConversions || []).filter((p) => p.fairId === activeFair.id),
    [state.prepConversions, activeFair.id]
  );
  const filteredPickerFruits = useMemo(() => {
    const q = normalizeText(fruitPickerSearch);
    if (!q) return activeFruits;
    return activeFruits.filter((f) => normalizeText(f.name).includes(q));
  }, [activeFruits, fruitPickerSearch]);

  const cutSrcSummary = useMemo(
    () => fruitSummaries.find((s) => s.fruit.id === cutSrcId),
    [fruitSummaries, cutSrcId]
  );

  const liveCutCalc = useMemo(() => {
    if (batchMode !== "cut" || !cutSrcSummary) return null;
    const srcQty = parseDecimalInput(cutSrcQtyStr);
    const yldQty = parseDecimalInput(cutYieldStr);
    if (!srcQty || srcQty <= 0 || !yldQty || yldQty <= 0) return null;
    const srcUnitCost = cutSrcSummary.avgCostInSaleUnit;
    const totalPulledCost =
      srcUnitCost !== null ? roundCurrency(srcQty * srcUnitCost) : null;
    const costPerPack =
      totalPulledCost !== null ? roundCurrency(totalPulledCost / yldQty) : null;
    const suggested =
      costPerPack !== null
        ? roundCurrency(
            costPerPack * (1 + state.settings.defaultMarginPercent / 100)
          )
        : null;
    return { srcQty, yldQty, totalPulledCost, costPerPack, suggested };
  }, [
    batchMode,
    cutSrcSummary,
    cutSrcQtyStr,
    cutYieldStr,
    state.settings.defaultMarginPercent,
  ]);

  const handleSaveCutInPurchases = async (e: React.FormEvent) => {
    e.preventDefault();
    const srcQty = parseDecimalInput(cutSrcQtyStr);
    const yldQty = parseDecimalInput(cutYieldStr);
    const salePrice = parseDecimalInput(cutSalePriceStr);
    if (!cutSrcId || !srcQty || srcQty <= 0 || !yldQty || yldQty <= 0) {
      notify("Preencha a quantidade usada e quantos pacotes renderam.", "error");
      return;
    }

    setSavingCut(true);
    try {
      if (cutTargetMode === "new" || cutFruits.length === 0) {
        const srcFruit = state.fruits.find((f) => f.id === cutSrcId);
        const finalName =
          cutNewName.trim() || `${srcFruit?.name || "Fruta"} Cortada`;
        await apiRequest("/api/admin/fruits", {
          method: "POST",
          body: JSON.stringify({
            name: finalName,
            emoji: srcFruit?.emoji || "🔪",
            saleUnit: "cortada",
            stepQty: 1,
            pricingMode: salePrice && salePrice > 0 ? "fixed" : "after_purchase",
            salePrice: salePrice && salePrice > 0 ? salePrice : null,
            availableInCatalog: true,
            notes: cutPortionStr.trim()
              ? `Porção cortada (${cutPortionStr.trim()})`
              : "Fruta cortada pronta",
            active: true,
            sourceFruitId: cutSrcId,
            sourceQtyPerYield: srcQty,
            yieldQty: yldQty,
            portionDesc: cutPortionStr.trim(),
            pullNow: true,
            fairId: activeFair.id,
          }),
        });
      } else {
        await apiRequest("/api/admin/preps", {
          method: "POST",
          body: JSON.stringify({
            fairId: activeFair.id,
            sourceFruitId: cutSrcId,
            sourceQtyUsed: srcQty,
            targetFruitId: cutTargetId,
            yieldQty: yldQty,
            portionDesc: cutPortionStr.trim(),
            updateTargetSalePrice:
              salePrice && salePrice > 0 ? salePrice : null,
          }),
        });
      }
      setCutNewName("");
      await onRefresh();
      notify("Fruta cortada registrada puxando do estoque já comprado!");
    } catch (err: any) {
      notify(err.message, "error");
    } finally {
      setSavingCut(false);
    }
  };
  const unitBatches = fairBatches.filter((b) => b.mode === "unit");
  const kgBatches = fairBatches.filter((b) => b.mode === "kg");
  const fairWastes = state.wastes.filter((w) => w.fairId === activeFair.id);
  const fairExpenses = state.expenses.filter((e) => e.fairId === activeFair.id);
  const readyStockItems = fruitSummaries.filter((s) => s.availableReadyStockQty > 0);

  const totalFruitsSpent = fairBatches.reduce((s, b) => s + b.totalPrice, 0);
  const totalExtrasSpent = fairExpenses.reduce((s, e) => s + e.amount, 0);

  const jumpToFruitCalculator = (fruitId: string) => {
    const fruit = state.fruits.find((f) => f.id === fruitId);
    setSelectedFruitId(fruitId);
    if (fruit) {
      setBatchMode(fruit.saleUnit === "kg" ? "kg" : "unit");
    }
    setSubTab("calculator");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleQuickCreateFruit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qfName.trim()) return;
    try {
      const created = await apiRequest<{ id: string }>("/api/admin/fruits", {
        method: "POST",
        body: JSON.stringify({
          name: qfName.trim(),
          emoji: qfEmoji || "🍎",
          saleUnit: qfUnit,
          stepQty: qfUnit === "kg" ? 0.5 : 1,
          pricingMode: "after_purchase",
          salePrice: null,
          availableInCatalog: true,
          active: true,
        }),
      });
      await onRefresh();
      setSelectedFruitId(created.id);
      setBatchMode(qfUnit === "kg" ? "kg" : "unit");
      setQfName("");
      setQuickFruitOpen(false);
      notify("Nova fruta criada e selecionada!");
    } catch (err: any) {
      notify(err.message, "error");
    }
  };

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFruit || !liveCalc || batchMode === "cut") return;
    const price = parseDecimalInput(totalPriceStr)!;
    const weight = liveCalc.netWeight;
    const units = batchMode === "unit" ? parseDecimalInput(qtyUnitsStr) : null;
    const nextSalePrice =
      applySuggestedOnSave && liveCalc.suggestedPrice
        ? liveCalc.suggestedPrice
        : null;

    if (onMutateState) {
      const tempId = `temp_batch_${Date.now()}`;
      const optimisticBatch: PurchaseBatch = {
        id: tempId,
        fairId: activeFair.id,
        fruitId: selectedFruit.id,
        fruitName: selectedFruit.name,
        saleUnit: selectedFruit.saleUnit,
        mode: batchMode,
        quantityUnits: units,
        weightKg: weight,
        totalPrice: price,
        costPerKg: liveCalc.costPerKg,
        costPerUnit: liveCalc.costPerUnit,
        supplier: supplier.trim(),
        createdAt: new Date().toISOString(),
      };
      setTotalPriceStr("");
      setWeightKgStr("");
      setTareKg(0);
      setQtyUnitsStr("1");
      notify(`${selectedFruit.name} salvo nas compras da feira!`);

      await onMutateState(
        (prev) => ({
          ...prev,
          batches: [optimisticBatch, ...prev.batches],
          fruits: nextSalePrice
            ? prev.fruits.map((f) =>
                f.id === selectedFruit.id
                  ? { ...f, salePrice: nextSalePrice }
                  : f
              )
            : prev.fruits,
        }),
        () =>
          apiRequest<PurchaseBatch>("/api/admin/batches", {
            method: "POST",
            body: JSON.stringify({
              fairId: activeFair.id,
              fruitId: selectedFruit.id,
              mode: batchMode,
              quantityUnits: units,
              weightKg: weight,
              totalPrice: price,
              supplier,
              applySuggestedPrice: nextSalePrice,
            }),
          }),
        (prev, created) =>
          created?.id
            ? {
                ...prev,
                batches: prev.batches.map((b) =>
                  b.id === tempId ? created : b
                ),
              }
            : prev
      );
      return;
    }

    setSavingBatch(true);
    try {
      await apiRequest("/api/admin/batches", {
        method: "POST",
        body: JSON.stringify({
          fairId: activeFair.id,
          fruitId: selectedFruit.id,
          mode: batchMode,
          quantityUnits: units,
          weightKg: weight,
          totalPrice: price,
          supplier,
          applySuggestedPrice: nextSalePrice,
        }),
      });
      setTotalPriceStr("");
      setWeightKgStr("");
      setTareKg(0);
      setQtyUnitsStr("1");
      await onRefresh();
      notify(`${selectedFruit.name} salvo nas compras da feira!`);
    } catch (err: any) {
      notify(err.message, "error");
    } finally {
      setSavingBatch(false);
    }
  };

  const handleSaveInlineShoppingBuy = async (s: FruitFairSummary) => {
    const qtyVal = parseDecimalInput(inlineBuyQtyStr);
    const priceVal = parseDecimalInput(inlineBuyPriceStr);
    if (!qtyVal || qtyVal <= 0 || !priceVal || priceVal <= 0) {
      notify("Informe a quantidade/peso comprado e o valor pago.", "error");
      return;
    }
    const isKg = s.fruit.saleUnit === "kg";
    const supTrim = inlineBuySupplier.trim();

    if (onMutateState) {
      const tempId = `temp_inb_${Date.now()}`;
      const optimisticBatch: PurchaseBatch = {
        id: tempId,
        fairId: activeFair.id,
        fruitId: s.fruit.id,
        fruitName: s.fruit.name,
        saleUnit: s.fruit.saleUnit,
        mode: isKg ? "kg" : "unit",
        quantityUnits: isKg ? null : qtyVal,
        weightKg: isKg ? qtyVal : null,
        totalPrice: priceVal,
        costPerKg: isKg ? roundCurrency(priceVal / qtyVal) : null,
        costPerUnit: !isKg ? roundCurrency(priceVal / qtyVal) : null,
        supplier: supTrim,
        createdAt: new Date().toISOString(),
      };
      setInlineBuyFruitId(null);
      setInlineBuyPriceStr("");
      notify(`✓ Compra de ${s.fruit.name} lançada direto na lista!`);

      await onMutateState(
        (prev) => ({
          ...prev,
          batches: [optimisticBatch, ...prev.batches],
          fairs: prev.fairs.map((f) =>
            f.id === activeFair.id
              ? {
                  ...f,
                  shoppingChecked: {
                    ...(f.shoppingChecked || {}),
                    [s.fruit.id]: true,
                  },
                }
              : f
          ),
        }),
        async () => {
          const created = await apiRequest<PurchaseBatch>(
            "/api/admin/batches",
            {
              method: "POST",
              body: JSON.stringify({
                fairId: activeFair.id,
                fruitId: s.fruit.id,
                mode: isKg ? "kg" : "unit",
                quantityUnits: isKg ? null : qtyVal,
                weightKg: isKg ? qtyVal : null,
                totalPrice: priceVal,
                supplier: supTrim,
              }),
            }
          );
          if (!s.shoppingCheckedOk) {
            await apiRequest(`/api/admin/fairs/${activeFair.id}`, {
              method: "PATCH",
              body: JSON.stringify({
                shoppingChecked: { [s.fruit.id]: true },
              }),
            });
          }
          return created;
        },
        (prev, created) =>
          created?.id
            ? {
                ...prev,
                batches: prev.batches.map((b) =>
                  b.id === tempId ? created : b
                ),
              }
            : prev
      );
      return;
    }
    setSavingInlineBuy(true);
    try {
      await apiRequest("/api/admin/batches", {
        method: "POST",
        body: JSON.stringify({
          fairId: activeFair.id,
          fruitId: s.fruit.id,
          mode: isKg ? "kg" : "unit",
          quantityUnits: isKg ? null : qtyVal,
          weightKg: isKg ? qtyVal : null,
          totalPrice: priceVal,
          supplier: inlineBuySupplier.trim(),
        }),
      });
      if (!s.shoppingCheckedOk) {
        await apiRequest(`/api/admin/fairs/${activeFair.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            shoppingChecked: { [s.fruit.id]: true },
          }),
        });
      }
      setInlineBuyFruitId(null);
      setInlineBuyPriceStr("");
      await onRefresh();
      notify(`✓ Compra de ${s.fruit.name} lançada direto na lista!`);
    } catch (err: any) {
      notify(err?.message || "Erro ao lançar compra rápida.", "error");
    } finally {
      setSavingInlineBuy(false);
    }
  };

  const handleSaveFlashReadyStockSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!flashSaleSummary) return;
    const qty = parseDecimalInput(flashQtyStr);
    if (!flashCustomerName.trim() || !qty || qty <= 0) {
      notify("Informe o nome do cliente e a quantidade vendida.", "error");
      return;
    }
    setSavingFlashSale(true);
    try {
      const unitPrice =
        flashSaleSummary.activeSalePrice ??
        flashSaleSummary.suggestedSalePrice ??
        null;
      await apiRequest("/api/admin/orders", {
        method: "POST",
        body: JSON.stringify({
          fairId: activeFair.id,
          customerName: flashCustomerName.trim(),
          customerPhone: flashCustomerPhone.trim(),
          orderType: "ready_stock",
          fulfillmentType: flashFulfillment,
          deliveryFee:
            flashFulfillment === "delivery"
              ? state.settings.defaultDeliveryFee
              : 0,
          status: "confirmed",
          paymentStatus: flashPaidNow ? "paid" : "unpaid",
          paymentMethod: flashPaidNow ? "pix" : null,
          notes: "Venda rápida da Pronta Entrega",
          items: [
            {
              fruitId: flashSaleSummary.fruit.id,
              orderUnit: flashSaleSummary.fruit.saleUnit,
              orderedQty: qty,
              actualQty: qty,
              unitPrice,
              separated: true,
            },
          ],
        }),
      });
      setFlashSaleSummary(null);
      setFlashCustomerName("");
      setFlashCustomerPhone("");
      await onRefresh();
      notify("⚡ Venda de Pronta Entrega registrada e descontada do saldo!");
    } catch (err: any) {
      notify(err?.message || "Erro ao registrar venda rápida.", "error");
    } finally {
      setSavingFlashSale(false);
    }
  };

  const openEditBatchModal = (batch: PurchaseBatch, siblings?: PurchaseBatch[]) => {
    const fruit = state.fruits.find((f) => f.id === batch.fruitId);
    setEditingBatch(batch);
    setSiblingBatches(siblings || [batch]);
    setEditFruitId(batch.fruitId);
    setEditMode(batch.mode);
    setEditQtyStr(
      batch.quantityUnits !== null ? String(batch.quantityUnits).replace(".", ",") : "1"
    );
    setEditWeightStr(
      batch.weightKg !== null ? String(batch.weightKg).replace(".", ",") : ""
    );
    setEditPriceStr(String(batch.totalPrice).replace(".", ","));
    setEditSupplier(batch.supplier || "");
    setEditSalePriceStr(
      fruit?.salePrice !== null && fruit?.salePrice !== undefined
        ? String(fruit.salePrice).replace(".", ",")
        : ""
    );
  };

  const openEditForFruitSummary = (fruitId: string) => {
    const matching = fairBatches.filter((b) => b.fruitId === fruitId);
    if (matching.length === 0) return;
    openEditBatchModal(matching[0], matching);
  };

  const editFruitObj = state.fruits.find((f) => f.id === editFruitId);

  const editLiveCalc = useMemo(() => {
    if (!editingBatch) return null;
    const price = parseDecimalInput(editPriceStr);
    const weight = parseDecimalInput(editWeightStr);
    const units = parseDecimalInput(editQtyStr);
    if (!price || price <= 0 || batchMode === "cut") return null;
    if (editMode === "kg" && (!weight || weight <= 0)) return null;
    if (editMode === "unit" && (!units || units <= 0)) return null;

    const costPerKg = weight && weight > 0 ? roundCurrency(price / weight) : null;
    const costPerUnit = units && units > 0 ? roundCurrency(price / units) : null;
    const marginPct =
      editFruitObj?.targetMarginPercent ?? state.settings.defaultMarginPercent;
    const baseCost = editFruitObj?.saleUnit === "kg" ? costPerKg : costPerUnit;
    const suggestedPrice =
      baseCost !== null && baseCost !== undefined
        ? roundCurrency(baseCost * (1 + marginPct / 100))
        : null;

    return { costPerKg, costPerUnit, marginPct, suggestedPrice };
  }, [
    editingBatch,
    editPriceStr,
    editWeightStr,
    editQtyStr,
    editMode,
    editFruitObj,
    state.settings.defaultMarginPercent,
  ]);

  const handleSaveBatchEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBatch || !editLiveCalc) return;
    const totalPrice = parseDecimalInput(editPriceStr);
    const weightKg = parseDecimalInput(editWeightStr);
    const quantityUnits = editMode === "unit" ? parseDecimalInput(editQtyStr) : null;
    const salePriceParsed = parseDecimalInput(editSalePriceStr);

    if (!totalPrice || totalPrice <= 0) return;

    setSavingEdit(true);
    try {
      await apiRequest(`/api/admin/batches/${editingBatch.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          fruitId: editFruitId,
          mode: editMode,
          totalPrice,
          weightKg,
          quantityUnits,
          supplier: editSupplier,
          updateSalePrice:
            salePriceParsed && salePriceParsed > 0 ? salePriceParsed : undefined,
        }),
      });
      setEditingBatch(null);
      await onRefresh();
      notify("Compra ajustada e recalculada com sucesso!");
    } catch (err: any) {
      notify(err.message, "error");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteBatch = async (id: string) => {
    if (onMutateState) {
      notify("Lote removido.");
      await onMutateState(
        (prev) => ({
          ...prev,
          batches: prev.batches.filter((b) => b.id !== id),
        }),
        () => apiRequest(`/api/admin/batches/${id}`, { method: "DELETE" })
      );
      return;
    }
    try {
      await apiRequest(`/api/admin/batches/${id}`, { method: "DELETE" });
      await onRefresh();
      notify("Lote removido.");
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleClearBatches = async (mode: "unit" | "kg") => {
    const label = mode === "unit" ? "por unidade" : "por quilo";
    if (
      !window.confirm(
        `Tem certeza que deseja apagar TODOS os lotes ${label} desta feira?`
      )
    ) {
      return;
    }
    try {
      await apiRequest(
        `/api/admin/batches?fairId=${activeFair.id}&mode=${mode}`,
        { method: "DELETE" }
      );
      await onRefresh();
      notify(`Lotes ${label} removidos.`);
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleToggleShoppingOk = async (fruitId: string, current: boolean) => {
    if (onMutateState) {
      await onMutateState(
        (prev) => ({
          ...prev,
          fairs: prev.fairs.map((f) =>
            f.id === activeFair.id
              ? {
                  ...f,
                  shoppingChecked: {
                    ...(f.shoppingChecked || {}),
                    [fruitId]: !current,
                  },
                }
              : f
          ),
        }),
        () =>
          apiRequest(`/api/admin/fairs/${activeFair.id}`, {
            method: "PATCH",
            body: JSON.stringify({
              shoppingChecked: { [fruitId]: !current },
            }),
          })
      );
      return;
    }
    try {
      await apiRequest(`/api/admin/fairs/${activeFair.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          shoppingChecked: { [fruitId]: !current },
        }),
      });
      await onRefresh();
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleMarkOutOfStock = async (
    fruitId: string,
    fruitName: string,
    fruitEmoji: string
  ) => {
    if (
      !window.confirm(
        `Não achou ${fruitName} na Ceasa?\n\nIsso vai:\n1) Marcar como "Em falta" nos pedidos abertos (R$ 0, sem apagar do pedido)\n2) Ocultar ${fruitName} do Cardápio Online\n3) Preparar a mensagem de aviso no WhatsApp.`
      )
    ) {
      return;
    }
    setMarkingOutOfStockId(fruitId);
    try {
      const res = await apiRequest<{
        affectedCustomers: Array<{
          orderId: string;
          customerName: string;
          customerPhone: string;
          whatsappText: string;
        }>;
      }>(`/api/admin/fruits/${fruitId}/out-of-stock`, {
        method: "POST",
        body: JSON.stringify({
          fairId: activeFair.id,
          hideFromCatalog: true,
        }),
      });
      await onRefresh();
      setOutOfStockModal({
        fruitName,
        fruitEmoji,
        affectedCustomers: res.affectedCustomers || [],
      });
      notify(`${fruitName} marcada como "Em falta" e ocultada do Cardápio Online!`);
    } catch (e: any) {
      notify(e?.message || "Erro ao marcar falta.", "error");
    } finally {
      setMarkingOutOfStockId(null);
    }
  };

  const handleUpdatePlannedExtra = async (fruitId: string, rawVal: string) => {
    const val = Math.max(0, parseDecimalInput(rawVal) ?? 0);
    try {
      await apiRequest(`/api/admin/fairs/${activeFair.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          plannedExtras: { [fruitId]: val },
        }),
      });
      await onRefresh();
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleApplySuggestedPriceFromSummary = async (s: FruitFairSummary) => {
    if (!s.suggestedSalePrice) return;
    try {
      await apiRequest(`/api/admin/fruits/${s.fruit.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          salePrice: s.suggestedSalePrice,
          syncOpenOrdersPrice: true,
          fairId: activeFair.id,
        }),
      });
      await onRefresh();
      notify(
        `Preço de ${s.fruit.name} atualizado para ${formatCurrency(
          s.suggestedSalePrice
        )}!`
      );
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleAddWaste = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = parseDecimalInput(wasteQtyStr);
    if (!wasteFruitId || !qty || qty <= 0) {
      notify("Informe uma quantidade válida para a quebra.", "error");
      return;
    }
    if (onMutateState && selectedWasteSummary) {
      const tempId = `temp_waste_${Date.now()}`;
      const estCost = roundCurrency(
        qty * (selectedWasteSummary.avgCostInSaleUnit || 0)
      );
      const optWaste: WasteRecord = {
        id: tempId,
        fairId: activeFair.id,
        fruitId: wasteFruitId,
        fruitName: selectedWasteSummary.fruit.name,
        unit: selectedWasteSummary.fruit.saleUnit,
        quantity: qty,
        reason: wasteReason,
        estimatedCostLost: estCost,
        notes: wasteNotes.trim(),
        createdAt: new Date().toISOString(),
      };
      setWasteQtyStr("");
      setWasteNotes("");
      notify("Quebra/perda registrada.");
      await onMutateState(
        (prev) => ({ ...prev, wastes: [optWaste, ...prev.wastes] }),
        () =>
          apiRequest<WasteRecord>("/api/admin/wastes", {
            method: "POST",
            body: JSON.stringify({
              fairId: activeFair.id,
              fruitId: wasteFruitId,
              quantity: qty,
              reason: wasteReason,
              notes: optWaste.notes,
            }),
          }),
        (prev, created) =>
          created?.id
            ? {
                ...prev,
                wastes: prev.wastes.map((w) =>
                  w.id === tempId ? created : w
                ),
              }
            : prev
      );
      return;
    }
    try {
      await apiRequest("/api/admin/wastes", {
        method: "POST",
        body: JSON.stringify({
          fairId: activeFair.id,
          fruitId: wasteFruitId,
          quantity: qty,
          reason: wasteReason,
          notes: wasteNotes,
        }),
      });
      setWasteQtyStr("");
      setWasteNotes("");
      await onRefresh();
      notify("Quebra/perda registrada.");
    } catch (err: any) {
      notify(err.message, "error");
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseDecimalInput(expAmountStr);
    if (!expDesc.trim() || !amount || amount <= 0) {
      notify("Informe descrição e valor da despesa.", "error");
      return;
    }
    if (onMutateState) {
      const tempId = `temp_exp_${Date.now()}`;
      const optExp: ExtraExpense = {
        id: tempId,
        fairId: activeFair.id,
        description: expDesc.trim(),
        category: expCat,
        amount: roundCurrency(amount),
        createdAt: new Date().toISOString(),
      };
      setExpDesc("");
      setExpAmountStr("");
      notify("Gasto extra registrado!");
      await onMutateState(
        (prev) => ({ ...prev, expenses: [optExp, ...prev.expenses] }),
        () =>
          apiRequest<ExtraExpense>("/api/admin/expenses", {
            method: "POST",
            body: JSON.stringify({
              fairId: activeFair.id,
              description: optExp.description,
              category: expCat,
              amount: optExp.amount,
            }),
          }),
        (prev, created) =>
          created?.id
            ? {
                ...prev,
                expenses: prev.expenses.map((ex) =>
                  ex.id === tempId ? created : ex
                ),
              }
            : prev
      );
      return;
    }
    try {
      await apiRequest("/api/admin/expenses", {
        method: "POST",
        body: JSON.stringify({
          fairId: activeFair.id,
          description: expDesc,
          category: expCat,
          amount,
        }),
      });
      setExpDesc("");
      setExpAmountStr("");
      await onRefresh();
      notify("Gasto extra registrado!");
    } catch (err: any) {
      notify(err.message, "error");
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Spend Summary Banner */}
      <div className="bg-white rounded-2xl border border-rose-200/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
        <div>
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-rose-700 block">
            Total Gasto Comprando nesta Feira
          </span>
          <span className="font-mono text-xl sm:text-2xl font-extrabold text-slate-900">
            {formatCurrency(totalFruitsSpent + totalExtrasSpent)}
          </span>
        </div>
        <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
          <span>
            🍎 Frutas: <strong className="font-mono">{formatCurrency(totalFruitsSpent)}</strong>
          </span>
          <span>
            ⛽ Extras: <strong className="font-mono">{formatCurrency(totalExtrasSpent)}</strong>
          </span>
        </div>
      </div>

      {/* Sub-navigation Pills (2x2 on mobile, 4-col on desktop) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-1.5 shadow-2xs grid grid-cols-2 lg:grid-cols-4 gap-1.5">
        <button
          onClick={() => setSubTab("calculator")}
          className={`py-2.5 px-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
            subTab === "calculator"
              ? "bg-brand-leaf text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Calculator size={15} className="shrink-0" />
          <span className="truncate">Lançar Compra</span>
        </button>

        <button
          onClick={() => setSubTab("shopping")}
          className={`py-2.5 px-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
            subTab === "shopping"
              ? "bg-brand-leaf text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <ShoppingCart size={15} className="shrink-0" />
          <span className="truncate">
            Qtd p/ Comprar (
            {
              fruitSummaries.filter(
                (s) => (s.orderedKg > 0 || s.orderedUnits > 0) && !s.shoppingCheckedOk
              ).length
            }
            )
          </span>
        </button>

        <button
          onClick={() => setSubTab("ready_stock")}
          className={`py-2.5 px-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
            subTab === "ready_stock"
              ? "bg-brand-leaf text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <PackageCheck size={15} className="shrink-0" />
          <span className="truncate">Pronta Entrega ({readyStockItems.length})</span>
        </button>

        <button
          onClick={() => setSubTab("losses")}
          className={`py-2.5 px-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
            subTab === "losses"
              ? "bg-brand-leaf text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Receipt size={15} className="shrink-0" />
          <span className="truncate">Gastos & Perdas</span>
        </button>
      </div>

      {/* 1. CALCULADORA DE LOTES */}
      {subTab === "calculator" && (
        <div className="space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="bg-brand-redSoft/60 p-3.5 sm:px-5 sm:py-4 border-b border-brand-red/10 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 bg-white rounded-2xl border border-brand-red/15">
                <button
                  type="button"
                  onClick={() => setBatchMode("kg")}
                  className={`py-2.5 px-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition ${
                    batchMode === "kg"
                      ? "bg-brand-red text-white shadow-xs"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Scale size={15} className="shrink-0" />
                  <span>Por Quilo (kg)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBatchMode("unit")}
                  className={`py-2.5 px-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition ${
                    batchMode === "unit"
                      ? "bg-brand-red text-white shadow-xs"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Package size={15} className="shrink-0" />
                  <span>Por Unidade / Bandeja</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBatchMode("cut");
                    const withStock =
                      wholeFruits.find((wf) => {
                        const sum = fruitSummaries.find((s) => s.fruit.id === wf.id);
                        return (sum?.boughtQtyInSaleUnit || 0) > 0;
                      }) || wholeFruits[0];
                    if (withStock) {
                      setCutSrcId(withStock.id);
                      setCutNewName(`${withStock.name} Cortada`);
                    }
                  }}
                  className={`py-2.5 px-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition ${
                    batchMode === "cut"
                      ? "bg-amber-600 text-white shadow-xs"
                      : "text-amber-900 hover:bg-amber-50"
                  }`}
                >
                  <Scissors size={15} className="shrink-0" />
                  <span>Cortar Fruta Comprada</span>
                </button>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-600 px-1">
                {batchMode === "kg"
                  ? "⚖️ Ideal para frutas no quilo (ex: Banana, Maçã, Laranja): informe só quanto pagou e quantos kg vieram."
                  : batchMode === "unit"
                  ? "📦 Ideal para bandejas/unidades (ex: Morango, Abacaxi) ou se quiser contar quantas frutas vieram dentro da caixa."
                  : "🔪 Use quando pegou uma fruta inteira JÁ COMPRADA hoje (ex: 2 kg de Manga Tommy) para cortar em pacotes (ex: 3 pacotes de 500g) — puxa o peso e o custo sem duplicar seu gasto!"}
              </p>
            </div>

            {batchMode === "cut" ? (
              <form
                onSubmit={handleSaveCutInPurchases}
                className="p-4 sm:p-6 space-y-4 bg-amber-50/25"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      1. Qual fruta inteira já comprada você vai cortar? *
                    </label>
                    <select
                      value={cutSrcId}
                      onChange={(e) => {
                        setCutSrcId(e.target.value);
                        const f = state.fruits.find((x) => x.id === e.target.value);
                        if (f) setCutNewName(`${f.name} Cortada`);
                      }}
                      className="w-full h-12 px-3 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-900"
                    >
                      {wholeFruits.map((wf) => {
                        const sum = fruitSummaries.find((s) => s.fruit.id === wf.id);
                        return (
                          <option key={wf.id} value={wf.id}>
                            {wf.emoji} {wf.name} — Saldo:{" "}
                            {formatQty(
                              sum?.availableReadyStockQty || 0,
                              wf.saleUnit
                            )}
                            {sum?.avgCostInSaleUnit
                              ? ` (${formatCurrency(sum.avgCostInSaleUnit)}/${
                                  SALE_UNIT_SHORT[wf.saleUnit]
                                })`
                              : ""}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      2. Quanto dessa fruta você usou? (
                      {cutSrcSummary
                        ? SALE_UNIT_SHORT[cutSrcSummary.fruit.saleUnit]
                        : "kg"}
                      ) *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cutSrcQtyStr}
                      onChange={(e) => setCutSrcQtyStr(e.target.value)}
                      placeholder="Ex: 2"
                      className="w-full h-12 px-3.5 rounded-xl border border-slate-300 bg-white font-mono text-lg font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div className="sm:col-span-1">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-bold text-slate-700">
                        3. Produto Cortado *
                      </label>
                      {cutFruits.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setCutTargetMode((m) =>
                              m === "existing" ? "new" : "existing"
                            )
                          }
                          className="text-[11px] font-extrabold text-brand-red hover:underline"
                        >
                          {cutTargetMode === "existing"
                            ? "+ Criar nova"
                            : "Usar existente"}
                        </button>
                      )}
                    </div>
                    {cutTargetMode === "existing" && cutFruits.length > 0 ? (
                      <select
                        value={cutTargetId}
                        onChange={(e) => setCutTargetId(e.target.value)}
                        className="w-full h-12 px-3 rounded-xl border border-slate-300 bg-white text-sm font-bold"
                      >
                        {cutFruits.map((cf) => (
                          <option key={cf.id} value={cf.id}>
                            {cf.emoji} {cf.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={cutNewName}
                        onChange={(e) => setCutNewName(e.target.value)}
                        placeholder="Ex: Manga Tommy Cortada"
                        className="w-full h-12 px-3 rounded-xl border border-slate-300 bg-white text-sm font-bold"
                      />
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      4. Renderam quantos pacotes? *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cutYieldStr}
                      onChange={(e) => setCutYieldStr(e.target.value)}
                      placeholder="Ex: 3"
                      className="w-full h-12 px-3.5 rounded-xl border border-slate-300 bg-white font-mono text-lg font-bold"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Peso pct
                      </label>
                      <input
                        type="text"
                        value={cutPortionStr}
                        onChange={(e) => setCutPortionStr(e.target.value)}
                        placeholder="500g"
                        className="w-full h-12 px-3 rounded-xl border border-slate-300 bg-white text-sm font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Venda/pct (R$)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={cutSalePriceStr}
                        onChange={(e) => setCutSalePriceStr(e.target.value)}
                        placeholder="Ex: 6,00"
                        className="w-full h-12 px-3 rounded-xl border border-slate-300 bg-white font-mono text-sm font-bold"
                      />
                    </div>
                  </div>
                </div>

                {liveCutCalc && (
                  <div className="bg-emerald-50 border-2 border-emerald-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-extrabold uppercase text-emerald-900">
                        Custo Real por Pacote Cortado
                      </p>
                      <p className="font-mono text-2xl font-extrabold text-brand-leaf">
                        {liveCutCalc.costPerPack !== null
                          ? `${formatCurrency(liveCutCalc.costPerPack)} / cortada`
                          : "Lance primeiro a compra da fruta inteira"}
                      </p>
                      {liveCutCalc.totalPulledCost !== null && (
                        <p className="text-xs text-emerald-800">
                          Puxando {formatCurrency(liveCutCalc.totalPulledCost)} da fruta inteira (não soma gasto extra no caixa!)
                        </p>
                      )}
                    </div>
                    {liveCutCalc.suggested !== null && (
                      <button
                        type="button"
                        onClick={() =>
                          setCutSalePriceStr(
                            String(liveCutCalc.suggested).replace(".", ",")
                          )
                        }
                        className="px-3 py-2 rounded-xl bg-white border border-emerald-300 text-brand-red font-bold text-xs shrink-0"
                      >
                        Usar venda sugerida ({formatCurrency(liveCutCalc.suggested)})
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={savingCut}
                  className="w-full h-12 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm sm:text-base shadow-md transition disabled:opacity-50"
                >
                  {savingCut
                    ? "Registrando corte..."
                    : "Puxar do Estoque e Gerar Pacotes Cortados"}
                </button>
              </form>
            ) : (
            <form onSubmit={handleSaveBatch} className="p-4 sm:p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div className="md:col-span-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700">
                      Qual fruta você comprou?
                    </label>
                    <button
                      type="button"
                      onClick={() => setQuickFruitOpen(true)}
                      className="text-xs font-extrabold text-brand-red hover:underline flex items-center gap-0.5"
                    >
                      <Plus size={13} /> Nova fruta rápida
                    </button>
                  </div>
                  <div className="relative">
                    <Search
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                    />
                    <input
                      type="text"
                      value={fruitPickerSearch}
                      onChange={(e) => {
                        setFruitPickerSearch(e.target.value);
                        const q = normalizeText(e.target.value);
                        if (q) {
                          const first = activeFruits.find((f) =>
                            normalizeText(f.name).includes(q)
                          );
                          if (first) {
                            setSelectedFruitId(first.id);
                            setBatchMode(first.saleUnit === "kg" ? "kg" : "unit");
                          }
                        }
                      }}
                      placeholder="Pesquisar fruta rápido (ex: digite 'man' p/ Manga)..."
                      className="w-full h-9 pl-8 pr-7 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                    />
                    {fruitPickerSearch && (
                      <button
                        type="button"
                        onClick={() => setFruitPickerSearch("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                  <select
                    value={selectedFruit?.id || ""}
                    onChange={(e) => {
                      const f = state.fruits.find((x) => x.id === e.target.value);
                      setSelectedFruitId(e.target.value);
                      if (f) {
                        setBatchMode(f.saleUnit === "kg" ? "kg" : "unit");
                      }
                    }}
                    className="w-full h-12 px-3 rounded-xl border border-slate-300 bg-slate-50/70 text-sm sm:text-base font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-emerald"
                  >
                    {filteredPickerFruits.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.emoji} {f.name} (venda por {SALE_UNIT_SHORT[f.saleUnit]})
                      </option>
                    ))}
                  </select>
                  {selectedSummary && selectedSummary.targetBuyQty > 0 && (
                    <p className="mt-1 text-xs text-slate-600">
                      📌 Pedidos + extra:{" "}
                      <strong>
                        {formatQty(
                          selectedSummary.targetBuyQty,
                          selectedSummary.fruit.saleUnit
                        )}
                      </strong>{" "}
                      · Já comprado:{" "}
                      <strong>
                        {formatQty(
                          selectedSummary.boughtQtyInSaleUnit,
                          selectedSummary.fruit.saleUnit
                        )}
                      </strong>
                    </p>
                  )}

                  {/* Ceasa Price Ceiling Traffic-Light & Historical Box Benchmark */}
                  {selectedFruit && selectedFruitHistoryAndCeiling && (
                    <div className="mt-1.5 rounded-xl bg-slate-50 border border-slate-200/90 px-3 py-2 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {selectedFruitHistoryAndCeiling.maxBuyCeiling !==
                        null ? (
                          <span className="font-bold text-emerald-900">
                            🎯 Preço-Teto Ceasa (
                            {selectedFruitHistoryAndCeiling.marginPct}% mkp):{" "}
                            <strong className="font-mono text-brand-leaf">
                              até{" "}
                              {formatCurrency(
                                selectedFruitHistoryAndCeiling.maxBuyCeiling
                              )}
                              /{SALE_UNIT_SHORT[selectedFruit.saleUnit]}
                            </strong>
                          </span>
                        ) : (
                          <span className="text-slate-500">
                            💡 Fruta com preço a definir após a compra
                          </span>
                        )}

                        {liveCalc &&
                          selectedFruitHistoryAndCeiling.maxBuyCeiling !==
                            null &&
                          (() => {
                            const curUnitCost =
                              selectedFruit.saleUnit === "kg"
                                ? liveCalc.costPerKg
                                : liveCalc.costPerUnit;
                            if (!curUnitCost) return null;
                            const withinCeiling =
                              curUnitCost <=
                              selectedFruitHistoryAndCeiling.maxBuyCeiling *
                                1.02;
                            return (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                  withinCeiling
                                    ? "bg-emerald-100 text-emerald-900"
                                    : "bg-amber-100 text-amber-950"
                                }`}
                              >
                                {withinCeiling
                                  ? "🟢 Dentro do teto!"
                                  : "🟡 Acima do teto (considere ajustar venda)"}
                              </span>
                            );
                          })()}
                      </div>

                      {selectedFruitHistoryAndCeiling.lastEntry && (
                        <p className="text-[11px] text-slate-500">
                          📊 Última compra:{" "}
                          <strong className="font-mono text-slate-700">
                            {formatCurrency(
                              selectedFruitHistoryAndCeiling.lastEntry.cost
                            )}
                            /{SALE_UNIT_SHORT[selectedFruit.saleUnit]}
                          </strong>
                          {selectedFruitHistoryAndCeiling.lastEntry.supplier
                            ? ` (${selectedFruitHistoryAndCeiling.lastEntry.supplier})`
                            : ""}
                          {selectedFruitHistoryAndCeiling.samplesCount > 1 &&
                          selectedFruitHistoryAndCeiling.avgRecent
                            ? ` · Média recente: ${formatCurrency(
                                selectedFruitHistoryAndCeiling.avgRecent
                              )}`
                            : ""}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Fornecedor / Boxe (memória automática)
                  </label>
                  <input
                    type="text"
                    list="ceasa-suppliers-list"
                    value={supplier}
                    onChange={(e) => setSupplier(e.target.value)}
                    placeholder="Ex: Boxe 14 CEASA"
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-sm"
                  />
                  {knownSuppliers.length > 0 && (
                    <datalist id="ceasa-suppliers-list">
                      {knownSuppliers.map((sup) => (
                        <option key={sup} value={sup} />
                      ))}
                    </datalist>
                  )}
                </div>
              </div>

              {batchMode === "unit" ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Quantas{" "}
                      {selectedFruit
                        ? SALE_UNIT_SHORT[selectedFruit.saleUnit] === "kg"
                          ? "frutas vieram na caixa"
                          : `${SALE_UNIT_SHORT[selectedFruit.saleUnit]} comprou`
                        : "unidades comprou"}{" "}
                      *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={qtyUnitsStr}
                      onChange={(e) => setQtyUnitsStr(e.target.value)}
                      placeholder="Ex: 12"
                      className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-lg font-mono font-bold text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Quanto Pagou no Total (R$) *
                    </label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-semibold">
                        R$
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={totalPriceStr}
                        onChange={(e) => setTotalPriceStr(e.target.value)}
                        placeholder="0,00"
                        className="w-full h-12 pl-10 pr-3.5 rounded-xl border border-slate-300 text-lg font-mono font-bold text-slate-900"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Peso Total do Lote (kg){" "}
                      <span className="font-normal text-slate-400">
                        {selectedFruit?.saleUnit === "kg" ? "*" : "(opcional)"}
                      </span>
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={weightKgStr}
                        onChange={(e) => setWeightKgStr(e.target.value)}
                        placeholder="Ex: 9,450"
                        className="w-full h-12 pl-3.5 pr-10 rounded-xl border border-slate-300 text-lg font-mono font-bold text-slate-900"
                      />
                      <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm">
                        kg
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Quanto Pagou no Total (R$) *
                    </label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-semibold">
                        R$
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={totalPriceStr}
                        onChange={(e) => setTotalPriceStr(e.target.value)}
                        placeholder="0,00"
                        className="w-full h-12 pl-10 pr-3.5 rounded-xl border border-slate-300 text-lg font-mono font-bold text-slate-900"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Peso Comprado (kg) *
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={weightKgStr}
                        onChange={(e) => setWeightKgStr(e.target.value)}
                        placeholder="Ex: 15,000"
                        className="w-full h-12 pl-3.5 pr-10 rounded-xl border border-slate-300 text-lg font-mono font-bold text-slate-900"
                      />
                      <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm">
                        kg
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Quick Plastic Crate Tare Discount Pills (-1kg, -1.5kg, -2kg) */}
              {(batchMode === "kg" || weightKgStr.trim().length > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2 text-xs">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-slate-600">
                      ⚖️ Descontar Tara da Caixa Plástica:
                    </span>
                    {[0, 1, 1.5, 2].map((tVal) => (
                      <button
                        key={tVal}
                        type="button"
                        onClick={() => setTareKg(tVal)}
                        className={`px-2.5 py-1 rounded-lg font-mono font-extrabold text-[11px] transition ${
                          tareKg === tVal
                            ? "bg-slate-900 text-white"
                            : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {tVal === 0
                          ? "Sem tara"
                          : `-${String(tVal).replace(".", ",")} kg`}
                      </button>
                    ))}
                  </div>
                  {tareKg > 0 && liveCalc?.rawWeight && liveCalc.netWeight && (
                    <span className="font-mono font-bold text-brand-leaf">
                      Bruto {formatWeightKg(liveCalc.rawWeight)} − Tara{" "}
                      {formatWeightKg(tareKg)} ={" "}
                      <strong>{formatWeightKg(liveCalc.netWeight)} reais</strong>
                    </span>
                  )}
                </div>
              )}

              {/* Live Calculation Result */}
              {liveCalc ? (
                <div className="bg-emerald-50/90 border-2 border-emerald-200 rounded-2xl p-4 sm:p-5 space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {liveCalc.costPerKg !== null && (
                      <div>
                        <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-900">
                          Saiu por Quilo
                        </p>
                        <p className="font-mono text-2xl sm:text-3xl font-extrabold text-brand-leaf">
                          {formatCurrency(liveCalc.costPerKg)}
                        </p>
                      </div>
                    )}
                    {liveCalc.costPerUnit !== null && (
                      <div>
                        <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-900">
                          Saiu por{" "}
                          {selectedFruit &&
                          SALE_UNIT_SHORT[selectedFruit.saleUnit] !== "kg"
                            ? SALE_UNIT_SHORT[selectedFruit.saleUnit]
                            : "Unidade"}
                        </p>
                        <p className="font-mono text-2xl sm:text-3xl font-extrabold text-brand-leaf">
                          {formatCurrency(liveCalc.costPerUnit)}
                        </p>
                        {liveCalc.avgWeightPerUnit !== null && (
                          <p className="text-xs text-emerald-800">
                            Média: {formatWeightKg(liveCalc.avgWeightPerUnit)}/un
                          </p>
                        )}
                      </div>
                    )}
                    {liveCalc.suggestedPrice !== null && selectedFruit && (
                      <div className="bg-white rounded-xl p-3 border border-emerald-200">
                        <p className="text-[11px] font-extrabold uppercase text-slate-600">
                          Sugestão de Venda (+{liveCalc.marginPct}%)
                        </p>
                        <p className="font-mono text-xl sm:text-2xl font-extrabold text-brand-red">
                          {formatCurrency(liveCalc.suggestedPrice)}/
                          {SALE_UNIT_SHORT[selectedFruit.saleUnit]}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Atual:{" "}
                          {selectedFruit.salePrice !== null
                            ? formatCurrency(selectedFruit.salePrice)
                            : "A definir"}
                        </p>
                      </div>
                    )}
                  </div>

                  {liveCalc.suggestedPrice !== null && (
                    <label className="flex items-start sm:items-center gap-2.5 text-xs sm:text-sm font-semibold text-emerald-950 cursor-pointer pt-2.5 border-t border-emerald-200/70">
                      <input
                        type="checkbox"
                        checked={applySuggestedOnSave}
                        onChange={(e) => setApplySuggestedOnSave(e.target.checked)}
                        className="w-4 h-4 mt-0.5 sm:mt-0 rounded shrink-0"
                      />
                      <span>
                        Já definir preço de venda de <strong>{selectedFruit?.name}</strong> por{" "}
                        <strong>{formatCurrency(liveCalc.suggestedPrice)}</strong>
                      </span>
                    </label>
                  )}
                </div>
              ) : (
                <div className="bg-slate-50 border border-dashed border-slate-300 rounded-2xl p-5 text-center text-slate-500 text-xs sm:text-sm font-medium">
                  Digite quanto pagou e o peso/quantidade para ver na hora o custo unitário e por quilo.
                </div>
              )}

              <button
                type="submit"
                disabled={!liveCalc || savingBatch}
                className="w-full h-12 sm:h-13 rounded-2xl bg-brand-leaf hover:bg-brand-emerald text-white font-bold text-sm sm:text-base shadow-md transition disabled:opacity-50"
              >
                {savingBatch ? "Salvando..." : "Salvar Compra na Feira"}
              </button>
            </form>
            )}
          </div>

          {/* Weighted Average Summary */}
          {fruitSummaries.some((s) => s.batchCount > 0) && (
            <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3">
              <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
                <Sparkles size={18} className="text-brand-red" />
                Resumo do Que Já Compramos Hoje
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {fruitSummaries
                  .filter((s) => s.batchCount > 0)
                  .map((s) => (
                    <div
                      key={s.fruit.id}
                      className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-sm text-slate-900 truncate">
                            {s.fruit.emoji} {s.fruit.name}
                          </span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 shrink-0">
                            {s.batchCount}x
                          </span>
                          {s.prepCount === 0 && (
                            <button
                              type="button"
                              onClick={() => openEditForFruitSummary(s.fruit.id)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-brand-leaf hover:bg-emerald-100/70 transition shrink-0"
                              title="Ajustar compra lançada"
                            >
                              <Edit3 size={14} />
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {s.producedFromPrepQty > 0 ? "Custo puxado" : "Gastei"}:{" "}
                          <strong>{formatCurrency(s.totalBatchSpend)}</strong> (
                          {formatQty(s.boughtQtyInSaleUnit, s.fruit.saleUnit)})
                        </p>
                        {s.pulledForPrepQty > 0 && (
                          <p className="text-[11px] text-amber-800 font-semibold">
                            🔪 Puxou {formatQty(s.pulledForPrepQty, s.fruit.saleUnit)} p/ cortar (Original: {formatQty(s.rawBoughtQtyInSaleUnit, s.fruit.saleUnit)})
                          </p>
                        )}
                        <p className="text-xs text-slate-600">
                          Venda:{" "}
                          <strong className="text-slate-900">
                            {s.activeSalePrice !== null
                              ? `${formatCurrency(s.activeSalePrice)}/${
                                  SALE_UNIT_SHORT[s.fruit.saleUnit]
                                }`
                              : "Não definido"}
                          </strong>
                        </p>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        <p className="text-[10px] uppercase font-bold text-slate-500">
                          Custo/{SALE_UNIT_SHORT[s.fruit.saleUnit]}
                        </p>
                        <p className="font-mono text-base sm:text-lg font-extrabold text-brand-leaf leading-none">
                          {formatCurrency(s.avgCostInSaleUnit)}
                        </p>
                        {s.suggestedSalePrice !== null &&
                          s.activeSalePrice !== s.suggestedSalePrice && (
                            <button
                              type="button"
                              onClick={() => handleApplySuggestedPriceFromSummary(s)}
                              className="text-[11px] font-bold text-brand-red hover:underline block ml-auto"
                            >
                              Vender a {formatCurrency(s.suggestedSalePrice)}
                            </button>
                          )}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* Prep Conversions List (Cortes Realizados) */}
          {fairPreps.length > 0 && (
            <div className="bg-amber-50/60 rounded-3xl border border-amber-200 p-4 sm:p-5 space-y-2.5">
              <h3 className="font-display font-bold text-sm sm:text-base text-amber-950 flex items-center gap-2">
                <Scissors size={17} className="text-brand-red" />
                Cortes Realizados Hoje (Puxados do Estoque Inteiro)
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {fairPreps.map((p) => (
                  <div
                    key={p.id}
                    className="bg-white rounded-2xl border border-amber-200/90 p-3.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900 text-sm">
                        🔪 {p.targetFruitName}{" "}
                        {p.portionDesc ? `(${p.portionDesc})` : ""}
                      </p>
                      <p className="text-slate-600 mt-0.5">
                        Usou <strong>{formatQty(p.sourceQtyUsed, p.sourceUnit)}</strong> de{" "}
                        <strong>{p.sourceFruitName}</strong> → gerou{" "}
                        <strong>{p.yieldQty} pacotes</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        if (
                          !window.confirm(
                            `Desfazer este corte e devolver ${formatQty(
                              p.sourceQtyUsed,
                              p.sourceUnit
                            )} para ${p.sourceFruitName}?`
                          )
                        ) {
                          return;
                        }
                        await apiRequest(`/api/admin/preps/${p.id}`, {
                          method: "DELETE",
                        });
                        await onRefresh();
                        notify("Corte desfeito — estoque devolvido à fruta inteira!");
                      }}
                      className="p-2 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                      title="Desfazer corte"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Batch History Columns */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 flex items-center gap-2">
                  <Package size={17} className="text-brand-red" />
                  Compras por Unidade/Caixa ({unitBatches.length})
                </h3>
                {unitBatches.length > 0 && (
                  <button
                    onClick={() => handleClearBatches("unit")}
                    className="text-xs font-bold text-slate-500 hover:text-red-600 flex items-center gap-1"
                  >
                    <Trash2 size={14} /> Limpar
                  </button>
                )}
              </div>

              {unitBatches.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500">
                  Nenhuma compra por unidade lançada.
                </div>
              ) : (
                <div className="space-y-2">
                  {unitBatches.map((b) => (
                    <div
                      key={b.id}
                      className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="min-w-0">
                          <span className="font-bold text-sm text-slate-900">
                            {b.fruitName}
                          </span>
                          {b.supplier && (
                            <span className="ml-1.5 text-xs text-slate-500">
                              • {b.supplier}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditBatchModal(b)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-brand-leaf hover:bg-emerald-50"
                            title="Ajustar este lote"
                          >
                            <Edit3 size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteBatch(b.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                            title="Excluir lote"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-slate-100">
                        <div>
                          <span className="text-slate-500 block text-[10px]">Qtd</span>
                          <span className="font-mono font-bold text-slate-800">
                            {b.quantityUnits} {SALE_UNIT_SHORT[b.saleUnit]}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px]">Gastei</span>
                          <span className="font-mono font-bold text-rose-700">
                            {formatCurrency(b.totalPrice)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-500 block text-[10px]">Custo Un.</span>
                          <span className="font-mono font-extrabold text-brand-leaf">
                            {formatCurrency(b.costPerUnit)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 flex items-center gap-2">
                  <Scale size={17} className="text-brand-red" />
                  Compras por Quilo ({kgBatches.length})
                </h3>
                {kgBatches.length > 0 && (
                  <button
                    onClick={() => handleClearBatches("kg")}
                    className="text-xs font-bold text-slate-500 hover:text-red-600 flex items-center gap-1"
                  >
                    <Trash2 size={14} /> Limpar
                  </button>
                )}
              </div>

              {kgBatches.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500">
                  Nenhuma compra por quilo lançada.
                </div>
              ) : (
                <div className="space-y-2">
                  {kgBatches.map((b) => (
                    <div
                      key={b.id}
                      className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="min-w-0">
                          <span className="font-bold text-sm text-slate-900">
                            {b.fruitName}
                          </span>
                          {b.supplier && (
                            <span className="ml-1.5 text-xs text-slate-500">
                              • {b.supplier}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditBatchModal(b)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-brand-leaf hover:bg-emerald-50"
                            title="Ajustar este lote"
                          >
                            <Edit3 size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteBatch(b.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                            title="Excluir lote"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-slate-100">
                        <div>
                          <span className="text-slate-500 block text-[10px]">Peso</span>
                          <span className="font-mono font-bold text-slate-800">
                            {formatWeightKg(b.weightKg)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px]">Gastei</span>
                          <span className="font-mono font-bold text-rose-700">
                            {formatCurrency(b.totalPrice)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-500 block text-[10px]">Custo/kg</span>
                          <span className="font-mono font-extrabold text-brand-leaf">
                            {formatCurrency(b.costPerKg)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. QUANTIDADE DE PRODUTOS PARA COMPRAR (IGUAL À PLANILHA EXCEL!) */}
      {subTab === "shopping" && (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-bold text-base sm:text-lg text-slate-900">
                Quantidade de Produtos para Comprar
              </h3>
              <p className="text-xs text-slate-500">
                Soma automática dos pedidos em <strong>kg</strong> e em <strong>unidades</strong>. Toque em <strong>OK</strong> conforme for colocando no carrinho na Ceasa!
              </p>
            </div>
            <button
              onClick={() => {
                const text = buildShoppingListWhatsApp(fruitSummaries, activeFair);
                navigator.clipboard.writeText(text).then(() => {
                  setCopiedShopList(true);
                  notify("Lista de compras copiada para o WhatsApp!");
                  setTimeout(() => setCopiedShopList(false), 2500);
                });
              }}
              className="w-full sm:w-auto h-10 px-4 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0"
            >
              {copiedShopList ? <Check size={15} /> : <Copy size={15} />}
              <span>{copiedShopList ? "Lista Copiada!" : "Copiar Lista p/ WhatsApp"}</span>
            </button>
          </div>

          {/* Search + Ceasa Sector/Category Filter Pills */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={shoppingSearch}
                onChange={(e) => setShoppingSearch(e.target.value)}
                placeholder="Pesquisar fruta na lista de compras..."
                className="w-full h-10 pl-9 pr-8 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm"
              />
              {shoppingSearch && (
                <button
                  type="button"
                  onClick={() => setShoppingSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                  { id: "all", label: "Todos os Setores" },
                  { id: "frutas_dia", label: "🍌 Frutas do Dia" },
                  { id: "tropicais", label: "🥭 Tropicais" },
                  { id: "citricas", label: "🍊 Cítricas" },
                  { id: "especiais", label: "🍓 Especiais / Bandejas" },
                ].map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setShoppingCategory(cat.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-extrabold shrink-0 transition ${
                      shoppingCategory === cat.id
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyMissingFilter}
                  onChange={(e) => setOnlyMissingFilter(e.target.checked)}
                  className="rounded text-brand-leaf focus:ring-brand-leaf"
                />
                <span>Mostrar só o que falta comprar</span>
              </label>
            </div>
          </div>

          {/* Excel-Style Compact & Mobile-Friendly Table + 1-Tap Inline Quick Buy */}
          <div className="rounded-2xl border border-slate-200 overflow-hidden">
            <div className="grid grid-cols-12 text-[10px] sm:text-xs font-extrabold uppercase tracking-wider border-b border-slate-200">
              <div className="col-span-5 bg-emerald-100/80 text-emerald-950 px-2.5 sm:px-3.5 py-2.5">
                Frutas
              </div>
              <div className="col-span-2 bg-amber-200/85 text-amber-950 px-1.5 py-2.5 text-center">
                Qtd / kg
              </div>
              <div className="col-span-2 bg-sky-200/85 text-sky-950 px-1.5 py-2.5 text-center">
                Qtd / unid.
              </div>
              <div className="col-span-3 bg-slate-100 text-slate-700 px-1.5 py-2.5 text-center">
                Lançar / OK
              </div>
            </div>

            <div className="divide-y divide-slate-200/70">
              {fruitSummaries
                .filter((s) => {
                  if (
                    shoppingCategory !== "all" &&
                    s.fruit.category !== shoppingCategory
                  ) {
                    return false;
                  }
                  if (
                    onlyMissingFilter &&
                    !(
                      (s.orderedKg > 0 ||
                        s.orderedUnits > 0 ||
                        s.missingToBuyQty > 0) &&
                      !s.shoppingCheckedOk
                    )
                  ) {
                    return false;
                  }
                  if (shoppingSearch.trim()) {
                    return normalizeText(s.fruit.name).includes(
                      normalizeText(shoppingSearch)
                    );
                  }
                  return true;
                })
                .map((s) => {
                  const hasDemand = s.orderedKg > 0 || s.orderedUnits > 0;
                  const isInlineOpen = inlineBuyFruitId === s.fruit.id;
                  const targetMkp =
                    s.fruit.targetMarginPercent ??
                    state.settings.defaultMarginPercent;
                  const ceiling =
                    s.fruit.salePrice && s.fruit.salePrice > 0
                      ? roundCurrency(
                          s.fruit.salePrice / (1 + targetMkp / 100)
                        )
                      : null;

                  return (
                    <div key={s.fruit.id}>
                      <div
                        className={`grid grid-cols-12 items-stretch text-xs sm:text-sm transition ${
                          s.shoppingCheckedOk ? "opacity-65" : ""
                        }`}
                      >
                        <div
                          onClick={() => jumpToFruitCalculator(s.fruit.id)}
                          className="col-span-5 bg-emerald-50/70 hover:bg-emerald-100/60 cursor-pointer px-2.5 sm:px-3.5 py-2.5 flex flex-col justify-center min-w-0"
                          title="Toque para abrir na calculadora completa"
                        >
                          <span
                            className={`font-bold text-slate-900 truncate ${
                              s.shoppingCheckedOk ? "line-through" : ""
                            }`}
                          >
                            {s.fruit.emoji} {s.fruit.name}
                          </span>
                          {s.boughtQtyInSaleUnit > 0 ? (
                            <span className="text-[10px] font-semibold text-brand-leaf">
                              Já lançado: {formatCurrency(s.avgCostInSaleUnit)}/
                              {SALE_UNIT_SHORT[s.fruit.saleUnit]}
                            </span>
                          ) : ceiling ? (
                            <span className="text-[10px] text-emerald-800 font-semibold">
                              🎯 Teto: {formatCurrency(ceiling)}/
                              {SALE_UNIT_SHORT[s.fruit.saleUnit]}
                            </span>
                          ) : hasDemand ? (
                            <span className="text-[10px] text-rose-700 font-semibold">
                              Pendente de compra
                            </span>
                          ) : null}
                        </div>

                        <div className="col-span-2 bg-amber-100/55 flex items-center justify-center font-mono font-extrabold text-slate-900 px-1">
                          {s.orderedKg > 0 ? s.orderedKg : ""}
                        </div>

                        <div className="col-span-2 bg-sky-100/60 flex items-center justify-center font-mono font-extrabold text-slate-900 px-1">
                          {s.orderedUnits > 0 ? s.orderedUnits : ""}
                        </div>

                        <div className="col-span-3 bg-white flex items-center justify-center gap-1 p-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (isInlineOpen) {
                                setInlineBuyFruitId(null);
                              } else {
                                setInlineBuyFruitId(s.fruit.id);
                                const suggestedQty =
                                  s.missingToBuyQty > 0
                                    ? s.missingToBuyQty
                                    : s.orderedKg > 0
                                    ? s.orderedKg
                                    : s.orderedUnits > 0
                                    ? s.orderedUnits
                                    : 1;
                                setInlineBuyQtyStr(
                                  String(suggestedQty).replace(".", ",")
                                );
                                setInlineBuyPriceStr("");
                              }
                            }}
                            title="Lançar compra aqui mesmo sem sair da lista"
                            className={`h-8 px-2 rounded-lg text-[11px] font-extrabold transition ${
                              isInlineOpen
                                ? "bg-slate-900 text-white"
                                : "bg-emerald-50 border border-emerald-200 text-brand-leaf hover:bg-emerald-100"
                            }`}
                          >
                            +R$
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              handleToggleShoppingOk(
                                s.fruit.id,
                                s.shoppingCheckedOk
                              )
                            }
                            className={`flex-1 h-8 rounded-lg text-xs font-extrabold transition ${
                              s.shoppingCheckedOk
                                ? "bg-brand-emerald text-white shadow-2xs"
                                : hasDemand
                                ? "border-2 border-slate-300 text-slate-500 hover:border-brand-emerald"
                                : "border border-slate-200 text-slate-300"
                            }`}
                          >
                            {s.shoppingCheckedOk ? "ok ✓" : "ok"}
                          </button>
                          <button
                            type="button"
                            disabled={markingOutOfStockId === s.fruit.id}
                            onClick={() =>
                              handleMarkOutOfStock(
                                s.fruit.id,
                                s.fruit.name,
                                s.fruit.emoji
                              )
                            }
                            title="Faltou na Ceasa: marcar 'Em falta' nos pedidos e ocultar do Cardápio"
                            className="h-8 px-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-[10px] font-extrabold flex items-center justify-center shrink-0 transition"
                          >
                            <Ban size={12} />
                          </button>
                        </div>
                      </div>

                      {/* Inline Quick-Buy Drawer inside Shopping List */}
                      {isInlineOpen && (
                        <div className="bg-emerald-50/90 border-t border-emerald-200 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                          <span className="font-extrabold text-emerald-950 shrink-0">
                            ⚡ Compra rápida ({s.fruit.name}):
                          </span>
                          <div className="grid grid-cols-3 sm:flex items-center gap-1.5 flex-1">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={inlineBuyQtyStr}
                              onChange={(e) =>
                                setInlineBuyQtyStr(e.target.value)
                              }
                              placeholder={`Qtd (${
                                SALE_UNIT_SHORT[s.fruit.saleUnit]
                              })`}
                              className="h-8 px-2.5 rounded-lg border border-emerald-300 bg-white font-mono font-bold sm:w-28"
                            />
                            <input
                              type="text"
                              inputMode="decimal"
                              value={inlineBuyPriceStr}
                              onChange={(e) =>
                                setInlineBuyPriceStr(e.target.value)
                              }
                              placeholder="Total R$"
                              className="h-8 px-2.5 rounded-lg border border-emerald-300 bg-white font-mono font-bold sm:w-28"
                            />
                            <input
                              type="text"
                              list="ceasa-suppliers-list"
                              value={inlineBuySupplier}
                              onChange={(e) =>
                                setInlineBuySupplier(e.target.value)
                              }
                              placeholder="Boxe (opc.)"
                              className="h-8 px-2.5 rounded-lg border border-emerald-300 bg-white sm:flex-1"
                            />
                          </div>
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInlineBuyFruitId(null)}
                              className="h-8 px-2.5 rounded-lg text-slate-600 font-bold"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={savingInlineBuy}
                              onClick={() => handleSaveInlineShoppingBuy(s)}
                              className="h-8 px-3 rounded-lg bg-brand-leaf hover:bg-brand-emerald text-white font-extrabold"
                            >
                              {savingInlineBuy ? "..." : "Salvar + OK ✓"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* 3. SALDO DE PRONTA ENTREGA */}
      {subTab === "ready_stock" && (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-bold text-base sm:text-lg text-slate-900">
                Sobra Disponível na Pronta Entrega
              </h3>
              <p className="text-xs text-slate-500">
                Tudo o que vocês compraram a mais e ainda não foi pedido pelos clientes.
              </p>
            </div>
            {readyStockItems.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={generatingStoryPng}
                  onClick={async () => {
                    setGeneratingStoryPng(true);
                    try {
                      await downloadReadyStockStoryPng({
                        storeName: state.settings.storeName,
                        whatsapp: state.settings.whatsapp,
                        fairName: activeFair.name,
                        items: readyStockItems,
                      });
                      notify(
                        "🎨 Arte para Status do WhatsApp / Stories baixada!"
                      );
                    } catch (err: any) {
                      notify(
                        err?.message || "Erro ao gerar arte de Pronta Entrega.",
                        "error"
                      );
                    } finally {
                      setGeneratingStoryPng(false);
                    }
                  }}
                  className="w-full sm:w-auto h-10 px-4 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-extrabold flex items-center justify-center gap-1.5"
                >
                  <ImageDown size={15} />
                  <span>
                    {generatingStoryPng
                      ? "Gerando Arte..."
                      : "🎨 Baixar Arte p/ Status / Stories"}
                  </span>
                </button>

                <button
                  onClick={() => {
                    const text = buildReadyStockWhatsApp(
                      fruitSummaries,
                      activeFair,
                      state.settings,
                      `${window.location.origin}/cardapio`
                    );
                    navigator.clipboard.writeText(text).then(() => {
                      setCopiedReadyStock(true);
                      notify("Anúncio de Pronta Entrega copiado!");
                      setTimeout(() => setCopiedReadyStock(false), 2500);
                    });
                  }}
                  className="w-full sm:w-auto h-10 px-4 rounded-xl bg-brand-red hover:bg-brand-redDark text-white text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  {copiedReadyStock ? <Check size={15} /> : <Copy size={15} />}
                  <span>
                    {copiedReadyStock
                      ? "Anúncio Copiado!"
                      : "Copiar Texto p/ WhatsApp"}
                  </span>
                </button>
              </div>
            )}
          </div>

          {readyStockItems.length === 0 ? (
            <div className="border border-dashed border-slate-300 rounded-2xl p-7 text-center text-xs sm:text-sm text-slate-500">
              Nenhuma fruta sobrando no momento. Assim que vocês lançarem compras maiores que os pedidos, a sobra aparece aqui!
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {readyStockItems.map((s) => {
                const salePrice = s.activeSalePrice ?? s.suggestedSalePrice;
                return (
                  <div
                    key={s.fruit.id}
                    className="p-4 rounded-2xl border border-lime-300 bg-lime-50/40 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-display font-bold text-base text-slate-900">
                          {s.fruit.emoji} {s.fruit.name}
                        </p>
                        <p className="text-xs text-slate-600">
                          Comprado: {formatQty(s.boughtQtyInSaleUnit, s.fruit.saleUnit)} · Vendido:{" "}
                          {formatQty(s.totalCommittedQty, s.fruit.saleUnit)}
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-xl bg-brand-leaf text-white font-mono text-xs font-extrabold shrink-0">
                        {formatQty(s.availableReadyStockQty, s.fruit.saleUnit)}
                      </span>
                    </div>
                    <div className="pt-2 border-t border-lime-200/80 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="text-slate-600">Venda: </span>
                        <span className="font-mono font-bold text-brand-red">
                          {salePrice !== null
                            ? `${formatCurrency(salePrice)}/${SALE_UNIT_SHORT[s.fruit.saleUnit]}`
                            : "Definir preço"}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setFlashSaleSummary(s);
                          setFlashQtyStr(
                            String(
                              Math.min(1, s.availableReadyStockQty)
                            ).replace(".", ",")
                          );
                          setFlashCustomerName("");
                          setFlashCustomerPhone("");
                          setFlashFulfillment("pickup");
                          setFlashPaidNow(false);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-extrabold inline-flex items-center gap-1"
                      >
                        <Zap size={12} className="text-amber-300" />
                        Vender Sobra
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 4. GASTOS EXTRAS & QUEBRAS */}
      {subTab === "losses" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Extra Expenses first because it directly affects "Quanto Gastei"! */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex items-center gap-2">
              <Receipt size={19} className="text-brand-red shrink-0" />
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Gastos Extras da Feira (Gasolina, Sacolas...)
                </h3>
                <p className="text-xs text-slate-500">
                  Entra direto na conta de <strong>Quanto Gastei Comprando</strong>.
                </p>
              </div>
            </div>

            <form
              onSubmit={handleAddExpense}
              className="space-y-3 bg-slate-50 p-3.5 rounded-2xl"
            >
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  O que foi pago?
                </label>
                <input
                  type="text"
                  value={expDesc}
                  onChange={(e) => setExpDesc(e.target.value)}
                  placeholder="Ex: Gasolina CEASA + sacolinhas"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Tipo
                  </label>
                  <select
                    value={expCat}
                    onChange={(e) => setExpCat(e.target.value as any)}
                    className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                  >
                    {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Valor (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={expAmountStr}
                    onChange={(e) => setExpAmountStr(e.target.value)}
                    placeholder="0,00"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full h-10 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Plus size={15} /> Adicionar Gasto Extra
              </button>
            </form>

            <div className="space-y-2">
              {fairExpenses.map((e) => (
                <div
                  key={e.id}
                  className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs"
                >
                  <div>
                    <p className="font-bold text-slate-800">{e.description}</p>
                    <p className="text-slate-500">{EXPENSE_CATEGORY_LABELS[e.category]}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-red-600">
                      {formatCurrency(e.amount)}
                    </span>
                    <button
                      onClick={async () => {
                        await apiRequest(`/api/admin/expenses/${e.id}`, {
                          method: "DELETE",
                        });
                        await onRefresh();
                      }}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Waste Records */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex items-center gap-2">
              <AlertOctagon size={19} className="text-amber-600 shrink-0" />
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Perdas / Frutas Estragadas ou Consumo
                </h3>
                <p className="text-xs text-slate-500">
                  Desconta automaticamente do saldo da Pronta Entrega.
                </p>
              </div>
            </div>

            <form
              onSubmit={handleAddWaste}
              className="space-y-3 bg-slate-50 p-3.5 rounded-2xl"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Fruta
                  </label>
                  <select
                    value={wasteFruitId}
                    onChange={(e) => setWasteFruitId(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold"
                  >
                    {activeFruits.map((f) => {
                      const sum = fruitSummaries.find((s) => s.fruit.id === f.id);
                      const avail = sum?.availableReadyStockQty ?? 0;
                      const bought = sum?.boughtQtyInSaleUnit ?? 0;
                      const stockHint =
                        avail > 0
                          ? ` — Livre: ${formatQty(avail, f.saleUnit)}`
                          : bought > 0
                          ? ` — Comprado: ${formatQty(bought, f.saleUnit)}`
                          : "";
                      return (
                        <option key={f.id} value={f.id}>
                          {f.emoji} {f.name} ({SALE_UNIT_SHORT[f.saleUnit]}){stockHint}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-[11px] font-bold text-slate-600">
                      Quantidade perdida
                    </label>
                    {selectedWasteSummary &&
                      selectedWasteSummary.availableReadyStockQty > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setWasteQtyStr(
                              String(
                                selectedWasteSummary.availableReadyStockQty
                              ).replace(".", ",")
                            )
                          }
                          className="text-[10px] font-extrabold text-amber-700 hover:underline"
                        >
                          Usar saldo livre (
                          {formatQty(
                            selectedWasteSummary.availableReadyStockQty,
                            selectedWasteSummary.fruit.saleUnit
                          )}
                          )
                        </button>
                      )}
                  </div>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={wasteQtyStr}
                    onChange={(e) => setWasteQtyStr(e.target.value)}
                    placeholder="Ex: 0,500"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-mono"
                  />
                </div>
              </div>

              {/* Live Current Stock Indicator for Selected Fruit */}
              {selectedWasteSummary && (
                <div className="rounded-xl border border-amber-200/90 bg-amber-50/75 px-3 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-700">
                    <span>
                      📦 <strong>Saldo livre atual:</strong>{" "}
                      <strong
                        className={
                          selectedWasteSummary.availableReadyStockQty > 0
                            ? "text-emerald-700 font-mono"
                            : "text-slate-600 font-mono"
                        }
                      >
                        {formatQty(
                          selectedWasteSummary.availableReadyStockQty,
                          selectedWasteSummary.fruit.saleUnit
                        )}
                      </strong>
                    </span>
                    <span className="text-[11px] text-slate-500">
                      (Comprado:{" "}
                      <strong>
                        {formatQty(
                          selectedWasteSummary.boughtQtyInSaleUnit,
                          selectedWasteSummary.fruit.saleUnit
                        )}
                      </strong>{" "}
                      · Nos pedidos:{" "}
                      <strong>
                        {formatQty(
                          selectedWasteSummary.totalCommittedQty,
                          selectedWasteSummary.fruit.saleUnit
                        )}
                      </strong>
                      {selectedWasteSummary.wasteQty > 0
                        ? ` · Já perdido: ${formatQty(
                            selectedWasteSummary.wasteQty,
                            selectedWasteSummary.fruit.saleUnit
                          )}`
                        : ""}
                      )
                    </span>
                  </div>

                  {(() => {
                    const typedQty = parseDecimalInput(wasteQtyStr);
                    const unitCost = selectedWasteSummary.avgCostInSaleUnit;
                    if (typedQty && typedQty > 0 && unitCost !== null) {
                      return (
                        <span className="text-[11px] font-mono font-extrabold text-rose-700 shrink-0">
                          Perda estimada: {formatCurrency(typedQty * unitCost)}
                        </span>
                      );
                    }
                    return null;
                  })()}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Motivo
                  </label>
                  <select
                    value={wasteReason}
                    onChange={(e) => setWasteReason(e.target.value as any)}
                    className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                  >
                    {Object.entries(WASTE_REASON_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Observação
                  </label>
                  <input
                    type="text"
                    value={wasteNotes}
                    onChange={(e) => setWasteNotes(e.target.value)}
                    placeholder="Opcional"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full h-10 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Plus size={15} /> Anotar Perda
              </button>
            </form>

            <div className="space-y-2">
              {fairWastes.map((w) => (
                <div
                  key={w.id}
                  className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs"
                >
                  <div>
                    <p className="font-bold text-slate-800">
                      {w.fruitName} · {formatQty(w.quantity, w.unit)}
                    </p>
                    <p className="text-slate-500">{WASTE_REASON_LABELS[w.reason]}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-amber-800">
                      {formatCurrency(w.estimatedCostLost)}
                    </span>
                    <button
                      onClick={async () => {
                        await apiRequest(`/api/admin/wastes/${w.id}`, {
                          method: "DELETE",
                        });
                        await onRefresh();
                      }}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Quick Create Fruit Modal */}
      {editingBatch && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-extrabold text-base sm:text-lg text-slate-900 flex items-center gap-2">
                <Edit3 size={18} className="text-brand-leaf" />
                Ajustar Compra Lançada
              </h3>
              <button
                type="button"
                onClick={() => setEditingBatch(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X size={19} />
              </button>
            </div>

            {siblingBatches.length > 1 && (
              <div className="space-y-1">
                <p className="text-[11px] font-bold text-slate-500">
                  Esta fruta tem {siblingBatches.length} lançamentos — escolha qual ajustar:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {siblingBatches.map((sb, idx) => (
                    <button
                      key={sb.id}
                      type="button"
                      onClick={() => openEditBatchModal(sb, siblingBatches)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition ${
                        sb.id === editingBatch.id
                          ? "bg-brand-leaf text-white border-brand-leaf"
                          : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      Lote {idx + 1} · {formatCurrency(sb.totalPrice)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleSaveBatchEdit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Fruta
                </label>
                <select
                  value={editFruitId}
                  onChange={(e) => {
                    const f = state.fruits.find((x) => x.id === e.target.value);
                    setEditFruitId(e.target.value);
                    if (f) {
                      setEditMode(f.saleUnit === "kg" ? "kg" : "unit");
                      setEditSalePriceStr(
                        f.salePrice !== null ? String(f.salePrice).replace(".", ",") : ""
                      );
                    }
                  }}
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-slate-50 text-sm font-bold text-slate-900"
                >
                  {activeFruits.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.emoji} {f.name} (venda por {SALE_UNIT_SHORT[f.saleUnit]})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setEditMode("kg")}
                  className={`py-2 rounded-lg text-xs font-extrabold transition ${
                    editMode === "kg"
                      ? "bg-white text-brand-red shadow-2xs"
                      : "text-slate-600"
                  }`}
                >
                  ⚖️ Por Quilo (kg)
                </button>
                <button
                  type="button"
                  onClick={() => setEditMode("unit")}
                  className={`py-2 rounded-lg text-xs font-extrabold transition ${
                    editMode === "unit"
                      ? "bg-white text-brand-red shadow-2xs"
                      : "text-slate-600"
                  }`}
                >
                  📦 Por Unidade / Bandeja
                </button>
              </div>

              {editMode === "kg" ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Quanto Pagou (R$) *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={editPriceStr}
                      onChange={(e) => setEditPriceStr(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Peso Comprado (kg) *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={editWeightStr}
                      onChange={(e) => setEditWeightStr(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-sm font-bold"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Qtd ({editFruitObj ? SALE_UNIT_SHORT[editFruitObj.saleUnit] : "un"}) *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={editQtyStr}
                      onChange={(e) => setEditQtyStr(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Pagou (R$) *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={editPriceStr}
                      onChange={(e) => setEditPriceStr(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Peso (kg) opc.
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={editWeightStr}
                      onChange={(e) => setEditWeightStr(e.target.value)}
                      placeholder="Opcional"
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-sm"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Preço de Venda (R$/{editFruitObj ? SALE_UNIT_SHORT[editFruitObj.saleUnit] : "kg"})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={editSalePriceStr}
                    onChange={(e) => setEditSalePriceStr(e.target.value)}
                    placeholder="Ex: 5,50"
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-sm font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Fornecedor / Boxe
                  </label>
                  <input
                    type="text"
                    value={editSupplier}
                    onChange={(e) => setEditSupplier(e.target.value)}
                    placeholder="Opcional"
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>

              {editLiveCalc && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="text-emerald-900 font-bold block">
                      Novo Custo Calculado:
                    </span>
                    <span className="font-mono text-base font-extrabold text-brand-leaf">
                      {editLiveCalc.costPerKg !== null
                        ? `${formatCurrency(editLiveCalc.costPerKg)}/kg`
                        : `${formatCurrency(editLiveCalc.costPerUnit)}/un`}
                    </span>
                  </div>
                  {editLiveCalc.suggestedPrice !== null && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditSalePriceStr(
                          String(editLiveCalc.suggestedPrice).replace(".", ",")
                        )
                      }
                      className="px-2.5 py-1.5 rounded-xl bg-white border border-emerald-300 text-brand-red font-bold text-xs hover:bg-emerald-100/50"
                    >
                      Usar sugerido ({formatCurrency(editLiveCalc.suggestedPrice)})
                    </button>
                  )}
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (
                      !window.confirm(
                        `Excluir este lançamento de ${editingBatch.fruitName}?`
                      )
                    ) {
                      return;
                    }
                    await handleDeleteBatch(editingBatch.id);
                    setEditingBatch(null);
                  }}
                  className="h-11 px-3 rounded-xl text-red-600 hover:bg-red-50 text-xs font-bold flex items-center gap-1"
                >
                  <Trash2 size={14} /> Excluir
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingBatch(null)}
                    className="h-11 px-4 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={!editLiveCalc || savingEdit}
                    className="h-11 px-5 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-extrabold shadow-sm disabled:opacity-50"
                  >
                    {savingEdit ? "Salvando..." : "Salvar Ajuste"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Create Fruit Modal */}
      {quickFruitOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-sm w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-extrabold text-base text-slate-900">
                Cadastrar Nova Fruta Rápido
              </h3>
              <button
                type="button"
                onClick={() => setQuickFruitOpen(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleQuickCreateFruit} className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={qfEmoji}
                  onChange={(e) => setQfEmoji(e.target.value)}
                  className="w-12 h-11 text-center rounded-xl border border-slate-300 text-lg"
                />
                <input
                  type="text"
                  required
                  autoFocus
                  value={qfName}
                  onChange={(e) => setQfName(e.target.value)}
                  placeholder="Nome da fruta (ex: Pitaya)"
                  className="flex-1 h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Como vocês vendem ela?
                </label>
                <select
                  value={qfUnit}
                  onChange={(e) => setQfUnit(e.target.value as SaleUnit)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                >
                  {SALE_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {SALE_UNIT_LABELS[u]}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="w-full h-11 rounded-xl bg-brand-leaf text-white font-bold text-xs"
              >
                Criar e Usar na Compra
              </button>
            </form>
          </div>
        </div>
      )}
      {/* Modal Resultado: Faltou na Ceasa */}
      {outOfStockModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-extrabold text-slate-900">
                  🚫 {outOfStockModal.fruitEmoji} {outOfStockModal.fruitName} — Em falta
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Fruta ocultada do Cardápio Online e marcada como{" "}
                  <strong>"Em falta"</strong> (não cobrada) nos pedidos.
                </p>
              </div>
              <button
                onClick={() => setOutOfStockModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>

            {outOfStockModal.affectedCustomers.length === 0 ? (
              <p className="text-xs bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-600">
                Nenhum cliente tinha pedido essa fruta nesta feira. Ela já está
                oculta no cardápio para novos pedidos.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                <p className="text-xs font-extrabold text-slate-800">
                  📲 Avisar clientes afetados ({outOfStockModal.affectedCustomers.length}):
                </p>
                {outOfStockModal.affectedCustomers.map((c) => (
                  <div
                    key={c.orderId}
                    className="rounded-xl border border-slate-200 p-2.5 flex items-center justify-between gap-2 bg-slate-50/70"
                  >
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {c.customerName}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(c.whatsappText);
                          notify(`Mensagem para ${c.customerName} copiada!`);
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                      >
                        Copiar
                      </button>
                      <button
                        onClick={() => {
                          const opened = openWhatsAppChat(
                            c.customerPhone,
                            c.whatsappText
                          );
                          if (!opened) {
                            navigator.clipboard.writeText(c.whatsappText);
                            notify(
                              "Cliente sem telefone com DDD — mensagem copiada!"
                            );
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold"
                      >
                        WhatsApp
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <button
              onClick={() => setOutOfStockModal(null)}
              className="w-full h-10 rounded-xl bg-slate-900 text-white text-xs font-extrabold"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* 1-Click Flash Sale Modal ("Vender Sobra da Pronta Entrega") */}
      {flashSaleSummary && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-extrabold text-slate-900">
                  ⚡ Venda Expressa — {flashSaleSummary.fruit.emoji}{" "}
                  {flashSaleSummary.fruit.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Disponível na pronta entrega:{" "}
                  <strong>
                    {formatQty(
                      flashSaleSummary.availableReadyStockQty,
                      flashSaleSummary.fruit.saleUnit
                    )}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFlashSaleSummary(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={handleSaveFlashReadyStockSale}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nome do Cliente *
                </label>
                <input
                  type="text"
                  required
                  value={flashCustomerName}
                  onChange={(e) => setFlashCustomerName(e.target.value)}
                  placeholder="Ex: Vizinha Carla"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Quantidade (
                    {SALE_UNIT_SHORT[flashSaleSummary.fruit.saleUnit]}) *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={flashQtyStr}
                    onChange={(e) => setFlashQtyStr(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    WhatsApp (opc.)
                  </label>
                  <input
                    type="tel"
                    value={flashCustomerPhone}
                    onChange={(e) => setFlashCustomerPhone(e.target.value)}
                    placeholder="(85) 9..."
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1 font-bold cursor-pointer">
                    <input
                      type="radio"
                      checked={flashFulfillment === "pickup"}
                      onChange={() => setFlashFulfillment("pickup")}
                    />
                    Retirada
                  </label>
                  <label className="inline-flex items-center gap-1 font-bold cursor-pointer">
                    <input
                      type="radio"
                      checked={flashFulfillment === "delivery"}
                      onChange={() => setFlashFulfillment("delivery")}
                    />
                    Entrega
                  </label>
                </div>

                <label className="inline-flex items-center gap-1.5 font-bold text-emerald-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={flashPaidNow}
                    onChange={(e) => setFlashPaidNow(e.target.checked)}
                    className="rounded text-brand-leaf"
                  />
                  Já pagou Pix
                </label>
              </div>

              <button
                type="submit"
                disabled={savingFlashSale}
                className="w-full h-11 rounded-2xl bg-brand-leaf hover:bg-brand-emerald text-white font-extrabold text-xs shadow-md disabled:opacity-50"
              >
                {savingFlashSale
                  ? "Registrando..."
                  : "Confirmar Venda e Descontar Saldo"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
