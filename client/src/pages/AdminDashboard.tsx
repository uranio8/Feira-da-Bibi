import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  TrendingUp,
  ShoppingBag,
  ShoppingCart,
  Scale,
  FileSpreadsheet,
  SlidersHorizontal,
  BarChart3,
  Sparkles,
  Route,
  Wifi,
  WifiOff,
  LogOut,
  ExternalLink,
  ShieldAlert,
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  formatCurrency,
  formatDateBR,
  getAuthToken,
  setAuthToken,
} from "@/lib/api";
import { computeFairAnalytics } from "@shared/analytics";
import { Order } from "@shared/schema";
import { BrandEmblem } from "@/components/BrandLogo";
import { LoginScreen } from "@/components/LoginScreen";
import { OverviewTab } from "@/components/OverviewTab";
import { OrdersTab } from "@/components/OrdersTab";
import { PurchasesStockTab } from "@/components/PurchasesStockTab";
import { SeparationBillingTab } from "@/components/SeparationBillingTab";
import { SpreadsheetExportTab } from "@/components/SpreadsheetExportTab";
import { CatalogSettingsTab } from "@/components/CatalogSettingsTab";
import { FinancialControlTab } from "@/components/FinancialControlTab";
import { BibiAiChatTab } from "@/components/BibiAiChatTab";
import { DeliveryRoutesTab } from "@/components/DeliveryRoutesTab";
import { FloatingDeliveryWidget } from "@/components/FloatingDeliveryWidget";

