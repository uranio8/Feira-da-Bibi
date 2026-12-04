import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  LayoutDashboard,
  ShoppingBag,
  Calculator,
  Scale,
  Apple,
  Settings,
  Wifi,
  WifiOff,
  LogOut,
  ExternalLink,
  ShieldAlert,
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  getAuthToken,
  setAuthToken,
} from "@/lib/api";
import { computeFairAnalytics } from "@shared/analytics";
import { BrandEmblem } from "@/components/BrandLogo";
import { LoginScreen } from "@/components/LoginScreen";
import { OverviewTab } from "@/components/OverviewTab";
import { OrdersTab } from "@/components/OrdersTab";
import { PurchasesStockTab } from "@/components/PurchasesStockTab";
import { SeparationBillingTab } from "@/components/SeparationBillingTab";
import { CatalogSettingsTab } from "@/components/CatalogSettingsTab";

export function AdminDashboard() {
  const [authenticated, setAuthenticated] = useState<boolean>(!!getAuthToken());
  const [state, setState] = useState<AdminStateResponse | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<string>("overview");
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(
    null
  );

  const notify = useCallback(
    (msg: string, type: "success" | "error" = "success") => {
      setToast({ msg, type });
      setTimeout(() => {
        setToast((curr) => (curr?.msg === msg ? null : curr));
      }, 3200);
    },
    []
  );

  const fetchState = useCallback(async () => {
    if (!getAuthToken()) {
      setAuthenticated(false);
      return;
    }
    try {
      const data = await apiRequest<AdminStateResponse>("/api/admin/state");
      setState(data);
      setOnline(true);
      setAuthenticated(true);
    } catch (err: any) {
      if (!getAuthToken()) {
        setAuthenticated(false);
      } else {
        setOnline(false);
      }
    }
  }, []);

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
    fetchState();
    const timer = setInterval(fetchState, 4000);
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
        <div className="text-center space-y-3">
          <div className="mx-auto w-12 h-12 rounded-full border-4 border-brand-leaf border-t-transparent animate-spin" />
          <p className="text-sm font-bold text-slate-600">
            Carregando painel da Feira da Bibi...
          </p>
        </div>
      </div>
    );
  }

  const { activeFair, financial, fruitSummaries } = analytics;

  const navItems = [
    { id: "overview", label: "Resumo", icon: LayoutDashboard, badge: 0 },
    {
      id: "orders",
      label: "Pedidos",
      icon: ShoppingBag,
      badge: financial.pendingOnlineOrdersCount,
    },
    { id: "purchases", label: "Compras", icon: Calculator, badge: 0 },
    {
      id: "separation",
      label: "Separação & Pix",
      icon: Scale,
      badge: financial.unpaidOrdersCount,
    },
    { id: "catalog", label: "Catálogo", icon: Apple, badge: 0 },
    { id: "settings", label: "Ajustes", icon: Settings, badge: 0 },
  ];

  return (
    <div className="min-h-screen bg-brand-cream pb-24 md:pb-12">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 max-w-sm animate-bounce">
          <div
            className={`px-4 py-3 rounded-2xl shadow-xl border text-xs sm:text-sm font-bold ${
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
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandEmblem size="md" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-lg sm:text-xl font-extrabold text-slate-900 truncate">
                  {state.settings.storeName}
                </h1>
                <span className="hidden sm:inline-block text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-brand-redSoft text-brand-red">
                  {activeFair.name}
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate">
                {state.settings.tagline}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className={`px-2.5 py-1 rounded-full border text-[11px] font-bold flex items-center gap-1.5 ${
                online === false
                  ? "bg-red-50 text-red-700 border-red-200"
                  : "bg-emerald-50 text-emerald-800 border-emerald-200"
              }`}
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
              className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-brand-red/25 text-brand-red hover:bg-brand-redSoft text-xs font-bold transition"
            >
              <ExternalLink size={13} /> Cardápio
            </a>

            <button
              onClick={() => {
                setAuthToken(null);
                setAuthenticated(false);
              }}
              className="h-9 px-2.5 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100 text-xs font-bold flex items-center gap-1"
              title="Sair"
            >
              <LogOut size={14} />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>

        {/* Desktop Navigation Tabs */}
        <div className="hidden md:block max-w-6xl mx-auto px-4 pb-2.5">
          <nav className="flex items-center gap-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 transition ${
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
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 pt-5 space-y-4">
        {state.ephemeralStorageWarning && (
          <div className="bg-red-50 border border-red-200 rounded-2xl px-4 py-3 text-xs text-red-900 font-medium">
            ⚠️ <strong>Banco de dados ainda não conectado na nuvem:</strong> adicione um banco <strong>Neon / Supabase PostgreSQL</strong> (variável <code>DATABASE_URL</code>) no painel da Vercel para que os dados fiquem salvos permanentemente!
          </div>
        )}

        {state.usingDefaultPin && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-amber-950">
            <span className="flex items-center gap-2">
              <ShieldAlert size={15} className="text-amber-700 shrink-0" />
              Vocês ainda estão usando a senha inicial padrão (<strong>1234</strong>). Recomendamos criar a senha do casal antes de publicar online!
            </span>
            <button
              onClick={() => setActiveTab("settings")}
              className="font-extrabold text-amber-900 underline shrink-0"
            >
              Trocar senha
            </button>
          </div>
        )}

        {activeTab === "overview" && (
          <OverviewTab
            state={state}
            activeFair={activeFair}
            financial={financial}
            fruitSummaries={fruitSummaries}
            onRefresh={fetchState}
            onNavigateTab={setActiveTab}
            notify={notify}
          />
        )}

        {activeTab === "orders" && (
          <OrdersTab
            state={state}
            activeFair={activeFair}
            fruitSummaries={fruitSummaries}
            onRefresh={fetchState}
            notify={notify}
          />
        )}

        {activeTab === "purchases" && (
          <PurchasesStockTab
            state={state}
            activeFair={activeFair}
            fruitSummaries={fruitSummaries}
            onRefresh={fetchState}
            notify={notify}
          />
        )}

        {activeTab === "separation" && (
          <SeparationBillingTab
            state={state}
            activeFair={activeFair}
            onRefresh={fetchState}
            notify={notify}
          />
        )}

        {activeTab === "catalog" && (
          <CatalogSettingsTab
            mode="catalog"
            state={state}
            activeFair={activeFair}
            fruitSummaries={fruitSummaries}
            onRefresh={fetchState}
            notify={notify}
          />
        )}

        {activeTab === "settings" && (
          <CatalogSettingsTab
            mode="settings"
            state={state}
            activeFair={activeFair}
            fruitSummaries={fruitSummaries}
            onRefresh={fetchState}
            notify={notify}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 px-1 py-1.5 grid grid-cols-6 gap-0.5 shadow-lg">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`relative flex flex-col items-center justify-center py-1.5 rounded-xl transition ${
                active ? "text-brand-red font-extrabold" : "text-slate-500 font-medium"
              }`}
            >
              <Icon size={18} />
              <span className="text-[10px] mt-0.5 truncate max-w-full px-0.5">
                {item.id === "separation" ? "Separar" : item.label}
              </span>
              {item.badge > 0 && (
                <span className="absolute top-0.5 right-2 w-4 h-4 rounded-full bg-brand-red text-white text-[9px] font-bold flex items-center justify-center">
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
