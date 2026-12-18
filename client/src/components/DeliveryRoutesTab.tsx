import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calculator,
  Car,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Fuel,
  Loader2,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  Route,
  Save,
  Send,
  Sparkles,
} from "lucide-react";
import {
  computeOrderTotals,
  FairCycle,
  FeeRoundingMode,
  FeeSplitMode,
  Order,
  roundCurrency,
} from "@shared/schema";
import {
  computeRouteMetricsAndFairFees,
  OptimizeRouteResponse,
  RouteGeoNode,
} from "@shared/routeTypes";
import {
  AdminStateResponse,
  apiRequest,
  buildCustomerBillWhatsApp,
  formatCurrency,
  openWhatsAppChat,
  parseDecimalInput,
} from "@/lib/api";

interface DeliveryRoutesTabProps {
  state: AdminStateResponse;
  activeFair: FairCycle;
  avgCostByFruitId: Record<string, number | null>;
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: "success" | "error") => void;
}

// ============================================================================
// PURE REACT + OPENSTREETMAP SLIPPY TILE & SVG ROUTE MAP (ZERO DEPENDENCIES)
// ============================================================================

function lonToWorldX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * 256 * Math.pow(2, zoom);
}

function latToWorldY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  const mercN = Math.log(Math.tan(Math.PI / 4 + rad / 2));
  return ((1 - mercN / Math.PI) / 2) * 256 * Math.pow(2, zoom);
}

