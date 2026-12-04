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

  const orders = useMemo(() => {
    return state.orders.filter((o) => {
      if (o.fairId !== activeFair.id || o.status === "cancelled") return false;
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
  }, [state.orders, activeFair.id, viewFilter]);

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
      notify(`Resumo com Pix de ${order.customerName} copiado!`);
      setTimeout(() => setCopiedId(null), 2500);
    });
  };

  const handleSendWhatsApp = (order: Order) => {
    const msg = buildCustomerBillWhatsApp(order, activeFair, state.settings);
    const opened = openWhatsAppChat(order.customerPhone, msg);
    if (!opened) {
      navigator.clipboard.writeText(msg).then(() => {
        notify(
          "Telefone sem DDD completo — copiamos a mensagem para você colar no WhatsApp!"
        );
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-1.5 shadow-xs grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        <button
          onClick={() => setViewFilter("all")}
          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition ${
            viewFilter === "all"
              ? "bg-brand-leaf text-white"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          Todos ({state.orders.filter((o) => o.fairId === activeFair.id && o.status !== "cancelled").length})
        </button>
        <button
          onClick={() => setViewFilter("to_separate")}
          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition ${
            viewFilter === "to_separate"
              ? "bg-brand-leaf text-white"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          🧺 Falta Separar / Pesar
        </button>
        <button
          onClick={() => setViewFilter("unpaid")}
          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition ${
            viewFilter === "unpaid"
              ? "bg-brand-leaf text-white"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          💳 Aguardando Pix / Pagto
        </button>
        <button
          onClick={() => setViewFilter("delivery_route")}
          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition ${
            viewFilter === "delivery_route"
              ? "bg-brand-leaf text-white"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          🚚 Roteiro de Entregas
        </button>
      </div>

      {orders.length === 0 ? (
        <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">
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
                className={`bg-white rounded-3xl border p-5 shadow-sm space-y-4 ${
                  allSeparated
                    ? "border-emerald-300 bg-emerald-50/15"
                    : "border-slate-200/90"
                }`}
              >
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display font-extrabold text-lg text-slate-900">
                        {order.customerName}
                      </h3>
                      {allSeparated && (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-800">
                          Sacola Pronta ✓
                        </span>
                      )}
                      {order.paymentStatus === "paid" && (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-brand-leaf text-white">
                          Pago ({order.paymentMethod?.toUpperCase() || "PIX"}) ✓
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 mt-1">
                      {order.fulfillmentType === "delivery" ? (
                        <span className="inline-flex items-center gap-1 font-medium">
                          <Truck size={13} className="text-brand-emerald" />
                          Entrega:{" "}
                          {order.address ? (
                            <span>
                              {order.address}
                              {order.neighborhood ? ` (${order.neighborhood})` : ""}
                            </span>
                          ) : (
                            <span className="text-amber-700">Endereço não informado</span>
                          )}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium">
                          <Store size={13} /> Retirada no local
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
                          <MapPin size={12} /> Abrir Mapa
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="text-left sm:text-right">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">
                      Total Final c/ Pesagem
                    </span>
                    <span className="font-mono text-2xl font-extrabold text-brand-leaf">
                      {formatCurrency(totals.total)}
                    </span>
                  </div>
                </div>

                {/* Scale Weighing & Bag Checklist Table */}
                <div className="space-y-2">
                  {order.items.map((item) => {
                    const effectiveQty = getEffectiveItemQty(item);
                    const lineTotal =
                      item.unitPrice !== null ? effectiveQty * item.unitPrice : null;

                    return (
                      <div
                        key={item.id}
                        className={`p-3 rounded-2xl border grid grid-cols-12 gap-2 items-center ${
                          item.separated
                            ? "bg-emerald-50/50 border-emerald-200"
                            : "bg-slate-50 border-slate-200"
                        }`}
                      >
                        <div className="col-span-12 sm:col-span-5 flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => handleToggleItemSeparated(order, item)}
                            className="text-brand-emerald shrink-0"
                            title="Marcar separado na sacola"
                          >
                            {item.separated ? (
                              <CheckSquare size={22} className="text-brand-emerald" />
                            ) : (
                              <Square size={22} className="text-slate-400" />
                            )}
                          </button>
                          <div className="min-w-0">
                            <p className="font-bold text-sm text-slate-900 truncate">
                              {item.emoji} {item.fruitName}
                            </p>
                            <p className="text-xs text-slate-500">
                              Pedido: <strong>{formatQty(item.orderedQty, item.unit)}</strong>
                              {item.itemNotes ? ` · ${item.itemNotes}` : ""}
                            </p>
                          </div>
                        </div>

                        <div className="col-span-5 sm:col-span-3">
                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                            {item.unit === "kg" ? "Peso Balança (kg)" : `Qtd Real (${SALE_UNIT_SHORT[item.unit]})`}
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            defaultValue={
                              item.actualQty !== null
                                ? String(item.actualQty).replace(".", ",")
                                : ""
                            }
                            placeholder={String(item.orderedQty).replace(".", ",")}
                            onBlur={(e) => handleActualQtyBlur(order, item, e.target.value)}
                            className="w-full h-9 px-2.5 rounded-xl border border-slate-300 bg-white font-mono text-xs font-extrabold text-slate-900"
                          />
                        </div>

                        <div className="col-span-4 sm:col-span-2">
                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                            R$/{SALE_UNIT_SHORT[item.unit]}
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            defaultValue={
                              item.unitPrice !== null
                                ? String(item.unitPrice).replace(".", ",")
                                : ""
                            }
                            placeholder="Definir"
                            onBlur={(e) => handleUnitPriceBlur(order, item, e.target.value)}
                            className={`w-full h-9 px-2 rounded-xl border font-mono text-xs font-semibold ${
                              item.unitPrice === null
                                ? "border-amber-400 bg-amber-50"
                                : "border-slate-300 bg-white"
                            }`}
                          />
                        </div>

                        <div className="col-span-3 sm:col-span-2 text-right">
                          <span className="block text-[10px] font-bold text-slate-400">
                            Subtotal
                          </span>
                          <span className="font-mono text-xs sm:text-sm font-extrabold text-slate-900">
                            {lineTotal !== null ? formatCurrency(lineTotal) : "—"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Action Footer: WhatsApp + Pix & Payment/Delivery Toggles */}
                <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSendWhatsApp(order)}
                      className="h-10 px-4 rounded-xl bg-[#1FAF5A] hover:bg-[#17944A] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition"
                    >
                      <Send size={14} />
                      Enviar Conta + Pix no WhatsApp
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopyBill(order)}
                      className="h-10 px-3.5 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5"
                    >
                      {copiedId === order.id ? <Check size={14} /> : <Copy size={14} />}
                      {copiedId === order.id ? "Copiado!" : "Copiar Resumo"}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateOrderPatch(order.id, {
                          paymentStatus: order.paymentStatus === "paid" ? "unpaid" : "paid",
                          paymentMethod: order.paymentStatus === "paid" ? null : "pix",
                        })
                      }
                      className={`h-10 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
                        order.paymentStatus === "paid"
                          ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                          : "bg-amber-100 hover:bg-amber-200 text-amber-950"
                      }`}
                    >
                      <DollarSign size={14} />
                      {order.paymentStatus === "paid" ? "Pago ✓ (Desfazer)" : "Marcar Pago (Pix)"}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        updateOrderPatch(order.id, {
                          status: order.status === "delivered" ? "separated" : "delivered",
                        })
                      }
                      className={`h-10 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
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
