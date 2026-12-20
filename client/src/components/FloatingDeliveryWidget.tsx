import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  DollarSign,
  ExternalLink,
  Navigation,
  PictureInPicture2,
  Send,
  Snowflake,
  AlertTriangle,
  X,
} from "lucide-react";
import {
  computeOrderTotals,
  FairCycle,
  Order,
  PreferredNavApp,
} from "@shared/schema";
import { summarizeOrderFragility } from "@shared/routeTypes";
import {
  AdminStateResponse,
  formatCurrency,
  openWhatsAppChat,
} from "@/lib/api";
import {
  ActiveDeliverySession,
  closeDeliveryPictureInPicture,
  isDeliveryPipOpen,
  launchExternalGpsNavigation,
  loadActiveDeliverySession,
  openDeliveryPictureInPicture,
  PipStopRenderData,
  saveActiveDeliverySession,
  subscribeActiveDeliverySession,
  updateDeliveryPictureInPicture,
} from "@/lib/activeDeliverySession";

interface FloatingDeliveryWidgetProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  onOptimisticOrderPatch: (
    orderId: string,
    optimisticMutator: (order: Order) => Order,
    patchPayload: Record<string, any>
  ) => Promise<void>;
  notify: (msg: string, type?: "success" | "error") => void;
}

