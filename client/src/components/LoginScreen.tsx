import React, { useState } from "react";
import { Lock, ArrowRight, ShoppingBag, Eye, EyeOff } from "lucide-react";
import { apiRequest, setAuthToken } from "@/lib/api";
import { BrandEmblem } from "./BrandLogo";
import { Link } from "wouter";

interface LoginScreenProps {
  onSuccess: () => void;
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const [pin, setPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) return;
    setLoading(true);
    setError("");
    try {
      const res = await apiRequest<{ token: string }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ pin }),
      });
      setAuthToken(res.token);
      onSuccess();
    } catch (err: any) {
      setError(err.message || "Senha incorreta.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-brand-cream flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-xl border border-brand-leaf/10 overflow-hidden">
        <div className="bg-gradient-to-br from-brand-red to-brand-redDark p-6 text-white flex items-center gap-4">
          <BrandEmblem size="lg" />
          <div>
            <span className="inline-block text-[11px] font-bold uppercase tracking-wider bg-brand-lime text-brand-leaf px-2.5 py-0.5 rounded-full mb-1">
              Painel do Casal
            </span>
            <h1 className="font-display text-2xl font-extrabold leading-tight">
              Feira da Bibi
            </h1>
            <p className="text-white/85 text-xs">
              Gestão de encomendas, compras, pronta entrega e Pix
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div>
            <label className="block text-sm font-semibold text-slate-800 mb-1.5">
              Senha de acesso do casal
            </label>
            <div className="relative">
              <Lock
                size={18}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type={showPin ? "text" : "password"}
                inputMode="text"
                autoFocus
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="Digite sua senha (padrão inicial: 1234)"
                className="w-full h-12 pl-10 pr-11 rounded-xl border border-slate-300 bg-slate-50/60 text-base font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-emerald focus:border-brand-emerald transition"
              />
              <button
                type="button"
                onClick={() => setShowPin((s) => !s)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                tabIndex={-1}
              >
                {showPin ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {error && (
              <p className="mt-2 text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading || !pin.trim()}
            className="w-full h-12 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white font-bold text-base shadow-md transition flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {loading ? "Entrando..." : "Entrar no Painel"}
            <ArrowRight size={18} />
          </button>

          <div className="pt-4 border-t border-slate-100 text-center">
            <p className="text-xs text-slate-500 mb-2">
              É cliente e quer fazer seu pedido da terça-feira?
            </p>
            <Link
              href="/cardapio"
              className="inline-flex items-center gap-2 text-sm font-bold text-brand-red hover:underline"
            >
              <ShoppingBag size={16} />
              Abrir Cardápio Online da Feira da Bibi
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
