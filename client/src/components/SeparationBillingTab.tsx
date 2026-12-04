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
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  buildCustomerBillWhatsApp,
  formatCurrency,
  formatQty,
  openWhatsAppChat,
  parseDecimalInput,
} from "@/lib/api";
import {
  computeOrderTotals,
  FairCycle,
  getEffectiveItemQty,
  Order,
  OrderItem,
  SALE_UNIT_SHORT,
} from "@shared/schema";

interface SeparationBillingTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: "success" | "error") => void;
}

export function SeparationBillingTab({
  state,
  activeFair,
  onRefresh,
  notify,
}: SeparationBillingTabProps) {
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

  const billingSummary = useMemo(() => {
    let total = 0;
    let paid = 0;
    let unpaid = 0;
    for (const o of allActiveOrders) {
      const t = computeOrderTotals(o).total;
      total += t;
      if (o.paymentStatus === "paid") paid += t;
      else unpaid += t;
    }
    return { total, paid, unpaid };
  }, [allActiveOrders]);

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
    const nextSeparated = !item.separated;
    const nextItems = order.items.map((x) =>
      x.id === item.id
        ? {
            ...x,
            separated: nextSeparated,
            actualQty:
              nextSeparated && x.actualQty === null ? x.orderedQty : x.actualQty,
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

  const handleActualQtyBlur = async (
    order: Order,
    item: OrderItem,
    rawStr: string
  ) => {
    const parsed = rawStr.trim() === "" ? null : parseDecimalInput(rawStr);
    if (parsed === item.actualQty) return;
    const nextItems = order.items.map((x) =>
      x.id === item.id
        ? {
            ...x,
            actualQty: parsed,
            separated: parsed !== null ? true : x.separated,
          }
        : x
    );
    const allDone = nextItems.every((x) => x.separated);
    await updateOrderPatch(order.id, {
      items: nextItems,
      status: allDone && order.status !== "delivered" ? "separated" : order.status,
    });
  };

  const handleUnitPriceBlur = async (
    order: Order,
    item: OrderItem,
    rawStr: string
  ) => {
    const parsed = rawStr.trim() === "" ? null : parseDecimalInput(rawStr);
    if (parsed === item.unitPrice) return;
    const nextItems = order.items.map((x) =>
      x.id === item.id ? { ...x, unitPrice: parsed } : x
    );
    await updateOrderPatch(order.id, { items: nextItems });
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
      {/* Charged vs Received Summary Banner */}
      <div className="bg-white rounded-2xl border border-blue-200/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
        <div>
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-800 block">
            Total Cobrado dos Clientes
          </span>
          <span className="font-mono text-xl sm:text-2xl font-extrabold text-slate-900">
            {formatCurrency(billingSummary.total)}
          </span>
        </div>
        <div className="text-xs flex flex-wrap gap-x-4 gap-y-1">
          <span className="text-emerald-800 font-semibold">
            ✅ Já recebido: <strong className="font-mono">{formatCurrency(billingSummary.paid)}</strong>
          </span>
          <span className="text-amber-900 font-semibold">
            ⏳ Falta receber: <strong className="font-mono">{formatCurrency(billingSummary.unpaid)}</strong>
          </span>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-1.5 shadow-2xs grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        <button
          onClick={() => setViewFilter("all")}
          className={`py-2.5 px-2 rounded-xl text-xs font-extrabold transition ${
            viewFilter === "all"
              ? "bg-brand-leaf text-white"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          Todos ({allActiveOrders.length})
        </button>
        <button
          onClick={() => setViewFilter("to_separate")}
          className={`py-2.5 px-2 rounded-xl text-xs font-extrabold transition ${
            viewFilter === "to_separate"
              ? "bg-brand-leaf text-white"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          🧺 Falta Separar
        </button>
        <button
          onClick={() => setViewFilter("unpaid")}
          className={`py-2.5 px-2 rounded-xl text-xs font-extrabold transition ${
            viewFilter === "unpaid"
              ? "bg-brand-leaf text-white"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          💳 Falta Pagar
        </button>
        <button
          onClick={() => setViewFilter("delivery_route")}
          className={`py-2.5 px-2 rounded-xl text-xs font-extrabold transition ${
            viewFilter === "delivery_route"
              ? "bg-brand-leaf text-white"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          🚚 Entregas
        </button>
      </div>

      {orders.length === 0 ? (
        <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          Nenhum pedido pendente neste filtro!
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const totals = computeOrderTotals(order);
            const allSeparated = order.items.every((i) => i.separated);

            return (
              <div
                key={order.id}
                className={`bg-white rounded-3xl border p-4 sm:p-5 shadow-xs space-y-4 ${
                  allSeparated
                    ? "border-emerald-300 bg-emerald-50/15"
                    : "border-slate-200/90"
                }`}
              >
                {/* Order Header */}
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="font-display font-extrabold text-base sm:text-lg text-slate-900">
                        {order.customerName}
                      </h3>
                      {allSeparated && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800">
                          Separado ✓
                        </span>
                      )}
                      {order.paymentStatus === "paid" && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-brand-leaf text-white">
                          Pago ✓
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 mt-1">
                      {order.fulfillmentType === "delivery" ? (
                        <span className="inline-flex items-center gap-1 font-medium">
                          <Truck size={13} className="text-brand-emerald shrink-0" />
                          <span>
                            {order.address
                              ? `${order.address}${
                                  order.neighborhood ? ` (${order.neighborhood})` : ""
                                }`
                              : "Entrega (sem endereço)"}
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
                          className="inline-flex items-center gap-1 text-brand-emerald font-bold hover:underline"
                        >
                          <MapPin size={12} /> Mapa
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">
                      Cobrar
                    </span>
                    <span className="font-mono text-xl sm:text-2xl font-extrabold text-brand-leaf">
                      {formatCurrency(totals.total)}
                    </span>
                  </div>
                </div>

                {/* Spacious Mobile-Friendly Bag Items */}
                <div className="space-y-2.5">
                  {order.items.map((item) => {
                    const effectiveQty = getEffectiveItemQty(item);
                    const lineTotal =
                      item.unitPrice !== null ? effectiveQty * item.unitPrice : null;

                    return (
                      <div
                        key={item.id}
                        className={`p-3 rounded-2xl border space-y-2.5 ${
                          item.separated
                            ? "bg-emerald-50/50 border-emerald-200"
                            : "bg-slate-50 border-slate-200"
                        }`}
                      >
                        {/* Row 1: Checkbox + Fruit Name + Ordered Qty */}
                        <div
                          onClick={() => handleToggleItemSeparated(order, item)}
                          className="flex items-center justify-between gap-2 cursor-pointer select-none"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {item.separated ? (
                              <CheckSquare
                                size={22}
                                className="text-brand-emerald shrink-0"
                              />
                            ) : (
                              <Square size={22} className="text-slate-400 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <p className="font-bold text-sm text-slate-900 truncate">
                                {item.emoji} {item.fruitName}
                              </p>
                              <p className="text-xs text-slate-500">
                                Pediu: <strong>{formatQty(item.orderedQty, item.unit)}</strong>
                                {item.itemNotes ? ` · ${item.itemNotes}` : ""}
                              </p>
                            </div>
                          </div>
                          <span className="font-mono text-sm font-extrabold text-slate-900 shrink-0">
                            {lineTotal !== null ? formatCurrency(lineTotal) : "—"}
                          </span>
                        </div>

                        {/* Row 2: Scale Weight & Unit Price (Spacious 2-col on mobile) */}
                        <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-slate-200/60">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              {item.unit === "kg"
                                ? "Peso Real na Balança (kg)"
                                : `Qtd Separada (${SALE_UNIT_SHORT[item.unit]})`}
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              key={`${item.id}-qty-${item.actualQty}`}
                              defaultValue={
                                item.actualQty !== null
                                  ? String(item.actualQty).replace(".", ",")
                                  : ""
                              }
                              placeholder={String(item.orderedQty).replace(".", ",")}
                              onBlur={(e) =>
                                handleActualQtyBlur(order, item, e.target.value)
                              }
                              className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-mono text-sm font-extrabold text-slate-900"
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              Preço por {SALE_UNIT_SHORT[item.unit]} (R$)
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              key={`${item.id}-price-${item.unitPrice}`}
                              defaultValue={
                                item.unitPrice !== null
                                  ? String(item.unitPrice).replace(".", ",")
                                  : ""
                              }
                              placeholder="Definir R$"
                              onBlur={(e) =>
                                handleUnitPriceBlur(order, item, e.target.value)
                              }
                              className={`w-full h-10 px-3 rounded-xl border font-mono text-sm font-bold ${
                                item.unitPrice === null
                                  ? "border-amber-400 bg-amber-50 text-amber-950"
                                  : "border-slate-300 bg-white text-slate-900"
                              }`}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Thumb-Friendly Action Buttons */}
                <div className="pt-2 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSendWhatsApp(order)}
                      className="sm:col-span-2 h-11 px-4 rounded-xl bg-[#1FAF5A] hover:bg-[#17944A] text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-xs transition"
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
