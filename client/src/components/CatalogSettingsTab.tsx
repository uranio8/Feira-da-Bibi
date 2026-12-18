import React, { useMemo, useState } from "react";
import {
  Plus,
  Save,
  Trash2,
  Eye,
  EyeOff,
  Download,
  Upload,
  Users,
  Settings,
  Apple,
  Lock,
  Search,
  Scissors,
  X,
  Pencil,
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  formatCurrency,
  formatQty,
  getAuthToken,
  parseDecimalInput,
  setAuthToken,
} from "@/lib/api";
import {
  FairCycle,
  FruitItem,
  normalizeText,
  roundCurrency,
  SALE_UNIT_LABELS,
  SALE_UNIT_SHORT,
  SALE_UNITS,
  SaleUnit,
  sortFruitsAlphabetically,
} from "@shared/schema";
import { FruitFairSummary } from "@shared/analytics";

interface CatalogSettingsTabProps {
  mode: "catalog" | "settings";
  state: AdminStateResponse;
  activeFair: FairCycle;
  fruitSummaries: FruitFairSummary[];
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: "success" | "error") => void;
}

export function CatalogSettingsTab({
  mode,
  state,
  activeFair,
  fruitSummaries,
  onRefresh,
  notify,
}: CatalogSettingsTabProps) {
  // Search & filter states
  const [catalogSearch, setCatalogSearch] = useState("");
  const [unitFilter, setUnitFilter] = useState<"all" | "kg" | "unit_tray" | "cortada">("all");
  const [customerSearch, setCustomerSearch] = useState("");

  // New fruit form
  const [newName, setNewName] = useState("");
  const [newEmoji, setNewEmoji] = useState("🥭");
  const [newUnit, setNewUnit] = useState<SaleUnit>("kg");
  const [newPricingMode, setNewPricingMode] = useState<"fixed" | "after_purchase">("fixed");
  const [newPriceStr, setNewPriceStr] = useState("");
  const [newNotes, setNewNotes] = useState("");

  // Extra fields when newUnit === "cortada"
  const wholeFruits = useMemo(
    () =>
      sortFruitsAlphabetically(
        state.fruits.filter((f) => f.active && f.saleUnit !== "cortada")
      ),
    [state.fruits]
  );
  const [sourceFruitId, setSourceFruitId] = useState<string>(
    wholeFruits[0]?.id || ""
  );
  const [sourceQtyStr, setSourceQtyStr] = useState("2");
  const [yieldQtyStr, setYieldQtyStr] = useState("3");
  const [portionDesc, setPortionDesc] = useState("500g");
  const [pullStockNow, setPullStockNow] = useState(true);

  // Quick cut modal for an already-registered "cortada" fruit
  const [cutModalFruitId, setCutModalFruitId] = useState<string | null>(null);
  const [cutSourceId, setCutSourceId] = useState("");
  const [cutSourceQtyStr, setCutSourceQtyStr] = useState("2");
  const [cutYieldQtyStr, setCutYieldQtyStr] = useState("3");
  const [cutPortionDesc, setCutPortionDesc] = useState("500g");
  const [cutSalePriceStr, setCutSalePriceStr] = useState("");
  const [savingCut, setSavingCut] = useState(false);

  // Edit registered fruit modal (Pencil button)
  const [editingFruit, setEditingFruit] = useState<FruitItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmoji, setEditEmoji] = useState("🍎");
  const [editUnit, setEditUnit] = useState<SaleUnit>("kg");
  const [editCategory, setEditCategory] = useState<FruitItem["category"]>("frutas_dia");
  const [editPricingMode, setEditPricingMode] = useState<"fixed" | "after_purchase">("fixed");
  const [editPriceStr, setEditPriceStr] = useState("");
  const [editTargetMarginStr, setEditTargetMarginStr] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editSourceFruitId, setEditSourceFruitId] = useState("");
  const [editSourceQtyStr, setEditSourceQtyStr] = useState("2");
  const [editYieldQtyStr, setEditYieldQtyStr] = useState("3");
  const [editPortionDesc, setEditPortionDesc] = useState("");
  const [savingFruitEdit, setSavingFruitEdit] = useState(false);

  const openEditFruitModal = (fruit: FruitItem) => {
    setEditingFruit(fruit);
    setEditName(fruit.name);
    setEditEmoji(fruit.emoji || "🍎");
    setEditUnit(fruit.saleUnit);
    setEditCategory(fruit.category || "frutas_dia");
    setEditPricingMode(fruit.pricingMode);
    setEditPriceStr(
      fruit.salePrice !== null ? String(fruit.salePrice).replace(".", ",") : ""
    );
    setEditTargetMarginStr(
      fruit.targetMarginPercent !== null
        ? String(fruit.targetMarginPercent).replace(".", ",")
        : ""
    );
    setEditNotes(fruit.notes || "");
    setEditSourceFruitId(fruit.sourceFruitId || wholeFruits[0]?.id || "");
    setEditSourceQtyStr(
      fruit.sourceQtyPerYield ? String(fruit.sourceQtyPerYield).replace(".", ",") : "2"
    );
    setEditYieldQtyStr(
      fruit.yieldQty ? String(fruit.yieldQty).replace(".", ",") : "3"
    );
    setEditPortionDesc(fruit.portionDesc || "");
  };

  const handleSaveEditedFruit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFruit) return;
    if (!editName.trim()) {
      notify("Informe o nome da fruta.", "error");
      return;
    }

    const parsedPrice =
      editPricingMode === "after_purchase" && !editPriceStr.trim()
        ? null
        : parseDecimalInput(editPriceStr);

    if (editPricingMode === "fixed" && (parsedPrice === null || parsedPrice < 0)) {
      notify("Informe um preço válido para o modo Preço Fixo.", "error");
      return;
    }

    const parsedTargetMargin = editTargetMarginStr.trim()
      ? parseDecimalInput(editTargetMarginStr)
      : null;

    const unitChanged = editUnit !== editingFruit.saleUnit;
    const nextStepQty = unitChanged
      ? editUnit === "kg"
        ? 0.5
        : 1
      : editingFruit.stepQty;

    setSavingFruitEdit(true);
    try {
      await apiRequest(`/api/admin/fruits/${editingFruit.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editName.trim(),
          emoji: editEmoji.trim() || "🍎",
          saleUnit: editUnit,
          category: editCategory,
          stepQty: nextStepQty,
          pricingMode: editPricingMode,
          salePrice: parsedPrice,
          targetMarginPercent: parsedTargetMargin,
          notes: editNotes.trim(),
          sourceFruitId: editUnit === "cortada" ? editSourceFruitId || null : null,
          sourceQtyPerYield:
            editUnit === "cortada" ? parseDecimalInput(editSourceQtyStr) : null,
          yieldQty:
            editUnit === "cortada" ? parseDecimalInput(editYieldQtyStr) : null,
          portionDesc: editUnit === "cortada" ? editPortionDesc.trim() : "",
          syncOpenOrdersPrice: true,
          fairId: activeFair.id,
        }),
      });
      await onRefresh();
      setEditingFruit(null);
      notify(`Fruta "${editName.trim()}" atualizada com sucesso!`);
    } catch (err: any) {
      notify(err?.message || "Erro ao atualizar fruta.", "error");
    } finally {
      setSavingFruitEdit(false);
    }
  };

  // Settings form
  const [storeName, setStoreName] = useState(state.settings.storeName);
  const [tagline, setTagline] = useState(state.settings.tagline);
  const [whatsapp, setWhatsapp] = useState(state.settings.whatsapp);
  const [pixKey, setPixKey] = useState(state.settings.pixKey);
  const [pixReceiver, setPixReceiver] = useState(state.settings.pixReceiver);
  const [deliveryFeeStr, setDeliveryFeeStr] = useState(
    String(state.settings.defaultDeliveryFee).replace(".", ",")
  );
  const [freeMinStr, setFreeMinStr] = useState(
    state.settings.freeDeliveryMinOrder
      ? String(state.settings.freeDeliveryMinOrder).replace(".", ",")
      : ""
  );
  const [marginStr, setMarginStr] = useState(
    String(state.settings.defaultMarginPercent)
  );
  const [bannerNote, setBannerNote] = useState(state.settings.catalogBannerNote);
  const [newPin, setNewPin] = useState("");

  const selectedSourceSummary = useMemo(
    () => fruitSummaries.find((s) => s.fruit.id === sourceFruitId),
    [fruitSummaries, sourceFruitId]
  );

  const liveCutPreview = useMemo(() => {
    if (newUnit !== "cortada" || !selectedSourceSummary) return null;
    const srcQty = parseDecimalInput(sourceQtyStr);
    const yldQty = parseDecimalInput(yieldQtyStr);
    if (!srcQty || srcQty <= 0 || !yldQty || yldQty <= 0) return null;

    const srcUnitCost = selectedSourceSummary.avgCostInSaleUnit;
    const totalPulledCost =
      srcUnitCost !== null ? roundCurrency(srcQty * srcUnitCost) : null;
    const costPerPack =
      totalPulledCost !== null ? roundCurrency(totalPulledCost / yldQty) : null;
    const suggestedPrice =
      costPerPack !== null
        ? roundCurrency(
            costPerPack * (1 + state.settings.defaultMarginPercent / 100)
          )
        : null;

    return {
      srcQty,
      yldQty,
      srcUnitCost,
      totalPulledCost,
      costPerPack,
      suggestedPrice,
      availableSourceStock: selectedSourceSummary.availableReadyStockQty,
    };
  }, [
    newUnit,
    selectedSourceSummary,
    sourceQtyStr,
    yieldQtyStr,
    state.settings.defaultMarginPercent,
  ]);

  const handleSelectSourceFruitForNew = (nextId: string) => {
    setSourceFruitId(nextId);
    const f = state.fruits.find((x) => x.id === nextId);
    if (f) {
      setNewEmoji(f.emoji);
      if (!newName.trim() || newName.endsWith(" Cortada")) {
        setNewName(`${f.name} Cortada`);
      }
    }
  };

  const handleAddFruit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;

    const isCut = newUnit === "cortada";
    const srcQty = isCut ? parseDecimalInput(sourceQtyStr) : null;
    const yldQty = isCut ? parseDecimalInput(yieldQtyStr) : null;

    if (isCut && (!sourceFruitId || !srcQty || !yldQty)) {
      notify(
        "Para fruta cortada, selecione a fruta inteira de origem, quantos kg/un usou e quantos pacotes renderam.",
        "error"
      );
      return;
    }

    const autoNotes =
      isCut && portionDesc.trim() && !newNotes.trim()
        ? `Porção cortada (${portionDesc.trim()})`
        : newNotes.trim();

    try {
      const shouldPull =
        isCut &&
        pullStockNow &&
        (selectedSourceSummary?.boughtQtyInSaleUnit || 0) > 0;

      await apiRequest("/api/admin/fruits", {
        method: "POST",
        body: JSON.stringify({
          name: newName.trim(),
          emoji: newEmoji || "🍎",
          saleUnit: newUnit,
          stepQty: newUnit === "kg" ? 0.5 : 1,
          pricingMode: newPricingMode,
          salePrice:
            newPricingMode === "fixed" ? parseDecimalInput(newPriceStr) : null,
          targetMarginPercent: null,
          availableInCatalog: true,
          notes: autoNotes,
          active: true,
          sourceFruitId: isCut ? sourceFruitId : null,
          sourceQtyPerYield: isCut ? srcQty : null,
          yieldQty: isCut ? yldQty : null,
          portionDesc: isCut ? portionDesc.trim() : "",
          pullNow: shouldPull,
          fairId: activeFair.id,
        }),
      });
      setNewName("");
      setNewPriceStr("");
      setNewNotes("");
      await onRefresh();
      notify(
        shouldPull
          ? `Fruta cortada cadastrada e ${srcQty} ${
              selectedSourceSummary
                ? SALE_UNIT_SHORT[selectedSourceSummary.fruit.saleUnit]
                : "kg"
            } já puxados do estoque para ${yldQty} pacotes!`
          : "Fruta adicionada ao catálogo!"
      );
    } catch (err: any) {
      notify(err.message, "error");
    }
  };

  const openCutModalForFruit = (fruitId: string) => {
    const f = state.fruits.find((x) => x.id === fruitId);
    if (!f) return;
    setCutModalFruitId(f.id);
    setCutSourceId(f.sourceFruitId || wholeFruits[0]?.id || "");
    setCutSourceQtyStr(
      f.sourceQtyPerYield ? String(f.sourceQtyPerYield).replace(".", ",") : "2"
    );
    setCutYieldQtyStr(f.yieldQty ? String(f.yieldQty).replace(".", ",") : "3");
    setCutPortionDesc(f.portionDesc || "500g");
    setCutSalePriceStr(
      f.salePrice !== null ? String(f.salePrice).replace(".", ",") : ""
    );
  };

  const handleConfirmCutFromCatalog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cutModalFruitId) return;
    const srcQty = parseDecimalInput(cutSourceQtyStr);
    const yldQty = parseDecimalInput(cutYieldQtyStr);
    const salePrice = parseDecimalInput(cutSalePriceStr);
    if (!cutSourceId || !srcQty || srcQty <= 0 || !yldQty || yldQty <= 0) {
      notify("Preencha a quantidade usada e quantos pacotes renderam.", "error");
      return;
    }

    setSavingCut(true);
    try {
      await apiRequest("/api/admin/preps", {
        method: "POST",
        body: JSON.stringify({
          fairId: activeFair.id,
          sourceFruitId: cutSourceId,
          sourceQtyUsed: srcQty,
          targetFruitId: cutModalFruitId,
          yieldQty: yldQty,
          portionDesc: cutPortionDesc,
          updateTargetSalePrice: salePrice && salePrice > 0 ? salePrice : null,
        }),
      });
      setCutModalFruitId(null);
      await onRefresh();
      notify("Estoque puxado da fruta inteira e pacotes cortados adicionados!");
    } catch (err: any) {
      notify(err.message, "error");
    } finally {
      setSavingCut(false);
    }
  };

  const updateFruit = async (fruitId: string, patch: Record<string, any>) => {
    try {
      await apiRequest(`/api/admin/fruits/${fruitId}`, {
        method: "PATCH",
        body: JSON.stringify({ ...patch, fairId: activeFair.id }),
      });
      await onRefresh();
    } catch (err: any) {
      notify(err.message, "error");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ newToken?: string }>("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          storeName,
          tagline,
          whatsapp,
          pixKey,
          pixReceiver,
          defaultDeliveryFee: parseDecimalInput(deliveryFeeStr) ?? 0,
          freeDeliveryMinOrder: parseDecimalInput(freeMinStr),
          defaultMarginPercent: parseDecimalInput(marginStr) ?? 45,
          catalogBannerNote: bannerNote,
          newPin: newPin.trim().length >= 4 ? newPin.trim() : undefined,
        }),
      });
      if (res.newToken) {
        setAuthToken(res.newToken);
      }
      setNewPin("");
      await onRefresh();
      notify("Configurações salvas com sucesso!");
    } catch (err: any) {
      notify(err.message, "error");
    }
  };

  const handleDownloadBackup = () => {
    const token = getAuthToken();
    window.open(
      `/api/admin/backup?token=${encodeURIComponent(token || "")}`,
      "_blank"
    );
  };

  const handleRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (
      !window.confirm(
        "Restaurar este backup substituirá os dados atuais. Deseja continuar?"
      )
    ) {
      e.target.value = "";
      return;
    }
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      await apiRequest("/api/admin/restore", {
        method: "POST",
        body: JSON.stringify(json),
      });
      await onRefresh();
      notify("Backup restaurado com sucesso!");
    } catch {
      notify("Arquivo inválido ou erro ao restaurar.", "error");
    } finally {
      e.target.value = "";
    }
  };

  const filteredCatalogFruits = useMemo(() => {
    const q = normalizeText(catalogSearch);
    return sortFruitsAlphabetically(
      state.fruits.filter((f) => {
        if (!f.active) return false;
        if (unitFilter === "kg" && f.saleUnit !== "kg") return false;
        if (unitFilter === "cortada" && f.saleUnit !== "cortada") return false;
        if (
          unitFilter === "unit_tray" &&
          (f.saleUnit === "kg" || f.saleUnit === "cortada")
        ) {
          return false;
        }
        if (q && !normalizeText(f.name).includes(q)) return false;
        return true;
      })
    );
  }, [state.fruits, catalogSearch, unitFilter]);

  const filteredCustomers = useMemo(() => {
    const q = normalizeText(customerSearch);
    if (!q) return state.customers;
    return state.customers.filter(
      (c) =>
        normalizeText(c.name).includes(q) ||
        normalizeText(c.neighborhood).includes(q) ||
        c.phone.includes(q)
    );
  }, [state.customers, customerSearch]);

  if (mode === "catalog") {
    const cutModalTarget = state.fruits.find((f) => f.id === cutModalFruitId);
    const cutModalSourceSummary = fruitSummaries.find(
      (s) => s.fruit.id === cutSourceId
    );

    return (
      <div className="space-y-5">
        {/* Load Official Spreadsheet Table Banner */}
        <div className="bg-emerald-50 border border-emerald-200 rounded-3xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="font-display font-bold text-sm text-emerald-950">
              📋 Tabela de Valores Oficial da Planilha Feira da Bibi
            </p>
            <p className="text-xs text-emerald-800">
              Carregue com 1 clique todas as 26 frutas e preços da sua planilha (Abacate, Manga Tommy/Kate, Mamão Formosa/Papaia, Cajá, Murici, Milho, etc.).
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              try {
                await apiRequest("/api/admin/fruits/load-official-table", {
                  method: "POST",
                  body: JSON.stringify({ replaceClean: true }),
                });
                await onRefresh();
                notify("Tabela oficial de 26 frutas carregada com sucesso!");
              } catch (e: any) {
                notify(e.message, "error");
              }
            }}
            className="h-10 px-4 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-extrabold shrink-0"
          >
            Carregar Tabela da Planilha
          </button>
        </div>

        {/* Add New Fruit Card */}
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <Apple size={20} className="text-brand-red shrink-0" />
            <div>
              <h3 className="font-display font-bold text-base sm:text-lg text-slate-900">
                Adicionar Fruta ao Catálogo
              </h3>
              <p className="text-xs text-slate-500">
                Escolha a unidade de venda — se escolher <strong>Cortada (Pacote / Pote)</strong>, você já pode puxar os quilos da fruta inteira que comprou!
              </p>
            </div>
          </div>

          <form onSubmit={handleAddFruit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Emoji + Nome da Fruta *
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newEmoji}
                    onChange={(e) => setNewEmoji(e.target.value)}
                    className="w-12 h-11 text-center rounded-xl border border-slate-300 text-lg"
                  />
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder={
                      newUnit === "cortada"
                        ? "Ex: Manga Tommy Cortada"
                        : "Ex: Pera Portuguesa"
                    }
                    className="flex-1 h-11 px-3 rounded-xl border border-slate-300 text-sm font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Unidade de Venda
                </label>
                <select
                  value={newUnit}
                  onChange={(e) => {
                    const nextU = e.target.value as SaleUnit;
                    setNewUnit(nextU);
                    if (nextU === "cortada" && wholeFruits.length > 0) {
                      const withStock =
                        wholeFruits.find((wf) => {
                          const sum = fruitSummaries.find(
                            (s) => s.fruit.id === wf.id
                          );
                          return (sum?.boughtQtyInSaleUnit || 0) > 0;
                        }) || wholeFruits[0];
                      handleSelectSourceFruitForNew(withStock.id);
                    }
                  }}
                  className="w-full h-11 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold"
                >
                  {SALE_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {SALE_UNIT_LABELS[u]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Modo de Preço
                </label>
                <select
                  value={newPricingMode}
                  onChange={(e) => setNewPricingMode(e.target.value as any)}
                  className="w-full h-11 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold"
                >
                  <option value="fixed">Preço Fixo Antes</option>
                  <option value="after_purchase">Definir Após Compra</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Preço Venda (R$)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  disabled={newPricingMode === "after_purchase"}
                  value={newPriceStr}
                  onChange={(e) => setNewPriceStr(e.target.value)}
                  placeholder={
                    newPricingMode === "after_purchase" ? "Após compra" : "Ex: 6,00"
                  }
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 text-xs font-mono font-bold disabled:bg-slate-100"
                />
              </div>

              <button
                type="submit"
                className="h-11 px-4 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-extrabold flex items-center justify-center gap-1.5"
              >
                <Plus size={16} /> Cadastrar
              </button>
            </div>

            {/* SPECIAL PANEL WHEN UNIT === 'cortada' */}
            {newUnit === "cortada" && (
              <div className="bg-amber-50/80 border-2 border-amber-300/90 rounded-2xl p-4 space-y-3.5">
                <div className="flex items-center gap-2 text-amber-950">
                  <Scissors size={18} className="text-brand-red shrink-0" />
                  <div>
                    <p className="font-display font-extrabold text-sm">
                      Rendimento da Fruta Cortada (Puxar da Fruta Inteira)
                    </p>
                    <p className="text-xs text-amber-900">
                      Ex: Com <strong>2 kg</strong> de Manga Tommy inteira já comprada, faço <strong>3 pacotes</strong> de <strong>500g</strong>.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Puxar de qual fruta inteira? *
                    </label>
                    <select
                      value={sourceFruitId}
                      onChange={(e) => handleSelectSourceFruitForNew(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-amber-300 bg-white text-xs font-bold text-slate-900"
                    >
                      {wholeFruits.map((wf) => {
                        const sum = fruitSummaries.find((s) => s.fruit.id === wf.id);
                        const stockInfo =
                          sum && sum.boughtQtyInSaleUnit > 0
                            ? ` — Saldo livre: ${formatQty(
                                sum.availableReadyStockQty,
                                wf.saleUnit
                              )} (Custo ${formatCurrency(sum.avgCostInSaleUnit)}/${
                                SALE_UNIT_SHORT[wf.saleUnit]
                              })`
                            : "";
                        return (
                          <option key={wf.id} value={wf.id}>
                            {wf.emoji} {wf.name}
                            {stockInfo}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Qtd inteira usada (
                      {selectedSourceSummary
                        ? SALE_UNIT_SHORT[selectedSourceSummary.fruit.saleUnit]
                        : "kg"}
                      ) *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={sourceQtyStr}
                      onChange={(e) => setSourceQtyStr(e.target.value)}
                      placeholder="Ex: 2"
                      className="w-full h-10 px-3 rounded-xl border border-amber-300 bg-white font-mono text-xs font-extrabold"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Rende qtos pcts *
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={yieldQtyStr}
                        onChange={(e) => setYieldQtyStr(e.target.value)}
                        placeholder="Ex: 3"
                        className="w-full h-10 px-2.5 rounded-xl border border-amber-300 bg-white font-mono text-xs font-extrabold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Peso pacote
                      </label>
                      <input
                        type="text"
                        value={portionDesc}
                        onChange={(e) => setPortionDesc(e.target.value)}
                        placeholder="500g"
                        className="w-full h-10 px-2.5 rounded-xl border border-amber-300 bg-white text-xs font-semibold"
                      />
                    </div>
                  </div>
                </div>

                {liveCutPreview && (
                  <div className="bg-white rounded-xl p-3 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      {liveCutPreview.costPerPack !== null ? (
                        <p className="text-slate-800">
                          Custo real de cada pacote cortado (já contando perda de casca/caroço):{" "}
                          <strong className="font-mono text-sm text-brand-leaf">
                            {formatCurrency(liveCutPreview.costPerPack)}
                          </strong>{" "}
                          <span className="text-slate-500">
                            (Total puxado: {formatCurrency(liveCutPreview.totalPulledCost)})
                          </span>
                        </p>
                      ) : (
                        <p className="text-slate-600">
                          A fruta inteira escolhida ainda não tem compra lançada hoje — o custo por pacote será calculado assim que você lançar a compra dela!
                        </p>
                      )}
                    </div>

                    {liveCutPreview.suggestedPrice !== null && (
                      <button
                        type="button"
                        onClick={() => {
                          setNewPricingMode("fixed");
                          setNewPriceStr(
                            String(liveCutPreview.suggestedPrice).replace(".", ",")
                          );
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 text-brand-leaf font-bold text-xs shrink-0 hover:bg-emerald-100"
                      >
                        Usar venda sugerida ({formatCurrency(liveCutPreview.suggestedPrice)})
                      </button>
                    )}
                  </div>
                )}

                {(selectedSourceSummary?.boughtQtyInSaleUnit || 0) > 0 && (
                  <label className="flex items-start sm:items-center gap-2.5 text-xs font-bold text-emerald-950 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={pullStockNow}
                      onChange={(e) => setPullStockNow(e.target.checked)}
                      className="w-4 h-4 mt-0.5 sm:mt-0 rounded shrink-0"
                    />
                    <span>
                      Já descontar esses{" "}
                      <strong>
                        {sourceQtyStr || "0"}{" "}
                        {selectedSourceSummary
                          ? SALE_UNIT_SHORT[selectedSourceSummary.fruit.saleUnit]
                          : "kg"}
                      </strong>{" "}
                      da <strong>{selectedSourceSummary?.fruit.name}</strong> comprada hoje e disponibilizar{" "}
                      <strong>{yieldQtyStr || "0"} pacotes cortados</strong> nesta feira (sem duplicar seu gasto!)
                    </span>
                  </label>
                )}
              </div>
            )}
          </form>
        </div>

        {/* Search & Filter Bar for Catalog */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-3 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              placeholder="Pesquisar fruta no catálogo (ex: Manga, Banana, Cortada...)"
              className="w-full h-10 pl-9 pr-8 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-brand-emerald"
            />
            {catalogSearch && (
              <button
                type="button"
                onClick={() => setCatalogSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <X size={15} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "all", label: "Todas" },
              { id: "kg", label: "No Quilo" },
              { id: "unit_tray", label: "Unid. / Bandejas" },
              { id: "cortada", label: "🔪 Cortadas" },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setUnitFilter(pill.id as any)}
                className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition ${
                  unitFilter === pill.id
                    ? "bg-brand-leaf text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        {/* Catalog List */}
        {filteredCatalogFruits.length === 0 ? (
          <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
            Nenhuma fruta encontrada para "{catalogSearch}".
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredCatalogFruits.map((fruit) => {
              const summary = fruitSummaries.find((s) => s.fruit.id === fruit.id);
              const baseFruit = fruit.sourceFruitId
                ? state.fruits.find((x) => x.id === fruit.sourceFruitId)
                : null;

              return (
                <div
                  key={fruit.id}
                  className={`bg-white rounded-3xl border p-4 shadow-2xs space-y-3 ${
                    fruit.saleUnit === "cortada"
                      ? "border-amber-300/90"
                      : "border-slate-200/80"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h4 className="font-display font-bold text-base text-slate-900">
                          {fruit.emoji} {fruit.name}
                        </h4>
                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                            fruit.saleUnit === "cortada"
                              ? "bg-amber-100 text-amber-950"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {SALE_UNIT_LABELS[fruit.saleUnit]}
                        </span>
                      </div>

                      {fruit.saleUnit === "cortada" && baseFruit && (
                        <p className="text-[11px] text-amber-900 font-medium mt-0.5">
                          🔪 Origem: <strong>{baseFruit.name}</strong> (
                          {fruit.sourceQtyPerYield}{" "}
                          {SALE_UNIT_SHORT[baseFruit.saleUnit]} → {fruit.yieldQty}{" "}
                          pcts {fruit.portionDesc || ""})
                          {summary && summary.boughtQtyInSaleUnit > 0
                            ? ` · Prontos hoje: ${summary.boughtQtyInSaleUnit} pcts`
                            : ""}
                        </p>
                      )}

                      {summary?.avgCostInSaleUnit !== null &&
                        summary?.avgCostInSaleUnit !== undefined && (
                          <p className="text-xs text-brand-leaf font-semibold mt-0.5">
                            Custo hoje: {formatCurrency(summary.avgCostInSaleUnit)}/
                            {SALE_UNIT_SHORT[fruit.saleUnit]} · Sugerido:{" "}
                            {formatCurrency(summary.suggestedSalePrice)}
                          </p>
                        )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {fruit.saleUnit === "cortada" && (
                        <button
                          type="button"
                          onClick={() => openCutModalForFruit(fruit.id)}
                          className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 text-[11px] font-extrabold flex items-center gap-1"
                          title="Puxar fruta inteira do estoque para cortar mais pacotes"
                        >
                          <Scissors size={12} /> + Cortar
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          updateFruit(fruit.id, {
                            availableInCatalog: !fruit.availableInCatalog,
                          })
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 ${
                          fruit.availableInCatalog
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-100 text-slate-500"
                        }`}
                        title="Exibir ou ocultar no Cardápio Online"
                      >
                        {fruit.availableInCatalog ? (
                          <Eye size={13} />
                        ) : (
                          <EyeOff size={13} />
                        )}
                        <span className="hidden sm:inline">
                          {fruit.availableInCatalog ? "No Cardápio" : "Oculta"}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditFruitModal(fruit)}
                        title="Editar nome, unidade de venda, emoji ou detalhes"
                        className="p-1.5 rounded-lg text-slate-500 hover:text-brand-leaf hover:bg-emerald-50 transition"
                      >
                        <Pencil size={15} />
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          if (!window.confirm(`Remover ${fruit.name} do catálogo?`))
                            return;
                          await apiRequest(`/api/admin/fruits/${fruit.id}`, {
                            method: "DELETE",
                          });
                          await onRefresh();
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-12 gap-2 items-end pt-2 border-t border-slate-100">
                    <div className="col-span-6">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        Estratégia de Preço
                      </label>
                      <select
                        value={fruit.pricingMode}
                        onChange={(e) =>
                          updateFruit(fruit.id, { pricingMode: e.target.value })
                        }
                        className="w-full h-9 px-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold"
                      >
                        <option value="fixed">Preço Fixo Antes</option>
                        <option value="after_purchase">Definir Após Compra</option>
                      </select>
                    </div>

                    <div className="col-span-6">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        Preço Venda (R$/{SALE_UNIT_SHORT[fruit.saleUnit]})
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        key={`${fruit.id}-${fruit.salePrice}`}
                        defaultValue={
                          fruit.salePrice !== null
                            ? String(fruit.salePrice).replace(".", ",")
                            : ""
                        }
                        placeholder="Em apuração"
                        onBlur={(e) => {
                          const parsed =
                            e.target.value.trim() === ""
                              ? null
                              : parseDecimalInput(e.target.value);
                          if (parsed !== fruit.salePrice) {
                            updateFruit(fruit.id, {
                              salePrice: parsed,
                              syncOpenOrdersPrice: true,
                            });
                            notify(`Preço de ${fruit.name} salvo e sincronizado!`);
                          }
                        }}
                        className="w-full h-9 px-2.5 rounded-xl border border-slate-300 font-mono text-xs font-bold text-slate-900"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Modal Puxar & Cortar Fruta */}
        {cutModalTarget && (
          <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-extrabold text-base sm:text-lg text-slate-900 flex items-center gap-2">
                  <Scissors size={18} className="text-brand-red" />
                  Cortar {cutModalTarget.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setCutModalFruitId(null)}
                  className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100"
                >
                  <X size={19} />
                </button>
              </div>

              <p className="text-xs text-slate-600">
                Puxa os quilos/unidades da fruta inteira já comprada hoje e transforma em pacotes prontos para venda (sem duplicar o gasto da feira).
              </p>

              <form onSubmit={handleConfirmCutFromCatalog} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Fruta inteira utilizada
                  </label>
                  <select
                    value={cutSourceId}
                    onChange={(e) => setCutSourceId(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-slate-50 text-xs sm:text-sm font-bold"
                  >
                    {wholeFruits.map((wf) => {
                      const sum = fruitSummaries.find((s) => s.fruit.id === wf.id);
                      return (
                        <option key={wf.id} value={wf.id}>
                          {wf.emoji} {wf.name} (Saldo:{" "}
                          {formatQty(
                            sum?.availableReadyStockQty || 0,
                            wf.saleUnit
                          )}
                          )
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Qtd usada (
                      {cutModalSourceSummary
                        ? SALE_UNIT_SHORT[cutModalSourceSummary.fruit.saleUnit]
                        : "kg"}
                      ) *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cutSourceQtyStr}
                      onChange={(e) => setCutSourceQtyStr(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Pacotes gerados *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cutYieldQtyStr}
                      onChange={(e) => setCutYieldQtyStr(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-sm font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Porção (ex: 500g)
                    </label>
                    <input
                      type="text"
                      value={cutPortionDesc}
                      onChange={(e) => setCutPortionDesc(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Preço Venda / pct (R$)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cutSalePriceStr}
                      onChange={(e) => setCutSalePriceStr(e.target.value)}
                      placeholder="Ex: 6,00"
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-sm font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCutModalFruitId(null)}
                    className="h-11 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingCut}
                    className="h-11 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-extrabold disabled:opacity-50"
                  >
                    {savingCut ? "Salvando..." : "Confirmar Corte"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal Editar Fruta Cadastrada (Lápis) */}
        {editingFruit && (
          <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-extrabold text-base sm:text-lg text-slate-900 flex items-center gap-2">
                  <Pencil size={18} className="text-brand-leaf" />
                  Editar Fruta: {editingFruit.emoji} {editingFruit.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingFruit(null)}
                  className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100"
                >
                  <X size={19} />
                </button>
              </div>

              <form onSubmit={handleSaveEditedFruit} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Emoji + Nome da Fruta *
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={editEmoji}
                      onChange={(e) => setEditEmoji(e.target.value)}
                      className="w-14 h-11 rounded-xl border border-slate-300 text-center text-lg"
                      maxLength={4}
                    />
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="Ex: Uva Verde (500g)"
                      className="flex-1 h-11 px-3 rounded-xl border border-slate-300 text-sm font-bold text-slate-900"
                      required
                    />
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {[
                      "🍎",
                      "🍌",
                      "🥭",
                      "🍇",
                      "🍓",
                      "🍍",
                      "🍉",
                      "🍊",
                      "🍋",
                      "🥑",
                      "🥝",
                      "🍈",
                      "🍑",
                      "🍒",
                      "🌽",
                      "🥗",
                    ].map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setEditEmoji(em)}
                        className={`w-7 h-7 rounded-lg text-sm flex items-center justify-center border ${
                          editEmoji === em
                            ? "border-brand-leaf bg-emerald-50"
                            : "border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Unidade de Venda *
                    </label>
                    <select
                      value={editUnit}
                      onChange={(e) => setEditUnit(e.target.value as SaleUnit)}
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-slate-50 text-xs sm:text-sm font-bold text-slate-900"
                    >
                      {SALE_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {SALE_UNIT_LABELS[u]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Categoria
                    </label>
                    <select
                      value={editCategory}
                      onChange={(e) =>
                        setEditCategory(e.target.value as FruitItem["category"])
                      }
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-slate-50 text-xs sm:text-sm font-semibold text-slate-800"
                    >
                      <option value="frutas_dia">Frutas do Dia a Dia</option>
                      <option value="tropicais">Tropicais</option>
                      <option value="citricas">Cítricas</option>
                      <option value="especiais">Especiais / Bandejas</option>
                      <option value="outros">Outros</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Estratégia de Preço
                    </label>
                    <select
                      value={editPricingMode}
                      onChange={(e) =>
                        setEditPricingMode(
                          e.target.value as "fixed" | "after_purchase"
                        )
                      }
                      className="w-full h-11 px-2.5 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold"
                    >
                      <option value="fixed">Preço Fixo Antes</option>
                      <option value="after_purchase">Definir Após Compra</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Preço Venda (R$/{SALE_UNIT_SHORT[editUnit]})
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={editPriceStr}
                      onChange={(e) => setEditPriceStr(e.target.value)}
                      placeholder={
                        editPricingMode === "after_purchase"
                          ? "Opcional"
                          : "Ex: 20,00"
                      }
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-sm font-bold"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Markup Alvo (%)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={editTargetMarginStr}
                      onChange={(e) => setEditTargetMarginStr(e.target.value)}
                      placeholder={`Padrão (${state.settings.defaultMarginPercent}%)`}
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono text-xs font-semibold"
                    />
                  </div>
                </div>

                {editUnit === "cortada" && (
                  <div className="rounded-2xl border border-amber-300 bg-amber-50/70 p-3.5 space-y-2.5">
                    <p className="text-xs font-extrabold text-amber-950">
                      🔪 Receita de Rendimento (Fruta Cortada)
                    </p>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Fruta inteira de origem
                      </label>
                      <select
                        value={editSourceFruitId}
                        onChange={(e) => setEditSourceFruitId(e.target.value)}
                        className="w-full h-10 px-2.5 rounded-xl border border-amber-300 bg-white text-xs font-bold"
                      >
                        <option value="">Sem vínculo fixo</option>
                        {wholeFruits
                          .filter((wf) => wf.id !== editingFruit.id)
                          .map((wf) => (
                            <option key={wf.id} value={wf.id}>
                              {wf.emoji} {wf.name} ({SALE_UNIT_SHORT[wf.saleUnit]})
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-0.5">
                          Qtd Inteira Usada
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={editSourceQtyStr}
                          onChange={(e) => setEditSourceQtyStr(e.target.value)}
                          className="w-full h-9 px-2.5 rounded-xl border border-amber-300 bg-white font-mono text-xs font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-0.5">
                          Potes Gerados
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={editYieldQtyStr}
                          onChange={(e) => setEditYieldQtyStr(e.target.value)}
                          className="w-full h-9 px-2.5 rounded-xl border border-amber-300 bg-white font-mono text-xs font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-0.5">
                          Porção (ex: 500g)
                        </label>
                        <input
                          type="text"
                          value={editPortionDesc}
                          onChange={(e) => setEditPortionDesc(e.target.value)}
                          placeholder="500g"
                          className="w-full h-9 px-2.5 rounded-xl border border-amber-300 bg-white text-xs"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Observação para os Clientes (opcional)
                  </label>
                  <input
                    type="text"
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Ex: Sem semente · bandeja de 500g"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingFruit(null)}
                    className="h-11 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingFruitEdit}
                    className="h-11 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Save size={15} />
                    {savingFruitEdit ? "Salvando..." : "Salvar Alterações"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // SETTINGS & CUSTOMERS MODE
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Store, Pix & Security Settings */}
        <form
          onSubmit={handleSaveSettings}
          className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-sm space-y-4"
        >
          <div className="flex items-center gap-2">
            <Settings size={20} className="text-brand-leaf" />
            <h3 className="font-display font-bold text-lg text-slate-900">
              Dados da Feira, Pix e Senha
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Nome do Negócio
              </label>
              <input
                type="text"
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-semibold"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                WhatsApp Principal
              </label>
              <input
                type="text"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Chave Pix (vai nas cobranças)
              </label>
              <input
                type="text"
                value={pixKey}
                onChange={(e) => setPixKey(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Nome do Recebedor Pix
              </label>
              <input
                type="text"
                value={pixReceiver}
                onChange={(e) => setPixReceiver(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Entrega Padrão (R$)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={deliveryFeeStr}
                onChange={(e) => setDeliveryFeeStr(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Frete Grátis acima (R$)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={freeMinStr}
                onChange={(e) => setFreeMinStr(e.target.value)}
                placeholder="Opcional"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Markup Padrão (%)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={marginStr}
                onChange={(e) => setMarginStr(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Aviso no topo do Cardápio Online
            </label>
            <input
              type="text"
              value={bannerNote}
              onChange={(e) => setBannerNote(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
            />
          </div>

          <div className="pt-2 border-t border-slate-100">
            <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
              <Lock size={13} className="text-brand-red" />
              Trocar Senha do Casal (mínimo 4 caracteres)
            </label>
            <input
              type="password"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              placeholder="Deixe em branco para manter a senha atual"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm"
            />
          </div>

          <button
            type="submit"
            className="w-full h-11 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm"
          >
            <Save size={16} /> Salvar Configurações
          </button>
        </form>

        {/* Customers Directory & Backup */}
        <div className="space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm space-y-3">
            <h3 className="font-display font-bold text-base text-slate-900">
              Backup de Segurança dos Dados
            </h3>
            <p className="text-xs text-slate-500">
              Baixe uma cópia completa das feiras, clientes e produtos a qualquer momento, ou restaure um arquivo salvo.
            </p>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleDownloadBackup}
                className="h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Download size={14} /> Baixar Backup (.json)
              </button>
              <label className="h-10 px-4 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                <Upload size={14} /> Restaurar Backup
                <input
                  type="file"
                  accept=".json"
                  onChange={handleRestoreBackup}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
                <Users size={18} className="text-brand-emerald" />
                Clientes Salvos ({state.customers.length})
              </h3>
            </div>
            {state.customers.length > 3 && (
              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder="Buscar cliente por nome ou bairro..."
                  className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                />
              </div>
            )}
            {filteredCustomers.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                Nenhum cliente encontrado.
              </p>
            ) : (
              <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                {filteredCustomers.map((c) => (
                  <div
                    key={c.id}
                    className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900">{c.name}</p>
                      <p className="text-slate-500">
                        {c.phone || "Sem telefone"}
                        {c.neighborhood ? ` · ${c.neighborhood}` : ""}
                        {c.address ? ` (${c.address})` : ""}
                      </p>
                    </div>
                    <button
                      onClick={async () => {
                        if (!window.confirm(`Remover ${c.name} da agenda?`))
                          return;
                        await apiRequest(`/api/admin/customers/${c.id}`, {
                          method: "DELETE",
                        });
                        await onRefresh();
                      }}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
