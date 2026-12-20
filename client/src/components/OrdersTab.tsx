import React, { useMemo, useState } from "react";
import {
  Plus,
  Search,
  CheckCircle2,
  Edit3,
  Trash2,
  Truck,
  Store,
  Sparkles,
  Phone,
  X,
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  formatCurrency,
  formatQty,
  parseDecimalInput,
} from "@/lib/api";
import {
  computeOrderTotals,
  DELIVERY_SHIFT_LABELS,
  DELIVERY_SHIFTS,
  DeliveryShift,
  FairCycle,
  getEffectiveItemQty,
  isPendingScaleWeight,
  normalizeText,
  Order,
  OrderReqUnit,
  SALE_UNIT_SHORT,
} from "@shared/schema";
import { FruitFairSummary } from "@shared/analytics";

interface OrdersTabProps {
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

interface DraftOrderItem {
  id?: string;
  fruitId: string;
  orderUnit: OrderReqUnit;
  orderedQtyStr: string;
  unitPriceStr: string;
  itemNotes: string;
}

export function OrdersTab({
  state,
  activeFair,
  fruitSummaries,
  onRefresh,
  onMutateState,
  notify,
}: OrdersTabProps) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "preorder" | "ready_stock" | "online_pending">("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);

  // Form state
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [orderType, setOrderType] = useState<"preorder" | "ready_stock">("preorder");
  const [fulfillmentType, setFulfillmentType] = useState<"delivery" | "pickup">("delivery");
  const [deliveryShift, setDeliveryShift] = useState<DeliveryShift>("any");
  const [address, setAddress] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [deliveryFeeStr, setDeliveryFeeStr] = useState(String(state.settings.defaultDeliveryFee));
  const [discountStr, setDiscountStr] = useState("0");
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<DraftOrderItem[]>([]);
  const [modalFruitSearch, setModalFruitSearch] = useState("");
  const [saving, setSaving] = useState(false);

  const activeFruits = useMemo(
    () =>
      [...state.fruits]
        .filter((f) => f.active)
        .sort((a, b) =>
          a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" })
        ),
    [state.fruits]
  );

  const fairOrders = useMemo(() => {
    return state.orders.filter((o) => {
      if (o.fairId !== activeFair.id) return false;
      if (filter === "preorder" && o.orderType !== "preorder") return false;
      if (filter === "ready_stock" && o.orderType !== "ready_stock") return false;
      if (
        filter === "online_pending" &&
        !(o.source === "online_catalog" && o.status === "pending")
      ) {
        return false;
      }
      if (search.trim()) {
        const q = normalizeText(search);
        const matchName = normalizeText(o.customerName).includes(q);
        const matchNeighborhood = normalizeText(o.neighborhood).includes(q);
        const matchFruit = o.items.some((i) => normalizeText(i.fruitName).includes(q));
        if (!matchName && !matchNeighborhood && !matchFruit) return false;
      }
      return true;
    });
  }, [state.orders, activeFair.id, filter, search]);

  const matchingCustomers = useMemo(() => {
    const q = normalizeText(customerName);
    if (!q || q.length < 2) return [];
    return state.customers
      .filter((c) => normalizeText(c.name).includes(q) && normalizeText(c.name) !== q)
      .slice(0, 4);
  }, [customerName, state.customers]);

  const openNewOrder = (defaultType: "preorder" | "ready_stock" = "preorder") => {
    setEditingOrder(null);
    setCustomerName("");
    setCustomerPhone("");
    setOrderType(defaultType);
    setFulfillmentType("delivery");
    setDeliveryShift("any");
    setAddress("");
    setNeighborhood("");
    setDeliveryFeeStr(String(state.settings.defaultDeliveryFee).replace(".", ","));
    setDiscountStr("0");
    setNotes("");
    const firstFruit = activeFruits[0];
    setItems(
      firstFruit
        ? [
            {
              fruitId: firstFruit.id,
              orderUnit: firstFruit.saleUnit === "kg" ? "un" : firstFruit.saleUnit,
              orderedQtyStr: "1",
              unitPriceStr:
                firstFruit.salePrice !== null
                  ? String(firstFruit.salePrice).replace(".", ",")
                  : "",
              itemNotes: "",
            },
          ]
        : []
    );
    setModalOpen(true);
  };

  const openEditOrder = (order: Order) => {
    setEditingOrder(order);
    setCustomerName(order.customerName);
    setCustomerPhone(order.customerPhone);
    setOrderType(order.orderType);
    setFulfillmentType(order.fulfillmentType);
    setDeliveryShift(order.deliveryShift || "any");
    setAddress(order.address);
    setNeighborhood(order.neighborhood);
    setDeliveryFeeStr(String(order.deliveryFee).replace(".", ","));
    setDiscountStr(String(order.discount || 0).replace(".", ","));
    setNotes(order.notes);
    setItems(
      order.items.map((i) => ({
        id: i.id,
        fruitId: i.fruitId,
        orderUnit: i.orderUnit || i.unit,
        orderedQtyStr: String(i.orderedQty).replace(".", ","),
        unitPriceStr: i.unitPrice !== null ? String(i.unitPrice).replace(".", ",") : "",
        itemNotes: i.itemNotes || "",
      }))
    );
    setModalOpen(true);
  };

  const selectSavedCustomer = (c: (typeof state.customers)[number]) => {
    setCustomerName(c.name);
    setCustomerPhone(c.phone);
    setAddress(c.address);
    setNeighborhood(c.neighborhood);
    if (c.neighborhood) {
      const learned = state.neighborhoodFees?.find(
        (n) => n.key === normalizeText(c.neighborhood)
      );
      if (learned) {
        setDeliveryFeeStr(String(learned.suggestedFee).replace(".", ","));
      }
    }
    setDeliveryFeeStr(String(c.defaultDeliveryFee).replace(".", ","));
  };

  const quickAddSpecificFruit = (fruitId: string) => {
    const f = activeFruits.find((x) => x.id === fruitId);
    if (!f) return;
    setItems((prev) => [
      ...prev,
      {
        fruitId: f.id,
        orderUnit: f.saleUnit === "kg" ? "un" : f.saleUnit,
        orderedQtyStr: "1",
        unitPriceStr:
          f.salePrice !== null ? String(f.salePrice).replace(".", ",") : "",
        itemNotes: "",
      },
    ]);
    setModalFruitSearch("");
  };

  const addDraftItem = () => {
    const usedIds = new Set(items.map((i) => i.fruitId));
    const nextFruit = activeFruits.find((f) => !usedIds.has(f.id)) || activeFruits[0];
    if (!nextFruit) return;
    setItems((prev) => [
      ...prev,
      {
        fruitId: nextFruit.id,
        orderUnit: nextFruit.saleUnit === "kg" ? "un" : nextFruit.saleUnit,
        orderedQtyStr: "1",
        unitPriceStr:
          nextFruit.salePrice !== null ? String(nextFruit.salePrice).replace(".", ",") : "",
        itemNotes: "",
      },
    ]);
  };

  const handleFruitChangeInRow = (idx: number, newFruitId: string) => {
    const f = state.fruits.find((x) => x.id === newFruitId);
    setItems((prev) =>
      prev.map((row, i) =>
        i === idx
          ? {
              ...row,
              fruitId: newFruitId,
              orderUnit: f ? (f.saleUnit === "kg" ? "un" : f.saleUnit) : "kg",
              unitPriceStr:
                f?.salePrice !== null && f?.salePrice !== undefined
                  ? String(f.salePrice).replace(".", ",")
                  : "",
            }
          : row
      )
    );
  };

  const handleSaveOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) {
      notify("Informe o nome do cliente.", "error");
      return;
    }

