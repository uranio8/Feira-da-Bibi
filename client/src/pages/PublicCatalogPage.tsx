import React, { useEffect, useMemo, useState } from "react";
import {
  Plus,
  Minus,
  ShoppingBag,
  CheckCircle2,
  Truck,
  Store,
  Send,
  Search,
  Lock,
  ChevronLeft,
  ChevronRight,
  X,
  Copy,
  Check,
} from "lucide-react";
import {
  apiRequest,
  formatCurrency,
  formatDateBR,
  formatQty,
  openWhatsAppChat,
} from "@/lib/api";
import {
  computeCatalogDeliveryFee,
  DELIVERY_SHIFT_LABELS,
  DELIVERY_SHIFTS,
  DeliveryShift,
  FlyerMeta,
  LearnedNeighborhoodFee,
  PublicSettings,
  SALE_UNIT_SHORT,
  SaleUnit,
} from "@shared/schema";
import { BrandEmblem } from "@/components/BrandLogo";
import { Link } from "wouter";

interface CatalogFruit {
  id: string;
  name: string;
  emoji: string;
  category: string;
  saleUnit: SaleUnit;
  stepQty: number;
  pricingMode: "fixed" | "after_purchase";
  salePrice: number | null;
  notes: string;
  availableReadyStockQty: number;
}

interface CatalogPayload {
  settings: PublicSettings;
  fair: {
    id: string;
    name: string;
    date: string;
    status: string;
  };
  fruits: CatalogFruit[];
  flyers?: FlyerMeta[];
  neighborhoodFees?: LearnedNeighborhoodFee[];
}

