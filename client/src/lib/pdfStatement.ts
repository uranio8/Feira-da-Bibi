import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import {
  AdminStateResponse,
  formatCurrency,
  formatDateBR,
  formatQty,
  formatWeightKg,
} from "@/lib/api";
import { FairFinancialSummary, FruitFairSummary } from "@shared/analytics";
import {
  computeOrderTotals,
  EXPENSE_CATEGORY_LABELS,
  FairCycle,
  getEffectiveItemQty,
  isPendingScaleWeight,
  SALE_UNIT_SHORT,
  WASTE_REASON_LABELS,
} from "@shared/schema";

/**
 * Strips emojis and unsupported non-Latin1 characters so jsPDF built-in Helvetica
 * renders every Portuguese word and accent cleanly without garbled symbols.
 */
function pdfText(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2022\u00B7]/g, "|")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function generateFairStatementPdf(params: {
  state: AdminStateResponse;
  activeFair: FairCycle;
  financial: FairFinancialSummary;
  fruitSummaries: FruitFairSummary[];
  avgCostByFruitId?: Record<string, number | null>;
}) {
  const { state, activeFair, financial, fruitSummaries, avgCostByFruitId } = params;

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;

  const now = new Date();
  const emittedAt = `${now.toLocaleDateString("pt-BR")} às ${now.toLocaleTimeString(
    "pt-BR",
    { hour: "2-digit", minute: "2-digit" }
  )}`;

  // =========================================================================
  // 1. HEADER BANNER (Feira da Bibi Official Statement Header)
  // =========================================================================
  doc.setFillColor(16, 73, 30); // #10491E brand-leaf
  doc.roundedRect(marginX, 12, contentWidth, 28, 4, 4, "F");

  // Lime badge
  doc.setFillColor(200, 219, 42); // #C8DB2A brand-lime
  doc.roundedRect(marginX + 5, 16, 36, 5.5, 2, 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(16, 73, 30);
  doc.text("EXTRATO DA FEIRA", marginX + 23, 19.8, { align: "center" });

  // Main title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(255, 255, 255);
  doc.text(
    pdfText(`${state.settings.storeName} - Caixa & Lucro`),
    marginX + 5,
    28.5
  );

  // Subtitle
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(225, 240, 228);
  doc.text(
    pdfText(`${activeFair.name} (${formatDateBR(activeFair.date)})`),
    marginX + 5,
    34.8
  );

  // Right-side metadata inside header
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(
    pdfText(`Emitido em: ${emittedAt}`),
    pageWidth - marginX - 5,
    21,
    { align: "right" }
  );
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(220, 235, 224);
  if (state.settings.whatsapp) {
    doc.text(
      pdfText(`WhatsApp / Pix: ${state.settings.whatsapp}`),
      pageWidth - marginX - 5,
      27,
      { align: "right" }
    );
  }
  doc.text(
    pdfText(`Pedidos ativos: ${financial.activeOrdersCount}`),
    pageWidth - marginX - 5,
    33,
    { align: "right" }
  );

  // =========================================================================
  // 2. THREE-PILLAR SCOREBOARD CARDS (Gastei x Cobrei x Lucro)
  // =========================================================================
  const cardY = 44;
  const cardGap = 4;
  const cardW = (contentWidth - cardGap * 2) / 3;
  const cardH = 29;

  // --- Card 1: Quanto Gastei ---
  doc.setFillColor(255, 245, 246);
  doc.setDrawColor(235, 185, 192);
  doc.roundedRect(marginX, cardY, cardW, cardH, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(186, 21, 43);
  doc.text("1. QUANTO GASTEI COMPRANDO", marginX + 4, cardY + 6);

  doc.setFontSize(13.5);
  doc.setTextColor(20, 30, 22);
  doc.text(formatCurrency(financial.totalInvested), marginX + 4, cardY + 14);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(80, 90, 84);
  doc.text(
    `Frutas: ${formatCurrency(financial.totalFruitPurchaseCost)}`,
    marginX + 4,
    cardY + 20.5
  );
  doc.text(
    `Extras: ${formatCurrency(financial.totalExtraExpenses)}`,
    marginX + 4,
    cardY + 25.2
  );

  // --- Card 2: Quanto Cobrei ---
  const card2X = marginX + cardW + cardGap;
  doc.setFillColor(243, 248, 255);
  doc.setDrawColor(185, 210, 242);
  doc.roundedRect(card2X, cardY, cardW, cardH, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(25, 85, 165);
  doc.text("2. QUANTO COBREI (VENDAS)", card2X + 4, cardY + 6);

  doc.setFontSize(13.5);
  doc.setTextColor(20, 30, 22);
  doc.text(formatCurrency(financial.grossOrdersRevenue), card2X + 4, cardY + 14);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(16, 110, 58);
  doc.text(
    `Pago (${financial.paidOrdersCount}): ${formatCurrency(financial.paidRevenue)}`,
    card2X + 4,
    cardY + 20.5
  );
  doc.setTextColor(160, 95, 10);
  doc.text(
    `Falta pagar (${financial.unpaidOrdersCount}): ${formatCurrency(
      financial.unpaidRevenue
    )}`,
    card2X + 4,
    cardY + 25.2
  );

  // --- Card 3: Quanto Tive de Lucro ---
  const card3X = marginX + (cardW + cardGap) * 2;
  const isPositive = financial.netProfit >= 0;
  if (isPositive) {
    doc.setFillColor(236, 250, 241);
    doc.setDrawColor(145, 215, 170);
  } else {
    doc.setFillColor(255, 249, 235);
    doc.setDrawColor(235, 200, 130);
  }
  doc.roundedRect(card3X, cardY, cardW, cardH, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(isPositive ? 16 : 155, isPositive ? 95 : 90, isPositive ? 45 : 10);
  doc.text("3. QUANTO TIVE DE LUCRO", card3X + 4, cardY + 6);

  doc.setFontSize(13.5);
  doc.setTextColor(isPositive ? 16 : 160, isPositive ? 73 : 85, isPositive ? 30 : 10);
  doc.text(
    `${financial.netProfit > 0 ? "+" : ""}${formatCurrency(financial.netProfit)}`,
    card3X + 4,
    cardY + 14
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(65, 80, 70);
  doc.text(
    `Lucro sacolas: ${
      financial.pessoalBagsProfit > 0 ? "+" : ""
    }${formatCurrency(financial.pessoalBagsProfit)}`,
    card3X + 4,
    cardY + 20.5
  );
  doc.text(
    `No bolso hoje: ${
      financial.cashInPocketNow > 0 ? "+" : ""
    }${formatCurrency(financial.cashInPocketNow)}`,
    card3X + 4,
    cardY + 25.2
  );

  let cursorY = cardY + cardH + 7;

  // =========================================================================
  // 3. DEMONSTRATIVO DO EXTRATO FINANCEIRO (Statement Lines)
  // =========================================================================
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(16, 73, 30);
  doc.text("Demonstrativo Geral do Caixa", marginX, cursorY);

  const statementRows: Array<[string, string, string]> = [
    [
      "(+) Venda bruta das frutas nos pedidos",
      `${financial.activeOrdersCount} pedido(s)`,
      formatCurrency(financial.fruitsRevenue),
    ],
    [
      "(+) Taxas de entrega cobradas",
      "Entregas a domicilio",
      formatCurrency(financial.deliveryRevenue),
    ],
  ];

  if (financial.discountsTotal > 0) {
    statementRows.push([
      "(-) Descontos concedidos a clientes",
      "Abatimentos",
      `-${formatCurrency(financial.discountsTotal)}`,
    ]);
  }

  statementRows.push(
    [
      "(=) TOTAL COBRADO DOS CLIENTES",
      `Pago: ${formatCurrency(financial.paidRevenue)} | Pendente: ${formatCurrency(
        financial.unpaidRevenue
      )}`,
      formatCurrency(financial.grossOrdersRevenue),
    ],
    [
      "(-) Gasto com compra de frutas (Lotes Ceasa / Fornecedor)",
      "Saida de caixa",
      `-${formatCurrency(financial.totalFruitPurchaseCost)}`,
    ],
    [
      "(-) Gastos extras da feira (gasolina, sacolas, embalagens)",
      "Saida operacional",
      `-${formatCurrency(financial.totalExtraExpenses)}`,
    ],
    [
      "(=) LUCRO LIQUIDO DA FEIRA (Total Cobrado - Total Gasto)",
      `ROI s/ gasto: ${financial.roiOnSpendPercent}% | Margem: ${financial.netMarginPercent}%`,
      `${financial.netProfit > 0 ? "+" : ""}${formatCurrency(financial.netProfit)}`,
    ],
    [
      "(i) Lucro proporcional nas sacolas vendidas (Aba Pessoal)",
      `Custo proporcional das sacolas: ${formatCurrency(financial.soldItemsCostTotal)}`,
      `${financial.pessoalBagsProfit > 0 ? "+" : ""}${formatCurrency(
        financial.pessoalBagsProfit
      )}`,
    ]
  );

  if (financial.remainingStockSaleValue > 0 || financial.totalWasteCost > 0) {
    statementRows.push([
      "(i) Estoque em Pronta Entrega / Quebras anotadas",
      `Perdas/quebras: ${formatCurrency(financial.totalWasteCost)}`,
      `Sobra estimada: ${formatCurrency(financial.remainingStockSaleValue)}`,
    ]);
  }

  autoTable(doc, {
    startY: cursorY + 2.5,
    margin: { left: marginX, right: marginX },
    head: [["Descricao do Lancamento", "Detalhe / Observacao", "Valor"]],
    body: statementRows,
    theme: "grid",
    headStyles: {
      fillColor: [16, 73, 30],
      textColor: [255, 255, 255],
      fontSize: 8.5,
      fontStyle: "bold",
    },
    styles: {
      fontSize: 8.2,
      cellPadding: 2.3,
      textColor: [30, 41, 59],
    },
    columnStyles: {
      0: { cellWidth: 78 },
      1: { cellWidth: 68, textColor: [90, 102, 115] },
      2: { cellWidth: 36, halign: "right", fontStyle: "bold" },
    },
    didParseCell(data) {
      if (data.section === "body") {
        const rawRow = data.row.raw as unknown as string[] | undefined;
        const label = String(rawRow?.[0] || "");
        if (label.startsWith("(=) LUCRO LIQUIDO")) {
          data.cell.styles.fillColor = [234, 247, 238];
          data.cell.styles.textColor = [16, 73, 30];
          data.cell.styles.fontStyle = "bold";
        } else if (label.startsWith("(=) TOTAL COBRADO")) {
          data.cell.styles.fillColor = [243, 248, 255];
          data.cell.styles.fontStyle = "bold";
        }
      }
    },
  });

  cursorY = (doc as any).lastAutoTable.finalY + 7;

  // =========================================================================
  // 4. RESULTADO POR FRUTA (Gastei x Cobrei x Lucro)
  // =========================================================================
  const fruitsWithMovement = fruitSummaries
    .filter((s) => s.batchCount > 0 || s.totalCommittedQty > 0 || s.wasteQty > 0)
    .sort((a, b) => b.totalChargedRevenue - a.totalChargedRevenue);

  if (fruitsWithMovement.length > 0) {
    if (cursorY > pageHeight - 45) {
      doc.addPage();
      cursorY = 16;
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(16, 73, 30);
    doc.text("Resultado por Fruta (Gastei x Cobrei x Lucro)", marginX, cursorY);

    autoTable(doc, {
      startY: cursorY + 2.5,
      margin: { left: marginX, right: marginX },
      head: [
        [
          "Fruta",
          "Comprado",
          "Custo Medio",
          "Gastei",
          "Vendido",
          "Cobrei",
          "Lucro",
          "Sobra",
        ],
      ],
      body: fruitsWithMovement.map((s) => {
        const unitLabel = SALE_UNIT_SHORT[s.fruit.saleUnit];
        return [
          pdfText(s.fruit.name),
          formatQty(s.boughtQtyInSaleUnit, s.fruit.saleUnit),
          s.avgCostInSaleUnit !== null
            ? `${formatCurrency(s.avgCostInSaleUnit)}/${pdfText(unitLabel)}`
            : "-",
          formatCurrency(s.totalBatchSpend),
          formatQty(s.totalCommittedQty, s.fruit.saleUnit),
          formatCurrency(s.totalChargedRevenue),
          s.missingCostWarning
            ? "Falta custo"
            : `${s.fruitProfit > 0 ? "+" : ""}${formatCurrency(s.fruitProfit)}`,
          s.availableReadyStockQty > 0
            ? formatQty(s.availableReadyStockQty, s.fruit.saleUnit)
            : "-",
        ];
      }),
      theme: "striped",
      headStyles: {
        fillColor: [31, 78, 120],
        textColor: [255, 255, 255],
        fontSize: 8,
        fontStyle: "bold",
      },
      styles: {
        fontSize: 7.8,
        cellPadding: 2,
      },
      columnStyles: {
        0: { fontStyle: "bold" },
        3: { halign: "right" },
        5: { halign: "right" },
        6: { halign: "right", fontStyle: "bold" },
        7: { halign: "right" },
      },
    });

    cursorY = (doc as any).lastAutoTable.finalY + 7;
  }

  // =========================================================================
  // 5. EXTRATO DE COMPRAS (Lotes Ceasa + Despesas Extras + Quebras)
  // =========================================================================
  const fairBatches = state.batches.filter((b) => b.fairId === activeFair.id);
  const fairExpenses = state.expenses.filter((e) => e.fairId === activeFair.id);
  const fairWastes = state.wastes.filter((w) => w.fairId === activeFair.id);

  if (fairBatches.length > 0 || fairExpenses.length > 0 || fairWastes.length > 0) {
    if (cursorY > pageHeight - 45) {
      doc.addPage();
      cursorY = 16;
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(186, 21, 43);
    doc.text("Extrato de Compras e Gastos da Feira", marginX, cursorY);

    const spendRows: string[][] = [];

    for (const b of fairBatches) {
      const qtyInfo =
        b.mode === "kg"
          ? formatWeightKg(b.weightKg)
          : `${b.quantityUnits} ${pdfText(SALE_UNIT_SHORT[b.saleUnit])}${
              b.weightKg ? ` (${formatWeightKg(b.weightKg)})` : ""
            }`;
      const unitCostInfo =
        b.mode === "kg"
          ? `${formatCurrency(b.costPerKg)}/kg`
          : `${formatCurrency(b.costPerUnit)}/${pdfText(
              SALE_UNIT_SHORT[b.saleUnit]
            )}${b.costPerKg ? ` (${formatCurrency(b.costPerKg)}/kg)` : ""}`;

      spendRows.push([
        pdfText(b.fruitName),
        pdfText(b.supplier ? `Lote (${b.supplier})` : "Compra de fruta"),
        qtyInfo,
        unitCostInfo,
        formatCurrency(b.totalPrice),
      ]);
    }

    for (const e of fairExpenses) {
      spendRows.push([
        pdfText(e.description),
        pdfText(EXPENSE_CATEGORY_LABELS[e.category]),
        "-",
        "Gasto extra",
        formatCurrency(e.amount),
      ]);
    }

    for (const w of fairWastes) {
      spendRows.push([
        pdfText(`Quebra: ${w.fruitName}`),
        pdfText(WASTE_REASON_LABELS[w.reason]),
        formatQty(w.quantity, w.unit),
        "Perda estimada",
        formatCurrency(w.estimatedCostLost),
      ]);
    }

    autoTable(doc, {
      startY: cursorY + 2.5,
      margin: { left: marginX, right: marginX },
      head: [["Item / Fruta", "Tipo / Fornecedor", "Qtd / Peso", "Custo Unit.", "Valor"]],
      body: spendRows,
      foot: [
        [
          "TOTAL INVESTIDO (Frutas + Gastos Extras)",
          "",
          "",
          "",
          formatCurrency(financial.totalInvested),
        ],
      ],
      theme: "striped",
      headStyles: {
        fillColor: [186, 21, 43],
        textColor: [255, 255, 255],
        fontSize: 8,
        fontStyle: "bold",
      },
      footStyles: {
        fillColor: [255, 240, 242],
        textColor: [140, 15, 32],
        fontSize: 8.2,
        fontStyle: "bold",
      },
      styles: {
        fontSize: 7.8,
        cellPadding: 2,
      },
      columnStyles: {
        0: { fontStyle: "bold" },
        4: { halign: "right", fontStyle: "bold" },
      },
    });

    cursorY = (doc as any).lastAutoTable.finalY + 7;
  }

  // =========================================================================
  // 6. EXTRATO DE PEDIDOS DOS CLIENTES
  // =========================================================================
  const activeOrders = state.orders.filter(
    (o) => o.fairId === activeFair.id && o.status !== "cancelled"
  );

  if (activeOrders.length > 0) {
    if (cursorY > pageHeight - 45) {
      doc.addPage();
      cursorY = 16;
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(16, 73, 30);
    doc.text(
      `Extrato de Pedidos dos Clientes (${activeOrders.length})`,
      marginX,
      cursorY
    );

    autoTable(doc, {
      startY: cursorY + 2.5,
      margin: { left: marginX, right: marginX },
      head: [
        [
          "Cliente",
          "Entrega",
          "Itens do Pedido",
          "Custo Sacola",
          "Cobrado",
          "Lucro",
          "Pagto",
        ],
      ],
      body: activeOrders.map((o) => {
        const totals = computeOrderTotals(o, avgCostByFruitId);
        const itemsText = o.items
          .map((i) => {
            const reqUnit = i.orderUnit || i.unit;
            const pending = isPendingScaleWeight(i);
            const qty = getEffectiveItemQty(i);
            const qStr =
              reqUnit !== i.unit && i.unit === "kg"
                ? pending
                  ? `${i.orderedQty} un (pesar)`
                  : `${i.orderedQty} un (${formatQty(qty, "kg")})`
                : formatQty(qty, i.unit);
            return pdfText(`${i.fruitName}: ${qStr}`);
          })
          .join(", ");

        const deliveryLabel =
          o.fulfillmentType === "delivery"
            ? pdfText(o.neighborhood ? `Entr. (${o.neighborhood})` : "Entrega")
            : "Retirada";

        return [
          pdfText(o.customerName),
          deliveryLabel,
          itemsText,
          formatCurrency(totals.itemsCostTotal),
          formatCurrency(totals.total),
          `${totals.orderProfit > 0 ? "+" : ""}${formatCurrency(totals.orderProfit)}`,
          o.paymentStatus === "paid" ? "Pago" : "Pendente",
        ];
      }),
      foot: [
        [
          "TOTAIS DOS PEDIDOS",
          "",
          "",
          formatCurrency(financial.soldItemsCostTotal),
          formatCurrency(financial.grossOrdersRevenue),
          `${financial.pessoalBagsProfit > 0 ? "+" : ""}${formatCurrency(
            financial.pessoalBagsProfit
          )}`,
          `Pago: ${formatCurrency(financial.paidRevenue)}`,
        ],
      ],
      theme: "striped",
      headStyles: {
        fillColor: [16, 73, 30],
        textColor: [255, 255, 255],
        fontSize: 8,
        fontStyle: "bold",
      },
      footStyles: {
        fillColor: [234, 245, 237],
        textColor: [16, 73, 30],
        fontSize: 8,
        fontStyle: "bold",
      },
      styles: {
        fontSize: 7.5,
        cellPadding: 2,
      },
      columnStyles: {
        0: { cellWidth: 26, fontStyle: "bold" },
        1: { cellWidth: 22 },
        2: { cellWidth: 56 },
        3: { cellWidth: 20, halign: "right" },
        4: { cellWidth: 20, halign: "right", fontStyle: "bold" },
        5: { cellWidth: 20, halign: "right", fontStyle: "bold" },
        6: { cellWidth: 18, halign: "center" },
      },
    });
  }

  // =========================================================================
  // 7. FOOTER WITH PAGE NUMBERS ON EVERY PAGE
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(215, 222, 218);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(115, 125, 120);
    doc.text(
      pdfText(
        `${state.settings.storeName} - Extrato Oficial (${activeFair.name} - ${formatDateBR(
          activeFair.date
        )})`
      ),
      marginX,
      pageHeight - 7.5
    );
    doc.text(
      `Pagina ${p} de ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 7.5,
      { align: "right" }
    );
  }

  const safeDate = activeFair.date || now.toISOString().slice(0, 10);
  doc.save(`extrato-feira-da-bibi-${safeDate}.pdf`);
}