    const parsedItems = items
      .map((row) => {
        const qty = parseDecimalInput(row.orderedQtyStr);
        const price =
          row.unitPriceStr.trim() === "" ? null : parseDecimalInput(row.unitPriceStr);
        if (!qty || qty <= 0) return null;

        const existingItem = editingOrder?.items.find((x) => x.id === row.id);
        return {
          id: row.id,
          fruitId: row.fruitId,
          orderUnit: row.orderUnit,
          orderedQty: qty,
          actualQty: existingItem?.actualQty ?? null,
          customUnitCost: existingItem?.customUnitCost ?? null,
          separated: existingItem?.separated ?? false,
          unitPrice: price,
          itemNotes: row.itemNotes,
        };
      })
      .filter(Boolean);

    if (parsedItems.length === 0) {
      notify("Adicione pelo menos 1 fruta com quantidade válida.", "error");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        fairId: activeFair.id,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        orderType,
        fulfillmentType,
        deliveryShift,
        address: address.trim(),
        neighborhood: neighborhood.trim(),
        deliveryFee:
          fulfillmentType === "delivery" ? parseDecimalInput(deliveryFeeStr) ?? 0 : 0,
        discount: parseDecimalInput(discountStr) ?? 0,
        notes: notes.trim(),
        items: parsedItems,
      };

