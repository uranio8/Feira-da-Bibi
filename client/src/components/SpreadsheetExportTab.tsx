import React, { useMemo, useState } from "react";
import {
  Copy,
  Check,
  Download,
  FileSpreadsheet,
  HeartHandshake,
  TrendingUp,
  ShoppingBasket,
  Calculator,
  Calendar,
} from "lucide-react";
import {
  AdminStateResponse,
  apiRequest,
  formatCurrency,
  formatDateBR,
} from "@/lib/api";
import { FairCycle, getEffectiveItemQty, roundCurrency } from "@shared/schema";
import { FruitFairSummary } from "@shared/analytics";

interface SpreadsheetExportTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  fruitSummaries: FruitFairSummary[];
  onRefresh: () => Promise<void>;
  onNavigateTab: (tab: string) => void;
  notify: (msg: string, type?: "success" | "error") => void;
}

function formatPlainNumber(val: number, maxDecimals = 2): string {
  if (Number.isInteger(val)) return String(val);
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: maxDecimals === 2 ? 2 : 0,
    maximumFractionDigits: maxDecimals,
  }).format(val);
}

export function SpreadsheetExportTab({
  state,
  activeFair,
  fruitSummaries,
  onRefresh,
  onNavigateTab,
  notify,
}: SpreadsheetExportTabProps) {
  const [salesBasis, setSalesBasis] = useState<"all_orders" | "paid_only">(
    "all_orders"
  );
  const [includeDeliveryInSold, setIncludeDeliveryInSold] = useState(false);
  const [primiciasPct, setPrimiciasPct] = useState<number>(() => {
    const saved = localStorage.getItem("feira_bibi_primicias_pct");
    return saved ? Number(saved) || 10 : 10;
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handlePrimiciasChange = (val: number) => {
    const clean = Math.max(0, Math.min(100, val));
    setPrimiciasPct(clean);
    localStorage.setItem("feira_bibi_primicias_pct", String(clean));
  };

  const copyValue = (key: string, text: string, label: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      notify(`${label} copiado: ${text}`);
      setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 2000);
    });
  };

  // Compute exact rows matching the user's "Nova Compra / Remessa de Frutas (Spread)" modal
  const spreadData = useMemo(() => {
    const activeOrders = state.orders.filter(
      (o) =>
        o.fairId === activeFair.id &&
        o.status !== "cancelled" &&
        (salesBasis === "all_orders" || o.paymentStatus === "paid")
    );

    const soldByFruit = new Map<string, { revenue: number; qty: number }>();
    let deliveryTotal = 0;
    let discountTotal = 0;

    for (const order of activeOrders) {
      if (order.fulfillmentType === "delivery") {
        deliveryTotal += order.deliveryFee || 0;
      }
      discountTotal += order.discount || 0;

      for (const item of order.items) {
        const qty = getEffectiveItemQty(item);
        const rev = item.unitPrice !== null ? qty * item.unitPrice : 0;
        const prev = soldByFruit.get(item.fruitId) || { revenue: 0, qty: 0 };
        prev.revenue += rev;
        prev.qty += qty;
        soldByFruit.set(item.fruitId, prev);
      }
    }

    const rows = fruitSummaries
      .filter((s) => s.batchCount > 0 || (soldByFruit.get(s.fruit.id)?.qty || 0) > 0)
      .map((s) => {
        const soldInfo = soldByFruit.get(s.fruit.id) || { revenue: 0, qty: 0 };
        const tipo: "kg" | "unid." = s.fruit.saleUnit === "kg" ? "kg" : "unid.";
        const qtd =
          s.boughtQtyInSaleUnit > 0 ? s.boughtQtyInSaleUnit : soldInfo.qty;
        const gasto = roundCurrency(s.totalBatchSpend);
        const jaVendido = roundCurrency(soldInfo.revenue);
        const lucroItem = roundCurrency(jaVendido - gasto);

        return {
          fruitId: s.fruit.id,
          emoji: s.fruit.emoji,
          name: s.fruit.name,
          qtd,
          tipo,
          gasto,
          jaVendido,
          lucroItem,
          hasBatches: s.batchCount > 0,
        };
      });

    const fairExpenses = state.expenses.filter((e) => e.fairId === activeFair.id);
    const extrasCost = roundCurrency(
      fairExpenses.reduce((acc, e) => acc + e.amount, 0)
    );
    const fruitsCost = roundCurrency(rows.reduce((acc, r) => acc + r.gasto, 0));
    const totalComprado = roundCurrency(fruitsCost + extrasCost);

    const fruitsSoldTotal = roundCurrency(
      rows.reduce((acc, r) => acc + r.jaVendido, 0)
    );
    const totalBrutoVendido = roundCurrency(
      Math.max(
        0,
        fruitsSoldTotal +
          (includeDeliveryInSold ? deliveryTotal : 0) -
          discountTotal
      )
    );

    const lucroSpread = roundCurrency(totalBrutoVendido - totalComprado);
    const roiPercent =
      totalComprado > 0
        ? Math.round((lucroSpread / totalComprado) * 1000) / 10
        : 0;
    const marginPercent =
      totalBrutoVendido > 0
        ? Math.round((lucroSpread / totalBrutoVendido) * 1000) / 10
        : 0;
    const primiciasVal =
      lucroSpread > 0
        ? roundCurrency(lucroSpread * (primiciasPct / 100))
        : 0;

    return {
      lotTitle: `Lote Ceasa — ${formatDateBR(activeFair.date)}`,
      dateBR: formatDateBR(activeFair.date),
      rows,
      fruitsCost,
      extrasCost,
      totalComprado,
      fruitsSoldTotal,
      deliveryTotal: roundCurrency(deliveryTotal),
      totalBrutoVendido,
      lucroSpread,
      roiPercent,
      marginPercent,
      primiciasVal,
    };
  }, [
    state.orders,
    state.expenses,
    activeFair,
    fruitSummaries,
    salesBasis,
    includeDeliveryInSold,
    primiciasPct,
  ]);

  const handleCopyAllForSheets = () => {
    const lines: string[] = [
      ["Fruta", "Qtd", "Tipo", "Gasto (R$)", "Já Vendido (R$)", "Lucro Spread (R$)"].join(
        "\t"
      ),
      ...spreadData.rows.map((r) =>
        [
          r.name,
          formatPlainNumber(r.qtd, 3),
          r.tipo,
          formatPlainNumber(r.gasto, 2),
          formatPlainNumber(r.jaVendido, 2),
          formatPlainNumber(r.lucroItem, 2),
        ].join("\t")
      ),
      [
        "Embalagens / Saquinhos / Ida à Ceasa",
        "1",
        "extra",
        formatPlainNumber(spreadData.extrasCost, 2),
        "0,00",
        formatPlainNumber(-spreadData.extrasCost, 2),
      ].join("\t"),
      [
        "TOTAL REMESSA",
        "",
        "",
        formatPlainNumber(spreadData.totalComprado, 2),
        formatPlainNumber(spreadData.totalBrutoVendido, 2),
        formatPlainNumber(spreadData.lucroSpread, 2),
      ].join("\t"),
    ];

    navigator.clipboard.writeText(lines.join("\n")).then(() => {
      setCopiedKey("all_table");
      notify("Tabela inteira copiada! Pode colar direto no Excel / Planilha.");
      setTimeout(() => setCopiedKey(null), 2500);
    });
  };

  const handleDownloadSpreadCsv = () => {
    const csvRows: string[][] = [
      ["Identificação do Lote", spreadData.lotTitle],
      ["Data da Ida à Ceasa", spreadData.dateBR],
      [],
      ["Fruta", "Qtd", "Tipo", "Gasto (R$)", "Já Vendido (R$)", "Lucro Spread (R$)"],
      ...spreadData.rows.map((r) => [
        r.name,
        formatPlainNumber(r.qtd, 3),
        r.tipo,
        formatPlainNumber(r.gasto, 2),
        formatPlainNumber(r.jaVendido, 2),
        formatPlainNumber(r.lucroItem, 2),
      ]),
      [],
      [
        "Embalagens / Saquinhos / Ida à Ceasa (R$)",
        "",
        "",
        formatPlainNumber(spreadData.extrasCost, 2),
        "",
        "",
      ],
      [
        "Total Comprado / Custo Total (R$)",
        "",
        "",
        formatPlainNumber(spreadData.totalComprado, 2),
        "",
        "",
      ],
      [
        "Total Bruto Vendido (R$)",
        "",
        "",
        "",
        formatPlainNumber(spreadData.totalBrutoVendido, 2),
        "",
      ],
      [
        "Lucro Livre no Spread (R$)",
        "",
        "",
        "",
        "",
        formatPlainNumber(spreadData.lucroSpread, 2),
      ],
      [
        `Primícias sobre o Spread (${primiciasPct}%)`,
        "",
        "",
        "",
        "",
        formatPlainNumber(spreadData.primiciasVal, 2),
      ],
    ];

    const content =
      "\uFEFF" +
      csvRows
        .map((row) =>
          row.map((c) => `"${String(c || "").replace(/"/g, '""')}"`).join(";")
        )
        .join("\n");
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `remessa-ceasa-${activeFair.date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header & Fair Selector */}
      <div className="bg-white rounded-3xl border border-slate-200/90 p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FileSpreadsheet size={20} className="text-brand-emerald shrink-0" />
            <h2 className="font-display font-extrabold text-base sm:text-lg text-slate-900">
              Extrair p/ Planilha de Gastos (Remessa Ceasa & Spread)
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            Os campos abaixo estão exatamente na mesma ordem do seu controle financeiro — toque em qualquer valor para copiar!
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 flex-1 sm:flex-initial">
            <Calendar size={16} className="text-brand-red shrink-0" />
            <select
              value={activeFair.id}
              onChange={async (e) => {
                await apiRequest(`/api/admin/fairs/${e.target.value}`, {
                  method: "PATCH",
                  body: JSON.stringify({ activate: true }),
                });
                await onRefresh();
              }}
              className="w-full sm:w-auto h-10 px-3 rounded-xl border border-slate-300 bg-slate-50 text-xs sm:text-sm font-bold text-slate-900"
            >
              {state.fairs.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({formatDateBR(f.date)})
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={handleCopyAllForSheets}
            className="h-10 px-3.5 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-bold flex items-center gap-1.5 transition"
          >
            {copiedKey === "all_table" ? <Check size={14} /> : <Copy size={14} />}
            <span>{copiedKey === "all_table" ? "Copiado!" : "Copiar Tabela"}</span>
          </button>

          <button
            onClick={handleDownloadSpreadCsv}
            className="h-10 px-3.5 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition"
          >
            <Download size={14} />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* 4 KPI Cards Mirroring the User's Finance Dashboard */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Card 1: Custo das Frutas & Embalagens */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <ShoppingBasket size={20} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              Custo das Frutas & Embalagens
            </p>
            <p className="font-mono text-xl font-extrabold text-amber-700 mt-0.5">
              {formatCurrency(spreadData.totalComprado)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Frutas: {formatCurrency(spreadData.fruitsCost)}
            </p>
          </div>
        </div>

        {/* Card 2: Total Bruto Vendido */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
            <Calculator size={20} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              Total Bruto Vendido
            </p>
            <p className="font-mono text-xl font-extrabold text-slate-900 mt-0.5">
              {formatCurrency(spreadData.totalBrutoVendido)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {spreadData.rows.length} fruta(s) nesta remessa
            </p>
          </div>
        </div>

        {/* Card 3: Lucro Livre no Spread */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-100 text-brand-emerald flex items-center justify-center shrink-0">
            <TrendingUp size={20} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              Lucro Livre no Spread
            </p>
            <p
              className={`font-mono text-xl font-extrabold mt-0.5 ${
                spreadData.lucroSpread >= 0 ? "text-brand-emerald" : "text-red-600"
              }`}
            >
              {formatCurrency(spreadData.lucroSpread)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              ROI: {spreadData.roiPercent >= 0 ? "+" : ""}
              {spreadData.roiPercent}% · Margem: {spreadData.marginPercent}%
            </p>
          </div>
        </div>

        {/* Card 4: Primícias sobre o Spread */}
        <div className="bg-white rounded-2xl border border-rose-200/70 p-4 shadow-2xs flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
            <HeartHandshake size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                Primícias s/ Spread
              </p>
              <div className="flex items-center gap-0.5 text-[11px]">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={primiciasPct}
                  onChange={(e) => handlePrimiciasChange(Number(e.target.value))}
                  className="w-11 h-5 px-1 rounded border border-slate-200 text-center font-mono font-bold text-[11px]"
                />
                <span className="text-slate-500 font-bold">%</span>
              </div>
            </div>
            <p className="font-mono text-xl font-extrabold text-slate-900 mt-0.5">
              {formatCurrency(spreadData.primiciasVal)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Calculado sobre o lucro das frutas
            </p>
          </div>
        </div>
      </div>

      {/* Exact Mirror Card of "Nova Compra / Remessa de Frutas (Spread)" */}
      <div className="bg-white rounded-3xl border-2 border-emerald-200/90 p-4 sm:p-6 shadow-sm space-y-5">
        {/* Options Bar: All Orders vs Paid Only */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setSalesBasis("all_orders")}
              className={`py-2 px-3 rounded-lg text-xs font-extrabold transition ${
                salesBasis === "all_orders"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              Já Vendido = Todos Pedidos
            </button>
            <button
              type="button"
              onClick={() => setSalesBasis("paid_only")}
              className={`py-2 px-3 rounded-lg text-xs font-extrabold transition ${
                salesBasis === "paid_only"
                  ? "bg-white text-emerald-800 shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              Já Vendido = Só Pagos
            </button>
          </div>

          {spreadData.deliveryTotal > 0 && (
            <label className="flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={includeDeliveryInSold}
                onChange={(e) => setIncludeDeliveryInSold(e.target.checked)}
                className="rounded"
              />
              <span>
                Somar taxas de entrega ({formatCurrency(spreadData.deliveryTotal)}) no total vendido
              </span>
            </label>
          )}
        </div>

        {/* Row 1: Identificação do Lote + Data da Ida à Ceasa */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              Identificação do Lote / Compra
            </label>
            <div className="flex items-center justify-between h-11 px-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-sm font-semibold text-slate-900 truncate">
                🛒 {spreadData.lotTitle}
              </span>
              <button
                type="button"
                onClick={() =>
                  copyValue("lot_title", spreadData.lotTitle, "Identificação")
                }
                className="p-1.5 rounded-lg text-brand-leaf hover:bg-emerald-100 shrink-0"
                title="Copiar identificação"
              >
                {copiedKey === "lot_title" ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              Data da Ida à Ceasa
            </label>
            <div className="flex items-center justify-between h-11 px-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <span className="font-mono text-sm font-bold text-slate-900">
                {spreadData.dateBR}
              </span>
              <button
                type="button"
                onClick={() => copyValue("lot_date", spreadData.dateBR, "Data")}
                className="p-1.5 rounded-lg text-brand-leaf hover:bg-emerald-100 shrink-0"
                title="Copiar data"
              >
                {copiedKey === "lot_date" ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>
          </div>
        </div>

        {/* Fruit Rows Mirroring: Fruta | Qtd | Tipo | Gasto (R$) | Já Vendido */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              Frutas deste Lote ({spreadData.rows.length}) — Toque em qualquer campo para copiar
            </p>
          </div>

          {spreadData.rows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center space-y-3">
              <p className="text-sm text-slate-600 font-medium">
                Nenhuma fruta comprada ou vendida nesta feira ainda.
              </p>
              <button
                type="button"
                onClick={() => onNavigateTab("purchases")}
                className="px-4 h-10 rounded-xl bg-brand-leaf text-white text-xs font-bold"
              >
                + Ir para Compras (Ceasa)
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {/* Desktop Column Headers */}
              <div className="hidden sm:grid sm:grid-cols-12 gap-2 px-3 text-[11px] font-bold text-slate-500">
                <div className="col-span-4">Fruta</div>
                <div className="col-span-2">Qtd</div>
                <div className="col-span-2">Tipo</div>
                <div className="col-span-2">Gasto (R$)</div>
                <div className="col-span-2">Já Vendido (R$)</div>
              </div>

              {spreadData.rows.map((row) => {
                const qtdStr = formatPlainNumber(row.qtd, 3);
                const gastoStr = formatPlainNumber(row.gasto, 2);
                const vendidoStr = formatPlainNumber(row.jaVendido, 2);

                return (
                  <div
                    key={row.fruitId}
                    className="p-3 rounded-2xl border border-slate-200 bg-slate-50/70 grid grid-cols-2 sm:grid-cols-12 gap-2 items-center"
                  >
                    {/* Fruta */}
                    <div className="col-span-2 sm:col-span-4 flex items-center justify-between bg-white px-3 h-10 rounded-xl border border-slate-200/80">
                      <span className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                        {row.emoji} {row.name}
                      </span>
                      {!row.hasBatches && (
                        <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">
                          Falta compra
                        </span>
                      )}
                    </div>

                    {/* Qtd */}
                    <button
                      type="button"
                      onClick={() =>
                        copyValue(`qtd_${row.fruitId}`, qtdStr, `Qtd ${row.name}`)
                      }
                      className="col-span-1 sm:col-span-2 h-10 px-2.5 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200/80 flex items-center justify-between transition"
                      title="Toque para copiar quantidade"
                    >
                      <div className="text-left">
                        <span className="sm:hidden block text-[9px] text-slate-400 font-bold uppercase">
                          Qtd ({row.tipo})
                        </span>
                        <span className="font-mono text-xs sm:text-sm font-bold text-slate-900">
                          {qtdStr}
                        </span>
                      </div>
                      {copiedKey === `qtd_${row.fruitId}` ? (
                        <Check size={13} className="text-brand-emerald shrink-0" />
                      ) : (
                        <Copy size={13} className="text-slate-400 shrink-0" />
                      )}
                    </button>

                    {/* Tipo (Desktop column) */}
                    <div className="hidden sm:flex sm:col-span-2 h-10 px-3 rounded-xl bg-white border border-slate-200/80 items-center text-xs font-semibold text-slate-700">
                      {row.tipo}
                    </div>

                    {/* Gasto (R$) */}
                    <button
                      type="button"
                      onClick={() =>
                        copyValue(
                          `gasto_${row.fruitId}`,
                          gastoStr,
                          `Gasto ${row.name}`
                        )
                      }
                      className="col-span-1 sm:col-span-2 h-10 px-2.5 rounded-xl bg-white hover:bg-rose-50 border border-rose-200/70 flex items-center justify-between transition"
                      title="Toque para copiar Gasto (R$)"
                    >
                      <div className="text-left">
                        <span className="sm:hidden block text-[9px] text-rose-600 font-bold uppercase">
                          Gasto (R$)
                        </span>
                        <span className="font-mono text-xs sm:text-sm font-extrabold text-rose-700">
                          {gastoStr}
                        </span>
                      </div>
                      {copiedKey === `gasto_${row.fruitId}` ? (
                        <Check size={13} className="text-brand-emerald shrink-0" />
                      ) : (
                        <Copy size={13} className="text-slate-400 shrink-0" />
                      )}
                    </button>

                    {/* Já Vendido (R$) */}
                    <button
                      type="button"
                      onClick={() =>
                        copyValue(
                          `vendido_${row.fruitId}`,
                          vendidoStr,
                          `Já Vendido ${row.name}`
                        )
                      }
                      className="col-span-2 sm:col-span-2 h-10 px-2.5 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-200/80 flex items-center justify-between transition"
                      title="Toque para copiar Já Vendido (R$)"
                    >
                      <div className="text-left">
                        <span className="sm:hidden block text-[9px] text-emerald-700 font-bold uppercase">
                          Já Vendido (R$)
                        </span>
                        <span className="font-mono text-xs sm:text-sm font-extrabold text-brand-leaf">
                          {vendidoStr}
                        </span>
                      </div>
                      {copiedKey === `vendido_${row.fruitId}` ? (
                        <Check size={13} className="text-brand-emerald shrink-0" />
                      ) : (
                        <Copy size={13} className="text-slate-400 shrink-0" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Embalagens / Saquinhos / Ida à Ceasa (R$) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              Embalagens / Saquinhos / Ida à Ceasa (R$)
            </label>
            <button
              type="button"
              onClick={() =>
                copyValue(
                  "extras_cost",
                  formatPlainNumber(spreadData.extrasCost, 2),
                  "Embalagens / Ida à Ceasa"
                )
              }
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 flex items-center justify-between transition"
            >
              <span className="font-mono text-sm font-extrabold text-slate-900">
                {formatPlainNumber(spreadData.extrasCost, 2)}
              </span>
              <span className="text-xs font-bold text-brand-leaf flex items-center gap-1">
                {copiedKey === "extras_cost" ? (
                  <>
                    <Check size={14} /> Copiado
                  </>
                ) : (
                  <>
                    <Copy size={14} /> Copiar
                  </>
                )}
              </span>
            </button>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              De quem é esse lote?
            </label>
            <div className="h-11 px-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center text-sm font-semibold text-slate-800">
              🏡 Casal (Conjunto 50/50)
            </div>
          </div>
        </div>

        {/* Exact Bottom Summary Line from User's Modal */}
        <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm">
          <div className="text-slate-600">
            Total Comprado:{" "}
            <strong className="font-mono text-slate-900">
              {formatCurrency(spreadData.totalComprado)}
            </strong>{" "}
            · Já Arrecadado:{" "}
            <strong className="font-mono text-slate-900">
              {formatCurrency(spreadData.totalBrutoVendido)}
            </strong>
          </div>
          <div
            className={`font-display font-extrabold text-base ${
              spreadData.lucroSpread >= 0 ? "text-brand-emerald" : "text-red-600"
            }`}
          >
            Lucro no Spread: {formatCurrency(spreadData.lucroSpread)}
          </div>
        </div>
      </div>
    </div>
  );
}
