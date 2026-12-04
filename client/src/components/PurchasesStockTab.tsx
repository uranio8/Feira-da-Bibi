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
  SALE_UNIT_SHORT,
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
  const [subTab, setSubTab] = useState<"shopping" | "calculator" | "ready_stock" | "losses">(
    "calculator"
  );

  // Calculator state
  const activeFruits = useMemo(
    () => state.fruits.filter((f) => f.active),
    [state.fruits]
  );
  const [selectedFruitId, setSelectedFruitId] = useState<string>(
    activeFruits[0]?.id || ""
  );
  const [batchMode, setBatchMode] = useState<"unit" | "kg">("unit");
  const [qtyUnitsStr, setQtyUnitsStr] = useState("1");
  const [weightKgStr, setWeightKgStr] = useState("");
  const [totalPriceStr, setTotalPriceStr] = useState("");
  const [supplier, setSupplier] = useState("");
  const [applySuggestedOnSave, setApplySuggestedOnSave] = useState(true);
  const [savingBatch, setSavingBatch] = useState(false);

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

  // Live batch preview math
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

  const jumpToFruitCalculator = (fruitId: string) => {
    const fruit = state.fruits.find((f) => f.id === fruitId);
    setSelectedFruitId(fruitId);
    if (fruit) {
      setBatchMode(fruit.saleUnit === "kg" ? "kg" : "unit");
    }
    setSubTab("calculator");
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
      notify(`${selectedFruit.name} salvo no histórico de compras!`);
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
        )} e aplicado nos pedidos!`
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
      notify("Quebra/perda registrada no estoque e no financeiro.");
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
      notify("Despesa registrada na feira!");
    } catch (err: any) {
      notify(err.message, "error");
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation Pills */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-1.5 shadow-xs grid grid-cols-2 lg:grid-cols-4 gap-1.5">
        <button
          onClick={() => setSubTab("calculator")}
          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition ${
            subTab === "calculator"
              ? "bg-brand-leaf text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Calculator size={16} />
          Calculadora de Lotes
        </button>

        <button
          onClick={() => setSubTab("shopping")}
          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition ${
            subTab === "shopping"
              ? "bg-brand-leaf text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <ShoppingCart size={16} />
          Lista CEASA ({fruitSummaries.filter((s) => s.missingToBuyQty > 0).length})
        </button>

        <button
          onClick={() => setSubTab("ready_stock")}
          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition ${
            subTab === "ready_stock"
              ? "bg-brand-leaf text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <PackageCheck size={16} />
          Pronta Entrega ({readyStockItems.length})
        </button>

        <button
          onClick={() => setSubTab("losses")}
          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition ${
            subTab === "losses"
              ? "bg-brand-leaf text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Receipt size={16} />
          Quebras & Despesas
        </button>
      </div>

      {/* 1. CALCULADORA DE LOTES (EVOLUÇÃO DIRETA DA CALCULADORA DO REPLIT) */}
      {subTab === "calculator" && (
        <div className="space-y-8">
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-md overflow-hidden">
            {/* Mode Switcher */}
            <div className="bg-brand-redSoft/60 px-5 pt-5 pb-4 border-b border-brand-red/10">
              <div className="grid grid-cols-2 gap-2 p-1 bg-white rounded-2xl border border-brand-red/15">
                <button
                  type="button"
                  onClick={() => setBatchMode("unit")}
                  className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition ${
                    batchMode === "unit"
                      ? "bg-brand-red text-white shadow-sm"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Package size={16} />
                  Por Unidade / Caixa
                </button>
                <button
                  type="button"
                  onClick={() => setBatchMode("kg")}
                  className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition ${
                    batchMode === "kg"
                      ? "bg-brand-red text-white shadow-sm"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Scale size={16} />
                  Por Quilo (kg)
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveBatch} className="p-5 sm:p-6 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Selecione a Fruta do Catálogo
                  </label>
                  <select
                    value={selectedFruit?.id || ""}
                    onChange={(e) => setSelectedFruitId(e.target.value)}
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-300 bg-slate-50/60 text-base font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-emerald"
                  >
                    {activeFruits.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.emoji} {f.name} — Vendida por {SALE_UNIT_SHORT[f.saleUnit]}
                      </option>
                    ))}
                  </select>
                  {selectedSummary && selectedSummary.targetBuyQty > 0 && (
                    <p className="mt-1.5 text-xs text-slate-600">
                      📌 Meta desta feira:{" "}
                      <strong>
                        {formatQty(selectedSummary.targetBuyQty, selectedSummary.fruit.saleUnit)}
                      </strong>{" "}
                      (Já comprado:{" "}
                      {formatQty(
                        selectedSummary.boughtQtyInSaleUnit,
                        selectedSummary.fruit.saleUnit
                      )}
                      )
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
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Quantidade ({selectedFruit ? SALE_UNIT_SHORT[selectedFruit.saleUnit] : "un"}){" "}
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
                      Valor Pago no Lote (R$) *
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Valor Pago no Lote (R$) *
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

              {/* High-Contrast Result Panel (Fixing old Replit contrast bug!) */}
              {liveCalc ? (
                <div className="bg-emerald-50/90 border-2 border-emerald-200 rounded-2xl p-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {liveCalc.costPerKg !== null && (
                      <div>
                        <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-900 mb-1">
                          Custo por Quilo
                        </p>
                        <p className="font-mono text-3xl font-extrabold text-brand-leaf">
                          {formatCurrency(liveCalc.costPerKg)}
                        </p>
                      </div>
                    )}
                    {liveCalc.costPerUnit !== null && (
                      <div>
                        <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-900 mb-1">
                          Custo por{" "}
                          {selectedFruit
                            ? SALE_UNIT_SHORT[selectedFruit.saleUnit] === "kg"
                              ? "Unidade"
                              : SALE_UNIT_SHORT[selectedFruit.saleUnit]
                            : "Unidade"}
                        </p>
                        <p className="font-mono text-3xl font-extrabold text-brand-leaf">
                          {formatCurrency(liveCalc.costPerUnit)}
                        </p>
                        {liveCalc.avgWeightPerUnit !== null && (
                          <p className="text-xs text-emerald-800 mt-0.5">
                            Peso médio: {formatWeightKg(liveCalc.avgWeightPerUnit)}/un
                          </p>
                        )}
                      </div>
                    )}
                    {liveCalc.suggestedPrice !== null && selectedFruit && (
                      <div className="bg-white rounded-xl p-3 border border-emerald-200">
                        <p className="text-[11px] font-extrabold uppercase text-slate-600">
                          Venda Sugerida (+{liveCalc.marginPct}%)
                        </p>
                        <p className="font-mono text-2xl font-extrabold text-brand-red">
                          {formatCurrency(liveCalc.suggestedPrice)}/
                          {SALE_UNIT_SHORT[selectedFruit.saleUnit]}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Preço atual:{" "}
                          {selectedFruit.salePrice !== null
                            ? formatCurrency(selectedFruit.salePrice)
                            : "A definir"}
                        </p>
                      </div>
                    )}
                  </div>

                  {liveCalc.suggestedPrice !== null && (
                    <label className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-emerald-950 cursor-pointer pt-2 border-t border-emerald-200/70">
                      <input
                        type="checkbox"
                        checked={applySuggestedOnSave}
                        onChange={(e) => setApplySuggestedOnSave(e.target.checked)}
                        className="w-4 h-4 rounded"
                      />
                      <span>
                        Atualizar preço de venda de <strong>{selectedFruit?.name}</strong> para{" "}
                        <strong>{formatCurrency(liveCalc.suggestedPrice)}</strong> e preencher pedidos sem preço
                      </span>
                    </label>
                  )}
                </div>
              ) : (
                <div className="bg-slate-50 border border-dashed border-slate-300 rounded-2xl p-6 text-center text-slate-500 text-sm font-medium">
                  Preencha o valor pago e a quantidade/peso acima para ver o custo exato e a sugestão de preço de venda.
                </div>
              )}

              <button
                type="submit"
                disabled={!liveCalc || savingBatch}
                className="w-full h-13 py-3.5 rounded-2xl bg-brand-leaf hover:bg-brand-emerald text-white font-bold text-base shadow-md transition disabled:opacity-50"
              >
                {savingBatch ? "Salvando..." : "Salvar Lote na Feira"}
              </button>
            </form>
          </div>

          {/* Weighted Average Summary across Batches */}
          {fruitSummaries.some((s) => s.batchCount > 0) && (
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm space-y-3">
              <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
                <Sparkles size={18} className="text-brand-red" />
                Preço Médio Ponderado & Margem na Feira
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
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                            {s.batchCount} {s.batchCount === 1 ? "lote" : "lotes"}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Total comprado:{" "}
                          <strong>{formatQty(s.boughtQtyInSaleUnit, s.fruit.saleUnit)}</strong> ·{" "}
                          {formatCurrency(s.totalBatchSpend)}
                        </p>
                        <p className="text-xs text-slate-600">
                          Venda atual:{" "}
                          <strong className="text-slate-900">
                            {s.activeSalePrice !== null
                              ? `${formatCurrency(s.activeSalePrice)}/${SALE_UNIT_SHORT[s.fruit.saleUnit]}`
                              : "Não definido"}
                          </strong>
                        </p>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        <p className="text-[10px] uppercase font-bold text-slate-500">
                          Custo Médio/{SALE_UNIT_SHORT[s.fruit.saleUnit]}
                        </p>
                        <p className="font-mono text-lg font-extrabold text-brand-leaf leading-none">
                          {formatCurrency(s.avgCostInSaleUnit)}
                        </p>
                        {s.suggestedSalePrice !== null &&
                          s.activeSalePrice !== s.suggestedSalePrice && (
                            <button
                              type="button"
                              onClick={() => handleApplySuggestedPriceFromSummary(s)}
                              className="text-[11px] font-bold text-brand-red hover:underline block ml-auto"
                            >
                              Usar sugerido ({formatCurrency(s.suggestedSalePrice)})
                            </button>
                          )}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* History Columns: Unit Batches vs Kg Batches */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
                  <Package size={18} className="text-brand-red" />
                  Lotes por Unidade / Caixa ({unitBatches.length})
                </h3>
                {unitBatches.length > 0 && (
                  <button
                    onClick={() => handleClearBatches("unit")}
                    className="text-xs font-bold text-slate-500 hover:text-red-600 flex items-center gap-1"
                  >
                    <Trash2 size={14} /> Limpar lista
                  </button>
                )}
              </div>

              {unitBatches.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                  Nenhum lote por unidade salvo nesta feira.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {unitBatches.map((b) => (
                    <div
                      key={b.id}
                      className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div>
                          <span className="font-bold text-slate-900">{b.fruitName}</span>
                          {b.supplier && (
                            <span className="ml-2 text-xs text-slate-500">• {b.supplier}</span>
                          )}
                        </div>
                        <button
                          onClick={() => handleDeleteBatch(b.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                          title="Excluir lote"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-slate-100">
                        <div>
                          <span className="text-slate-500 block">Qtd / Peso</span>
                          <span className="font-mono font-bold text-slate-800">
                            {b.quantityUnits} {SALE_UNIT_SHORT[b.saleUnit]}
                            {b.weightKg ? ` (${formatWeightKg(b.weightKg)})` : ""}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Total Pago</span>
                          <span className="font-mono font-bold text-slate-800">
                            {formatCurrency(b.totalPrice)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-500 block">Custo Unit.</span>
                          <span className="font-mono font-extrabold text-brand-leaf">
                            {formatCurrency(b.costPerUnit)}
                            {b.costPerKg ? ` (${formatCurrency(b.costPerKg)}/kg)` : ""}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
                  <Scale size={18} className="text-brand-red" />
                  Lotes por Quilo ({kgBatches.length})
                </h3>
                {kgBatches.length > 0 && (
                  <button
                    onClick={() => handleClearBatches("kg")}
                    className="text-xs font-bold text-slate-500 hover:text-red-600 flex items-center gap-1"
                  >
                    <Trash2 size={14} /> Limpar lista
                  </button>
                )}
              </div>

              {kgBatches.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                  Nenhum lote por quilo salvo nesta feira.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {kgBatches.map((b) => (
                    <div
                      key={b.id}
                      className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div>
                          <span className="font-bold text-slate-900">{b.fruitName}</span>
                          {b.supplier && (
                            <span className="ml-2 text-xs text-slate-500">• {b.supplier}</span>
                          )}
                        </div>
                        <button
                          onClick={() => handleDeleteBatch(b.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                          title="Excluir lote"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-slate-100">
                        <div>
                          <span className="text-slate-500 block">Peso Comprado</span>
                          <span className="font-mono font-bold text-slate-800">
                            {formatWeightKg(b.weightKg)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Total Pago</span>
                          <span className="font-mono font-bold text-slate-800">
                            {formatCurrency(b.totalPrice)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-500 block">Custo / kg</span>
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

      {/* 2. LISTA CONSOLIDADA DE COMPRAS CEASA */}
      {subTab === "shopping" && (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-bold text-lg text-slate-900">
                Lista Consolidada de Compras (Encomendas + Extra Planejado)
              </h3>
              <p className="text-xs text-slate-500">
                O sistema soma todas as encomendas e adiciona o que vocês planejam comprar a mais para pronta entrega.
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
              className="h-10 px-4 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
            >
              {copiedShopList ? <Check size={15} /> : <Copy size={15} />}
              {copiedShopList ? "Copiada!" : "Copiar Lista p/ WhatsApp"}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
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
                        onBlur={(e) => handleUpdatePlannedExtra(s.fruit.id, e.target.value)}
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
                          Falta {formatQty(s.missingToBuyQty, s.fruit.saleUnit)} → Comprar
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
                          + Lançar lote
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

      {/* 3. SALDO DE PRONTA ENTREGA ("COMPRAMOS A MAIS") */}
      {subTab === "ready_stock" && (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-bold text-lg text-slate-900">
                Estoque Disponível para Pronta Entrega
              </h3>
              <p className="text-xs text-slate-500">
                Calculado automaticamente: <strong>Total Comprado − Pedidos − Quebras = Sobra Livre</strong>.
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
                    notify("Cardápio de Pronta Entrega copiado para o WhatsApp!");
                    setTimeout(() => setCopiedReadyStock(false), 2500);
                  });
                }}
                className="h-10 px-4 rounded-xl bg-brand-red hover:bg-brand-redDark text-white text-xs font-bold flex items-center gap-1.5 shrink-0 shadow-xs"
              >
                {copiedReadyStock ? <Check size={15} /> : <Copy size={15} />}
                {copiedReadyStock
                  ? "Anúncio Copiado!"
                  : "Copiar Anúncio de Pronta Entrega p/ WhatsApp"}
              </button>
            )}
          </div>

          {readyStockItems.length === 0 ? (
            <div className="border border-dashed border-slate-300 rounded-2xl p-8 text-center text-sm text-slate-500">
              Nenhuma fruta com sobra livre no momento. Quando vocês comprarem uma quantidade maior do que a encomendada, o saldo aparece automaticamente aqui!
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {readyStockItems.map((s) => {
                const salePrice = s.activeSalePrice ?? s.suggestedSalePrice;
                return (
                  <div
                    key={s.fruit.id}
                    className="p-4 rounded-2xl border border-lime-300 bg-lime-50/40 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="font-display font-bold text-base text-slate-900">
                          {s.fruit.emoji} {s.fruit.name}
                        </p>
                        <p className="text-xs text-slate-600">
                          Comprado: {formatQty(s.boughtQtyInSaleUnit, s.fruit.saleUnit)} · Já pedido:{" "}
                          {formatQty(s.totalCommittedQty, s.fruit.saleUnit)}
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-xl bg-brand-leaf text-white font-mono text-xs font-extrabold">
                        {formatQty(s.availableReadyStockQty, s.fruit.saleUnit)}
                      </span>
                    </div>
                    <div className="pt-2 border-t border-lime-200/80 flex items-center justify-between text-xs">
                      <span className="text-slate-600">Preço de venda:</span>
                      <span className="font-mono font-bold text-brand-red">
                        {salePrice !== null
                          ? `${formatCurrency(salePrice)}/${SALE_UNIT_SHORT[s.fruit.saleUnit]}`
                          : "Definir no catálogo"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 4. QUEBRAS / PERDAS & DESPESAS EXTRAS */}
      {subTab === "losses" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Waste Records */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2">
              <AlertOctagon size={19} className="text-amber-600" />
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Registro de Quebras / Perdas
                </h3>
                <p className="text-xs text-slate-500">
                  Frutas amassadas, maduras demais ou consumo da casa (abate do estoque de pronta entrega).
                </p>
              </div>
            </div>

            <form onSubmit={handleAddWaste} className="space-y-3 bg-slate-50 p-3.5 rounded-2xl">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Fruta</label>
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
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Motivo</label>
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
                <Plus size={15} /> Registrar Quebra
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
                        await apiRequest(`/api/admin/wastes/${w.id}`, { method: "DELETE" });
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

          {/* Extra Expenses */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2">
              <Receipt size={19} className="text-brand-red" />
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Despesas Operacionais da Feira
                </h3>
                <p className="text-xs text-slate-500">
                  Gasolina/frete do CEASA, sacolinhas, bandejas, etiquetas ou entregador.
                </p>
              </div>
            </div>

            <form onSubmit={handleAddExpense} className="space-y-3 bg-slate-50 p-3.5 rounded-2xl">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Descrição da despesa
                </label>
                <input
                  type="text"
                  value={expDesc}
                  onChange={(e) => setExpDesc(e.target.value)}
                  placeholder="Ex: Gasolina ida ao CEASA + sacolas"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Categoria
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
                <Plus size={15} /> Lançar Despesa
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
                        await apiRequest(`/api/admin/expenses/${e.id}`, { method: "DELETE" });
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
    </div>
  );
}
