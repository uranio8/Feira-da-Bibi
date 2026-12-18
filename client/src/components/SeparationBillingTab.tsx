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
  Search,
  X,
  CheckCheck,
  Route,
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
  normalizeText,
  Order,
  OrderItem,
  roundCurrency,
  SALE_UNIT_SHORT,
} from "@shared/schema";

interface SeparationBillingTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  avgCostByFruitId: Record<string, number | null>;
  onRefresh: () => Promise<void>;
  onOptimisticOrderMutation?: (
    orderId: string,
    optimisticMutator: (order: Order) => Order,
    patchPayload: Record<string, any>
  ) => Promise<void>;
  onNavigateTab?: (tab: string) => void;
  notify: (msg: string, type?: "success" | "error") => void;
}

export function SeparationBillingTab({
  state,
  activeFair,
  avgCostByFruitId,
  onRefresh,
  onOptimisticOrderMutation,
  onNavigateTab,
  notify,
}: SeparationBillingTabProps) {
  const [sheetMode, setSheetMode] = useState<"pessoal" | "clientes">("pessoal");
  const [viewFilter, setViewFilter] = useState<
    "all" | "to_separate" | "unpaid" | "delivery_route"
  >("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [regionFilter, setRegionFilter] = useState<string>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const allActiveOrders = useMemo(
    () =>
      state.orders.filter(
        (o) => o.fairId === activeFair.id && o.status !== "cancelled"
      ),
    [state.orders, activeFair.id]
  );

  const filterCounts = useMemo(() => {
    let toSeparate = 0;
    let unpaidCount = 0;
    let deliveryCount = 0;
    for (const o of allActiveOrders) {
      if (o.status !== "separated" && o.status !== "delivered") toSeparate++;
      if (o.paymentStatus === "unpaid") unpaidCount++;
      if (o.fulfillmentType === "delivery" && o.status !== "delivered") {
        deliveryCount++;
      }
    }
    return { toSeparate, unpaidCount, deliveryCount };
  }, [allActiveOrders]);

  // Distinct neighborhoods / regions for 1-tap filtering
  const regions = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    let noRegionDeliveryCount = 0;
    for (const o of allActiveOrders) {
      const raw = (o.neighborhood || "").trim();
      if (raw) {
        const key = normalizeText(raw);
        const prev = map.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          map.set(key, { label: raw, count: 1 });
        }
      } else if (o.fulfillmentType === "delivery") {
        noRegionDeliveryCount += 1;
      }
    }
    const list = Array.from(map.entries())
      .map(([key, val]) => ({ key, ...val }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "pt-BR"));
    return { list, noRegionDeliveryCount };
  }, [allActiveOrders]);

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
    const qNorm = normalizeText(searchQuery);
    return allActiveOrders.filter((o) => {
      if (viewFilter === "to_separate") {
        if (o.status === "separated" || o.status === "delivered") return false;
      } else if (viewFilter === "unpaid") {
        if (o.paymentStatus !== "unpaid") return false;
      } else if (viewFilter === "delivery_route") {
        if (o.fulfillmentType !== "delivery" || o.status === "delivered") {
          return false;
        }
      }

      if (regionFilter !== "all") {
        const oReg = normalizeText(o.neighborhood || "");
        if (regionFilter === "__none__") {
          if (oReg || o.fulfillmentType !== "delivery") return false;
        } else if (oReg !== regionFilter) {
          return false;
        }
      }

      if (qNorm) {
        const haystack = normalizeText(
          [
            o.customerName,
            o.neighborhood,
            o.address,
            o.customerPhone,
            o.notes,
            ...o.items.map((i) => i.fruitName),
          ].join(" ")
        );
        if (!haystack.includes(qNorm)) return false;
      }

      return true;
    });
  }, [allActiveOrders, viewFilter, regionFilter, searchQuery]);

  const runOrderMutation = async (
    orderId: string,
    optimisticMutator: (order: Order) => Order,
    patchPayload: Record<string, any>
  ) => {
    if (onOptimisticOrderMutation) {
      await onOptimisticOrderMutation(orderId, optimisticMutator, patchPayload);
      return;
    }
    try {
      await apiRequest(`/api/admin/orders/${orderId}`, {
        method: "PATCH",
        body: JSON.stringify(patchPayload),
      });
      await onRefresh();
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleToggleItemSeparated = (orderId: string, itemId: string) => {
    const currentOrder = allActiveOrders.find((o) => o.id === orderId);
    const currentItem = currentOrder?.items.find((i) => i.id === itemId);
    if (!currentOrder || !currentItem) return;

    const reqUnit = currentItem.orderUnit || currentItem.unit;
    const nextSeparated = !currentItem.separated;
    const autoActualQty =
      nextSeparated && currentItem.actualQty === null && reqUnit === currentItem.unit
        ? currentItem.orderedQty
        : undefined;

    runOrderMutation(
      orderId,
      (latestOrder) => {
        const nextItems = latestOrder.items.map((x) =>
          x.id === itemId
            ? {
                ...x,
                separated: nextSeparated,
                actualQty:
                  autoActualQty !== undefined ? autoActualQty : x.actualQty,
              }
            : x
        );
        const allDone = nextItems.every((x) => x.separated);
        return {
          ...latestOrder,
          items: nextItems,
          status:
            allDone && latestOrder.status !== "delivered"
              ? "separated"
              : !allDone && latestOrder.status === "separated"
              ? "confirmed"
              : latestOrder.status,
        };
      },
      {
        itemPatch: {
          itemId,
          separated: nextSeparated,
          ...(autoActualQty !== undefined ? { actualQty: autoActualQty } : {}),
        },
      }
    );
  };

  const handleMarkAllItemsSeparated = (order: Order) => {
    const allCurrentlySeparated = order.items.every((i) => i.separated);
    const nextVal = !allCurrentlySeparated;

    const buildNextItems = (items: OrderItem[]) =>
      items.map((x) => {
        const reqUnit = x.orderUnit || x.unit;
        return {
          ...x,
          separated: nextVal,
          actualQty:
            nextVal && x.actualQty === null && reqUnit === x.unit
              ? x.orderedQty
              : x.actualQty,
        };
      });

    const nextItemsPayload = buildNextItems(order.items);

    runOrderMutation(
      order.id,
      (latestOrder) => {
        const items = buildNextItems(latestOrder.items);
        return {
          ...latestOrder,
          items,
          status:
            nextVal && latestOrder.status !== "delivered"
              ? "separated"
              : !nextVal && latestOrder.status === "separated"
              ? "confirmed"
              : latestOrder.status,
        };
      },
      {
        items: nextItemsPayload,
        status:
          nextVal && order.status !== "delivered"
            ? "separated"
            : !nextVal && order.status === "separated"
            ? "confirmed"
            : order.status,
      }
    );
  };

  const handleToggleItemOutOfStock = (order: Order, item: OrderItem) => {
    const nextOut = !item.outOfStock;
    const nextSep = nextOut ? true : item.separated;

    runOrderMutation(
      order.id,
      (latestOrder) => {
        const nextItems = latestOrder.items.map((x) =>
          x.id === item.id
            ? {
                ...x,
                outOfStock: nextOut,
                separated: nextOut ? true : x.separated,
              }
            : x
        );
        const allDone = nextItems.every((x) => x.separated);
        return {
          ...latestOrder,
          items: nextItems,
          status:
            allDone && latestOrder.status !== "delivered"
              ? "separated"
              : !allDone && latestOrder.status === "separated"
              ? "confirmed"
              : latestOrder.status,
        };
      },
      {
        itemPatch: {
          itemId: item.id,
          outOfStock: nextOut,
          separated: nextSep,
        },
      }
    );

    notify(
      nextOut
        ? `${item.fruitName} marcada como "Em falta" (R$ 0) só para ${order.customerName}.`
        : `${item.fruitName} voltou ao normal no pedido de ${order.customerName}.`
    );
  };

  const handleItemFieldBlur = (
    orderId: string,
    item: OrderItem,
    field: "actualQty" | "unitPrice" | "customUnitCost",
    rawStr: string
  ) => {
    const parsedRaw = rawStr.trim() === "" ? null : parseDecimalInput(rawStr);
    const parsed =
      parsedRaw !== null && field !== "actualQty"
        ? roundCurrency(parsedRaw)
        : parsedRaw;

    const currentVal =
      field === "actualQty"
        ? item.actualQty
        : field === "unitPrice"
        ? item.unitPrice
        : item.customUnitCost ?? null;
    if (parsed === currentVal) return;

    const markSep = field === "actualQty" && parsed !== null;

    runOrderMutation(
      orderId,
      (latestOrder) => {
        const nextItems = latestOrder.items.map((x) => {
          if (x.id !== item.id) return x;
          return {
            ...x,
            [field]: parsed,
            ...(markSep ? { separated: true } : {}),
          };
        });
        const allDone = nextItems.every((x) => x.separated);
        return {
          ...latestOrder,
          items: nextItems,
          status:
            allDone && latestOrder.status !== "delivered"
              ? "separated"
              : latestOrder.status,
        };
      },
      {
        itemPatch: {
          itemId: item.id,
          [field]: parsed,
          ...(markSep ? { separated: true } : {}),
        },
      }
    );
  };

  const handleTogglePaid = (order: Order) => {
    const nextPaid = order.paymentStatus === "paid" ? "unpaid" : "paid";
    const nextMethod = nextPaid === "paid" ? "pix" : null;
    runOrderMutation(
      order.id,
      (latest) => ({
        ...latest,
        paymentStatus: nextPaid,
        paymentMethod: nextMethod,
      }),
      {
        paymentStatus: nextPaid,
        paymentMethod: nextMethod,
      }
    );
  };

  const handleToggleDelivered = (order: Order) => {
    const nextStatus =
      order.status === "delivered" ? "separated" : "delivered";
    runOrderMutation(
      order.id,
      (latest) => ({
        ...latest,
        status: nextStatus,
      }),
      {
        status: nextStatus,
      }
    );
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
      {/* Top Switcher + Search + Status & Region Filters */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-3 sm:p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl sm:w-auto">
            <button
              type="button"
              onClick={() => setSheetMode("pessoal")}
              className={`min-h-[38px] py-2 px-3 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 touch-manipulation select-none cursor-pointer transition ${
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
              className={`min-h-[38px] py-2 px-3 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 touch-manipulation select-none cursor-pointer transition ${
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

        {/* Instant Customer, Address, Phone & Fruit Search Bar */}
        <div className="relative pt-1">
          <Search
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 mt-0.5 text-slate-400 pointer-events-none"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar cliente por nome, bairro/região, endereço, telefone ou fruta..."
            className="w-full h-11 pl-10 pr-24 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-xs sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-leaf/30 focus:border-brand-leaf transition"
          />
          <div className="absolute right-2.5 top-1/2 -translate-y-1/2 mt-0.5 flex items-center gap-1.5">
            {(searchQuery || regionFilter !== "all" || viewFilter !== "all") && (
              <span className="text-[11px] font-mono font-bold text-slate-500">
                {orders.length}/{allActiveOrders.length}
              </span>
            )}
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                title="Limpar busca"
                className="p-1.5 rounded-lg bg-slate-200/80 hover:bg-slate-300 text-slate-700 touch-manipulation cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Status Filter Pills (Large touch targets, 0ms response) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => setViewFilter("all")}
            className={`min-h-[40px] py-2 px-2.5 rounded-xl text-xs font-extrabold touch-manipulation select-none cursor-pointer active:scale-[0.98] transition ${
              viewFilter === "all"
                ? "bg-slate-900 text-white shadow-2xs"
                : "bg-slate-100/80 text-slate-700 hover:bg-slate-200/70"
            }`}
          >
            Todos ({allActiveOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setViewFilter("to_separate")}
            className={`min-h-[40px] py-2 px-2.5 rounded-xl text-xs font-extrabold touch-manipulation select-none cursor-pointer active:scale-[0.98] transition ${
              viewFilter === "to_separate"
                ? "bg-slate-900 text-white shadow-2xs"
                : "bg-slate-100/80 text-slate-700 hover:bg-slate-200/70"
            }`}
          >
            🧺 Falta Pesar ({filterCounts.toSeparate})
          </button>
          <button
            type="button"
            onClick={() => setViewFilter("unpaid")}
            className={`min-h-[40px] py-2 px-2.5 rounded-xl text-xs font-extrabold touch-manipulation select-none cursor-pointer active:scale-[0.98] transition ${
              viewFilter === "unpaid"
                ? "bg-slate-900 text-white shadow-2xs"
                : "bg-slate-100/80 text-slate-700 hover:bg-slate-200/70"
            }`}
          >
            💳 Falta Pagar ({formatCurrency(globalTotals.unpaid)})
          </button>
          <button
            type="button"
            onClick={() => setViewFilter("delivery_route")}
            className={`min-h-[40px] py-2 px-2.5 rounded-xl text-xs font-extrabold touch-manipulation select-none cursor-pointer active:scale-[0.98] transition ${
              viewFilter === "delivery_route"
                ? "bg-slate-900 text-white shadow-2xs"
                : "bg-slate-100/80 text-slate-700 hover:bg-slate-200/70"
            }`}
          >
            🚚 Entregas ({filterCounts.deliveryCount})
          </button>
        </div>

        {/* Shortcut to Route Optimizer & Fair Delivery Fee Calculator */}
        {onNavigateTab && filterCounts.deliveryCount > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-emerald-50/75 border border-emerald-200/90 rounded-xl px-3.5 py-2.5 text-xs">
            <span className="text-emerald-950 font-medium">
              🗺️ Tem <strong>{filterCounts.deliveryCount}</strong>{" "}
              {filterCounts.deliveryCount === 1
                ? "entrega a domicílio pendente"
                : "entregas a domicílio pendentes"}
              . Monte a melhor rota e calcule a taxa honesta por gasolina!
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab("routes")}
              className="self-end sm:self-auto h-8 px-3 rounded-lg bg-brand-leaf hover:bg-brand-emerald text-white font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 touch-manipulation cursor-pointer transition"
            >
              <Route size={13} />
              Calcular Melhor Rota & Taxas →
            </button>
          </div>
        )}

        {/* Region / Neighborhood Quick Filter Pills */}
        {regions.list.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pt-1 pb-0.5 no-scrollbar">
            <span className="text-[11px] font-extrabold text-slate-500 shrink-0 mr-0.5 flex items-center gap-1">
              <MapPin size={12} className="text-brand-leaf" />
              Regiões:
            </span>
            <button
              type="button"
              onClick={() => setRegionFilter("all")}
              className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-extrabold shrink-0 touch-manipulation select-none cursor-pointer active:scale-[0.97] transition ${
                regionFilter === "all"
                  ? "bg-brand-leaf text-white shadow-2xs"
                  : "bg-emerald-50/80 text-emerald-900 border border-emerald-200/80 hover:bg-emerald-100"
              }`}
            >
              Todas
            </button>
            {regions.list.map((reg) => (
              <button
                key={reg.key}
                type="button"
                onClick={() =>
                  setRegionFilter(regionFilter === reg.key ? "all" : reg.key)
                }
                className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-bold shrink-0 touch-manipulation select-none cursor-pointer active:scale-[0.97] transition ${
                  regionFilter === reg.key
                    ? "bg-brand-leaf text-white shadow-2xs"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200/80"
                }`}
              >
                {reg.label} ({reg.count})
              </button>
            ))}
            {regions.noRegionDeliveryCount > 0 && (
              <button
                type="button"
                onClick={() =>
                  setRegionFilter(
                    regionFilter === "__none__" ? "all" : "__none__"
                  )
                }
                className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-bold shrink-0 touch-manipulation select-none cursor-pointer active:scale-[0.97] transition ${
                  regionFilter === "__none__"
                    ? "bg-brand-leaf text-white shadow-2xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200/80"
                }`}
              >
                Sem bairro ({regions.noRegionDeliveryCount})
              </button>
            )}
          </div>
        )}
      </div>

      {orders.length === 0 ? (
        <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-8 text-center space-y-2">
          <p className="text-sm font-bold text-slate-600">
            Nenhum pedido encontrado para esse filtro ou busca!
          </p>
          {(searchQuery || regionFilter !== "all" || viewFilter !== "all") && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setRegionFilter("all");
                setViewFilter("all");
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-leaf text-white text-xs font-extrabold touch-manipulation cursor-pointer"
            >
              Mostrar todos os pedidos ({allActiveOrders.length})
            </button>
          )}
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
                {/* Green Customer Title Banner */}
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
                              : order.neighborhood || "Entrega"}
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

                  {/* Quick Mark-All Separated Button */}
                  <button
                    type="button"
                    onClick={() => handleMarkAllItemsSeparated(order)}
                    className={`h-8 px-3 rounded-xl text-xs font-extrabold flex items-center gap-1.5 touch-manipulation select-none cursor-pointer active:scale-[0.97] transition ${
                      allSeparated
                        ? "bg-emerald-700 text-white shadow-2xs"
                        : "bg-white/90 hover:bg-white text-slate-700 border border-slate-300"
                    }`}
                  >
                    <CheckCheck size={14} />
                    <span>{allSeparated ? "Desmarcar tudo" : "Marcar tudo"}</span>
                  </button>
                </div>

                {/* DESKTOP EXCEL-STYLE TABLE */}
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
                          !pendingScale && activeCost !== null && !item.outOfStock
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
                            <td className="py-1.5 px-2.5 bg-amber-50/60 font-bold text-slate-900">
                              <div className="flex items-center justify-between gap-1.5">
                                {/* Large Full-Width Clickable Checkbox + Product Label Region */}
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleToggleItemSeparated(order.id, item.id)
                                  }
                                  className="flex-1 min-h-[38px] py-1.5 px-2 rounded-xl hover:bg-amber-200/45 active:scale-[0.99] flex items-center gap-2.5 text-left touch-manipulation select-none cursor-pointer transition min-w-0"
                                >
                                  {item.separated ? (
                                    <CheckSquare
                                      size={20}
                                      className="text-brand-emerald shrink-0"
                                    />
                                  ) : (
                                    <Square
                                      size={20}
                                      className="text-slate-400 shrink-0"
                                    />
                                  )}
                                  <span
                                    className={`min-w-0 ${
                                      item.outOfStock ? "line-through opacity-60" : ""
                                    }`}
                                  >
                                    <span>
                                      {item.emoji} {item.fruitName}
                                    </span>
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
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleToggleItemOutOfStock(order, item)
                                  }
                                  title={
                                    item.outOfStock
                                      ? "Desmarcar 'Em falta' neste pedido"
                                      : "Marcar 'Em falta' somente neste pedido"
                                  }
                                  className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 touch-manipulation cursor-pointer transition ${
                                    item.outOfStock
                                      ? "bg-rose-100 border-rose-300 text-rose-700"
                                      : "border-transparent text-slate-300 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50"
                                  }`}
                                >
                                  <Ban size={14} />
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
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") e.currentTarget.blur();
                                }}
                                onBlur={(e) =>
                                  handleItemFieldBlur(
                                    order.id,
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
                                {/* Custo/KG */}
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
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") e.currentTarget.blur();
                                    }}
                                    onBlur={(e) =>
                                      handleItemFieldBlur(
                                        order.id,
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
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") e.currentTarget.blur();
                                }}
                                onBlur={(e) =>
                                  handleItemFieldBlur(
                                    order.id,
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

                      {/* TOTAIS Row */}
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

                {/* MOBILE CARDS FOR EACH ITEM */}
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
                      !pendingScale && activeCost !== null && !item.outOfStock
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
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              handleToggleItemSeparated(order.id, item.id)
                            }
                            className="flex-1 min-h-[42px] flex items-center gap-2.5 min-w-0 text-left touch-manipulation select-none cursor-pointer active:opacity-80"
                          >
                            {item.separated ? (
                              <CheckSquare
                                size={22}
                                className="text-brand-emerald shrink-0"
                              />
                            ) : (
                              <Square
                                size={22}
                                className="text-slate-400 shrink-0"
                              />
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
                          </button>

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
                              onClick={() =>
                                handleToggleItemOutOfStock(order, item)
                              }
                              title="Marcar/Desmarcar 'Em falta' só neste pedido"
                              className={`w-9 h-9 rounded-xl border flex items-center justify-center touch-manipulation cursor-pointer transition ${
                                item.outOfStock
                                  ? "bg-rose-100 border-rose-300 text-rose-700"
                                  : "border-slate-200 text-slate-400 hover:text-rose-600"
                              }`}
                            >
                              <Ban size={15} />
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
                              onKeyDown={(e) => {
                                if (e.key === "Enter") e.currentTarget.blur();
                              }}
                              onBlur={(e) =>
                                handleItemFieldBlur(
                                  order.id,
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
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") e.currentTarget.blur();
                                }}
                                onBlur={(e) =>
                                  handleItemFieldBlur(
                                    order.id,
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
                              onKeyDown={(e) => {
                                if (e.key === "Enter") e.currentTarget.blur();
                              }}
                              onBlur={(e) =>
                                handleItemFieldBlur(
                                  order.id,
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
                      className="sm:col-span-2 h-11 px-4 rounded-xl bg-[#1FAF5A] hover:bg-[#17944A] text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-2xs touch-manipulation select-none cursor-pointer active:scale-[0.99] transition"
                    >
                      <Send size={15} />
                      Enviar Conta + Pix no WhatsApp
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopyBill(order)}
                      className="h-11 px-3.5 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5 touch-manipulation select-none cursor-pointer active:scale-[0.99] transition"
                    >
                      {copiedId === order.id ? <Check size={14} /> : <Copy size={14} />}
                      {copiedId === order.id ? "Copiado!" : "Copiar Conta"}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleTogglePaid(order)}
                      className={`h-10 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 touch-manipulation select-none cursor-pointer active:scale-[0.98] transition ${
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
                      onClick={() => handleToggleDelivered(order)}
                      className={`h-10 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 touch-manipulation select-none cursor-pointer active:scale-[0.98] transition ${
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
