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
  Plus,
  Scale,
  Package,
  Sparkles,
  X,
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  buildReadyStockWhatsApp,
  buildShoppingListWhatsApp,
  formatCurrency,
  formatQty,
  formatWeightKg,
  parseDecimalInput,
} from "@/lib/api";
import {
  EXPENSE_CATEGORY_LABELS,
  ExtraExpense,
  FairCycle,
  roundCurrency,
  SALE_UNIT_LABELS,
  SALE_UNIT_SHORT,
  SALE_UNITS,
  SaleUnit,
  WASTE_REASON_LABELS,
  WasteRecord,
} from "@shared/schema";
import { FruitFairSummary } from "@shared/analytics";

interface PurchasesStockTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  fruitSummaries: FruitFairSummary[];
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: "success" | "error") => void;
}

export function PurchasesStockTab({
  state,
  activeFair,
  fruitSummaries,
  onRefresh,
  notify,
}: PurchasesStockTabProps) {
  const [subTab, setSubTab] = useState<
    "shopping" | "calculator" | "ready_stock" | "losses"
  >("calculator");

  const activeFruits = useMemo(
    () => state.fruits.filter((f) => f.active),
    [state.fruits]
  );
  const [selectedFruitId, setSelectedFruitId] = useState<string>(
    activeFruits[0]?.id || ""
  );
  const [batchMode, setBatchMode] = useState<"unit" | "kg">(
    activeFruits[0]?.saleUnit === "kg" ? "kg" : "unit"
  );
  const [qtyUnitsStr, setQtyUnitsStr] = useState("1");
  const [weightKgStr, setWeightKgStr] = useState("");
  const [totalPriceStr, setTotalPriceStr] = useState("");
  const [supplier, setSupplier] = useState("");
  const [applySuggestedOnSave, setApplySuggestedOnSave] = useState(true);
  const [savingBatch, setSavingBatch] = useState(false);

  // Quick new fruit inline modal
  const [quickFruitOpen, setQuickFruitOpen] = useState(false);
  const [qfName, setQfName] = useState("");
  const [qfEmoji, setQfEmoji] = useState("🍎");
  const [qfUnit, setQfUnit] = useState<SaleUnit>("kg");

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

  const liveCalc = useMemo(() => {
    const price = parseDecimalInput(totalPriceStr);
    const weight = parseDecimalInput(weightKgStr);
    const units = parseDecimalInput(qtyUnitsStr);

    if (!price || price <= 0) return null;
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
      costPerKg: costPerKg !== null ? roundCurrency(costPerKg) : null,
      costPerUnit: costPerUnit !== null ? roundCurrency(costPerUnit) : null,
      avgWeightPerUnit,
      marginPct,
      suggestedPrice,
    };
  }, [
    totalPriceStr,
    weightKgStr,
    qtyUnitsStr,
    batchMode,
    selectedFruit,
    state.settings.defaultMarginPercent,
  ]);

  const fairBatches = useMemo(
    () => state.batches.filter((b) => b.fairId === activeFair.id),
    [state.batches, activeFair.id]
  );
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
    if (!selectedFruit || !liveCalc) return;
    const price = parseDecimalInput(totalPriceStr)!;
    const weight = parseDecimalInput(weightKgStr);
    const units = batchMode === "unit" ? parseDecimalInput(qtyUnitsStr) : null;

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
          applySuggestedPrice:
            applySuggestedOnSave && liveCalc.suggestedPrice
              ? liveCalc.suggestedPrice
              : null,
        }),
      });
      setTotalPriceStr("");
      setWeightKgStr("");
      setQtyUnitsStr("1");
      await onRefresh();
      notify(`${selectedFruit.name} salvo nas compras da feira!`);
    } catch (err: any) {
      notify(err.message, "error");
    } finally {
      setSavingBatch(false);
    }
  };

  const handleDeleteBatch = async (id: string) => {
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
            Lista CEASA ({fruitSummaries.filter((s) => s.missingToBuyQty > 0).length})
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
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-white rounded-2xl border border-brand-red/15">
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
              </div>
              <p className="text-[11px] sm:text-xs text-slate-600 px-1">
                {batchMode === "kg"
                  ? "⚖️ Ideal para frutas no quilo (ex: Banana, Maçã, Laranja): informe só quanto pagou e quantos kg vieram."
                  : "📦 Ideal para bandejas/unidades (ex: Morango, Abacaxi) ou se quiser contar quantas frutas vieram dentro da caixa."}
              </p>
            </div>

            <form onSubmit={handleSaveBatch} className="p-4 sm:p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div className="md:col-span-2">
                  <div className="flex items-center justify-between mb-1">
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
                    {activeFruits.map((f) => (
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
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Fornecedor / Boxe (opcional)
                  </label>
                  <input
                    type="text"
                    value={supplier}
                    onChange={(e) => setSupplier(e.target.value)}
                    placeholder="Ex: Boxe 14 CEASA"
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-sm"
                  />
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
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Gastei: <strong>{formatCurrency(s.totalBatchSpend)}</strong> (
                          {formatQty(s.boughtQtyInSaleUnit, s.fruit.saleUnit)})
                        </p>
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
                        <button
                          onClick={() => handleDeleteBatch(b.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                        >
                          <Trash2 size={15} />
                        </button>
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
                        <button
                          onClick={() => handleDeleteBatch(b.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                        >
                          <Trash2 size={15} />
                        </button>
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

      {/* 2. LISTA CONSOLIDADA DE COMPRAS CEASA (Mobile Cards + Desktop Table) */}
      {subTab === "shopping" && (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-bold text-base sm:text-lg text-slate-900">
                O Que Precisamos Comprar (CEASA)
              </h3>
              <p className="text-xs text-slate-500">
                Soma todas as encomendas e permite anotar quanto querem comprar a mais.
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

          {/* Mobile Card Layout (Zero Horizontal Scrolling!) */}
          <div className="md:hidden space-y-2.5">
            {fruitSummaries.map((s) => (
              <div
                key={s.fruit.id}
                className={`p-3.5 rounded-2xl border space-y-2.5 ${
                  s.missingToBuyQty > 0
                    ? "border-amber-300 bg-amber-50/30"
                    : "border-slate-200 bg-slate-50/40"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm text-slate-900">
                    {s.fruit.emoji} {s.fruit.name}
                  </span>
                  {s.missingToBuyQty > 0 ? (
                    <button
                      onClick={() => jumpToFruitCalculator(s.fruit.id)}
                      className="px-2.5 py-1 rounded-lg bg-amber-500 text-white font-bold text-xs"
                    >
                      Comprar {formatQty(s.missingToBuyQty, s.fruit.saleUnit)}
                    </button>
                  ) : s.boughtQtyInSaleUnit > 0 ? (
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 font-bold text-[11px]">
                      Comprado ✓
                    </span>
                  ) : (
                    <button
                      onClick={() => jumpToFruitCalculator(s.fruit.id)}
                      className="text-xs font-bold text-brand-leaf"
                    >
                      + Lançar
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 items-center text-xs bg-white rounded-xl p-2.5 border border-slate-200/70">
                  <div>
                    <span className="block text-[10px] text-slate-500">Encomendado</span>
                    <span className="font-mono font-bold text-slate-900">
                      {formatQty(s.orderedPreorderQty, s.fruit.saleUnit)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">Comprar a +</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      defaultValue={
                        s.plannedExtraQty > 0
                          ? String(s.plannedExtraQty).replace(".", ",")
                          : ""
                      }
                      onBlur={(e) => handleUpdatePlannedExtra(s.fruit.id, e.target.value)}
                      placeholder="0"
                      className="w-full h-7 px-2 rounded-lg border border-slate-300 font-mono text-xs font-bold"
                    />
                  </div>
                  <div className="text-right">
                    <span className="block text-[10px] text-slate-500">Já Comprado</span>
                    <span className="font-mono font-bold text-brand-leaf">
                      {formatQty(s.boughtQtyInSaleUnit, s.fruit.saleUnit)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <th className="py-2.5 pr-3">Fruta</th>
                  <th className="py-2.5 px-2">Encomendado</th>
                  <th className="py-2.5 px-2">Comprar a Mais</th>
                  <th className="py-2.5 px-2">Meta Total</th>
                  <th className="py-2.5 px-2">Já Comprado</th>
                  <th className="py-2.5 pl-2 text-right">Situação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fruitSummaries.map((s) => (
                  <tr key={s.fruit.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-3 font-bold text-slate-900">
                      {s.fruit.emoji} {s.fruit.name}{" "}
                      <span className="text-xs font-normal text-slate-400">
                        ({SALE_UNIT_SHORT[s.fruit.saleUnit]})
                      </span>
                    </td>
                    <td className="py-3 px-2 font-mono font-semibold text-slate-800">
                      {formatQty(s.orderedPreorderQty, s.fruit.saleUnit)}
                    </td>
                    <td className="py-3 px-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        defaultValue={
                          s.plannedExtraQty > 0
                            ? String(s.plannedExtraQty).replace(".", ",")
                            : ""
                        }
                        onBlur={(e) =>
                          handleUpdatePlannedExtra(s.fruit.id, e.target.value)
                        }
                        placeholder="0"
                        className="w-20 h-8 px-2 rounded-lg border border-slate-300 bg-white font-mono text-xs font-semibold"
                      />
                    </td>
                    <td className="py-3 px-2 font-mono font-bold text-slate-900">
                      {formatQty(s.targetBuyQty, s.fruit.saleUnit)}
                    </td>
                    <td className="py-3 px-2 font-mono text-brand-leaf font-bold">
                      {formatQty(s.boughtQtyInSaleUnit, s.fruit.saleUnit)}
                    </td>
                    <td className="py-3 pl-2 text-right">
                      {s.missingToBuyQty > 0 ? (
                        <button
                          onClick={() => jumpToFruitCalculator(s.fruit.id)}
                          className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 font-bold text-xs"
                        >
                          Falta {formatQty(s.missingToBuyQty, s.fruit.saleUnit)} → Lançar
                        </button>
                      ) : s.boughtQtyInSaleUnit > 0 ? (
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 font-bold text-xs">
                          Comprado ✓
                        </span>
                      ) : (
                        <button
                          onClick={() => jumpToFruitCalculator(s.fruit.id)}
                          className="text-xs text-slate-400 hover:text-brand-leaf font-semibold"
                        >
                          + Lançar compra
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
                className="w-full sm:w-auto h-10 px-4 rounded-xl bg-brand-red hover:bg-brand-redDark text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0"
              >
                {copiedReadyStock ? <Check size={15} /> : <Copy size={15} />}
                <span>
                  {copiedReadyStock
                    ? "Anúncio Copiado!"
                    : "Copiar Lista Pronta Entrega p/ WhatsApp"}
                </span>
              </button>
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
                    <div className="pt-2 border-t border-lime-200/80 flex items-center justify-between text-xs">
                      <span className="text-slate-600">Preço venda:</span>
                      <span className="font-mono font-bold text-brand-red">
                        {salePrice !== null
                          ? `${formatCurrency(salePrice)}/${SALE_UNIT_SHORT[s.fruit.saleUnit]}`
                          : "Definir preço"}
                      </span>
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
                    {activeFruits.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.emoji} {f.name} ({SALE_UNIT_SHORT[f.saleUnit]})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Quantidade perdida
                  </label>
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
    </div>
  );
}
