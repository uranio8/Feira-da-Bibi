import React, { useMemo, useState } from "react";
import {
  CheckSquare,
  Square,
  Send,
  Copy,
  Check,
  Truck,
  Store,
  DollarSign,
  CheckCircle2,
  MapPin,
  Eye,
  Lock,
  Ban,
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  buildCustomerBillWhatsApp,
  formatCurrency,
  openWhatsAppChat,
  parseDecimalInput,
} from "@/lib/api";
import {
  computeOrderTotals,
  FairCycle,
  getEffectiveItemQty,
  isPendingScaleWeight,
  Order,
  OrderItem,
  SALE_UNIT_SHORT,
} from "@shared/schema";

interface SeparationBillingTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  avgCostByFruitId: Record<string, number | null>;
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: "success" | "error") => void;
}

export function SeparationBillingTab({
  state,
  activeFair,
  avgCostByFruitId,
  onRefresh,
  notify,
}: SeparationBillingTabProps) {
  const [sheetMode, setSheetMode] = useState<"pessoal" | "clientes">("pessoal");
  const [viewFilter, setViewFilter] = useState<
    "all" | "to_separate" | "unpaid" | "delivery_route"
  >("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const allActiveOrders = useMemo(
    () =>
      state.orders.filter(
        (o) => o.fairId === activeFair.id && o.status !== "cancelled"
      ),
    [state.orders, activeFair.id]
  );

  const globalTotals = useMemo(() => {
    let custoTotalSacolas = 0;
    let valorTotalCobrado = 0;
    let lucroSacolas = 0;
    let paid = 0;
    let unpaid = 0;
    for (const o of allActiveOrders) {
      const t = computeOrderTotals(o, avgCostByFruitId);
      custoTotalSacolas += t.itemsCostTotal;
      valorTotalCobrado += t.total;
      lucroSacolas += t.orderProfit;
      if (o.paymentStatus === "paid") paid += t.total;
      else unpaid += t.total;
    }
    return {
      custoTotalSacolas,
      valorTotalCobrado,
      lucroSacolas,
      paid,
      unpaid,
    };
  }, [allActiveOrders, avgCostByFruitId]);

  const orders = useMemo(() => {
    return allActiveOrders.filter((o) => {
      if (viewFilter === "to_separate") {
        return o.status !== "separated" && o.status !== "delivered";
      }
      if (viewFilter === "unpaid") {
        return o.paymentStatus === "unpaid";
      }
      if (viewFilter === "delivery_route") {
        return o.fulfillmentType === "delivery" && o.status !== "delivered";
      }
      return true;
    });
  }, [allActiveOrders, viewFilter]);

  const updateOrderPatch = async (orderId: string, patch: Record<string, any>) => {
    try {
      await apiRequest(`/api/admin/orders/${orderId}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      await onRefresh();
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleToggleItemSeparated = async (order: Order, item: OrderItem) => {
    const reqUnit = item.orderUnit || item.unit;
    const nextSeparated = !item.separated;
    const nextItems = order.items.map((x) =>
      x.id === item.id
        ? {
            ...x,
            separated: nextSeparated,
            actualQty:
              nextSeparated && x.actualQty === null && reqUnit === x.unit
                ? x.orderedQty
                : x.actualQty,
          }
        : x
    );
    const allDone = nextItems.every((x) => x.separated);
    await updateOrderPatch(order.id, {
      items: nextItems,
      status:
        allDone && order.status !== "delivered"
          ? "separated"
          : !allDone && order.status === "separated"
          ? "confirmed"
          : order.status,
    });
  };

  const handleToggleItemOutOfStock = async (order: Order, item: OrderItem) => {
    const nextOut = !item.outOfStock;
    const nextItems = order.items.map((x) =>
      x.id === item.id
        ? {
            ...x,
            outOfStock: nextOut,
            separated: nextOut ? true : x.separated,
          }
        : x
    );
    const allDone = nextItems.every((x) => x.separated);
    await updateOrderPatch(order.id, {
      items: nextItems,
      status:
        allDone && order.status !== "delivered"
          ? "separated"
          : !allDone && order.status === "separated"
          ? "confirmed"
          : order.status,
    });
    notify(
      nextOut
        ? `${item.fruitName} marcada como "Em falta" (R$ 0) só para ${order.customerName}.`
        : `${item.fruitName} voltou ao normal no pedido de ${order.customerName}.`
    );
  };

  const handleItemFieldBlur = async (
    order: Order,
    item: OrderItem,
    field: "actualQty" | "unitPrice" | "customUnitCost",
    rawStr: string
  ) => {
    const parsed = rawStr.trim() === "" ? null : parseDecimalInput(rawStr);
    const currentVal =
      field === "actualQty"
        ? item.actualQty
        : field === "unitPrice"
        ? item.unitPrice
        : item.customUnitCost ?? null;
    if (parsed === currentVal) return;

    const nextItems = order.items.map((x) => {
      if (x.id !== item.id) return x;
      const updated = { ...x, [field]: parsed };
      if (field === "actualQty" && parsed !== null) {
        updated.separated = true;
      }
      return updated;
    });
    const allDone = nextItems.every((x) => x.separated);
    await updateOrderPatch(order.id, {
      items: nextItems,
      status: allDone && order.status !== "delivered" ? "separated" : order.status,
    });
  };

  const handleCopyBill = (order: Order) => {
    const msg = buildCustomerBillWhatsApp(order, activeFair, state.settings);
    navigator.clipboard.writeText(msg).then(() => {
      setCopiedId(order.id);
      notify(`Conta com Pix de ${order.customerName} copiada!`);
      setTimeout(() => setCopiedId(null), 2500);
    });
  };

  const handleSendWhatsApp = (order: Order) => {
    const msg = buildCustomerBillWhatsApp(order, activeFair, state.settings);
    const opened = openWhatsAppChat(order.customerPhone, msg);
    if (!opened) {
      navigator.clipboard.writeText(msg).then(() => {
        notify(
          "Telefone sem DDD — copiamos a conta com Pix para você colar no WhatsApp!"
        );
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Switcher: ABA PESSOAL (com Custo & Lucro) vs ABA CLIENTES (limpa p/ mostrar/printar) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-3 sm:p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl sm:w-auto">
            <button
              type="button"
              onClick={() => setSheetMode("pessoal")}
              className={`py-2 px-3 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
                sheetMode === "pessoal"
                  ? "bg-brand-leaf text-white shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Lock size={13} />
              <span>Aba Pessoal (Custo & Lucro)</span>
            </button>
            <button
              type="button"
              onClick={() => setSheetMode("clientes")}
              className={`py-2 px-3 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
                sheetMode === "clientes"
                  ? "bg-sky-700 text-white shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Eye size={13} />
              <span>Aba Clientes (Sem Custo)</span>
            </button>
          </div>

          {sheetMode === "pessoal" ? (
            <div className="grid grid-cols-3 gap-2 text-center sm:text-right text-xs bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/70">
              <div>
                <span className="block text-[10px] font-bold text-rose-700 uppercase">
                  Custo Sacolas
                </span>
                <span className="font-mono font-extrabold text-slate-900">
                  {formatCurrency(globalTotals.custoTotalSacolas)}
                </span>
              </div>
              <div className="border-x border-slate-200 px-2">
                <span className="block text-[10px] font-bold text-sky-700 uppercase">
                  Valor Total
                </span>
                <span className="font-mono font-extrabold text-slate-900">
                  {formatCurrency(globalTotals.valorTotalCobrado)}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold text-emerald-700 uppercase">
                  Lucro Pedidos
                </span>
                <span className="font-mono font-extrabold text-brand-emerald">
                  {globalTotals.lucroSacolas > 0 ? "+" : ""}
                  {formatCurrency(globalTotals.lucroSacolas)}
                </span>
              </div>
            </div>
          ) : (
            <div className="text-xs text-sky-800 bg-sky-50 px-3 py-2 rounded-xl border border-sky-200 font-medium">
              📸 Visão limpa igual à aba <strong>Clientes</strong> da planilha (oculta seus custos e lucros).
            </div>
          )}
        </div>

        {/* Filter Pills */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-2 border-t border-slate-100">
          <button
            onClick={() => setViewFilter("all")}
            className={`py-2 px-2 rounded-xl text-xs font-extrabold transition ${
              viewFilter === "all"
                ? "bg-slate-900 text-white"
                : "bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            Todos ({allActiveOrders.length})
          </button>
          <button
            onClick={() => setViewFilter("to_separate")}
            className={`py-2 px-2 rounded-xl text-xs font-extrabold transition ${
              viewFilter === "to_separate"
                ? "bg-slate-900 text-white"
                : "bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            🧺 Falta Pesar
          </button>
          <button
            onClick={() => setViewFilter("unpaid")}
            className={`py-2 px-2 rounded-xl text-xs font-extrabold transition ${
              viewFilter === "unpaid"
                ? "bg-slate-900 text-white"
                : "bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            💳 Falta Pagar ({formatCurrency(globalTotals.unpaid)})
          </button>
          <button
            onClick={() => setViewFilter("delivery_route")}
            className={`py-2 px-2 rounded-xl text-xs font-extrabold transition ${
              viewFilter === "delivery_route"
                ? "bg-slate-900 text-white"
                : "bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            🚚 Entregas
          </button>
        </div>
      </div>

      {orders.length === 0 ? (
        <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          Nenhum pedido encontrado neste filtro!
        </div>
      ) : (
        <div className="space-y-5">
          {orders.map((order) => {
            const totals = computeOrderTotals(order, avgCostByFruitId);
            const allSeparated = order.items.every((i) => i.separated);

            return (
              <div
                key={order.id}
                className="bg-white rounded-3xl border border-slate-300/90 shadow-sm overflow-hidden"
              >
                {/* Green Customer Title Banner (Just like "Cristiane" / "Lindalva" in Excel!) */}
                <div className="bg-[#70AD47]/20 border-b border-[#70AD47]/35 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display font-extrabold text-base sm:text-lg text-slate-900">
                        {order.customerName}
                      </h3>
                      {allSeparated && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-600 text-white">
                          Pesado ✓
                        </span>
                      )}
                      {order.paymentStatus === "paid" && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-brand-leaf text-white">
                          Pago ✓
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-700 mt-0.5">
                      {order.fulfillmentType === "delivery" ? (
                        <span className="inline-flex items-center gap-1 font-medium">
                          <Truck size={13} className="text-brand-leaf shrink-0" />
                          <span>
                            {order.address
                              ? `${order.address}${
                                  order.neighborhood ? ` (${order.neighborhood})` : ""
                                }`
                              : "Entrega"}
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium">
                          <Store size={13} /> Retirada
                        </span>
                      )}
                      {order.address && order.fulfillmentType === "delivery" && (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                            `${order.address} ${order.neighborhood} Fortaleza`
                          )}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-brand-leaf font-bold hover:underline"
                        >
                          <MapPin size={12} /> Mapa
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* DESKTOP EXCEL-STYLE TABLE (Matches Cristiane's exact columns!) */}
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-[#1F4E78] text-white font-extrabold uppercase tracking-wider text-[11px]">
                        <th className="py-2.5 px-3 text-left">Produtos</th>
                        <th className="py-2.5 px-2 text-center">Tipo</th>
                        <th className="py-2.5 px-2 text-center">Quantidade</th>
                        <th className="py-2.5 px-2 text-center">KG / Real</th>
                        {sheetMode === "pessoal" && (
                          <>
                            <th className="py-2.5 px-2 text-center">Custo/kg</th>
                            <th className="py-2.5 px-2 text-right">Custo Total</th>
                          </>
                        )}
                        <th className="py-2.5 px-2 text-center">
                          {sheetMode === "pessoal" ? "Venda/kg" : "Valor do kg"}
                        </th>
                        <th className="py-2.5 px-3 text-right">Valor Total</th>
                        {sheetMode === "pessoal" && (
                          <th className="py-2.5 px-3 text-right">Lucro</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {order.items.map((item) => {
                        const reqUnit = item.orderUnit || item.unit;
                        const pendingScale = isPendingScaleWeight(item);
                        const effectiveQty = getEffectiveItemQty(item);
                        const activeCost =
                          item.customUnitCost !== null &&
                          item.customUnitCost !== undefined
                            ? item.customUnitCost
                            : avgCostByFruitId[item.fruitId] ?? null;

                        const custoTotal =
                          !pendingScale && activeCost !== null
                            ? effectiveQty * activeCost
                            : null;
                        const valorTotal =
                          !pendingScale && item.unitPrice !== null
                            ? effectiveQty * item.unitPrice
                            : null;
                        const lucro =
                          valorTotal !== null && custoTotal !== null
                            ? valorTotal - custoTotal
                            : null;

                        return (
                          <tr key={item.id} className="hover:bg-slate-50/80">
                            <td className="py-2 px-3 bg-amber-50/60 font-bold text-slate-900">
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-2 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => handleToggleItemSeparated(order, item)}
                                    className="shrink-0"
                                  >
                                    {item.separated ? (
                                      <CheckSquare
                                        size={17}
                                        className="text-brand-emerald"
                                      />
                                    ) : (
                                      <Square size={17} className="text-slate-400" />
                                    )}
                                  </button>
                                  <span className={item.outOfStock ? "line-through opacity-60" : ""}>
                                    {item.emoji} {item.fruitName}
                                    {item.outOfStock && (
                                      <span className="ml-1.5 inline-block text-[10px] font-extrabold px-1.5 py-0.2 rounded-md bg-rose-100 text-rose-800 no-underline">
                                        Em falta (R$ 0)
                                      </span>
                                    )}
                                    {item.itemNotes ? (
                                      <span className="block text-[10px] font-normal text-slate-500">
                                        {item.itemNotes}
                                      </span>
                                    ) : null}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleToggleItemOutOfStock(order, item)}
                                  title={
                                    item.outOfStock
                                      ? "Desmarcar 'Em falta' neste pedido"
                                      : "Marcar 'Em falta' somente neste pedido"
                                  }
                                  className={`p-1 rounded-lg border shrink-0 transition ${
                                    item.outOfStock
                                      ? "bg-rose-100 border-rose-300 text-rose-700"
                                      : "border-transparent text-slate-300 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50"
                                  }`}
                                >
                                  <Ban size={13} />
                                </button>
                              </div>
                            </td>

                            <td className="py-2 px-2 text-center bg-rose-50/40 font-medium text-slate-700">
                              {reqUnit === "un" ? "unidades" : SALE_UNIT_SHORT[reqUnit]}
                            </td>

                            <td className="py-2 px-2 text-center bg-indigo-50/40 font-mono font-bold text-slate-900">
                              {item.orderedQty}
                            </td>

                            {/* KG / Real (Editable on scale!) */}
                            <td className="py-2 px-2 text-center bg-orange-50/60">
                              <input
                                type="text"
                                inputMode="decimal"
                                key={`${item.id}-d-qty-${item.actualQty}`}
                                defaultValue={
                                  item.actualQty !== null
                                    ? String(item.actualQty).replace(".", ",")
                                    : reqUnit === item.unit
                                    ? String(item.orderedQty).replace(".", ",")
                                    : ""
                                }
                                placeholder={pendingScale ? "Pesar kg" : "0,00"}
                                onBlur={(e) =>
                                  handleItemFieldBlur(
                                    order,
                                    item,
                                    "actualQty",
                                    e.target.value
                                  )
                                }
                                className={`w-20 h-8 px-2 rounded-lg border text-center font-mono font-extrabold ${
                                  pendingScale
                                    ? "border-orange-400 bg-white text-orange-950 placeholder:text-orange-600"
                                    : "border-slate-300 bg-white text-slate-900"
                                }`}
                              />
                            </td>

                            {sheetMode === "pessoal" && (
                              <>
                                {/* Custo/KG (Auto from CEASA batch, or editable inline!) */}
                                <td className="py-2 px-2 text-center bg-purple-50/40">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    key={`${item.id}-d-cost-${activeCost}`}
                                    defaultValue={
                                      activeCost !== null
                                        ? String(activeCost).replace(".", ",")
                                        : ""
                                    }
                                    placeholder="Custo"
                                    onBlur={(e) =>
                                      handleItemFieldBlur(
                                        order,
                                        item,
                                        "customUnitCost",
                                        e.target.value
                                      )
                                    }
                                    className="w-20 h-8 px-2 rounded-lg border border-slate-300 bg-white text-center font-mono font-semibold text-slate-800"
                                  />
                                </td>

                                {/* Custo Total */}
                                <td className="py-2 px-2 text-right bg-rose-50/60 font-mono font-bold text-rose-900">
                                  {custoTotal !== null
                                    ? formatCurrency(custoTotal)
                                    : "—"}
                                </td>
                              </>
                            )}

                            {/* Venda/KG */}
                            <td className="py-2 px-2 text-center bg-amber-100/35">
                              <input
                                type="text"
                                inputMode="decimal"
                                key={`${item.id}-d-price-${item.unitPrice}`}
                                defaultValue={
                                  item.unitPrice !== null
                                    ? String(item.unitPrice).replace(".", ",")
                                    : ""
                                }
                                placeholder="R$"
                                onBlur={(e) =>
                                  handleItemFieldBlur(
                                    order,
                                    item,
                                    "unitPrice",
                                    e.target.value
                                  )
                                }
                                className="w-20 h-8 px-2 rounded-lg border border-slate-300 bg-white text-center font-mono font-bold text-slate-900"
                              />
                            </td>

                            {/* Valor Total */}
                            <td className="py-2 px-3 text-right bg-cyan-50/60 font-mono font-extrabold text-cyan-950">
                              {valorTotal !== null ? formatCurrency(valorTotal) : "—"}
                            </td>

                            {/* Lucro */}
                            {sheetMode === "pessoal" && (
                              <td
                                className={`py-2 px-3 text-right bg-emerald-50/60 font-mono font-extrabold ${
                                  lucro !== null && lucro < 0
                                    ? "text-red-600"
                                    : "text-brand-leaf"
                                }`}
                              >
                                {lucro !== null ? formatCurrency(lucro) : "—"}
                              </td>
                            )}
                          </tr>
                        );
                      })}

                      {/* TOTAIS Row (Just like Excel!) */}
                      <tr className="bg-slate-100 font-extrabold text-xs border-t-2 border-slate-300">
                        <td colSpan={4} className="py-2.5 px-3 text-slate-800">
                          TOTAIS DO PEDIDO
                          {totals.deliveryFee > 0
                            ? ` (+ entrega ${formatCurrency(totals.deliveryFee)})`
                            : ""}
                        </td>
                        {sheetMode === "pessoal" && (
                          <>
                            <td />
                            <td className="py-2.5 px-2 text-right font-mono text-rose-800">
                              {formatCurrency(totals.itemsCostTotal)}
                            </td>
                          </>
                        )}
                        <td />
                        <td className="py-2.5 px-3 text-right font-mono text-sm text-cyan-950">
                          {formatCurrency(totals.total)}
                        </td>
                        {sheetMode === "pessoal" && (
                          <td
                            className={`py-2.5 px-3 text-right font-mono text-sm ${
                              totals.orderProfit >= 0
                                ? "text-brand-emerald"
                                : "text-red-600"
                            }`}
                          >
                            {totals.orderProfit > 0 ? "+" : ""}
                            {formatCurrency(totals.orderProfit)}
                          </td>
                        )}
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* MOBILE CARDS FOR EACH ITEM (Zero Horizontal Scroll, All Pessoal/Clientes Fields!) */}
                <div className="lg:hidden p-3.5 space-y-2.5">
                  {order.items.map((item) => {
                    const reqUnit = item.orderUnit || item.unit;
                    const pendingScale = isPendingScaleWeight(item);
                    const effectiveQty = getEffectiveItemQty(item);
                    const activeCost =
                      item.customUnitCost !== null &&
                      item.customUnitCost !== undefined
                        ? item.customUnitCost
                        : avgCostByFruitId[item.fruitId] ?? null;

                    const custoTotal =
                      !pendingScale && activeCost !== null
                        ? effectiveQty * activeCost
                        : null;
                    const valorTotal =
                      !pendingScale && item.unitPrice !== null
                        ? effectiveQty * item.unitPrice
                        : null;
                    const lucro =
                      valorTotal !== null && custoTotal !== null
                        ? valorTotal - custoTotal
                        : null;

                    return (
                      <div
                        key={item.id}
                        className={`p-3 rounded-2xl border space-y-2.5 ${
                          pendingScale
                            ? "border-orange-300 bg-orange-50/30"
                            : item.separated
                            ? "border-emerald-200 bg-emerald-50/25"
                            : "border-slate-200 bg-slate-50/70"
                        }`}
                      >
                        <div
                          onClick={() => handleToggleItemSeparated(order, item)}
                          className="flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {item.separated ? (
                              <CheckSquare
                                size={20}
                                className="text-brand-emerald shrink-0"
                              />
                            ) : (
                              <Square size={20} className="text-slate-400 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <p
                                className={`font-bold text-sm text-slate-900 truncate ${
                                  item.outOfStock ? "line-through opacity-60" : ""
                                }`}
                              >
                                {item.emoji} {item.fruitName}
                              </p>
                              {item.outOfStock && (
                                <span className="inline-block text-[10px] font-extrabold px-1.5 py-0.2 rounded-md bg-rose-100 text-rose-800 mt-0.5">
                                  Em falta (R$ 0)
                                </span>
                              )}
                              <p className="text-xs text-slate-600">
                                Pediu:{" "}
                                <strong>
                                  {item.orderedQty}{" "}
                                  {reqUnit === "un" ? "unidades" : SALE_UNIT_SHORT[reqUnit]}
                                </strong>
                                {item.itemNotes ? ` · ${item.itemNotes}` : ""}
                              </p>
                            </div>
                          </div>

                          <div className="text-right shrink-0 flex items-center gap-2">
                            <div>
                              <span className="font-mono text-sm font-extrabold text-cyan-950 block">
                                {valorTotal !== null
                                  ? formatCurrency(valorTotal)
                                  : "Pesar"}
                              </span>
                              {sheetMode === "pessoal" && lucro !== null && (
                                <span
                                  className={`font-mono text-[11px] font-bold ${
                                    lucro >= 0 ? "text-brand-emerald" : "text-red-600"
                                  }`}
                                >
                                  Lucro: {lucro > 0 ? "+" : ""}
                                  {formatCurrency(lucro)}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleItemOutOfStock(order, item);
                              }}
                              title="Marcar/Desmarcar 'Em falta' só neste pedido"
                              className={`p-1.5 rounded-lg border transition ${
                                item.outOfStock
                                  ? "bg-rose-100 border-rose-300 text-rose-700"
                                  : "border-slate-200 text-slate-400 hover:text-rose-600"
                              }`}
                            >
                              <Ban size={14} />
                            </button>
                          </div>
                        </div>

                        <div
                          className={`grid gap-2 pt-2 border-t border-slate-200/70 ${
                            sheetMode === "pessoal" ? "grid-cols-3" : "grid-cols-2"
                          }`}
                        >
                          <div>
                            <label className="block text-[10px] font-bold text-orange-800 mb-0.5">
                              {item.unit === "kg" ? "KG Balança" : "Qtd Real"}
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              key={`${item.id}-m-qty-${item.actualQty}`}
                              defaultValue={
                                item.actualQty !== null
                                  ? String(item.actualQty).replace(".", ",")
                                  : reqUnit === item.unit
                                  ? String(item.orderedQty).replace(".", ",")
                                  : ""
                              }
                              placeholder="0,00"
                              onBlur={(e) =>
                                handleItemFieldBlur(
                                  order,
                                  item,
                                  "actualQty",
                                  e.target.value
                                )
                              }
                              className={`w-full h-9 px-2 rounded-xl border font-mono text-xs font-extrabold ${
                                pendingScale
                                  ? "border-orange-400 bg-white"
                                  : "border-slate-300 bg-white"
                              }`}
                            />
                          </div>

                          {sheetMode === "pessoal" && (
                            <div>
                              <label className="block text-[10px] font-bold text-purple-800 mb-0.5">
                                Custo/{SALE_UNIT_SHORT[item.unit]}
                              </label>
                              <input
                                type="text"
                                inputMode="decimal"
                                key={`${item.id}-m-cost-${activeCost}`}
                                defaultValue={
                                  activeCost !== null
                                    ? String(activeCost).replace(".", ",")
                                    : ""
                                }
                                placeholder="R$"
                                onBlur={(e) =>
                                  handleItemFieldBlur(
                                    order,
                                    item,
                                    "customUnitCost",
                                    e.target.value
                                  )
                                }
                                className="w-full h-9 px-2 rounded-xl border border-slate-300 bg-white font-mono text-xs font-semibold"
                              />
                            </div>
                          )}

                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                              Venda/{SALE_UNIT_SHORT[item.unit]}
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              key={`${item.id}-m-price-${item.unitPrice}`}
                              defaultValue={
                                item.unitPrice !== null
                                  ? String(item.unitPrice).replace(".", ",")
                                  : ""
                              }
                              placeholder="R$"
                              onBlur={(e) =>
                                handleItemFieldBlur(
                                  order,
                                  item,
                                  "unitPrice",
                                  e.target.value
                                )
                              }
                              className="w-full h-9 px-2 rounded-xl border border-slate-300 bg-white font-mono text-xs font-bold"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* Mobile Totals Box */}
                  <div
                    className={`rounded-2xl p-3 bg-slate-100 grid gap-2 text-center text-xs ${
                      sheetMode === "pessoal" ? "grid-cols-3" : "grid-cols-1"
                    }`}
                  >
                    {sheetMode === "pessoal" && (
                      <div>
                        <span className="block text-[10px] font-bold text-rose-800 uppercase">
                          Custo Total
                        </span>
                        <span className="font-mono font-extrabold text-slate-900">
                          {formatCurrency(totals.itemsCostTotal)}
                        </span>
                      </div>
                    )}
                    <div>
                      <span className="block text-[10px] font-bold text-cyan-900 uppercase">
                        Valor Total Cobrado
                      </span>
                      <span className="font-mono text-sm font-extrabold text-cyan-950">
                        {formatCurrency(totals.total)}
                      </span>
                    </div>
                    {sheetMode === "pessoal" && (
                      <div>
                        <span className="block text-[10px] font-bold text-emerald-800 uppercase">
                          Lucro Pedido
                        </span>
                        <span className="font-mono text-sm font-extrabold text-brand-emerald">
                          {totals.orderProfit > 0 ? "+" : ""}
                          {formatCurrency(totals.orderProfit)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Buttons Footer */}
                <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSendWhatsApp(order)}
                      className="sm:col-span-2 h-11 px-4 rounded-xl bg-[#1FAF5A] hover:bg-[#17944A] text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-2xs transition"
                    >
                      <Send size={15} />
                      Enviar Conta + Pix no WhatsApp
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopyBill(order)}
                      className="h-11 px-3.5 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      {copiedId === order.id ? <Check size={14} /> : <Copy size={14} />}
                      {copiedId === order.id ? "Copiado!" : "Copiar Conta"}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateOrderPatch(order.id, {
                          paymentStatus:
                            order.paymentStatus === "paid" ? "unpaid" : "paid",
                          paymentMethod: order.paymentStatus === "paid" ? null : "pix",
                        })
                      }
                      className={`h-10 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
                        order.paymentStatus === "paid"
                          ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                          : "bg-amber-100 hover:bg-amber-200 text-amber-950"
                      }`}
                    >
                      <DollarSign size={14} />
                      {order.paymentStatus === "paid" ? "Pago ✓" : "Marcar Pago"}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        updateOrderPatch(order.id, {
                          status:
                            order.status === "delivered" ? "separated" : "delivered",
                        })
                      }
                      className={`h-10 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
                        order.status === "delivered"
                          ? "bg-brand-leaf text-white"
                          : "border border-slate-300 hover:bg-slate-100 text-slate-700"
                      }`}
                    >
                      <CheckCircle2 size={14} />
                      {order.status === "delivered" ? "Entregue ✓" : "Marcar Entregue"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