export function FloatingDeliveryWidget({
  state,
  activeFair,
  onOptimisticOrderPatch,
  notify,
}: FloatingDeliveryWidgetProps) {
  const [session, setSession] = useState<ActiveDeliverySession | null>(() =>
    loadActiveDeliverySession(activeFair.id)
  );
  const [expanded, setExpanded] = useState<boolean>(false);

  useEffect(() => {
    const reload = () => {
      setSession(loadActiveDeliverySession(activeFair.id));
    };
    reload();
    return subscribeActiveDeliverySession(reload);
  }, [activeFair.id]);

  const currentStop = useMemo(() => {
    if (!session || session.stops.length === 0) return null;
    const idx = Math.min(
      Math.max(0, session.currentIndex),
      session.stops.length - 1
    );
    return { idx, stop: session.stops[idx] };
  }, [session]);

  const currentOrder = useMemo(() => {
    if (!currentStop) return null;
    return state.orders.find((o) => o.id === currentStop.stop.orderId) || null;
  }, [currentStop, state.orders]);

  const updateSession = useCallback(
    (updater: (prev: ActiveDeliverySession) => ActiveDeliverySession | null) => {
      const latest = loadActiveDeliverySession(activeFair.id);
      if (!latest) return;
      const next = updater(latest);
      saveActiveDeliverySession(next);
      setSession(next);
    },
    [activeFair.id]
  );

  const handleOpenGps = useCallback(() => {
    if (!session || !currentStop) return;
    launchExternalGpsNavigation(
      session.navApp,
      currentStop.stop.lat,
      currentStop.stop.lon
    );
  }, [session, currentStop]);

  const handleNotifyOnWay = useCallback(() => {
    if (!currentOrder || !currentStop) return;
    const totals = computeOrderTotals(currentOrder);
    const firstName =
      currentOrder.customerName.trim().split(/\s+/)[0] || "cliente";
    const etaPart = currentStop.stop.etaHHMM
      ? ` Minha previsão de chegada aí é por volta das *${currentStop.stop.etaHHMM}*.`
      : "";
    const payPart =
      currentOrder.paymentStatus === "paid"
        ? ` Seu pedido já consta como *Pago ✓*!`
        : ` O total do seu pedido ficou *${formatCurrency(totals.total)}*${
            state.settings.pixKey
              ? ` (Chave Pix: *${state.settings.pixKey}*)`
              : ""
          }.`;

    const msg = `Olá *${firstName}*! 🚗🍓 Já estou a caminho com suas frutas fresquinhas da *${state.settings.storeName}*!${etaPart}${payPart} Até já!`;
    const opened = openWhatsAppChat(currentOrder.customerPhone, msg);
    if (!opened) {
      navigator.clipboard.writeText(msg);
      notify("Cliente sem telefone c/ DDD — aviso copiado!");
    }
  }, [currentOrder, currentStop, state.settings, notify]);

  const handleMarkPaid = useCallback(async () => {
    if (!currentOrder || currentOrder.paymentStatus === "paid") return;
    await onOptimisticOrderPatch(
      currentOrder.id,
      (o) => ({
        ...o,
        paymentStatus: "paid",
        paymentMethod: o.paymentMethod || "pix",
      }),
      {
        paymentStatus: "paid",
        paymentMethod: currentOrder.paymentMethod || "pix",
      }
    );
    notify(`Pagamento de ${currentOrder.customerName} confirmado!`);
  }, [currentOrder, onOptimisticOrderPatch, notify]);

  const handleDeliveredAndNext = useCallback(
    async (alsoOpenGps = true) => {
      if (!session || !currentStop || !currentOrder) return;
      if (currentOrder.status !== "delivered") {
        await onOptimisticOrderPatch(
          currentOrder.id,
          (o) => ({ ...o, status: "delivered" }),
          { status: "delivered" }
        );
      }

      const nextIdx = currentStop.idx + 1;
      if (nextIdx < session.stops.length) {
        const nextStop = session.stops[nextIdx];
        updateSession((prev) => ({ ...prev, currentIndex: nextIdx }));
        notify(
          `✓ ${currentOrder.customerName} entregue! Abrindo parada #${
            nextIdx + 1
          }...`
        );
        if (alsoOpenGps) {
          launchExternalGpsNavigation(
            session.navApp,
            nextStop.lat,
            nextStop.lon
          );
        }
      } else {
        notify("🎉 Última parada entregue! Rota finalizada com sucesso!");
        await closeDeliveryPictureInPicture();
        saveActiveDeliverySession(null);
        setSession(null);
      }
    },
    [session, currentStop, currentOrder, onOptimisticOrderPatch, updateSession, notify]
  );

  const handlePrevStop = useCallback(() => {
    updateSession((prev) => ({
      ...prev,
      currentIndex: Math.max(0, prev.currentIndex - 1),
    }));
  }, [updateSession]);

  const handleNextStopOnly = useCallback(() => {
    updateSession((prev) => ({
      ...prev,
      currentIndex: Math.min(prev.stops.length - 1, prev.currentIndex + 1),
    }));
  }, [updateSession]);

  const pipData = useMemo<PipStopRenderData | null>(() => {
    if (!session || !currentStop || !currentOrder) return null;
    const totals = computeOrderTotals(currentOrder);
    const frag = summarizeOrderFragility(currentOrder.items);
    const fragileBadge = [
      frag.hasThermal ? "❄️ Caixa Térmica" : "",
      frag.hasFragile ? "🍓 Frágil" : "",
    ]
      .filter(Boolean)
      .join(" • ");

    return {
      stopIndex: currentStop.idx,
      totalStops: session.stops.length,
      customerName: currentOrder.customerName,
      addressLine: [currentOrder.address, currentOrder.neighborhood]
        .filter(Boolean)
        .join(" · "),
      etaHHMM: currentStop.stop.etaHHMM,
      isPaid: currentOrder.paymentStatus === "paid",
      totalAmountBRL: totals.total,
      delivered: currentOrder.status === "delivered",
      navApp: session.navApp,
      fragileBadge: fragileBadge || undefined,
    };
  }, [session, currentStop, currentOrder]);

  // Keep Picture-in-Picture floating window synchronized whenever order or stop changes!
  useEffect(() => {
    if (!pipData) return;
    if (isDeliveryPipOpen()) {
      updateDeliveryPictureInPicture(pipData, {
        onOpenGps: handleOpenGps,
        onNotifyOnWay: handleNotifyOnWay,
        onMarkPaid: handleMarkPaid,
        onDeliveredAndNext: () => handleDeliveredAndNext(true),
        onPrev: handlePrevStop,
        onNext: handleNextStopOnly,
      });
    }
  }, [
    pipData,
    handleOpenGps,
    handleNotifyOnWay,
    handleMarkPaid,
    handleDeliveredAndNext,
    handlePrevStop,
    handleNextStopOnly,
  ]);

  if (!session || !currentStop || !currentOrder || !pipData) return null;

  const navLabel = session.navApp === "waze" ? "Waze" : "Google Maps";

  const handlePopOutPip = async () => {
    const mode = await openDeliveryPictureInPicture(pipData, {
      onOpenGps: handleOpenGps,
      onNotifyOnWay: handleNotifyOnWay,
      onMarkPaid: handleMarkPaid,
      onDeliveredAndNext: () => handleDeliveredAndNext(true),
      onPrev: handlePrevStop,
      onNext: handleNextStopOnly,
    });
    if (mode === "in_app_only") {
      notify(
        "Seu navegador mantém o botão flutuante aqui na tela; abrindo o GPS em paralelo!"
      );
    } else {
      notify(
        "🪟 Mini-janela flutuante ativada! Ela fica visível por cima do Waze / Google Maps."
      );
    }
  };

  const handleSwitchNavApp = (nextApp: PreferredNavApp) => {
    updateSession((prev) => ({ ...prev, navApp: nextApp }));
  };

  const handleStopSession = async () => {
    await closeDeliveryPictureInPicture();
    saveActiveDeliverySession(null);
    setSession(null);
    notify("Modo entregas em andamento encerrado.");
  };

  // Collapsed Floating Pill (Always reachable on bottom-right across ALL tabs!)
  if (!expanded) {
    return (
      <div className="fixed bottom-20 md:bottom-5 right-3 z-50 flex items-center gap-1.5 bg-slate-900 text-white pl-3 pr-2 py-2 rounded-full shadow-2xl border border-emerald-500/40 max-w-[95vw]">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex items-center gap-2 min-w-0 text-left"
        >
          <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0 animate-pulse">
            {currentStop.idx + 1}/{session.stops.length}
          </span>
          <div className="min-w-0">
            <div className="text-xs font-extrabold truncate max-w-[130px] sm:max-w-[190px]">
              {currentOrder.customerName}
            </div>
            <div
              className={`text-[10px] font-bold ${
                pipData.isPaid ? "text-emerald-300" : "text-amber-300"
              }`}
            >
              {pipData.isPaid
                ? "Pago ✓"
                : `Cobrar ${formatCurrency(pipData.totalAmountBRL)}`}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={handleOpenGps}
          title={`Abrir rota no ${navLabel}`}
          className="px-2.5 py-1.5 rounded-full bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-extrabold flex items-center gap-1 shrink-0"
        >
          <Navigation size={12} />
          <span>{session.navApp === "waze" ? "Waze" : "Maps"}</span>
        </button>

        <button
          type="button"
          onClick={() => handleDeliveredAndNext(true)}
          title={`Marcar entregue e abrir próxima parada no ${navLabel}`}
          className="px-2.5 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold flex items-center gap-1 shrink-0"
        >
          <CheckCircle2 size={12} />
          <span>Próxima</span>
        </button>

        <button
          type="button"
          onClick={() => setExpanded(true)}
          title="Expandir controle flutuante"
          className="p-1.5 rounded-full hover:bg-slate-800 text-slate-300"
        >
          <ChevronUp size={15} />
        </button>
      </div>
    );
  }

  // Expanded Floating Delivery Card
  return (
    <div className="fixed bottom-20 md:bottom-5 right-3 z-50 w-[340px] max-w-[94vw] bg-slate-900 text-white rounded-3xl shadow-2xl border border-slate-700 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-[11px] font-extrabold">
            🚗 Parada {currentStop.idx + 1} de {session.stops.length}
          </span>
          {pipData.etaHHMM && (
            <span className="text-[11px] font-mono text-sky-300 font-bold">
              ETA {pipData.etaHHMM}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handlePrevStop}
            disabled={currentStop.idx === 0}
            className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35"
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            onClick={handleNextStopOnly}
            disabled={currentStop.idx >= session.stops.length - 1}
            className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35"
          >
            <ChevronRight size={15} />
          </button>
          <button
            type="button"
            onClick={() => setExpanded(false)}
            title="Minimizar p/ botão flutuante"
            className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
          >
            <ChevronDown size={15} />
          </button>
          <button
            type="button"
            onClick={handleStopSession}
            title="Encerrar entregas"
            className="p-1 rounded-lg bg-rose-950/80 hover:bg-rose-900 text-rose-300"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div>
        <h4 className="font-display text-base font-extrabold text-white truncate">
          {currentOrder.customerName}
        </h4>
        <p className="text-xs text-slate-300 leading-snug mt-0.5">
          {pipData.addressLine || "Endereço na rota"}
        </p>
        {pipData.fragileBadge && (
          <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/20 text-amber-200 text-[10px] font-extrabold">
            {pipData.fragileBadge.includes("❄️") ? (
              <Snowflake size={11} />
            ) : (
              <AlertTriangle size={11} />
            )}
            <span>{pipData.fragileBadge}</span>
          </div>
        )}
      </div>

      {/* GPS App Selector */}
      <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-800 rounded-xl text-[11px] font-extrabold">
        <button
          type="button"
          onClick={() => handleSwitchNavApp("waze")}
          className={`py-1.5 rounded-lg transition ${
            session.navApp === "waze"
              ? "bg-sky-500 text-white"
              : "text-slate-400 hover:text-white"
          }`}
        >
          🟣 Usar Waze
        </button>
        <button
          type="button"
          onClick={() => handleSwitchNavApp("google_maps")}
          className={`py-1.5 rounded-lg transition ${
            session.navApp === "google_maps"
              ? "bg-blue-600 text-white"
              : "text-slate-400 hover:text-white"
          }`}
        >
          🗺️ Google Maps
        </button>
      </div>

      {/* Payment Status */}
      <div
        className={`rounded-xl px-3 py-2 flex items-center justify-between gap-2 ${
          pipData.isPaid
            ? "bg-emerald-950/90 border border-emerald-700/60"
            : "bg-amber-950/90 border border-amber-600/60"
        }`}
      >
        <span
          className={`text-xs font-extrabold ${
            pipData.isPaid ? "text-emerald-300" : "text-amber-300"
          }`}
        >
          {pipData.isPaid
            ? `✓ Pago (${formatCurrency(pipData.totalAmountBRL)})`
            : `Cobrar: ${formatCurrency(pipData.totalAmountBRL)}`}
        </span>
        {!pipData.isPaid && (
          <button
            type="button"
            onClick={handleMarkPaid}
            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-extrabold flex items-center gap-1"
          >
            <DollarSign size={11} /> Pago
          </button>
        )}
      </div>

      {/* Action Buttons */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={handleOpenGps}
          className="py-2 px-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5"
        >
          <ExternalLink size={13} />
          <span>Ir no {navLabel}</span>
        </button>
        <button
          type="button"
          onClick={handleNotifyOnWay}
          className="py-2 px-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-extrabold flex items-center justify-center gap-1.5"
        >
          <Send size={13} />
          <span>Estou Indo</span>
        </button>
      </div>

      <button
        type="button"
        onClick={() => handleDeliveredAndNext(true)}
        className="w-full py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-md"
      >
        <CheckCircle2 size={15} />
        <span>
          {currentStop.idx < session.stops.length - 1
            ? `Entregue → Abrir #${currentStop.idx + 2} no ${navLabel}`
            : "Finalizar Última Entrega 🎉"}
        </span>
      </button>

      <button
        type="button"
        onClick={handlePopOutPip}
        className="w-full py-1.5 px-2.5 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-300 text-[11px] font-bold flex items-center justify-center gap-1.5"
      >
        <PictureInPicture2 size={13} />
        <span>Flutuar Mini-Janela sobre o {navLabel} (PiP)</span>
      </button>
    </div>
  );
}