export function AdminDashboard() {
  const [authenticated, setAuthenticated] = useState<boolean>(!!getAuthToken());
  const [state, setState] = useState<AdminStateResponse | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string>("");
  const [activeTab, setActiveTab] = useState<string>("overview");
  const [moreSubTab, setMoreSubTab] = useState<"catalog" | "settings">("catalog");
  const [toast, setToast] = useState<{
    msg: string;
    type: "success" | "error";
  } | null>(null);

  const notify = useCallback(
    (msg: string, type: "success" | "error" = "success") => {
      setToast({ msg, type });
      setTimeout(() => {
        setToast((curr) => (curr?.msg === msg ? null : curr));
      }, 2800);
    },
    []
  );

  const mutationEpochRef = useRef(0);
  const inFlightMutationsRef = useRef(0);
  const orderQueuesRef = useRef<Record<string, Promise<void>>>({});
  const stateVersionRef = useRef<string>("");

  const fetchState = useCallback(async (isBackground = false) => {
    if (!getAuthToken()) {
      setAuthenticated(false);
      return;
    }
    if (isBackground && inFlightMutationsRef.current > 0) {
      return;
    }
    const epochAtStart = mutationEpochRef.current;
    try {
      const url =
        isBackground && stateVersionRef.current
          ? `/api/admin/state?since=${encodeURIComponent(stateVersionRef.current)}`
          : "/api/admin/state";
      const data = await apiRequest<AdminStateResponse>(url);
      if (
        isBackground &&
        (mutationEpochRef.current !== epochAtStart ||
          inFlightMutationsRef.current > 0)
      ) {
        return;
      }
      setOnline(true);
      setLoadError("");
      setAuthenticated(true);
      if (data.unchanged) {
        // Zero changes on server -> skip setState to avoid unnecessary React re-renders!
        return;
      }
      if (data.stateVersion) {
        stateVersionRef.current = data.stateVersion;
      }
      setState(data);
    } catch (err: any) {
      if (!getAuthToken()) {
        setAuthenticated(false);
      } else {
        setOnline(false);
        setLoadError(
          err?.message || "Não foi possível conectar ao servidor da Feira da Bibi."
        );
      }
    }
  }, []);

  const applyOptimisticStateMutation = useCallback(
    async <T = any>(
      optimisticUpdater: (prev: AdminStateResponse) => AdminStateResponse,
      serverCall: () => Promise<T>,
      reconcileUpdater?: (prev: AdminStateResponse, result: T) => AdminStateResponse
    ): Promise<T | undefined> => {
      mutationEpochRef.current += 1;
      const myEpoch = mutationEpochRef.current;
      inFlightMutationsRef.current += 1;
      stateVersionRef.current = "";

      // 1. Instant 0ms UI update
      setState((prev) => (prev ? optimisticUpdater(prev) : prev));

      try {
        const res = await serverCall();
        setOnline(true);
        if (reconcileUpdater && mutationEpochRef.current === myEpoch) {
          setState((prev) => (prev ? reconcileUpdater(prev, res) : prev));
        }
        return res;
      } catch (err: any) {
        notify(
          err?.message || "Erro ao salvar alteração. Recarregando...",
          "error"
        );
        await fetchState(false);
        return undefined;
      } finally {
        inFlightMutationsRef.current = Math.max(
          0,
          inFlightMutationsRef.current - 1
        );
      }
    },
    [fetchState, notify]
  );

  const handleSwitchFairInstant = useCallback(
    (nextFairId: string) => {
      if (!nextFairId || state?.activeFairId === nextFairId) return;
      applyOptimisticStateMutation(
        (prev) => ({ ...prev, activeFairId: nextFairId }),
        () =>
          apiRequest(`/api/admin/fairs/${nextFairId}`, {
            method: "PATCH",
            body: JSON.stringify({ activate: true }),
          })
      );
    },
    [state?.activeFairId, applyOptimisticStateMutation]
  );

  const applyOptimisticOrderMutation = useCallback(
    (
      orderId: string,
      optimisticMutator: (order: Order) => Order,
      patchPayload: Record<string, any>
    ) => {
      mutationEpochRef.current += 1;
      const myEpoch = mutationEpochRef.current;
      inFlightMutationsRef.current += 1;

      // 1. Instant 0ms UI update
      setState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId ? optimisticMutator(o) : o
          ),
        };
      });

      // 2. Serialized background persistence per order (no race conditions!)
      const prevQueue = orderQueuesRef.current[orderId] || Promise.resolve();
      const nextQueue = prevQueue
        .catch(() => {})
        .then(async () => {
          try {
            const updatedOrder = await apiRequest<Order>(
              `/api/admin/orders/${orderId}`,
              {
                method: "PATCH",
                body: JSON.stringify(patchPayload),
              }
            );
            setOnline(true);
            // Reconcile server order only if no newer click happened after this one
            if (mutationEpochRef.current === myEpoch && updatedOrder?.id) {
              setState((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  orders: prev.orders.map((o) =>
                    o.id === orderId ? updatedOrder : o
                  ),
                };
              });
            }
          } catch (err: any) {
            notify(
              err?.message || "Erro ao salvar alteração. Recarregando...",
              "error"
            );
            await fetchState(false);
          } finally {
            inFlightMutationsRef.current = Math.max(
              0,
              inFlightMutationsRef.current - 1
            );
          }
        });

      orderQueuesRef.current[orderId] = nextQueue;
      return nextQueue;
    },
    [fetchState, notify]
  );

  useEffect(() => {
    const onUnauth = () => {
      setAuthenticated(false);
      setState(null);
    };
    window.addEventListener("feira:unauthorized", onUnauth);
    return () => window.removeEventListener("feira:unauthorized", onUnauth);
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    fetchState(false);
    const timer = setInterval(() => fetchState(true), 4000);
    return () => clearInterval(timer);
  }, [authenticated, fetchState]);

  const analytics = useMemo(() => {
    if (!state) return null;
    const activeFair =
      state.fairs.find((f) => f.id === state.activeFairId) || state.fairs[0];
    const computed = computeFairAnalytics(
      state,
      activeFair,
      state.batches,
      state.orders,
      state.wastes,
      state.expenses
    );
    return { activeFair, ...computed };
  }, [state]);

  const handleNavigate = (tab: string) => {
    if (tab === "settings") {
      setActiveTab("more");
      setMoreSubTab("settings");
      return;
    }
    if (tab === "catalog") {
      setActiveTab("more");
      setMoreSubTab("catalog");
      return;
    }
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (!authenticated) {
    return (
      <LoginScreen
        onSuccess={() => {
          setAuthenticated(true);
          fetchState();
        }}
      />
    );
  }

  if (!state || !analytics) {
    return (
      <div className="min-h-screen bg-brand-cream flex items-center justify-center p-6">
        <div className="text-center space-y-3 max-w-sm">
          {online === false ? (
            <div className="bg-white rounded-3xl border border-red-200 p-6 shadow-md space-y-3">
              <p className="text-sm font-extrabold text-red-700">
                Erro ao carregar o painel
              </p>
              <p className="text-xs text-slate-600">
                {loadError || "Verifique sua conexão e tente novamente."}
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setOnline(null);
                    fetchState(false);
                  }}
                  className="px-4 py-2 rounded-xl bg-brand-leaf text-white text-xs font-bold"
                >
                  Tentar novamente
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthToken(null);
                    setAuthenticated(false);
                  }}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold"
                >
                  Voltar ao Login
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="mx-auto w-12 h-12 rounded-full border-4 border-brand-leaf border-t-transparent animate-spin" />
              <p className="text-sm font-bold text-slate-600">
                Carregando painel da Feira da Bibi...
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  const { activeFair, financial, fruitSummaries, avgCostByFruitId } = analytics;

  const desktopNavItems = [
    {
      id: "overview",
      label: "Caixa & Lucro",
      shortLabel: "Lucro",
      icon: TrendingUp,
      badge: 0,
    },
    {
      id: "orders",
      label: "Pedidos",
      shortLabel: "Pedidos",
      icon: ShoppingBag,
      badge: financial.pendingOnlineOrdersCount,
    },
    {
      id: "purchases",
      label: "Compras",
      shortLabel: "Compras",
      icon: ShoppingCart,
      badge: 0,
    },
    {
      id: "separation",
      label: "Separar & Pix",
      shortLabel: "Separar",
      icon: Scale,
      badge: financial.unpaidOrdersCount,
    },
    {
      id: "spread",
      label: "Planilha / Spread",
      shortLabel: "Spread",
      icon: FileSpreadsheet,
      badge: 0,
    },
    {
      id: "routes",
      label: "Rotas & Frete",
      shortLabel: "Rotas",
      icon: Route,
      badge: 0,
    },
    {
      id: "ai",
      label: "Bibi IA",
      shortLabel: "Bibi IA",
      icon: Sparkles,
      badge: 0,
    },
    {
      id: "analytics",
      label: "Desempenho",
      shortLabel: "Desempenho",
      icon: BarChart3,
      badge: 0,
    },
    {
      id: "more",
      label: "Catálogo & Ajustes",
      shortLabel: "Ajustes",
      icon: SlidersHorizontal,
      badge: 0,
    },
  ];

  // 5 spacious items on mobile bottom bar (Catálogo & Ajustes sits cleanly in the mobile top bar)
  const mobileBottomItems = desktopNavItems.slice(0, 5);

  return (
    <div className="min-h-screen bg-brand-cream pb-24 md:pb-12">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-3 inset-x-3 sm:left-auto sm:right-4 sm:max-w-sm z-50">
          <div
            className={`px-4 py-3 rounded-2xl shadow-xl border text-xs sm:text-sm font-bold text-center sm:text-left ${
              toast.type === "error"
                ? "bg-red-600 text-white border-red-700"
                : "bg-brand-leaf text-white border-brand-emerald"
            }`}
          >
            {toast.msg}
          </div>
        </div>
      )}

      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-6xl mx-auto px-3 sm:px-4 py-2 sm:py-3 flex items-center justify-between gap-2">
          <div
            onClick={() => handleNavigate("overview")}
            className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 overflow-hidden cursor-pointer"
          >
            <div className="shrink-0">
              <BrandEmblem size="sm" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h1 className="hidden sm:block font-display text-base sm:text-xl font-extrabold text-slate-900 truncate">
                  {state.settings.storeName}
                </h1>
                {state.fairs.length > 1 ? (
                  <select
                    value={activeFair.id}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => handleSwitchFairInstant(e.target.value)}
                    title="Trocar feira instantaneamente"
                    className="hidden sm:inline-block h-6 px-2 rounded-full bg-brand-redSoft text-brand-red text-[10px] font-extrabold uppercase tracking-wider border border-brand-red/20 max-w-[175px] md:max-w-[220px] truncate cursor-pointer focus:outline-none"
                  >
                    {state.fairs.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({formatDateBR(f.date)})
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="hidden sm:inline-block text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-brand-redSoft text-brand-red truncate max-w-[140px]">
                    {activeFair.name}
                  </span>
                )}
              </div>
              <p className="hidden sm:block text-xs text-slate-500 truncate">
                {state.settings.tagline}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <div
              className={`px-1.5 sm:px-2 py-1 rounded-full border text-[11px] font-bold flex items-center gap-1 ${
                online === false
                  ? "bg-red-50 text-red-700 border-red-200"
                  : "bg-emerald-50 text-emerald-800 border-emerald-200"
              }`}
              title={online === false ? "Sem conexão" : "Sincronizado"}
            >
              {online === false ? <WifiOff size={12} /> : <Wifi size={12} />}
              <span className="hidden sm:inline">
                {online === false ? "Offline" : "Sincronizado"}
              </span>
            </div>

            <a
              href="/cardapio"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1 h-8 sm:h-9 px-2.5 sm:px-3 rounded-xl border border-brand-red/25 text-brand-red hover:bg-brand-redSoft text-xs font-bold transition"
              title="Abrir Cardápio Online"
            >
              <ExternalLink size={13} />
              <span>Cardápio</span>
            </a>

            {/* Mobile Rotas & Frete button */}
            <button
              onClick={() => handleNavigate("routes")}
              className={`md:hidden h-8 px-2 rounded-xl border text-xs font-extrabold flex items-center gap-1 transition ${
                activeTab === "routes"
                  ? "bg-brand-leaf text-white border-brand-leaf"
                  : "border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
              title="Rotas de Entrega & Taxa Justa"
            >
              <Route size={14} />
              <span className="hidden xs:inline">Rotas</span>
            </button>

            {/* Mobile Bibi IA button */}
            <button
              onClick={() => handleNavigate("ai")}
              className={`md:hidden h-8 px-2 rounded-xl border text-xs font-extrabold flex items-center gap-1 transition ${
                activeTab === "ai"
                  ? "bg-brand-leaf text-white border-brand-leaf"
                  : "bg-emerald-50 border-emerald-200 text-brand-leaf hover:bg-emerald-100"
              }`}
              title="Bibi IA — Lançar Compras Conversando"
            >
              <Sparkles size={14} />
              <span>IA</span>
            </button>

            {/* Mobile Desempenho button */}
            <button
              onClick={() => handleNavigate("analytics")}
              className={`md:hidden h-8 px-2 rounded-xl border text-xs font-bold flex items-center gap-1 transition ${
                activeTab === "analytics"
                  ? "bg-brand-leaf text-white border-brand-leaf"
                  : "border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
              title="Desempenho & Preços"
            >
              <BarChart3 size={14} />
              <span className="hidden xs:inline">Análise</span>
            </button>

            {/* Mobile Catálogo & Ajustes button */}
            <button
              onClick={() => handleNavigate("more")}
              className={`md:hidden h-8 px-2 rounded-xl border text-xs font-bold flex items-center gap-1 transition ${
                activeTab === "more"
                  ? "bg-brand-leaf text-white border-brand-leaf"
                  : "border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
              title="Catálogo & Ajustes"
            >
              <SlidersHorizontal size={14} />
              <span>Catálogo</span>
            </button>

            <button
              onClick={() => {
                setAuthToken(null);
                setAuthenticated(false);
              }}
              className="h-8 sm:h-9 px-2 sm:px-2.5 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100 text-xs font-bold flex items-center gap-1"
              title="Sair"
            >
              <LogOut size={14} />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>

        {/* Mobile Sub-Row: Seletor de Feira (0ms) + Link do Cardápio */}
        <div className="sm:hidden px-3 pb-2 flex items-center justify-between gap-2">
          {state.fairs.length > 1 ? (
            <select
              value={activeFair.id}
              onChange={(e) => handleSwitchFairInstant(e.target.value)}
              title="Trocar feira instantaneamente"
              className="flex-1 min-w-0 h-7 px-2.5 rounded-full bg-brand-redSoft text-brand-red text-[11px] font-extrabold uppercase tracking-wide border border-brand-red/20 truncate cursor-pointer focus:outline-none"
            >
              {state.fairs.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({formatDateBR(f.date)})
                </option>
              ))}
            </select>
          ) : (
            <span className="flex-1 min-w-0 h-7 px-2.5 rounded-full bg-brand-redSoft text-brand-red text-[11px] font-extrabold uppercase tracking-wide inline-flex items-center truncate">
              {activeFair.name} ({formatDateBR(activeFair.date)})
            </span>
          )}

          <a
            href="/cardapio"
            target="_blank"
            rel="noreferrer"
            className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-brand-red/25 bg-white text-brand-red hover:bg-brand-redSoft text-[11px] font-bold transition"
            title="Abrir Cardápio Online"
          >
            <ExternalLink size={12} />
            <span>Cardápio</span>
          </a>
        </div>

        {/* Desktop Navigation Tabs */}
        <div className="hidden md:block max-w-6xl mx-auto px-4 pb-2.5">
          <nav className="flex items-center gap-1.5 flex-wrap">
            {desktopNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => handleNavigate(item.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 transition ${
                    active
                      ? "bg-brand-leaf text-white shadow-xs"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <Icon size={15} />
                  {item.label}
                  {item.badge > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                        active
                          ? "bg-brand-lime text-brand-leaf"
                          : "bg-brand-red text-white"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Live Mini Scoreboard Strip on Operational Tabs */}
        {activeTab !== "overview" && (
          <div
            onClick={() => handleNavigate("overview")}
            className="bg-slate-900 text-white cursor-pointer hover:bg-slate-800 transition"
          >
            <div className="max-w-6xl mx-auto px-3 sm:px-4 py-1.5 grid grid-cols-3 gap-1 text-center text-[11px] sm:text-xs">
              <div className="truncate">
                <span className="text-rose-300 font-semibold">Gastei: </span>
                <span className="font-mono font-bold">
                  {formatCurrency(financial.totalInvested)}
                </span>
              </div>
              <div className="truncate border-x border-white/15">
                <span className="text-sky-300 font-semibold">Cobrei: </span>
                <span className="font-mono font-bold">
                  {formatCurrency(financial.grossOrdersRevenue)}
                </span>
              </div>
              <div className="truncate">
                <span className="text-lime-300 font-semibold">Lucro: </span>
                <span
                  className={`font-mono font-extrabold ${
                    financial.netProfit >= 0 ? "text-emerald-400" : "text-amber-300"
                  }`}
                >
                  {financial.netProfit > 0 ? "+" : ""}
                  {formatCurrency(financial.netProfit)}
                </span>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-3 sm:px-4 pt-4 sm:pt-5 space-y-4">
        {state.ephemeralStorageWarning && (
          <div className="bg-red-50 border border-red-200 rounded-2xl px-4 py-3 text-xs text-red-900 font-medium">
            ⚠️ <strong>Banco de dados ainda não conectado na nuvem:</strong> adicione um banco <strong>Neon / Supabase PostgreSQL</strong> (variável <code>DATABASE_URL</code>) no painel da Vercel para que os dados fiquem salvos permanentemente!
          </div>
        )}

        {state.usingDefaultPin && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
            <span className="flex items-center gap-2">
              <ShieldAlert size={15} className="text-amber-700 shrink-0" />
              <span>
                Senha inicial padrão (<strong>1234</strong>) ativa. Recomendamos criar a senha do casal!
              </span>
            </span>
            <button
              onClick={() => handleNavigate("settings")}
              className="self-end sm:self-auto font-extrabold text-amber-900 underline shrink-0"
            >
              Trocar senha →
            </button>
          </div>
        )}

        {activeTab === "overview" && (
          <OverviewTab
            state={state}
            activeFair={activeFair}
            financial={financial}
            fruitSummaries={fruitSummaries}
            avgCostByFruitId={avgCostByFruitId}
            onRefresh={() => fetchState(false)}
            onSwitchFair={handleSwitchFairInstant}
            onMutateState={applyOptimisticStateMutation}
            onNavigateTab={handleNavigate}
            notify={notify}
          />
        )}

        {activeTab === "orders" && (
          <OrdersTab
            state={state}
            activeFair={activeFair}
            fruitSummaries={fruitSummaries}
            onRefresh={() => fetchState(false)}
            onMutateState={applyOptimisticStateMutation}
            notify={notify}
          />
        )}

        {activeTab === "purchases" && (
          <PurchasesStockTab
            state={state}
            activeFair={activeFair}
            fruitSummaries={fruitSummaries}
            onRefresh={() => fetchState(false)}
            onMutateState={applyOptimisticStateMutation}
            notify={notify}
          />
        )}

        {activeTab === "separation" && (
          <SeparationBillingTab
            state={state}
            activeFair={activeFair}
            avgCostByFruitId={avgCostByFruitId}
            onRefresh={() => fetchState(false)}
            onOptimisticOrderMutation={applyOptimisticOrderMutation}
            onNavigateTab={handleNavigate}
            notify={notify}
          />
        )}

        {activeTab === "routes" && (
          <DeliveryRoutesTab
            state={state}
            activeFair={activeFair}
            avgCostByFruitId={avgCostByFruitId}
            onRefresh={() => fetchState(false)}
            notify={notify}
          />
        )}

        {activeTab === "spread" && (
          <SpreadsheetExportTab
            state={state}
            activeFair={activeFair}
            fruitSummaries={fruitSummaries}
            onRefresh={fetchState}
            onNavigateTab={handleNavigate}
            notify={notify}
          />
        )}

        {activeTab === "ai" && (
          <BibiAiChatTab
            state={state}
            activeFair={activeFair}
            fruitSummaries={fruitSummaries}
            onRefresh={fetchState}
            notify={notify}
          />
        )}

        {activeTab === "analytics" && (
          <FinancialControlTab
            state={state}
            activeFair={activeFair}
            onRefresh={fetchState}
            notify={notify}
          />
        )}

        {activeTab === "more" && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200/80 p-1.5 grid grid-cols-2 gap-1.5 shadow-xs max-w-md">
              <button
                onClick={() => setMoreSubTab("catalog")}
                className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition ${
                  moreSubTab === "catalog"
                    ? "bg-brand-leaf text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                🍎 Catálogo & Preços
              </button>
              <button
                onClick={() => setMoreSubTab("settings")}
                className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition ${
                  moreSubTab === "settings"
                    ? "bg-brand-leaf text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                ⚙️ Ajustes & Clientes
              </button>
            </div>

            <CatalogSettingsTab
              mode={moreSubTab}
              state={state}
              activeFair={activeFair}
              fruitSummaries={fruitSummaries}
              onRefresh={fetchState}
              notify={notify}
            />
          </div>
        )}
      </main>

      {/* Global Floating Delivery Control Pill / Mini-HUD (persists across tabs & syncs with PiP!) */}
      <FloatingDeliveryWidget
        state={state}
        activeFair={activeFair}
        onOptimisticOrderPatch={applyOptimisticOrderMutation}
        notify={notify}
      />

      {/* Spacious 5-Tab Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/98 backdrop-blur-md border-t border-slate-200 px-1.5 py-1.5 grid grid-cols-5 gap-1 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
        {mobileBottomItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => handleNavigate(item.id)}
              className={`relative flex flex-col items-center justify-center py-1.5 rounded-xl transition ${
                active
                  ? "bg-brand-redSoft text-brand-red font-extrabold"
                  : "text-slate-500 font-semibold"
              }`}
            >
              <Icon size={19} />
              <span className="text-[10.5px] mt-0.5 leading-tight">
                {item.shortLabel}
              </span>
              {item.badge > 0 && (
                <span className="absolute top-0.5 right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-brand-red text-white text-[9px] font-bold flex items-center justify-center">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
