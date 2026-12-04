import React, { useState } from "react";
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
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  formatCurrency,
  getAuthToken,
  parseDecimalInput,
  setAuthToken,
} from "@/lib/api";
import {
  FairCycle,
  FruitItem,
  SALE_UNIT_LABELS,
  SALE_UNIT_SHORT,
  SALE_UNITS,
  SaleUnit,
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
  // New fruit form
  const [newName, setNewName] = useState("");
  const [newEmoji, setNewEmoji] = useState("🍓");
  const [newUnit, setNewUnit] = useState<SaleUnit>("kg");
  const [newPricingMode, setNewPricingMode] = useState<"fixed" | "after_purchase">("fixed");
  const [newPriceStr, setNewPriceStr] = useState("");
  const [newNotes, setNewNotes] = useState("");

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
  const [marginStr, setMarginStr] = useState(String(state.settings.defaultMarginPercent));
  const [bannerNote, setBannerNote] = useState(state.settings.catalogBannerNote);
  const [newPin, setNewPin] = useState("");

  const handleAddFruit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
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
          notes: newNotes.trim(),
          active: true,
        }),
      });
      setNewName("");
      setNewPriceStr("");
      setNewNotes("");
      await onRefresh();
      notify("Fruta adicionada ao catálogo!");
    } catch (err: any) {
      notify(err.message, "error");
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
    window.open(`/api/admin/backup?token=${encodeURIComponent(token || "")}`, "_blank");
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
    } catch (err: any) {
      notify("Arquivo inválido ou erro ao restaurar.", "error");
    } finally {
      e.target.value = "";
    }
  };

  if (mode === "catalog") {
    return (
      <div className="space-y-6">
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
        <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <Apple size={20} className="text-brand-red" />
            <div>
              <h3 className="font-display font-bold text-lg text-slate-900">
                Adicionar Fruta ao Catálogo
              </h3>
              <p className="text-xs text-slate-500">
                Escolha entre divulgar <strong>preço fixo antes</strong> ou <strong>definir depois da compra</strong> usando custo + margem.
              </p>
            </div>
          </div>

          <form onSubmit={handleAddFruit} className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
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
                  placeholder="Ex: Pera Portuguesa"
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
                onChange={(e) => setNewUnit(e.target.value as SaleUnit)}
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
                placeholder={newPricingMode === "after_purchase" ? "Após compra" : "Ex: 9,90"}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-xs font-mono disabled:bg-slate-100"
              />
            </div>

            <button
              type="submit"
              className="h-11 px-4 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Plus size={16} /> Cadastrar
            </button>
          </form>
        </div>

        {/* Catalog List */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {state.fruits
            .filter((f) => f.active)
            .map((fruit) => {
              const summary = fruitSummaries.find((s) => s.fruit.id === fruit.id);

              return (
                <div
                  key={fruit.id}
                  className="bg-white rounded-3xl border border-slate-200/80 p-4 shadow-xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-display font-bold text-base text-slate-900">
                        {fruit.emoji} {fruit.name}{" "}
                        <span className="text-xs font-normal text-slate-500">
                          ({SALE_UNIT_LABELS[fruit.saleUnit]})
                        </span>
                      </h4>
                      {summary?.avgCostInSaleUnit !== null &&
                        summary?.avgCostInSaleUnit !== undefined && (
                          <p className="text-xs text-brand-leaf font-semibold mt-0.5">
                            Custo médio hoje:{" "}
                            {formatCurrency(summary.avgCostInSaleUnit)}/
                            {SALE_UNIT_SHORT[fruit.saleUnit]} · Sugerido:{" "}
                            {formatCurrency(summary.suggestedSalePrice)}
                          </p>
                        )}
                    </div>

                    <div className="flex items-center gap-1">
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
                        {fruit.availableInCatalog ? <Eye size={13} /> : <EyeOff size={13} />}
                        {fruit.availableInCatalog ? "No Cardápio" : "Oculta"}
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          if (!window.confirm(`Remover ${fruit.name} do catálogo?`)) return;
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
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
                <Users size={18} className="text-brand-emerald" />
                Clientes Salvos Automaticamente ({state.customers.length})
              </h3>
            </div>
            {state.customers.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                Os clientes são salvos automaticamente conforme fazem ou recebem pedidos!
              </p>
            ) : (
              <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                {state.customers.map((c) => (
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
                        if (!window.confirm(`Remover ${c.name} da agenda?`)) return;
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