export function PublicCatalogPage() {
  const [data, setData] = useState<CatalogPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<
    Record<string, { qty: number; orderUnit: SaleUnit; note: string }>
  >({});
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [flyerIdx, setFlyerIdx] = useState(0);
  const [zoomedFlyerUrl, setZoomedFlyerUrl] = useState<string | null>(null);

  // Customer checkout fields
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [fulfillmentType, setFulfillmentType] = useState<"delivery" | "pickup">("delivery");
  const [address, setAddress] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [deliveryShift, setDeliveryShift] = useState<DeliveryShift>("any");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [submittedOrder, setSubmittedOrder] = useState<any | null>(null);

  useEffect(() => {
    apiRequest<CatalogPayload>("/api/public/catalog")
      .then((res) => setData(res))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const cartEntries = useMemo(() => {
    if (!data) return [];
    return Object.entries(cart)
      .filter(([, v]) => v.qty > 0)
      .map(([fruitId, v]) => {
        const fruit = data.fruits.find((f) => f.id === fruitId);
        return fruit
          ? { fruit, qty: v.qty, orderUnit: v.orderUnit || fruit.saleUnit, note: v.note }
          : null;
      })
      .filter(Boolean) as Array<{
      fruit: CatalogFruit;
      qty: number;
      orderUnit: SaleUnit;
      note: string;
    }>;
  }, [cart, data]);

  const cartTotals = useMemo(() => {
    if (!data)
      return {
        subtotal: 0,
        delivery: 0,
        deliveryReason: "",
        total: 0,
        hasDynamicPrice: false,
      };
    let subtotal = 0;
    let hasDynamicPrice = false;
    for (const entry of cartEntries) {
      if (entry.fruit.salePrice !== null && entry.orderUnit === entry.fruit.saleUnit) {
        subtotal += entry.qty * entry.fruit.salePrice;
      } else {
        hasDynamicPrice = true;
      }
    }
    const feeCalc = computeCatalogDeliveryFee({
      fulfillmentType,
      subtotal,
      neighborhood,
      settings: data.settings,
      neighborhoodFees: data.neighborhoodFees,
    });
    const deliveryReason =
      fulfillmentType !== "delivery"
        ? ""
        : feeCalc.freeApplied
        ? "Entrega: Grátis 🎉"
        : feeCalc.partialDiscountApplied && feeCalc.matchedNeighborhood
        ? `Entrega (${feeCalc.matchedNeighborhood.neighborhood} c/ desconto raio grátis): ${formatCurrency(feeCalc.fee)}`
        : feeCalc.matchedNeighborhood
        ? `Entrega (${feeCalc.matchedNeighborhood.neighborhood}): ${formatCurrency(feeCalc.fee)}`
        : `Entrega: ${formatCurrency(feeCalc.fee)}`;
    return {
      subtotal,
      delivery: feeCalc.fee,
      deliveryReason,
      total: subtotal + feeCalc.fee,
      hasDynamicPrice,
    };
  }, [cartEntries, fulfillmentType, neighborhood, data]);

  const adjustQty = (fruit: CatalogFruit, delta: number) => {
    setCart((prev) => {
      const currentObj = prev[fruit.id];
      const activeUnit =
        currentObj?.orderUnit || (fruit.saleUnit === "kg" ? "un" : fruit.saleUnit);
      const step = activeUnit === "un" ? 1 : fruit.stepQty;
      const actualDelta = delta > 0 ? step : -step;
      const current = currentObj?.qty || 0;
      let next = Math.round((current + actualDelta) * 1000) / 1000;
      if (next < 0) next = 0;
      if (
        data?.settings.catalogStatus === "ready_stock_only" &&
        activeUnit === fruit.saleUnit &&
        next > fruit.availableReadyStockQty
      ) {
        next = fruit.availableReadyStockQty;
      }
      return {
        ...prev,
        [fruit.id]: {
          qty: next,
          orderUnit: activeUnit,
          note: currentObj?.note || "",
        },
      };
    });
  };

  const toggleCatalogOrderUnit = (fruit: CatalogFruit, nextUnit: SaleUnit) => {
    setCart((prev) => ({
      ...prev,
      [fruit.id]: {
        qty: prev[fruit.id]?.qty || 0,
        orderUnit: nextUnit,
        note: prev[fruit.id]?.note || "",
      },
    }));
  };

  const updateItemNote = (fruitId: string, note: string) => {
    setCart((prev) => ({
      ...prev,
      [fruitId]: {
        qty: prev[fruitId]?.qty || 0,
        orderUnit: prev[fruitId]?.orderUnit || "un",
        note,
      },
    }));
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || cartEntries.length === 0) return;
    setError("");
    setSubmitting(true);
    try {
      const res = await apiRequest<{ order: any }>("/api/public/orders", {
        method: "POST",
        body: JSON.stringify({
          customerName,
          customerPhone,
          fulfillmentType,
          deliveryShift,
          address,
          neighborhood,
          notes,
          items: cartEntries.map((x) => ({
            fruitId: x.fruit.id,
            orderUnit: x.orderUnit,
            orderedQty: x.qty,
            itemNotes: x.note,
          })),
        }),
      });
      setSubmittedOrder(res.order);
      setCart({});
      setCheckoutOpen(false);
    } catch (err: any) {
      setError(err.message || "Não foi possível enviar seu pedido.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-brand-cream flex items-center justify-center p-6">
        <div className="w-10 h-10 rounded-full border-4 border-brand-red border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-brand-cream flex items-center justify-center p-6 text-center">
        <p className="text-slate-600 font-semibold">
          Não foi possível carregar o cardápio neste momento.
        </p>
      </div>
    );
  }

  const [copiedConfirmMsg, setCopiedConfirmMsg] = useState(false);

  // Order Confirmation Screen
  if (submittedOrder) {
    const confirmLines = [
      `Olá, *${data.settings.storeName}*! 🍃 Acabei de enviar meu pedido pelo Cardápio Online (${data.fair.name}):`,
      "",
      `👤 *Cliente:* ${submittedOrder.customerName}`,
      ...submittedOrder.items.map(
        (i: any) =>
          `• ${i.emoji} ${i.fruitName}: ${formatQty(
            i.orderedQty,
            i.orderUnit || i.unit
          )}${i.itemNotes ? ` (${i.itemNotes})` : ""}`
      ),
      "",
      submittedOrder.fulfillmentType === "delivery"
        ? `🚚 *Entrega:* ${submittedOrder.address}${
            submittedOrder.neighborhood ? ` (${submittedOrder.neighborhood})` : ""
          }`
        : `🏪 *Modalidade:* Retirada`,
    ].join("\n");

    return (
      <div className="min-h-screen bg-brand-cream flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-3xl p-6 shadow-xl border border-emerald-200 text-center space-y-4">
          <div className="mx-auto w-16 h-16 rounded-full bg-emerald-100 text-brand-emerald flex items-center justify-center">
            <CheckCircle2 size={36} />
          </div>
          <h2 className="font-display text-2xl font-extrabold text-slate-900">
            Pedido Recebido! 🍓
          </h2>
          <p className="text-sm text-slate-600">
            Seu pedido já está salvo no sistema da <strong>{data.settings.storeName}</strong> para a{" "}
            <strong>{data.fair.name}</strong> ({formatDateBR(data.fair.date)}). Após a pesagem das frutas na balança, enviaremos o resumo certinho para o seu WhatsApp!
          </p>

          <button
            onClick={() => openWhatsAppChat(data.settings.whatsapp, confirmLines)}
            className="w-full h-12 rounded-2xl bg-[#1FAF5A] hover:bg-[#17944A] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md"
          >
            <Send size={16} />
            Enviar Confirmação no WhatsApp da Bibi
          </button>

          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(confirmLines);
              setCopiedConfirmMsg(true);
              setTimeout(() => setCopiedConfirmMsg(false), 2500);
            }}
            className="w-full h-10 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-emerald-800 font-bold text-xs flex items-center justify-center gap-1.5"
          >
            {copiedConfirmMsg ? <Check size={14} /> : <Copy size={14} />}
            {copiedConfirmMsg ? "Mensagem copiada!" : "Copiar mensagem do pedido"}
          </button>

          <button
            onClick={() => setSubmittedOrder(null)}
            className="text-xs font-bold text-slate-500 hover:text-slate-800"
          >
            Fazer outro pedido
          </button>
        </div>
      </div>
    );
  }

  const filteredFruits = data.fruits.filter((f) =>
    f.name.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <div className="min-h-screen bg-brand-cream pb-28">
      {/* Hero Banner */}
      <header className="bg-gradient-to-br from-brand-red to-brand-redDark text-white">
        <div className="max-w-3xl mx-auto px-4 py-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <BrandEmblem size="lg" />
              <div>
                <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider bg-brand-lime text-brand-leaf px-2.5 py-0.5 rounded-full mb-1">
                  {data.settings.catalogStatus === "ready_stock_only"
                    ? "Pronta Entrega Disponível"
                    : `${data.fair.name} · ${formatDateBR(data.fair.date)}`}
                </span>
                <h1 className="font-display text-2xl sm:text-3xl font-extrabold leading-tight">
                  {data.settings.storeName}
                </h1>
                <p className="text-white/90 text-xs sm:text-sm">
                  {data.settings.tagline}
                </p>
              </div>
            </div>

            <Link
              href="/"
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/85 text-xs flex items-center gap-1 shrink-0"
              title="Acesso do Casal"
            >
              <Lock size={14} />
            </Link>
          </div>

          {data.settings.catalogBannerNote && (
            <div className="bg-white/15 border border-white/20 rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-medium">
              🍃 {data.settings.catalogBannerNote}
            </div>
          )}
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 pt-5 space-y-5">
        {/* Artes oficiais de divulgação (Suporta 1 ou múltiplas artes em carrossel!) */}
        {(() => {
          const activeFlyers =
            data.flyers !== undefined
              ? data.flyers
              : [
                  {
                    id: "default",
                    title: "Arte Oficial Feira da Bibi",
                    url: "/arte-feira-da-bibi.jpg",
                    visibleInCatalog: true,
                    createdAt: "",
                  },
                ];
          if (activeFlyers.length === 0) return null;
          const safeIdx = flyerIdx % activeFlyers.length;
          const currentFl = activeFlyers[safeIdx];

          return (
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden grid grid-cols-1 sm:grid-cols-5">
              <div className="sm:col-span-2 relative bg-slate-50 flex flex-col justify-between">
                <img
                  src={currentFl.url}
                  alt={currentFl.title}
                  onClick={() => setZoomedFlyerUrl(currentFl.url)}
                  className="w-full h-auto object-cover cursor-zoom-in"
                  loading="eager"
                />
                {activeFlyers.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setFlyerIdx(
                          (prev) =>
                            (prev - 1 + activeFlyers.length) % activeFlyers.length
                        )
                      }
                      className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center shadow"
                      aria-label="Arte anterior"
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFlyerIdx((prev) => (prev + 1) % activeFlyers.length)
                      }
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center shadow"
                      aria-label="Próxima arte"
                    >
                      <ChevronRight size={18} />
                    </button>
                    <div className="p-2 bg-white/95 border-t border-slate-100 flex items-center justify-center gap-1.5">
                      {activeFlyers.map((fl, i) => (
                        <button
                          key={fl.id}
                          type="button"
                          onClick={() => setFlyerIdx(i)}
                          className={`h-2 rounded-full transition-all ${
                            i === safeIdx
                              ? "w-6 bg-brand-red"
                              : "w-2 bg-slate-300"
                          }`}
                          aria-label={`Ver ${fl.title}`}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>
              <div className="sm:col-span-3 p-5 flex flex-col justify-center gap-3">
                <span className="self-start text-[11px] font-extrabold uppercase tracking-wider bg-brand-lime text-brand-leaf px-2.5 py-0.5 rounded-full">
                  Toda terça-feira
                </span>
                <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900 leading-tight">
                  Frutas fresquinhas selecionadas, entregues na sua casa 🍓🥭
                </h2>
                <ul className="text-sm text-slate-600 space-y-1">
                  <li>🧺 Monte seu pedido aqui embaixo em poucos toques</li>
                  <li>⚖️ Frutas no quilo são pesadas na hora — você paga o peso exato</li>
                  <li>🚚 Entregas a domicílio ou retirada</li>
                </ul>
                <button
                  onClick={() =>
                    openWhatsAppChat(
                      data.settings.whatsapp,
                      `Olá! Vim pelo cardápio da ${data.settings.storeName} 🍃`
                    )
                  }
                  className="self-start inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-[#1FAF5A] hover:bg-[#17944A] text-white font-bold text-xs"
                >
                  <Send size={14} /> WhatsApp {data.settings.whatsapp}
                </button>
              </div>
            </div>
          );
        })()}

        {data.settings.catalogStatus === "closed" ? (
          <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-4 shadow-sm">
            <h2 className="font-display text-xl font-extrabold text-slate-900">
              Pedidos encerrados no momento
            </h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Já encerramos as encomendas desta edição ou estamos preparando a próxima feira de terça-feira. Fale conosco no WhatsApp!
            </p>
            <button
              onClick={() =>
                openWhatsAppChat(
                  data.settings.whatsapp,
                  `Olá! Gostaria de saber sobre a próxima Feira da Bibi 🍃`
                )
              }
              className="inline-flex items-center gap-2 px-5 h-11 rounded-2xl bg-[#1FAF5A] text-white font-bold text-sm"
            >
              <Send size={15} /> Chamar no WhatsApp {data.settings.whatsapp}
            </button>
          </div>
        ) : (
          <>
            <div className="relative">
              <Search
                size={17}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar fruta no cardápio..."
                className="w-full h-12 pl-10 pr-4 rounded-2xl border border-slate-200 bg-white shadow-xs text-sm focus:outline-none focus:ring-2 focus:ring-brand-emerald"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {filteredFruits.map((fruit) => {
                const selectedQty = cart[fruit.id]?.qty || 0;
                const unitShort = SALE_UNIT_SHORT[fruit.saleUnit];

                return (
                  <div
                    key={fruit.id}
                    className={`bg-white rounded-3xl border p-4 shadow-xs flex flex-col justify-between gap-3 transition ${
                      selectedQty > 0
                        ? "border-2 border-brand-emerald bg-emerald-50/20"
                        : "border-slate-200/80"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-2xl">{fruit.emoji}</span>
                          <h3 className="font-display font-bold text-base text-slate-900">
                            {fruit.name}
                          </h3>
                        </div>
                        {fruit.notes && (
                          <p className="text-xs text-slate-500 mt-1">{fruit.notes}</p>
                        )}
                        {fruit.availableReadyStockQty > 0 && (
                          <span className="inline-block mt-1.5 text-[11px] font-bold px-2 py-0.5 rounded-full bg-lime-100 text-brand-leaf">
                            Pronta entrega: {formatQty(fruit.availableReadyStockQty, fruit.saleUnit)}
                          </span>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        {fruit.salePrice !== null ? (
                          <>
                            <p className="font-mono text-base font-extrabold text-brand-red">
                              {formatCurrency(fruit.salePrice)}
                            </p>
                            <p className="text-[11px] text-slate-500">por {unitShort}</p>
                          </>
                        ) : (
                          <span className="inline-block text-[11px] font-bold px-2 py-1 rounded-lg bg-amber-50 text-amber-900 border border-amber-200">
                            Preço do dia
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      {fruit.saleUnit === "kg" && (
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span className="text-slate-500 font-medium">Pedir por:</span>
                          <button
                            type="button"
                            onClick={() => toggleCatalogOrderUnit(fruit, "un")}
                            className={`px-2 py-0.5 rounded-md font-bold transition ${
                              (cart[fruit.id]?.orderUnit || "un") === "un"
                                ? "bg-sky-100 text-sky-900 border border-sky-300"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            Unidades
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleCatalogOrderUnit(fruit, "kg")}
                            className={`px-2 py-0.5 rounded-md font-bold transition ${
                              cart[fruit.id]?.orderUnit === "kg"
                                ? "bg-amber-100 text-amber-900 border border-amber-300"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            Quilo (kg)
                          </button>
                        </div>
                      )}

                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-500">
                          {selectedQty > 0
                            ? `Na sacola: ${formatQty(
                                selectedQty,
                                cart[fruit.id]?.orderUnit ||
                                  (fruit.saleUnit === "kg" ? "un" : fruit.saleUnit)
                              )}`
                            : `Escolha a quantidade`}
                        </span>

                        <div className="flex items-center gap-2">
                          {selectedQty > 0 && (
                            <button
                              type="button"
                              onClick={() => adjustQty(fruit, -1)}
                              className="w-9 h-9 rounded-xl border border-slate-300 bg-white text-slate-700 flex items-center justify-center hover:bg-slate-100"
                            >
                              <Minus size={16} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => adjustQty(fruit, 1)}
                            className="h-9 px-3.5 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-bold flex items-center gap-1"
                          >
                            <Plus size={15} />
                            {selectedQty > 0 ? "Mais" : "Adicionar"}
                          </button>
                        </div>
                      </div>

                      {selectedQty > 0 && (
                        <input
                          type="text"
                          value={cart[fruit.id]?.note || ""}
                          onChange={(e) => updateItemNote(fruit.id, e.target.value)}
                          placeholder="Alguma preferência? (ex: mais verde, madura...)"
                          className="w-full h-8 px-2.5 rounded-lg border border-emerald-200 bg-white text-xs"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </main>

      {/* Floating Cart Bar */}
      {cartEntries.length > 0 && (
        <div className="fixed bottom-4 inset-x-4 z-40 max-w-3xl mx-auto">
          <button
            onClick={() => setCheckoutOpen(true)}
            className="w-full h-14 px-5 rounded-2xl bg-brand-leaf hover:bg-brand-emerald text-white shadow-2xl flex items-center justify-between"
          >
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-brand-lime text-brand-leaf font-mono font-extrabold text-sm flex items-center justify-center">
                {cartEntries.length}
              </div>
              <span className="font-bold text-sm">Ver Minha Sacola & Finalizar</span>
            </div>
            <span className="font-mono font-extrabold text-base">
              {formatCurrency(cartTotals.subtotal)}
              {cartTotals.hasDynamicPrice ? "*" : ""}
            </span>
          </button>
        </div>
      )}

      {/* Zoomed Flyer Lightbox */}
      {zoomedFlyerUrl && (
        <div
          onClick={() => setZoomedFlyerUrl(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setZoomedFlyerUrl(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
          >
            <X size={22} />
          </button>
          <img
            src={zoomedFlyerUrl}
            alt="Arte ampliada"
            className="max-h-[90vh] max-w-full rounded-2xl shadow-2xl object-contain"
          />
        </div>
      )}

      {/* Checkout Modal */}
      {checkoutOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-extrabold text-slate-900 flex items-center gap-2">
                <ShoppingBag size={20} className="text-brand-red" />
                Finalizar Pedido
              </h3>
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X size={20} />
              </button>
            </div>

            <div className="bg-slate-50 rounded-2xl p-3.5 space-y-1.5 text-xs">
              {cartEntries.map(({ fruit, qty, orderUnit, note }) => (
                <div key={fruit.id} className="flex justify-between gap-2">
                  <span>
                    <strong>
                      {fruit.emoji} {fruit.name}
                    </strong>{" "}
                    ({formatQty(qty, orderUnit)})
                    {note ? ` · ${note}` : ""}
                  </span>
                  <span className="font-mono font-semibold">
                    {orderUnit !== fruit.saleUnit && fruit.saleUnit === "kg"
                      ? `Pesado na hora (${
                          fruit.salePrice !== null
                            ? `${formatCurrency(fruit.salePrice)}/kg`
                            : "preço do dia"
                        })`
                      : fruit.salePrice !== null
                      ? formatCurrency(qty * fruit.salePrice)
                      : "Preço do dia"}
                  </span>
                </div>
              ))}
              <p className="pt-2 border-t border-slate-200 text-[11px] text-slate-500">
                * Frutas vendidas no quilo têm o valor final ajustado ao peso exato na balança durante a separação.
              </p>
            </div>

            <form onSubmit={handleSubmitOrder} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Seu Nome *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Como podemos te chamar?"
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Seu WhatsApp (c/ DDD) *
                  </label>
                  <input
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="(85) 99999-0000"
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-2xl">
                <button
                  type="button"
                  onClick={() => setFulfillmentType("delivery")}
                  className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${
                    fulfillmentType === "delivery"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  <Truck size={14} /> Entrega ({formatCurrency(cartTotals.delivery)})
                </button>
                <button
                  type="button"
                  onClick={() => setFulfillmentType("pickup")}
                  className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${
                    fulfillmentType === "pickup"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  <Store size={14} /> Vou Retirar (Grátis)
                </button>
              </div>

              {fulfillmentType === "delivery" && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Endereço completo (Rua, Nº, Apto) *
                      </label>
                      <input
                        type="text"
                        required
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Ex: Rua Flores, 120, Apto 302"
                        className="w-full h-11 px-3 rounded-xl border border-slate-300 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Bairro
                      </label>
                      <input
                        type="text"
                        list="catalog-neighborhoods"
                        value={neighborhood}
                        onChange={(e) => setNeighborhood(e.target.value)}
                        placeholder="Bairro"
                        className="w-full h-11 px-3 rounded-xl border border-slate-300 text-xs"
                      />
                      {(data.neighborhoodFees?.length ?? 0) > 0 && (
                        <datalist id="catalog-neighborhoods">
                          {data.neighborhoodFees!.map((nf) => (
                            <option key={nf.key} value={nf.neighborhood} />
                          ))}
                        </datalist>
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Turno preferido p/ receber
                    </label>
                    <select
                      value={deliveryShift}
                      onChange={(e) => setDeliveryShift(e.target.value as DeliveryShift)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white font-semibold text-slate-700"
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

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Observações para entrega / horário
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Opcional"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
              </div>

              {error && (
                <p className="text-xs font-bold text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {error}
                </p>
              )}

              <div className="pt-2 flex items-center justify-between border-t border-slate-100">
                <div>
                  {fulfillmentType === "delivery" && (
                    <span className="text-[11px] font-semibold text-slate-600 block">
                      {cartTotals.deliveryReason || `Entrega: ${formatCurrency(cartTotals.delivery)}`}
                    </span>
                  )}
                  <span className="text-[11px] text-slate-500 block">
                    Total estimado
                  </span>
                  <span className="font-mono text-xl font-extrabold text-brand-leaf">
                    {formatCurrency(cartTotals.total)}
                    {cartTotals.hasDynamicPrice ? "*" : ""}
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="h-12 px-6 rounded-2xl bg-brand-red hover:bg-brand-redDark text-white font-bold text-sm shadow-md disabled:opacity-50"
                >
                  {submitting ? "Enviando..." : "Confirmar Pedido"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