      if (editingOrder) {
        const updated = await apiRequest<Order>(
          `/api/admin/orders/${editingOrder.id}`,
          {
            method: "PATCH",
            body: JSON.stringify(payload),
          }
        );
        setModalOpen(false);
        if (onMutateState && updated?.id) {
          await onMutateState(
            (prev) => ({
              ...prev,
              orders: prev.orders.map((o) =>
                o.id === updated.id ? updated : o
              ),
            }),
            async () => updated
          );
        } else {
          await onRefresh();
        }
        notify("Pedido atualizado com sucesso!");
      } else {
        const created = await apiRequest<Order>("/api/admin/orders", {
          method: "POST",
          body: JSON.stringify({ ...payload, status: "confirmed" }),
        });
        setModalOpen(false);
        if (onMutateState && created?.id) {
          await onMutateState(
            (prev) => ({
              ...prev,
              orders: [created, ...prev.orders],
            }),
            async () => created
          );
        } else {
          await onRefresh();
        }
        notify("Pedido registrado!");
      }
    } catch (err: any) {
      notify(err.message, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmOnlineOrder = async (orderId: string) => {
    if (onMutateState) {
      notify("Pedido online confirmado!");
      await onMutateState(
        (prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId ? { ...o, status: "confirmed" } : o
          ),
        }),
        () =>
          apiRequest(`/api/admin/orders/${orderId}`, {
            method: "PATCH",
            body: JSON.stringify({ status: "confirmed" }),
          })
      );
      return;
    }
    try {
      await apiRequest(`/api/admin/orders/${orderId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "confirmed" }),
      });
      await onRefresh();
      notify("Pedido online confirmado!");
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const handleDeleteOrder = async (order: Order) => {
    if (!window.confirm(`Excluir o pedido de ${order.customerName}?`)) return;
    if (onMutateState) {
      notify("Pedido removido.");
      await onMutateState(
        (prev) => ({
          ...prev,
          orders: prev.orders.filter((o) => o.id !== order.id),
        }),
        () => apiRequest(`/api/admin/orders/${order.id}`, { method: "DELETE" })
      );
      return;
    }
    try {
      await apiRequest(`/api/admin/orders/${order.id}`, { method: "DELETE" });
      await onRefresh();
      notify("Pedido removido.");
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex-1 flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por cliente, bairro ou fruta..."
              className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:outline-none focus:ring-2 focus:ring-brand-emerald"
            />
          </div>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as any)}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700"
          >
            <option value="all">Todos os pedidos</option>
            <option value="preorder">Sob Encomenda</option>
            <option value="ready_stock">Pronta Entrega</option>
            <option value="online_pending">Novos do Link Online</option>
          </select>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
          <button
            onClick={() => openNewOrder("ready_stock")}
            className="h-11 px-3 rounded-xl border border-brand-emerald text-brand-leaf hover:bg-brand-leafSoft text-xs font-bold flex items-center justify-center gap-1 transition"
          >
            <Plus size={15} className="shrink-0" />
            <span>Pronta Entrega</span>
          </button>
          <button
            onClick={() => openNewOrder("preorder")}
            className="h-11 px-3.5 rounded-xl bg-brand-red hover:bg-brand-redDark text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1 shadow-xs transition"
          >
            <Plus size={16} className="shrink-0" />
            <span>Nova Encomenda</span>
          </button>
        </div>
      </div>

      {/* Orders List */}
      {fairOrders.length === 0 ? (
        <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-10 text-center space-y-3">
          <p className="text-slate-600 font-semibold text-base">
            Nenhum pedido encontrado nesta visão.
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Cadastre os pedidos recebidos no WhatsApp clicando em <strong>Nova Encomenda</strong> ou compartilhe o link do <strong>Cardápio Online</strong> com seus clientes!
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {fairOrders.map((order) => {
            const totals = computeOrderTotals(order);
            const isOnlinePending =
              order.source === "online_catalog" && order.status === "pending";

            return (
              <div
                key={order.id}
                className={`bg-white rounded-3xl border p-5 shadow-sm flex flex-col justify-between gap-4 transition ${
                  isOnlinePending
                    ? "border-2 border-amber-400 bg-amber-50/20"
                    : order.status === "cancelled"
                    ? "opacity-60 border-slate-200"
                    : "border-slate-200/80"
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 mb-1">
                        <h3 className="font-display font-bold text-lg text-slate-900">
                          {order.customerName}
                        </h3>
                        {isOnlinePending && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-400 text-amber-950">
                            <Sparkles size={11} /> Novo Online
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                            order.orderType === "ready_stock"
                              ? "bg-lime-100 text-brand-leaf"
                              : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {order.orderType === "ready_stock" ? "Pronta Entrega" : "Encomenda"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                        {order.customerPhone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone size={12} /> {order.customerPhone}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                          {order.fulfillmentType === "delivery" ? (
                            <>
                              <Truck size={13} className="text-brand-emerald" />
                              Entrega
                              {order.neighborhood ? ` · ${order.neighborhood}` : ""}
                              {order.deliveryShift && order.deliveryShift !== "any"
                                ? ` · ${DELIVERY_SHIFT_LABELS[order.deliveryShift]}`
                                : ""}
                            </>
                          ) : (
                            <>
                              <Store size={13} className="text-slate-600" />
                              Retirada
                            </>
                          )}
                        </span>
                      </div>
                    </div>

                    {/* Always visible edit & delete buttons (friendly on mobile!) */}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditOrder(order)}
                        className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 transition"
                        title="Editar pedido"
                      >
                        <Edit3 size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteOrder(order)}
                        className="p-2 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                        title="Excluir pedido"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>

                  {/* Items list */}
                  <div className="bg-slate-50 rounded-2xl p-3 space-y-1.5">
                    {order.items.map((item) => {
                      const reqUnit = item.orderUnit || item.unit;
                      const pendingScale = isPendingScaleWeight(item);
                      const qty = getEffectiveItemQty(item);
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between text-xs sm:text-sm gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-slate-800">
                              {item.emoji} {item.fruitName}
                            </span>{" "}
                            <span className="font-mono text-slate-600">
                              (
                              {reqUnit !== item.unit && item.unit === "kg"
                                ? pendingScale
                                  ? `${formatQty(item.orderedQty, reqUnit)}`
                                  : `${formatQty(item.orderedQty, reqUnit)} → ${formatQty(qty, "kg")}`
                                : formatQty(qty, item.unit)}
                              )
                            </span>
                            {item.itemNotes && (
                              <span className="text-xs italic text-amber-700 ml-1.5">
                                • {item.itemNotes}
                              </span>
                            )}
                          </div>
                          <span className="font-mono font-semibold text-slate-800 shrink-0">
                            {pendingScale ? (
                              <span className="text-[11px] text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded-md font-sans font-bold">
                                Pesar kg
                              </span>
                            ) : item.unitPrice !== null ? (
                              formatCurrency(qty * item.unitPrice)
                            ) : (
                              <span className="text-[11px] text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md">
                                Preço a definir
                              </span>
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {order.notes && (
                    <p className="text-xs text-slate-600 bg-amber-50/60 border border-amber-200/60 rounded-xl px-3 py-2">
                      <strong>Obs:</strong> {order.notes}
                    </p>
                  )}
                </div>

                {/* Footer Totals & Quick Confirm */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">
                      Total Estimado{" "}
                      {totals.deliveryFee > 0
                        ? `(c/ entrega ${formatCurrency(totals.deliveryFee)})`
                        : ""}
                    </span>
                    <span className="font-mono text-lg font-extrabold text-brand-leaf">
                      {formatCurrency(totals.total)}
                      {totals.hasPendingPrices ? "*" : ""}
                    </span>
                  </div>

                  {isOnlinePending ? (
                    <button
                      onClick={() => handleConfirmOnlineOrder(order.id)}
                      className="px-3.5 py-2 rounded-xl bg-brand-emerald hover:bg-brand-leaf text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <CheckCircle2 size={15} />
                      Confirmar Pedido
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${
                          order.paymentStatus === "paid"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {order.paymentStatus === "paid" ? "Pago ✓" : "A pagar"}
                      </span>
                      <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
                        {order.status === "delivered"
                          ? "Entregue ✓"
                          : order.status === "separated"
                          ? "Separado"
                          : "Confirmado"}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Criar / Editar Pedido */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-4 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-extrabold text-slate-900">
                {editingOrder ? "Editar Pedido" : "Novo Pedido de Cliente"}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveOrder} className="space-y-4">
              {/* Order Type Toggle */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-2xl">
                <button
                  type="button"
                  onClick={() => setOrderType("preorder")}
                  className={`py-2 rounded-xl text-xs font-bold transition ${
                    orderType === "preorder"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  📋 Sob Encomenda
                </button>
                <button
                  type="button"
                  onClick={() => setOrderType("ready_stock")}
                  className={`py-2 rounded-xl text-xs font-bold transition ${
                    orderType === "ready_stock"
                      ? "bg-white text-brand-leaf shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  🧺 Venda de Pronta Entrega
                </button>
              </div>

              {/* Customer Info with Autocomplete */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="relative">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nome do Cliente *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Ex: Maria Clara"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-medium"
                  />
                  {matchingCustomers.length > 0 && !editingOrder && (
                    <div className="mt-1 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden z-20 relative">
                      {matchingCustomers.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => selectSavedCustomer(c)}
                          className="w-full text-left px-3 py-2 text-xs hover:bg-brand-leafSoft flex items-center justify-between border-b last:border-b-0 border-slate-100"
                        >
                          <span className="font-bold text-slate-800">{c.name}</span>
                          <span className="text-slate-500">
                            {c.neighborhood || c.phone || "Cliente salvo"}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    WhatsApp (com DDD)
                  </label>
                  <input
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="Ex: (85) 99999-0000"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono"
                  />
                </div>
              </div>

              {/* Delivery vs Pickup */}
              <div className="space-y-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/70">
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="radio"
                      checked={fulfillmentType === "delivery"}
                      onChange={() => setFulfillmentType("delivery")}
                    />
                    🚚 Entrega a domicílio
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="radio"
                      checked={fulfillmentType === "pickup"}
                      onChange={() => setFulfillmentType("pickup")}
                    />
                    🏪 Retirada
                  </label>
                </div>

                {fulfillmentType === "delivery" && (
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Endereço / Rua e Nº
                      </label>
                      <input
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Rua, número, apto..."
                        className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Bairro
                      </label>
                      <input
                        type="text"
                        list="admin-neighborhoods"
                        value={neighborhood}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNeighborhood(val);
                          if (!editingOrder && val.trim()) {
                            const learned = state.neighborhoodFees?.find(
                              (n) => n.key === normalizeText(val)
                            );
                            if (learned) {
                              setDeliveryFeeStr(String(learned.suggestedFee).replace(".", ","));
                            }
                          }
                        }}
                        placeholder="Ex: Aldeota"
                        className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs"
                      />
                      {(state.neighborhoodFees?.length ?? 0) > 0 && (
                        <datalist id="admin-neighborhoods">
                          {state.neighborhoodFees!.map((nf) => (
                            <option key={nf.key} value={nf.neighborhood} />
                          ))}
                        </datalist>
                      )}
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Taxa Entrega (R$)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={deliveryFeeStr}
                        onChange={(e) => setDeliveryFeeStr(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Turno Entrega
                      </label>
                      <select
                        value={deliveryShift}
                        onChange={(e) => setDeliveryShift(e.target.value as DeliveryShift)}
                        className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                      >
                        {DELIVERY_SHIFTS.map((s) => (
                          <option key={s} value={s}>
                            {DELIVERY_SHIFT_LABELS[s]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* Order Items */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                    Frutas do Pedido
                  </label>
                  <button
                    type="button"
                    onClick={addDraftItem}
                    className="px-3 py-1.5 rounded-xl bg-brand-leafSoft text-brand-leaf hover:bg-brand-emerald/20 text-xs font-bold flex items-center gap-1"
                  >
                    <Plus size={14} /> Adicionar Linha
                  </button>
                </div>

                {/* Fast Search-to-Add Bar */}
                <div className="space-y-1.5">
                  <div className="relative">
                    <Search
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                    />
                    <input
                      type="text"
                      value={modalFruitSearch}
                      onChange={(e) => setModalFruitSearch(e.target.value)}
                      placeholder="Pesquisar fruta para adicionar com 1 toque (ex: Manga, Cortada, Banana)..."
                      className="w-full h-9 pl-8 pr-7 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                    />
                    {modalFruitSearch && (
                      <button
                        type="button"
                        onClick={() => setModalFruitSearch("")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                  {modalFruitSearch.trim() && (
                    <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-emerald-50/70 border border-emerald-200">
                      {activeFruits
                        .filter((f) =>
                          normalizeText(f.name).includes(
                            normalizeText(modalFruitSearch)
                          )
                        )
                        .slice(0, 8)
                        .map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => quickAddSpecificFruit(f.id)}
                            className="px-2.5 py-1 rounded-lg bg-white hover:bg-brand-leaf hover:text-white border border-emerald-300 text-xs font-bold text-slate-800 transition"
                          >
                            + {f.emoji} {f.name}
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                  {items.map((row, idx) => {
                    const fruit = state.fruits.find((f) => f.id === row.fruitId);
                    const summary = fruitSummaries.find((s) => s.fruit.id === row.fruitId);
                    const unitLabel = fruit ? SALE_UNIT_SHORT[fruit.saleUnit] : "kg";

                    return (
                      <div
                        key={idx}
                        className="p-3 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2"
                      >
                        <div className="grid grid-cols-12 gap-2 items-end">
                          <div className="col-span-12 sm:col-span-4">
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                               Produto
                            </label>
                            <select
                              value={row.fruitId}
                              onChange={(e) => handleFruitChangeInRow(idx, e.target.value)}
                              className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold"
                            >
                              {activeFruits.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.emoji} {f.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="col-span-4 sm:col-span-3">
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              Tipo Pedido
                            </label>
                            {fruit?.saleUnit === "kg" ? (
                              <select
                                value={row.orderUnit}
                                onChange={(e) =>
                                  setItems((prev) =>
                                    prev.map((r, i) =>
                                      i === idx
                                        ? { ...r, orderUnit: e.target.value as OrderReqUnit }
                                        : r
                                    )
                                  )
                                }
                                className="w-full h-10 px-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800"
                              >
                                <option value="un">Unidades</option>
                                <option value="kg">Kg</option>
                              </select>
                            ) : (
                              <div className="h-10 px-2.5 rounded-xl border border-slate-200 bg-slate-100 flex items-center text-xs font-semibold text-slate-600">
                                {unitLabel}
                              </div>
                            )}
                          </div>

                          <div className="col-span-3 sm:col-span-2">
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              Qtd
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={row.orderedQtyStr}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, orderedQtyStr: e.target.value } : r
                                  )
                                )
                              }
                              placeholder="Ex: 4"
                              className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold"
                            />
                          </div>

                          <div className="col-span-3 sm:col-span-2">
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              Venda/{unitLabel}
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={row.unitPriceStr}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, unitPriceStr: e.target.value } : r
                                  )
                                )
                              }
                              placeholder="R$"
                              className="w-full h-10 px-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
                            />
                          </div>

                          <div className="col-span-2 sm:col-span-1 flex justify-end">
                            {items.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setItems((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="h-10 w-10 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center"
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <input
                            type="text"
                            value={row.itemNotes}
                            onChange={(e) =>
                              setItems((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, itemNotes: e.target.value } : r
                                )
                              )
                            }
                            placeholder="Preferência deste item (ex: mais verdinha, bem maduro...)"
                            className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs"
                          />
                          {summary && summary.availableReadyStockQty > 0 && (
                            <span className="text-[11px] font-semibold text-brand-emerald shrink-0">
                              Sobra atual: {formatQty(summary.availableReadyStockQty, summary.fruit.saleUnit)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Observações gerais do pedido
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Ex: Entregar na parte da tarde / Deixar na portaria"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Desconto (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={discountStr}
                    onChange={(e) => setDiscountStr(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 h-11 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 h-11 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs sm:text-sm font-bold shadow-md disabled:opacity-50"
                >
                  {saving ? "Salvando..." : editingOrder ? "Salvar Alterações" : "Salvar Pedido"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