function RouteOsmMap({
  nodes,
  orderedStopIndices,
  polylineCoords,
  includeReturn,
}: {
  nodes: RouteGeoNode[];
  orderedStopIndices: number[];
  polylineCoords: Array<[number, number]>;
  includeReturn: boolean;
}) {
  const width = 760;
  const height = 340;

  const mapProjection = useMemo(() => {
    const activeNodes = [
      nodes[0],
      ...orderedStopIndices.map((idx) => nodes[idx]),
    ].filter(Boolean);

    if (activeNodes.length === 0) return null;

    const allLats = [
      ...activeNodes.map((n) => n.lat),
      ...polylineCoords.map((c) => c[0]),
    ];
    const allLons = [
      ...activeNodes.map((n) => n.lon),
      ...polylineCoords.map((c) => c[1]),
    ];

    const minLat = Math.min(...allLats);
    const maxLat = Math.max(...allLats);
    const minLon = Math.min(...allLons);
    const maxLon = Math.max(...allLons);

    const centerLat = (minLat + maxLat) / 2;
    const centerLon = (minLon + maxLon) / 2;

    // Pick highest zoom (9..15) that fits all points with 56px padding
    let bestZoom = 13;
    for (let z = 15; z >= 9; z--) {
      const dx = Math.abs(lonToWorldX(maxLon, z) - lonToWorldX(minLon, z));
      const dy = Math.abs(latToWorldY(minLat, z) - latToWorldY(maxLat, z));
      if (dx <= width - 110 && dy <= height - 95) {
        bestZoom = z;
        break;
      }
    }

    const centerWorldX = lonToWorldX(centerLon, bestZoom);
    const centerWorldY = latToWorldY(centerLat, bestZoom);
    const topLeftWorldX = centerWorldX - width / 2;
    const topLeftWorldY = centerWorldY - height / 2;

    const minTileX = Math.floor(topLeftWorldX / 256);
    const maxTileX = Math.floor((topLeftWorldX + width) / 256);
    const minTileY = Math.floor(topLeftWorldY / 256);
    const maxTileY = Math.floor((topLeftWorldY + height) / 256);
    const maxTileIndex = Math.pow(2, bestZoom) - 1;

    const tiles: Array<{
      key: string;
      url: string;
      left: number;
      top: number;
    }> = [];

    for (let tx = minTileX; tx <= maxTileX; tx++) {
      for (let ty = minTileY; ty <= maxTileY; ty++) {
        if (ty < 0 || ty > maxTileIndex) continue;
        const wrappedTx = ((tx % (maxTileIndex + 1)) + (maxTileIndex + 1)) % (maxTileIndex + 1);
        tiles.push({
          key: `${bestZoom}-${tx}-${ty}`,
          url: `https://tile.openstreetmap.org/${bestZoom}/${wrappedTx}/${ty}.png`,
          left: tx * 256 - topLeftWorldX,
          top: ty * 256 - topLeftWorldY,
        });
      }
    }

    const project = (lat: number, lon: number): [number, number] => [
      lonToWorldX(lon, bestZoom) - topLeftWorldX,
      latToWorldY(lat, bestZoom) - topLeftWorldY,
    ];

    return { tiles, project };
  }, [nodes, orderedStopIndices, polylineCoords]);

  if (!mapProjection) return null;

  const { tiles, project } = mapProjection;

  // Build polyline points (use OSRM polyline if order hasn't been manually changed, or node-to-node segments)
  const pathPoints =
    polylineCoords.length >= 2
      ? polylineCoords.map(([lat, lon]) => project(lat, lon))
      : [
          0,
          ...orderedStopIndices,
          ...(includeReturn && orderedStopIndices.length > 0 ? [0] : []),
        ]
          .map((idx) => nodes[idx])
          .filter(Boolean)
          .map((n) => project(n.lat, n.lon));

  const svgPointsAttr = pathPoints
    .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");

  const originPos = nodes[0] ? project(nodes[0].lat, nodes[0].lon) : null;

  return (
    <div className="relative w-full h-[270px] sm:h-[340px] rounded-2xl overflow-hidden border border-slate-300 bg-slate-100 select-none">
      <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
        <div
          className="relative shrink-0"
          style={{ width: `${width}px`, height: `${height}px` }}
        >
          {/* OpenStreetMap Street Tiles */}
          {tiles.map((t) => (
            <img
              key={t.key}
              src={t.url}
              alt=""
              draggable={false}
              className="absolute w-[256px] h-[256px] max-w-none pointer-events-none opacity-92"
              style={{ left: `${t.left}px`, top: `${t.top}px` }}
            />
          ))}

          {/* SVG Route Path + Numbered Stop Markers */}
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            className="absolute inset-0"
          >
            {svgPointsAttr && (
              <>
                <polyline
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={svgPointsAttr}
                />
                <polyline
                  fill="none"
                  stroke="#15803d"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={svgPointsAttr}
                />
              </>
            )}

            {/* Origin Marker */}
            {originPos && (
              <g transform={`translate(${originPos[0]}, ${originPos[1]})`}>
                <circle
                  r="15"
                  fill="#0f172a"
                  stroke="#ffffff"
                  strokeWidth="3"
                />
                <text
                  textAnchor="middle"
                  dy="4.5"
                  fill="#ffffff"
                  fontSize="12"
                  fontWeight="bold"
                >
                  🏠
                </text>
              </g>
            )}

            {/* Numbered Customer Stop Markers */}
            {orderedStopIndices.map((nodeIdx, posIdx) => {
              const n = nodes[nodeIdx];
              if (!n) return null;
              const [x, y] = project(n.lat, n.lon);
              return (
                <g key={n.orderId || nodeIdx} transform={`translate(${x}, ${y})`}>
                  <circle
                    r="14"
                    fill="#dc2626"
                    stroke="#ffffff"
                    strokeWidth="2.8"
                  />
                  <text
                    textAnchor="middle"
                    dy="4.2"
                    fill="#ffffff"
                    fontSize="11.5"
                    fontWeight="800"
                    fontFamily="monospace"
                  >
                    {posIdx + 1}
                  </text>
                  <title>{`${posIdx + 1}ª Parada: ${n.customerName} (${n.address})`}</title>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      <div className="absolute bottom-2 left-2.5 bg-white/90 backdrop-blur-xs px-2.5 py-1 rounded-lg text-[10px] font-bold text-slate-700 border border-slate-200 flex items-center gap-3">
        <span>🏠 Ponto de Partida</span>
        <span className="text-red-600">● 1..{orderedStopIndices.length} Entregas</span>
      </div>
      <div className="absolute bottom-2 right-2.5 bg-white/80 px-2 py-0.5 rounded text-[9px] text-slate-500">
        © OpenStreetMap
      </div>
    </div>
  );
}

// ============================================================================
// MAIN DELIVERY ROUTES & FAIR DELIVERY FEE TAB
// ============================================================================

export function DeliveryRoutesTab({
  state,
  activeFair,
  avgCostByFruitId,
  onRefresh,
  notify,
}: DeliveryRoutesTabProps) {
  // Vehicle & Fuel Settings
  const [originAddress, setOriginAddress] = useState(
    state.settings.deliveryOriginAddress || ""
  );
  const [defaultCity, setDefaultCity] = useState(
    state.settings.deliveryDefaultCity || "Fortaleza, CE, Brasil"
  );
  const [kmPerLiterStr, setKmPerLiterStr] = useState(
    String(state.settings.vehicleKmPerLiter ?? 10.5).replace(".", ",")
  );
  const [fuelPriceStr, setFuelPriceStr] = useState(
    String(state.settings.fuelPricePerLiter ?? 6.29).replace(".", ",")
  );
  const [includeReturn, setIncludeReturn] = useState<boolean>(
    state.settings.includeReturnInRoute ?? true
  );
  const [extraPerStopStr, setExtraPerStopStr] = useState(
    String(state.settings.extraFeePerStop ?? 0).replace(".", ",")
  );
  const [splitMode, setSplitMode] = useState<FeeSplitMode>(
    state.settings.feeSplitMode || "proportional"
  );
  const [roundingMode, setRoundingMode] = useState<FeeRoundingMode>(
    state.settings.feeRounding || "0.5"
  );

  // Delivery orders of active fair
  const deliveryOrders = useMemo(
    () =>
      state.orders.filter(
        (o) =>
          o.fairId === activeFair.id &&
          o.status !== "cancelled" &&
          o.fulfillmentType === "delivery"
      ),
    [state.orders, activeFair.id]
  );

  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>(() =>
    deliveryOrders
      .filter((o) => o.status !== "delivered")
      .map((o) => o.id)
  );

  // Keep newly created delivery orders selected when switching fairs
  useEffect(() => {
    setSelectedOrderIds(
      deliveryOrders
        .filter((o) => o.status !== "delivered")
        .map((o) => o.id)
    );
    setRouteData(null);
    setManualStopOrder(null);
  }, [activeFair.id]);

  // Inline address editor for orders with incomplete addresses
  const [editingAddrOrderId, setEditingAddrOrderId] = useState<string | null>(
    null
  );
  const [editAddrText, setEditAddrText] = useState("");
  const [editNeighText, setEditNeighText] = useState("");
  const [savingAddr, setSavingAddr] = useState(false);

  // Calculated Route Result
  const [calculating, setCalculating] = useState(false);
  const [routeData, setRouteData] = useState<OptimizeRouteResponse | null>(
    null
  );
  const [manualStopOrder, setManualStopOrder] = useState<number[] | null>(null);

  // Custom editable fee overrides per orderId (so user can tweak any suggested fee before applying!)
  const [customFeesByOrder, setCustomFeesByOrder] = useState<
    Record<string, string>
  >({});
  const [saveFeeOnCustomerToo, setSaveFeeOnCustomerToo] = useState(false);
  const [applyingFees, setApplyingFees] = useState(false);
  const [loggingFuelExpense, setLoggingFuelExpense] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const kmPerLiter = Math.max(0.5, parseDecimalInput(kmPerLiterStr) ?? 10.5);
  const fuelPrice = Math.max(0, parseDecimalInput(fuelPriceStr) ?? 6.29);
  const extraPerStop = Math.max(0, parseDecimalInput(extraPerStopStr) ?? 0);
  const pureFuelCostPerKm = roundCurrency(fuelPrice / kmPerLiter);

  const activeOrderedStopIndices =
    manualStopOrder || routeData?.optimalStopNodeIndices || [];

  // 0ms live calculation of legs, distances, fuel liters, and honest suggested fees!
  const computedSummary = useMemo(() => {
    if (!routeData || activeOrderedStopIndices.length === 0) return null;
    return computeRouteMetricsAndFairFees({
      nodes: routeData.nodes,
      orderedStopNodeIndices: activeOrderedStopIndices,
      distanceKmMatrix: routeData.distanceKmMatrix,
      durationMinMatrix: routeData.durationMinMatrix,
      kmPerLiter,
      fuelPricePerLiter: fuelPrice,
      includeReturnToOrigin: includeReturn,
      extraFeePerStop: extraPerStop,
      splitMode,
      rounding: roundingMode,
    });
  }, [
    routeData,
    activeOrderedStopIndices,
    kmPerLiter,
    fuelPrice,
    includeReturn,
    extraPerStop,
    splitMode,
    roundingMode,
  ]);

  // Sync suggested fees into the editable inputs whenever suggested fees change
  useEffect(() => {
    if (!computedSummary) return;
    const nextMap: Record<string, string> = {};
    const freeMin = state.settings.freeDeliveryMinOrder;

    for (const sf of computedSummary.stopFees) {
      const ord = deliveryOrders.find((o) => o.id === sf.orderId);
      const ordSubtotal = ord
        ? computeOrderTotals(ord, avgCostByFruitId).itemsSubtotal
        : 0;
      const qualifiesFree =
        freeMin !== null && freeMin > 0 && ordSubtotal >= freeMin;
      const val = qualifiesFree ? 0 : sf.suggestedFeeBRL;
      nextMap[sf.orderId] = val.toFixed(2).replace(".", ",");
    }
    setCustomFeesByOrder(nextMap);
  }, [
    computedSummary,
    state.settings.freeDeliveryMinOrder,
    deliveryOrders,
    avgCostByFruitId,
  ]);

  const toggleSelectOrder = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId)
        ? prev.filter((x) => x !== orderId)
        : [...prev, orderId]
    );
  };

  async function handleSaveVehicleSettings() {
    try {
      await apiRequest("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          deliveryOriginAddress: originAddress.trim(),
          deliveryDefaultCity: defaultCity.trim(),
          vehicleKmPerLiter: kmPerLiter,
          fuelPricePerLiter: fuelPrice,
          includeReturnInRoute: includeReturn,
          extraFeePerStop: extraPerStop,
          feeSplitMode: splitMode,
          feeRounding: roundingMode,
        }),
      });
      await onRefresh();
      notify("Dados do carro e endereço de saída salvos!");
    } catch (err: any) {
      notify(err?.message || "Erro ao salvar configurações.", "error");
    }
  }

  async function handleSaveInlineOrderAddress(orderId: string) {
    setSavingAddr(true);
    try {
      await apiRequest(`/api/admin/orders/${orderId}`, {
        method: "PATCH",
        body: JSON.stringify({
          address: editAddrText.trim(),
          neighborhood: editNeighText.trim(),
        }),
      });
      await onRefresh();
      setEditingAddrOrderId(null);
      notify("Endereço do cliente atualizado!");
    } catch (err: any) {
      notify(err?.message || "Erro ao salvar endereço.", "error");
    } finally {
      setSavingAddr(false);
    }
  }

  async function handleCalculateOptimalRoute() {
    if (!originAddress.trim()) {
      notify(
        "Preencha o Endereço de Saída (ponto de partida) antes de calcular a rota.",
        "error"
      );
      return;
    }
    if (selectedOrderIds.length === 0) {
      notify("Selecione pelo menos 1 pedido de entrega para roteirizar.", "error");
      return;
    }

    setCalculating(true);
    try {
      const res = await apiRequest<OptimizeRouteResponse>(
        "/api/admin/routes/optimize",
        {
          method: "POST",
          body: JSON.stringify({
            fairId: activeFair.id,
            originAddress: originAddress.trim(),
            defaultCity: defaultCity.trim(),
            orderIds: selectedOrderIds,
            includeReturnToOrigin: includeReturn,
            vehicleKmPerLiter: kmPerLiter,
            fuelPricePerLiter: fuelPrice,
            extraFeePerStop: extraPerStop,
            feeSplitMode: splitMode,
            feeRounding: roundingMode,
          }),
        }
      );
      setRouteData(res);
      setManualStopOrder(null);
      await onRefresh();
      if (res.optimalStopNodeIndices.length === 0) {
        notify(
          "Não foi possível localizar os endereços no mapa. Confira os endereços pendentes abaixo.",
          "error"
        );
      } else {
        notify(
          `Melhor rota calculada com ${res.optimalStopNodeIndices.length} ${
            res.optimalStopNodeIndices.length === 1 ? "entrega" : "entregas"
          }!`
        );
      }
    } catch (err: any) {
      notify(err?.message || "Erro ao calcular rota.", "error");
    } finally {
      setCalculating(false);
    }
  }

  function moveStopInSequence(posIdx: number, direction: -1 | 1) {
    const targetIdx = posIdx + direction;
    if (
      targetIdx < 0 ||
      targetIdx >= activeOrderedStopIndices.length
    ) {
      return;
    }
    const copy = [...activeOrderedStopIndices];
    const tmp = copy[posIdx];
    copy[posIdx] = copy[targetIdx];
    copy[targetIdx] = tmp;
    setManualStopOrder(copy);
  }

  async function handleApplyAllFees(singleOrderId?: string) {
    if (!computedSummary) return;
    const targets = singleOrderId
      ? computedSummary.stopFees.filter((s) => s.orderId === singleOrderId)
      : computedSummary.stopFees;

    const payload = targets.map((s) => {
      const rawStr = customFeesByOrder[s.orderId];
      const parsed =
        rawStr !== undefined ? parseDecimalInput(rawStr) : s.suggestedFeeBRL;
      return {
        orderId: s.orderId,
        deliveryFee: Math.max(0, parsed ?? s.suggestedFeeBRL),
        saveOnCustomer: saveFeeOnCustomerToo,
      };
    });

    if (payload.length === 0) return;

    setApplyingFees(true);
    try {
      await apiRequest("/api/admin/routes/apply-fees", {
        method: "POST",
        body: JSON.stringify({ fees: payload }),
      });
      await onRefresh();
      notify(
        singleOrderId
          ? "Taxa de entrega aplicada ao pedido (já atualizada na conta do WhatsApp)!"
          : `Taxas de entrega aplicadas em todos os ${payload.length} pedidos!`
      );
    } catch (err: any) {
      notify(err?.message || "Erro ao aplicar taxas.", "error");
    } finally {
      setApplyingFees(false);
    }
  }

  async function handleLogRouteFuelAsExpense() {
    if (!computedSummary || computedSummary.totalFuelCostBRL <= 0) return;
    setLoggingFuelExpense(true);
    try {
      await apiRequest("/api/admin/expenses", {
        method: "POST",
        body: JSON.stringify({
          fairId: activeFair.id,
          description: `Combustível Rota de Entregas (${computedSummary.totalDistanceKm} km · ${computedSummary.stopFees.length} entregas)`,
          category: "freight",
          amount: computedSummary.totalFuelCostBRL,
        }),
      });
      await onRefresh();
      notify(
        `Combustível da rota (${formatCurrency(
          computedSummary.totalFuelCostBRL
        )}) lançado nos Gastos Extras da feira!`
      );
    } catch (err: any) {
      notify(err?.message || "Erro ao lançar gasto.", "error");
    } finally {
      setLoggingFuelExpense(false);
    }
  }

  function buildFullGoogleMapsRouteUrl(): string | null {
    if (!routeData || activeOrderedStopIndices.length === 0) return null;
    const originNode = routeData.nodes[0];
    if (!originNode) return null;

    const orderedNodes = activeOrderedStopIndices
      .map((idx) => routeData.nodes[idx])
      .filter(Boolean);
    if (orderedNodes.length === 0) return null;

    const originCoord = `${originNode.lat},${originNode.lon}`;
    const destNode = includeReturn
      ? originNode
      : orderedNodes[orderedNodes.length - 1];
    const destCoord = `${destNode.lat},${destNode.lon}`;

    const waypointNodes = includeReturn
      ? orderedNodes
      : orderedNodes.slice(0, -1);
    const waypointsParam =
      waypointNodes.length > 0
        ? `&waypoints=${encodeURIComponent(
            waypointNodes.map((n) => `${n.lat},${n.lon}`).join("|")
          )}`
        : "";

    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
      originCoord
    )}&destination=${encodeURIComponent(
      destCoord
    )}${waypointsParam}&travelmode=driving`;
  }

  function handleSendWhatsAppWithAppliedOrTypedFee(order: Order) {
    // Use typed fee preview if not applied yet, or warn/apply automatically!
    const typedStr = customFeesByOrder[order.id];
    const typedFee =
      typedStr !== undefined ? parseDecimalInput(typedStr) : null;

    const orderForMsg: Order =
      typedFee !== null && Math.abs(typedFee - order.deliveryFee) >= 0.01
        ? { ...order, deliveryFee: roundCurrency(typedFee) }
        : order;

    // Also persist the typed fee if it differed so DB and WhatsApp bill match 100%!
    if (typedFee !== null && Math.abs(typedFee - order.deliveryFee) >= 0.01) {
      apiRequest("/api/admin/routes/apply-fees", {
        method: "POST",
        body: JSON.stringify({
          fees: [
            {
              orderId: order.id,
              deliveryFee: roundCurrency(typedFee),
              saveOnCustomer: saveFeeOnCustomerToo,
            },
          ],
        }),
      }).then(() => onRefresh());
    }

    const msg = buildCustomerBillWhatsApp(
      orderForMsg,
      activeFair,
      state.settings
    );
    const opened = openWhatsAppChat(order.customerPhone, msg);
    if (!opened) {
      navigator.clipboard.writeText(msg).then(() => {
        notify(
          "Cliente sem DDD — copiamos a conta com a taxa de entrega para colar no WhatsApp!"
        );
      });
    }
  }

  function handleCopyBillWithFee(order: Order) {
    const typedStr = customFeesByOrder[order.id];
    const typedFee =
      typedStr !== undefined ? parseDecimalInput(typedStr) : null;
    const orderForMsg: Order =
      typedFee !== null && Math.abs(typedFee - order.deliveryFee) >= 0.01
        ? { ...order, deliveryFee: roundCurrency(typedFee) }
        : order;

    if (typedFee !== null && Math.abs(typedFee - order.deliveryFee) >= 0.01) {
      apiRequest("/api/admin/routes/apply-fees", {
        method: "POST",
        body: JSON.stringify({
          fees: [
            {
              orderId: order.id,
              deliveryFee: roundCurrency(typedFee),
              saveOnCustomer: saveFeeOnCustomerToo,
            },
          ],
        }),
      }).then(() => onRefresh());
    }

    const msg = buildCustomerBillWhatsApp(
      orderForMsg,
      activeFair,
      state.settings
    );
    navigator.clipboard.writeText(msg).then(() => {
      setCopiedId(order.id);
      notify(`Conta com taxa de entrega de ${order.customerName} copiada!`);
      setTimeout(() => setCopiedId(null), 2500);
    });
  }

  const totalTypedFeesBRL = useMemo(() => {
    if (!computedSummary) return 0;
    let sum = 0;
    for (const s of computedSummary.stopFees) {
      const v = parseDecimalInput(customFeesByOrder[s.orderId] || "");
      sum += v !== null ? v : s.suggestedFeeBRL;
    }
    return roundCurrency(sum);
  }, [computedSummary, customFeesByOrder]);

  const googleMapsUrl = buildFullGoogleMapsRouteUrl();

  return (
    <div className="space-y-5">
      {/* 1. HEADER + VEHICLE, GASOLINE & HONEST FEE CONFIG */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-brand-leaf text-white flex items-center justify-center shrink-0 shadow-xs">
              <Route size={20} />
            </div>
            <div>
              <h2 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
                Roteirizador de Entregas & Taxa Justa
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Veja a melhor ordem de paradas, a distância entre cada entrega e
                calcule uma taxa honesta pelo consumo real do seu carro — já
                incluída na conta do WhatsApp.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSaveVehicleSettings}
            className="self-end sm:self-auto h-9 px-3.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-extrabold flex items-center gap-1.5 shrink-0 transition"
          >
            <Save size={14} className="text-brand-leaf" />
            Salvar Dados do Carro
          </button>
        </div>

        {/* Origin + City + Car Consumption + Gasoline Price */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-50/90 p-3.5 rounded-2xl border border-slate-200/70">
          <div className="md:col-span-5">
            <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
              🏠 Endereço de Saída (Base da Feira da Bibi) *
            </label>
            <input
              type="text"
              value={originAddress}
              onChange={(e) => setOriginAddress(e.target.value)}
              placeholder="Ex: Rua 10, 120, Conjunto Ceará"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-900"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
              📍 Cidade / UF Padrão
            </label>
            <input
              type="text"
              value={defaultCity}
              onChange={(e) => setDefaultCity(e.target.value)}
              placeholder="Fortaleza, CE, Brasil"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
              🚗 Consumo (km/L)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={kmPerLiterStr}
              onChange={(e) => setKmPerLiterStr(e.target.value)}
              placeholder="Ex: 10,5"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-mono font-extrabold text-slate-900"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
              ⛽ Gasolina (R$/L)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={fuelPriceStr}
              onChange={(e) => setFuelPriceStr(e.target.value)}
              placeholder="Ex: 6,29"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-mono font-extrabold text-slate-900"
            />
          </div>
        </div>

        {/* Fairness Formula Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Regra de Divisão Honesta da Taxa
            </label>
            <select
              value={splitMode}
              onChange={(e) => setSplitMode(e.target.value as FeeSplitMode)}
              className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800"
            >
              <option value="proportional">
                Proporcional à distância (Rateia rota real)
              </option>
              <option value="direct">
                Individual por cliente (Base ↔ Casa dele)
              </option>
              <option value="equal">
                Divisão igual entre as paradas
              </option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Adicional fixo p/ entrega (R$ desgaste/tempo)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={extraPerStopStr}
              onChange={(e) => setExtraPerStopStr(e.target.value)}
              placeholder="0,00 (só gasolina)"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-800"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Arredondamento da Taxa
            </label>
            <select
              value={roundingMode}
              onChange={(e) =>
                setRoundingMode(e.target.value as FeeRoundingMode)
              }
              className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800"
            >
              <option value="0.5">De R$ 0,50 em R$ 0,50 (ex: R$ 4,50)</option>
              <option value="1">Inteiro R$ 1,00 (ex: R$ 5,00)</option>
              <option value="exact">Centavos exatos (ex: R$ 4,37)</option>
            </select>
          </div>

          <div className="flex flex-col justify-between gap-1.5 bg-emerald-50/70 border border-emerald-200 rounded-xl px-3 py-2">
            <label className="inline-flex items-center gap-2 text-xs font-extrabold text-emerald-950 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeReturn}
                onChange={(e) => setIncludeReturn(e.target.checked)}
                className="rounded text-brand-leaf focus:ring-brand-leaf"
              />
              <span>Incluir volta p/ casa</span>
            </label>
            <span className="text-[11px] font-mono text-emerald-800">
              Custo puro carro: <strong>{formatCurrency(pureFuelCostPerKm)}/km</strong>
            </span>
          </div>
        </div>
      </div>

      {/* 2. SELECT DELIVERY ORDERS FOR THIS TRIP */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900">
              Entregas a Domicílio desta Feira ({deliveryOrders.length})
            </h3>
            <p className="text-xs text-slate-500">
              Marque quais entregas entrarão nesta saída de carro e clique em{" "}
              <strong>Calcular Melhor Rota</strong>.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {deliveryOrders.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setSelectedOrderIds(
                    selectedOrderIds.length === deliveryOrders.length
                      ? []
                      : deliveryOrders.map((o) => o.id)
                  )
                }
                className="h-10 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700"
              >
                {selectedOrderIds.length === deliveryOrders.length
                  ? "Desmarcar todos"
                  : "Selecionar todos"}
              </button>
            )}

            <button
              type="button"
              disabled={calculating || deliveryOrders.length === 0}
              onClick={handleCalculateOptimalRoute}
              className="h-10 px-4 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs sm:text-sm font-extrabold flex items-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer transition"
            >
              {calculating ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  <span>Calculando melhor rota...</span>
                </>
              ) : (
                <>
                  <Sparkles size={16} />
                  <span>
                    Calcular Melhor Rota ({selectedOrderIds.length})
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {deliveryOrders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-xs sm:text-sm text-slate-500">
            Nenhum pedido marcado como <strong>Entrega a domicílio</strong>{" "}
            nesta feira ainda.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {deliveryOrders.map((ord) => {
              const checked = selectedOrderIds.includes(ord.id);
              const missingAddr =
                !ord.address.trim() && !ord.neighborhood.trim();
              const isEditingAddr = editingAddrOrderId === ord.id;
              const ordTotals = computeOrderTotals(ord, avgCostByFruitId);

              return (
                <div
                  key={ord.id}
                  className={`rounded-2xl border p-3 transition ${
                    checked
                      ? "border-brand-leaf/50 bg-emerald-50/35"
                      : "border-slate-200 bg-slate-50/40 opacity-75"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelectOrder(ord.id)}
                        className="mt-1 rounded text-brand-leaf focus:ring-brand-leaf"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-xs sm:text-sm text-slate-900">
                            {ord.customerName}
                          </span>
                          {ord.status === "delivered" && (
                            <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded bg-slate-200 text-slate-700">
                              Já entregue
                            </span>
                          )}
                          <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-white border border-slate-200 text-slate-700">
                            Taxa atual: {formatCurrency(ord.deliveryFee)}
                          </span>
                        </div>
                        {missingAddr ? (
                          <p className="text-[11px] font-bold text-rose-600 mt-0.5">
                            ⚠️ Sem endereço cadastrado — clique no lápis ao lado
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-600 mt-0.5 truncate">
                            📍 {ord.address || "Rua não informada"}
                            {ord.neighborhood ? ` (${ord.neighborhood})` : ""}
                          </p>
                        )}
                        <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                          Frutas: {formatCurrency(ordTotals.itemsSubtotal)} ·
                          Total c/ taxa: {formatCurrency(ordTotals.total)}
                        </p>
                      </div>
                    </label>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingAddrOrderId(
                          isEditingAddr ? null : ord.id
                        );
                        setEditAddrText(ord.address || "");
                        setEditNeighText(ord.neighborhood || "");
                      }}
                      title="Editar endereço deste pedido"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-brand-leaf hover:bg-white shrink-0"
                    >
                      <Pencil size={14} />
                    </button>
                  </div>

                  {isEditingAddr && (
                    <div className="mt-2.5 pt-2.5 border-t border-slate-200/80 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={editAddrText}
                          onChange={(e) => setEditAddrText(e.target.value)}
                          placeholder="Rua / Av. e Número ( ou CEP )"
                          className="sm:col-span-2 h-9 px-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                        />
                        <input
                          type="text"
                          value={editNeighText}
                          onChange={(e) => setEditNeighText(e.target.value)}
                          placeholder="Bairro"
                          className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                        />
                      </div>
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingAddrOrderId(null)}
                          className="px-2.5 py-1 rounded-lg text-xs text-slate-600"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={savingAddr}
                          onClick={() => handleSaveInlineOrderAddress(ord.id)}
                          className="px-3 py-1 rounded-lg bg-brand-leaf text-white text-xs font-extrabold"
                        >
                          {savingAddr ? "Salvando..." : "Salvar Endereço"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. UNRESOLVED ADDRESSES WARNING (IF ANY) */}
      {routeData && routeData.unresolvedStops.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-amber-950 font-extrabold text-xs sm:text-sm">
            <AlertTriangle size={17} className="text-amber-700 shrink-0" />
            <span>
              {routeData.unresolvedStops.length}{" "}
              {routeData.unresolvedStops.length === 1
                ? "endereço não pôde ser localizado"
                : "endereços não puderam ser localizados"}{" "}
              automaticamente:
            </span>
          </div>
          <ul className="space-y-1 text-xs text-amber-900 pl-6 list-disc">
            {routeData.unresolvedStops.map((u) => (
              <li key={u.orderId}>
                <strong>{u.customerName}</strong> (
                {u.address || "sem rua"}{" "}
                {u.neighborhood ? `· ${u.neighborhood}` : ""}) — {u.reason}{" "}
                <em>
                  (Use o lápis acima para ajustar a rua/bairro ou colocar o CEP e
                  recalcule!)
                </em>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 4. ROUTE DASHBOARD: KPIs + MAP + LEG-BY-LEG STOPS + APPLY FEES & WHATSAPP */}
      {routeData && computedSummary && (
        <div className="space-y-4">
          {/* Route KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                <span>Distância Total da Rota</span>
                <Navigation size={15} className="text-brand-leaf" />
              </div>
              <div className="mt-1.5 font-mono text-xl sm:text-2xl font-extrabold text-slate-900">
                {computedSummary.totalDistanceKm.toFixed(1).replace(".", ",")} km
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                {computedSummary.stopFees.length}{" "}
                {computedSummary.stopFees.length === 1 ? "entrega" : "entregas"}
                {includeReturn ? " + retorno à base" : " (só ida)"}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                <span>Tempo Estimado</span>
                <Car size={15} className="text-sky-600" />
              </div>
              <div className="mt-1.5 font-mono text-xl sm:text-2xl font-extrabold text-slate-900">
                ~{computedSummary.totalDurationMin} min
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                {routeData.matrixSource === "osrm_road"
                  ? "Trajeto real pelas ruas (OSRM)"
                  : "Estimativa urbana por vias"}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                <span>Gasto Real de Gasolina</span>
                <Fuel size={15} className="text-rose-600" />
              </div>
              <div className="mt-1.5 font-mono text-xl sm:text-2xl font-extrabold text-rose-700">
                {formatCurrency(computedSummary.totalFuelCostBRL)}
              </div>
              <div className="mt-1 flex items-center justify-between gap-1">
                <span className="text-[11px] text-slate-500 font-mono">
                  {computedSummary.totalFuelLiters
                    .toFixed(2)
                    .replace(".", ",")}{" "}
                  L
                </span>
                <button
                  type="button"
                  disabled={loggingFuelExpense}
                  onClick={handleLogRouteFuelAsExpense}
                  className="text-[10px] font-extrabold text-brand-leaf hover:underline"
                  title="Registrar esse valor de combustível nos gastos extras desta feira"
                >
                  + Lançar gasto
                </button>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                <span>Soma das Taxas a Cobrar</span>
                <Calculator size={15} className="text-emerald-600" />
              </div>
              <div className="mt-1.5 font-mono text-xl sm:text-2xl font-extrabold text-emerald-700">
                {formatCurrency(totalTypedFeesBRL)}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Saldo s/ gasolina:{" "}
                <strong
                  className={
                    totalTypedFeesBRL >= computedSummary.totalFuelCostBRL
                      ? "text-emerald-700"
                      : "text-amber-700"
                  }
                >
                  {formatCurrency(
                    totalTypedFeesBRL - computedSummary.totalFuelCostBRL
                  )}
                </strong>
              </p>
            </div>
          </div>

          {/* Visual Map + Open Full Route in Google Maps */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900">
                  🗺️ Mapa da Melhor Rota ({activeFair.name})
                </h3>
                <p className="text-xs text-slate-500">
                  Base: <strong>{routeData.nodes[0]?.resolvedDisplayName}</strong>
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {manualStopOrder && (
                  <button
                    type="button"
                    onClick={() => setManualStopOrder(null)}
                    className="h-9 px-3 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    Voltar p/ Ordem Ótima
                  </button>
                )}
                {googleMapsUrl && (
                  <a
                    href={googleMapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="h-9 px-3.5 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <Navigation size={13} />
                    Abrir Rota Completa no Google Maps (GPS)
                    <ExternalLink size={12} />
                  </a>
                )}
              </div>
            </div>

            <RouteOsmMap
              nodes={routeData.nodes}
              orderedStopIndices={activeOrderedStopIndices}
              polylineCoords={
                manualStopOrder ? [] : routeData.polylineCoords
              }
              includeReturn={includeReturn}
            />
          </div>

          {/* LEG-BY-LEG SEQUENCE + FAIR FEE APPLY + WHATSAPP */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="font-display text-base font-extrabold text-slate-900">
                  Ordem das Entregas, Distância Entre Elas & Taxa Justa
                </h3>
                <p className="text-xs text-slate-500">
                  Ajuste qualquer taxa se desejar e clique em{" "}
                  <strong>Aplicar Todas as Taxas nos Pedidos</strong> — a conta
                  do WhatsApp já sairá com o valor atualizado!
                </p>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={saveFeeOnCustomerToo}
                    onChange={(e) => setSaveFeeOnCustomerToo(e.target.checked)}
                    className="rounded text-brand-leaf focus:ring-brand-leaf"
                  />
                  <span>Salvar como taxa padrão desses clientes</span>
                </label>

                <button
                  type="button"
                  disabled={applyingFees}
                  onClick={() => handleApplyAllFees()}
                  className="h-10 px-4 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer transition"
                >
                  <CheckCircle2 size={16} />
                  {applyingFees
                    ? "Aplicando..."
                    : `Aplicar Todas as Taxas (${computedSummary.stopFees.length})`}
                </button>
              </div>
            </div>

            {/* Starting Base Pill */}
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-slate-900 text-white text-xs">
              <span className="text-base">🏠</span>
              <div className="min-w-0">
                <strong className="block">
                  Saída: Base da Feira da Bibi
                </strong>
                <span className="text-slate-300 text-[11px]">
                  {routeData.nodes[0]?.address}
                </span>
              </div>
            </div>

            {/* Stop Cards */}
            <div className="space-y-3">
              {computedSummary.stopFees.map((sf, posIdx) => {
                const node = routeData.nodes[sf.nodeIndex];
                const order = deliveryOrders.find((o) => o.id === sf.orderId);
                if (!node || !order) return null;

                const typedFeeVal =
                  parseDecimalInput(customFeesByOrder[sf.orderId] || "") ??
                  sf.suggestedFeeBRL;
                const feeIsAppliedOnOrder =
                  Math.abs(order.deliveryFee - typedFeeVal) < 0.01;

                const previewTotals = computeOrderTotals(
                  { ...order, deliveryFee: roundCurrency(typedFeeVal) },
                  avgCostByFruitId
                );

                const freeMin = state.settings.freeDeliveryMinOrder;
                const qualifiesFree =
                  freeMin !== null &&
                  freeMin > 0 &&
                  previewTotals.itemsSubtotal >= freeMin;

                return (
                  <div key={sf.orderId} className="space-y-1.5">
                    {/*Connector Leg Pill: Distance from previous stop to this stop! */}
                    <div className="ml-4 pl-3 border-l-2 border-dashed border-emerald-400 py-1 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-900 font-extrabold font-mono">
                        🚗 +{sf.legFromPrevKm.toFixed(2).replace(".", ",")} km
                        (~{sf.legFromPrevMin} min)
                      </span>
                      <span className="text-slate-500">
                        vindo de <strong>{sf.fromPrevLabel}</strong> · Gasolina
                        deste trecho:{" "}
                        <strong className="font-mono text-slate-700">
                          {formatCurrency(
                            (sf.legFromPrevKm / kmPerLiter) * fuelPrice
                          )}
                        </strong>
                      </span>
                    </div>

                    {/* Customer Stop Card */}
                    <div className="rounded-2xl border border-slate-200/90 bg-slate-50/55 p-3.5 sm:p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-brand-red text-white font-mono font-extrabold text-sm flex items-center justify-center shrink-0 shadow-2xs">
                            {sf.stopNumber}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="font-display font-extrabold text-sm sm:text-base text-slate-900">
                                {order.customerName}
                              </h4>
                              {node.precision === "neighborhood" && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                                  📍 Posição aproximada pelo bairro
                                </span>
                              )}
                              {feeIsAppliedOnOrder ? (
                                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                  ✓ Taxa salva no pedido ({formatCurrency(order.deliveryFee)})
                                </span>
                              ) : (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                                  Taxa atual no pedido: {formatCurrency(order.deliveryFee)}
                                </span>
                              )}
                            </div>

                            <p className="text-xs text-slate-700 mt-0.5">
                              📍 {order.address}
                              {order.neighborhood
                                ? ` (${order.neighborhood})`
                                : ""}
                            </p>
                            <p className="text-[11px] text-slate-500 mt-0.5 font-mono">
                              Distância direta da base:{" "}
                              <strong>
                                {sf.directFromOriginKm
                                  .toFixed(2)
                                  .replace(".", ",")}{" "}
                                km
                              </strong>{" "}
                              · Combustível alocado:{" "}
                              <strong>
                                {formatCurrency(sf.allocatedFuelCostBRL)}
                              </strong>
                              {sf.extraStopCostBRL > 0
                                ? ` + R$ ${sf.extraStopCostBRL
                                    .toFixed(2)
                                    .replace(".", ",")} fixo`
                                : ""}
                            </p>
                          </div>
                        </div>

                        {/* Reorder Up/Down + Single Stop GPS */}
                        <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
                          <button
                            type="button"
                            disabled={posIdx === 0}
                            onClick={() => moveStopInSequence(posIdx, -1)}
                            title="Subir na ordem de entrega"
                            className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center disabled:opacity-35"
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            type="button"
                            disabled={
                              posIdx === computedSummary.stopFees.length - 1
                            }
                            onClick={() => moveStopInSequence(posIdx, 1)}
                            title="Descer na ordem de entrega"
                            className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center disabled:opacity-35"
                          >
                            <ArrowDown size={14} />
                          </button>
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${node.lat},${node.lon}&travelmode=driving`}
                            target="_blank"
                            rel="noreferrer"
                            className="h-8 px-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-[11px] font-extrabold inline-flex items-center gap-1"
                          >
                            <MapPin size={12} /> GPS
                          </a>
                        </div>
                      </div>

                      {/* Fee Input + Apply + Send WhatsApp Bill */}
                      <div className="pt-2.5 border-t border-slate-200/80 flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <div>
                            <label className="block text-[10px] font-extrabold text-slate-600 uppercase">
                              Taxa de Entrega (R$)
                            </label>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <input
                                type="text"
                                inputMode="decimal"
                                value={customFeesByOrder[sf.orderId] ?? ""}
                                onChange={(e) =>
                                  setCustomFeesByOrder((prev) => ({
                                    ...prev,
                                    [sf.orderId]: e.target.value,
                                  }))
                                }
                                className="w-24 h-9 px-2.5 rounded-xl border border-slate-300 bg-white font-mono text-sm font-extrabold text-slate-900"
                              />
                              {!feeIsAppliedOnOrder && (
                                <button
                                  type="button"
                                  disabled={applyingFees}
                                  onClick={() => handleApplyAllFees(sf.orderId)}
                                  className="h-9 px-3 rounded-xl bg-brand-leaf hover:bg-brand-emerald text-white text-xs font-extrabold"
                                >
                                  Salvar Taxa
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="text-[11px] text-slate-600 pl-1">
                            <div>
                              Sugerida honesta:{" "}
                              <strong className="font-mono text-brand-leaf">
                                {formatCurrency(sf.suggestedFeeBRL)}
                              </strong>{" "}
                              <span className="text-slate-400">
                                (exato {formatCurrency(sf.rawSuggestedFeeBRL)})
                              </span>
                            </div>
                            {qualifiesFree && (
                              <div className="text-emerald-700 font-bold">
                                🎁 Atingiu pedido mínimo p/ frete grátis (
                                {formatCurrency(freeMin!)})
                              </div>
                            )}
                            <div className="font-mono text-slate-800">
                              Frutas {formatCurrency(previewTotals.itemsSubtotal)}{" "}
                              + Taxa {formatCurrency(typedFeeVal)} ={" "}
                              <strong>
                                Conta Total {formatCurrency(previewTotals.total)}
                              </strong>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCopyBillWithFee(order)}
                            className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5"
                          >
                            {copiedId === order.id ? (
                              <Check size={13} />
                            ) : (
                              <Copy size={13} />
                            )}
                            {copiedId === order.id ? "Copiado!" : "Copiar Conta"}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              handleSendWhatsAppWithAppliedOrTypedFee(order)
                            }
                            className="h-9 px-3.5 rounded-xl bg-[#1FAF5A] hover:bg-[#17944A] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-2xs"
                          >
                            <Send size={13} />
                            Enviar Conta + Taxa no WhatsApp
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Return Leg to Base (if includeReturn is checked) */}
              {includeReturn &&
                computedSummary.legs.some((l) => l.isReturnLeg) && (() => {
                  const retLeg = computedSummary.legs.find(
                    (l) => l.isReturnLeg
                  )!;
                  return (
                    <div className="space-y-1.5">
                      <div className="ml-4 pl-3 border-l-2 border-dashed border-slate-400 py-1 flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-300 text-slate-800 font-extrabold font-mono">
                          🏠 +{retLeg.distanceKm.toFixed(2).replace(".", ",")} km
                          (~{retLeg.durationMin} min)
                        </span>
                        <span className="text-slate-500">
                          retorno para a base · Gasolina da volta:{" "}
                          <strong className="font-mono text-slate-700">
                            {formatCurrency(retLeg.fuelCostBRL)}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold">
                        <span>🏁</span>
                        <span>Chegada de volta à Base da Feira da Bibi</span>
                      </div>
                    </div>
                  );
                })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
