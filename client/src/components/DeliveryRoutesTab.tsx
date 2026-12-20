import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Box,
  Calculator,
  Car,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Copy,
  DollarSign,
  ExternalLink,
  FileDown,
  Fuel,
  Loader2,
  MapPin,
  Navigation,
  Pencil,
  PictureInPicture2,
  Pin,
  Play,
  Plus,
  Route,
  Save,
  Send,
  Share2,
  Snowflake,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  computeOrderTotals,
  DELIVERY_SHIFT_LABELS,
  DELIVERY_SHIFTS,
  DeliveryShift,
  FairCycle,
  FeeRoundingMode,
  FeeSplitMode,
  Order,
  PreferredNavApp,
  roundCurrency,
  SALE_UNIT_SHORT,
} from "@shared/schema";
import {
  launchExternalGpsNavigation,
  openDeliveryPictureInPicture,
  saveActiveDeliverySession,
} from "@/lib/activeDeliverySession";
import { exportRouteManifestPdf } from "@/lib/routePdfAndStatusCard";
import {
  computeRouteMetricsAndFairFees,
  OptimizeRouteResponse,
  QuickFreightQuoteResponse,
  RouteGeoNode,
  summarizeOrderFragility,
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
// PURE REACT + OPENSTREETMAP SLIPPY TILE & SVG ROUTE MAP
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
        const wrappedTx =
          ((tx % (maxTileIndex + 1)) + (maxTileIndex + 1)) %
          (maxTileIndex + 1);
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

            {orderedStopIndices.map((nodeIdx, posIdx) => {
              const n = nodes[nodeIdx];
              if (!n) return null;
              const [x, y] = project(n.lat, n.lon);
              return (
                <g
                  key={n.orderId || nodeIdx}
                  transform={`translate(${x}, ${y})`}
                >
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
        <span className="text-red-600">
          ● 1..{orderedStopIndices.length} Entregas
        </span>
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
  // Vehicle, Fuel, ETA & Free-Delivery Radius Settings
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
  const [departureTime, setDepartureTime] = useState(
    state.settings.defaultDepartureTime || "14:00"
  );
  const [avgStopMinStr, setAvgStopMinStr] = useState(
    String(state.settings.avgStopMinutes ?? 4)
  );
  const [freeMaxKmStr, setFreeMaxKmStr] = useState(
    state.settings.freeDeliveryMaxKm
      ? String(state.settings.freeDeliveryMaxKm).replace(".", ",")
      : ""
  );

  // Quick Standalone Freight Quote Simulator
  const [showQuickQuote, setShowQuickQuote] = useState(false);
  const [quoteAddr, setQuoteAddr] = useState("");
  const [quoteNeigh, setQuoteNeigh] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [quoteResult, setQuoteResult] =
    useState<QuickFreightQuoteResponse | null>(null);

  // Learned Neighborhood Fee Table Drawer
  const [showNeighTable, setShowNeighTable] = useState(false);
  const [newNeighName, setNewNeighName] = useState("");
  const [newNeighKm, setNewNeighKm] = useState("");
  const [newNeighFee, setNewNeighFee] = useState("");

  // Shift & Multi-Trip Selection
  const [shiftFilter, setShiftFilter] = useState<DeliveryShift | "all">("all");
  const [tripCapacityStr, setTripCapacityStr] = useState("5");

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

  const visibleDeliveryOrders = useMemo(() => {
    if (shiftFilter === "all") return deliveryOrders;
    return deliveryOrders.filter(
      (o) => (o.deliveryShift || "any") === shiftFilter
    );
  }, [deliveryOrders, shiftFilter]);

  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>(() =>
    deliveryOrders.filter((o) => o.status !== "delivered").map((o) => o.id)
  );

  useEffect(() => {
    setSelectedOrderIds(
      deliveryOrders.filter((o) => o.status !== "delivered").map((o) => o.id)
    );
    setRouteData(null);
    setManualStopOrder(null);
  }, [activeFair.id]);

  // Inline address & GPS Pin editor
  const [editingAddrOrderId, setEditingAddrOrderId] = useState<string | null>(
    null
  );
  const [editAddrText, setEditAddrText] = useState("");
  const [editNeighText, setEditNeighText] = useState("");
  const [editPinLinkText, setEditPinLinkText] = useState("");
  const [savingAddr, setSavingAddr] = useState(false);

  // "Começar Entregas" GPS Launcher Modal
  const [startRunModalOpen, setStartRunModalOpen] = useState(false);
  const [preferredNavApp, setPreferredNavApp] = useState<PreferredNavApp>(
    state.settings.preferredNavApp || "waze"
  );
  const [exportingRoutePdf, setExportingRoutePdf] = useState(false);

  // Calculated Route Result + Trunk Guide + Street Driver Mode
  const [calculating, setCalculating] = useState(false);
  const [routeData, setRouteData] = useState<OptimizeRouteResponse | null>(
    null
  );
  const [manualStopOrder, setManualStopOrder] = useState<number[] | null>(null);
  const [showTrunkGuide, setShowTrunkGuide] = useState(false);
  const [driverModeOpen, setDriverModeOpen] = useState(false);
  const [driverStopPos, setDriverStopPos] = useState(0);

  // Custom editable fees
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
  const avgStopMinutes = Math.max(0, parseDecimalInput(avgStopMinStr) ?? 4);
  const freeMaxKm = freeMaxKmStr.trim() ? parseDecimalInput(freeMaxKmStr) : null;
  const pureFuelCostPerKm = roundCurrency(fuelPrice / kmPerLiter);

  const activeOrderedStopIndices =
    manualStopOrder || routeData?.optimalStopNodeIndices || [];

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
      departureTimeHHMM: departureTime,
      avgStopMinutes,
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
    departureTime,
    avgStopMinutes,
  ]);

  // Sync suggested fees (accounting for freeDeliveryMinOrder + freeDeliveryMaxKm!)
  useEffect(() => {
    if (!computedSummary) return;
    const nextMap: Record<string, string> = {};
    const freeMin = state.settings.freeDeliveryMinOrder;

    for (const sf of computedSummary.stopFees) {
      const ord = deliveryOrders.find((o) => o.id === sf.orderId);
      const ordSubtotal = ord
        ? computeOrderTotals(ord, avgCostByFruitId).itemsSubtotal
        : 0;
      const meetsMinOrder =
        freeMin !== null && freeMin > 0 && ordSubtotal >= freeMin;

      let val = sf.suggestedFeeBRL;
      if (meetsMinOrder) {
        if (!freeMaxKm || freeMaxKm <= 0 || sf.directFromOriginKm <= freeMaxKm) {
          val = 0;
        } else {
          const excessRatio =
            (sf.directFromOriginKm - freeMaxKm) / sf.directFromOriginKm;
          val = Math.max(1, roundCurrency(sf.suggestedFeeBRL * excessRatio));
        }
      }
      nextMap[sf.orderId] = val.toFixed(2).replace(".", ",");
    }
    setCustomFeesByOrder(nextMap);
  }, [
    computedSummary,
    state.settings.freeDeliveryMinOrder,
    freeMaxKm,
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

  function handleSelectBatchTrip(tripIndex: number) {
    const cap = Math.max(1, Math.round(parseDecimalInput(tripCapacityStr) ?? 5));
    const pendingPool = visibleDeliveryOrders.filter(
      (o) => o.status !== "delivered"
    );
    const slice = pendingPool.slice(tripIndex * cap, (tripIndex + 1) * cap);
    if (slice.length === 0) {
      notify("Não há entregas pendentes nessa faixa.", "error");
      return;
    }
    setSelectedOrderIds(slice.map((o) => o.id));
    notify(
      `Selecionadas ${slice.length} entregas para a Viagem ${tripIndex + 1}!`
    );
  }

  async function handleChangeOrderShift(orderId: string, shift: DeliveryShift) {
    try {
      await apiRequest(`/api/admin/orders/${orderId}`, {
        method: "PATCH",
        body: JSON.stringify({ deliveryShift: shift }),
      });
      await onRefresh();
    } catch (err: any) {
      notify(err?.message || "Erro ao mudar turno.", "error");
    }
  }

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
          defaultDepartureTime: departureTime.trim(),
          avgStopMinutes,
          freeDeliveryMaxKm: freeMaxKm,
        }),
      });
      await onRefresh();
      notify("Dados do carro, horários e regras de frete salvos!");
    } catch (err: any) {
      notify(err?.message || "Erro ao salvar configurações.", "error");
    }
  }

  async function handleRunQuickQuote(e: React.FormEvent) {
    e.preventDefault();
    if (!quoteAddr.trim() && !quoteNeigh.trim()) {
      notify("Digite a rua, CEP ou bairro do cliente.", "error");
      return;
    }
    setQuoting(true);
    try {
      const res = await apiRequest<QuickFreightQuoteResponse>(
        "/api/admin/routes/quote",
        {
          method: "POST",
          body: JSON.stringify({
            address: quoteAddr.trim(),
            neighborhood: quoteNeigh.trim(),
            originAddress: originAddress.trim(),
            defaultCity: defaultCity.trim(),
            kmPerLiter,
            fuelPricePerLiter: fuelPrice,
            includeReturn,
            extraFeePerStop: extraPerStop,
            rounding: roundingMode,
          }),
        }
      );
      setQuoteResult(res);
    } catch (err: any) {
      notify(err?.message || "Erro ao cotar frete.", "error");
    } finally {
      setQuoting(false);
    }
  }

  async function handleSaveNeighborhoodRule(e: React.FormEvent) {
    e.preventDefault();
    const fee = parseDecimalInput(newNeighFee);
    if (!newNeighName.trim() || fee === null || fee < 0) {
      notify("Informe o nome do bairro e o valor da taxa.", "error");
      return;
    }
    try {
      await apiRequest("/api/admin/routes/neighborhood-fees", {
        method: "POST",
        body: JSON.stringify({
          neighborhood: newNeighName.trim(),
          avgKm: parseDecimalInput(newNeighKm) || 0,
          suggestedFee: fee,
        }),
      });
      setNewNeighName("");
      setNewNeighKm("");
      setNewNeighFee("");
      await onRefresh();
      notify("Taxa fixa do bairro salva no Cardápio Online!");
    } catch (err: any) {
      notify(err?.message || "Erro ao salvar bairro.", "error");
    }
  }

  async function handleDeleteNeighborhoodRule(key: string) {
    try {
      await apiRequest(
        `/api/admin/routes/neighborhood-fees/${encodeURIComponent(key)}`,
        { method: "DELETE" }
      );
      await onRefresh();
      notify("Bairro removido da tabela.");
    } catch (err: any) {
      notify(err?.message || "Erro ao remover bairro.", "error");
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
      if (editPinLinkText.trim()) {
        await apiRequest("/api/admin/routes/pin-stop", {
          method: "POST",
          body: JSON.stringify({
            orderId,
            rawLocation: editPinLinkText.trim(),
          }),
        });
      }
      await onRefresh();
      setEditingAddrOrderId(null);
      setEditPinLinkText("");
      notify(
        editPinLinkText.trim()
          ? "Endereço e pino exato do mapa salvos no cliente!"
          : "Endereço do cliente atualizado!"
      );
    } catch (err: any) {
      notify(err?.message || "Erro ao salvar endereço.", "error");
    } finally {
      setSavingAddr(false);
    }
  }

  async function handleClearOrderPin(orderId: string) {
    try {
      await apiRequest("/api/admin/routes/pin-stop", {
        method: "POST",
        body: JSON.stringify({ orderId, clear: true }),
      });
      await onRefresh();
      notify("Pino fixo removido deste cliente.");
    } catch (err: any) {
      notify(err?.message || "Erro ao remover pino.", "error");
    }
  }

  async function handleStartDeliveriesRun(
    chosenApp: PreferredNavApp,
    withFloatingPip: boolean
  ) {
    if (!routeData || !computedSummary || computedSummary.stopFees.length === 0) {
      return;
    }
    setPreferredNavApp(chosenApp);
    apiRequest("/api/admin/settings", {
      method: "PATCH",
      body: JSON.stringify({ preferredNavApp: chosenApp }),
    }).catch(() => {});

    const stops = computedSummary.stopFees
      .map((sf) => {
        const n = routeData.nodes[sf.nodeIndex];
        if (!n) return null;
        return {
          orderId: sf.orderId,
          stopNumber: sf.stopNumber,
          lat: n.lat,
          lon: n.lon,
          etaHHMM: sf.etaHHMM,
        };
      })
      .filter(Boolean) as Array<{
      orderId: string;
      stopNumber: number;
      lat: number;
      lon: number;
      etaHHMM?: string | null;
    }>;

    if (stops.length === 0) return;

    const firstUndelivered = stops.findIndex((st) => {
      const ord = deliveryOrders.find((o) => o.id === st.orderId);
      return ord && ord.status !== "delivered";
    });
    const startIdx = firstUndelivered >= 0 ? firstUndelivered : 0;
    const firstStop = stops[startIdx];
    const firstOrder = deliveryOrders.find((o) => o.id === firstStop.orderId);

    saveActiveDeliverySession({
      fairId: activeFair.id,
      startedAt: new Date().toISOString(),
      navApp: chosenApp,
      currentIndex: startIdx,
      stops,
    });

    setStartRunModalOpen(false);

    if (withFloatingPip && firstOrder) {
      const totals = computeOrderTotals(firstOrder, avgCostByFruitId);
      const frag = summarizeOrderFragility(firstOrder.items);
      const fragileBadge = [
        frag.hasThermal ? "❄️ Caixa Térmica" : "",
        frag.hasFragile ? "🍓 Frágil" : "",
      ]
        .filter(Boolean)
        .join(" • ");

      await openDeliveryPictureInPicture(
        {
          stopIndex: startIdx,
          totalStops: stops.length,
          customerName: firstOrder.customerName,
          addressLine: [firstOrder.address, firstOrder.neighborhood]
            .filter(Boolean)
            .join(" · "),
          etaHHMM: firstStop.etaHHMM,
          isPaid: firstOrder.paymentStatus === "paid",
          totalAmountBRL: totals.total,
          delivered: firstOrder.status === "delivered",
          navApp: chosenApp,
          fragileBadge: fragileBadge || undefined,
        },
        {
          onOpenGps: () =>
            launchExternalGpsNavigation(
              chosenApp,
              firstStop.lat,
              firstStop.lon
            ),
          onNotifyOnWay: () =>
            handleSendOnMyWayWhatsApp(
              firstOrder,
              firstStop.stopNumber,
              firstStop.etaHHMM || null
            ),
          onMarkPaid: () => handleDriverMarkPaid(firstOrder),
          onDeliveredAndNext: () => handleDriverMarkDeliveredAndNext(firstOrder),
          onPrev: () => {},
          onNext: () => {},
        }
      );
    }

    // Redirect straight to Waze or Google Maps native app with turn-by-turn route!
    launchExternalGpsNavigation(chosenApp, firstStop.lat, firstStop.lon);
    notify(
      `🚀 Entregas iniciadas no ${
        chosenApp === "waze" ? "Waze" : "Google Maps"
      }! O botão flutuante da Feira da Bibi já está ativo.`
    );
  }

  async function handleExportRoutePdf() {
    if (!computedSummary || !routeData) return;
    setExportingRoutePdf(true);
    try {
      const ordersById: Record<string, Order> = {};
      const appliedFeesByOrderId: Record<string, number> = {};
      for (const ord of deliveryOrders) {
        ordersById[ord.id] = ord;
        appliedFeesByOrderId[ord.id] =
          parseDecimalInput(customFeesByOrder[ord.id] || "") ?? ord.deliveryFee;
      }
      await exportRouteManifestPdf({
        storeName: state.settings.storeName,
        fair: activeFair,
        originAddress: routeData.nodes[0]?.address || originAddress,
        departureTime,
        summary: computedSummary,
        ordersById,
        appliedFeesByOrderId,
      });
      notify("📄 Folha de Rota (PDF) baixada com sucesso!");
    } catch (err: any) {
      notify(err?.message || "Erro ao gerar PDF da rota.", "error");
    } finally {
      setExportingRoutePdf(false);
    }
  }

  function handleShareRouteWithDriverWhatsApp() {
    if (!computedSummary || !routeData) return;
    const lines: string[] = [
      `🚚 *ROTEIRO DE ENTREGAS — ${state.settings.storeName.toUpperCase()}*`,
      `📅 ${activeFair.name} · Saída: *${departureTime || "--:--"}* · Total: *${computedSummary.totalDistanceKm
        .toFixed(1)
        .replace(".", ",")} km*`,
      "",
    ];

    computedSummary.stopFees.forEach((sf) => {
      const node = routeData.nodes[sf.nodeIndex];
      const ord = deliveryOrders.find((o) => o.id === sf.orderId);
      if (!node || !ord) return;
      const totals = computeOrderTotals(ord, avgCostByFruitId);
      const frag = summarizeOrderFragility(ord.items);
      const care = [
        frag.hasThermal ? "❄️ Térmica" : "",
        frag.hasFragile ? "🍓 Frágil" : "",
      ]
        .filter(Boolean)
        .join(" / ");
      const wazeLink = `https://waze.com/ul?ll=${node.lat},${node.lon}&navigate=yes`;
      const payTxt =
        ord.paymentStatus === "paid"
          ? "✅ PAGO"
          : `💰 COBRAR ${formatCurrency(totals.total)}`;

      lines.push(
        `*#${sf.stopNumber} — ${ord.customerName}*${
          sf.etaHHMM ? ` (~${sf.etaHHMM})` : ""
        }`
      );
      lines.push(
        `📍 ${ord.address}${ord.neighborhood ? ` - ${ord.neighborhood}` : ""}`
      );
      if (ord.customerPhone) lines.push(`📞 ${ord.customerPhone}`);
      lines.push(
        `${payTxt}${care ? ` · ${care}` : ""} · ${
          ord.items.filter((i) => !i.outOfStock).length
        } itens`
      );
      lines.push(`🧭 Waze: ${wazeLink}`);
      lines.push("");
    });

    const fullText = lines.join("\n").trim();
    navigator.clipboard.writeText(fullText);
    window.open(
      `https://wa.me/?text=${encodeURIComponent(fullText)}`,
      "_blank",
      "noopener,noreferrer"
    );
    notify("📲 Roteiro completo copiado e aberto para enviar ao entregador!");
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
            defaultDepartureTime: departureTime.trim(),
            avgStopMinutes,
          }),
        }
      );
      setRouteData(res);
      setManualStopOrder(null);
      setDriverStopPos(0);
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
    if (targetIdx < 0 || targetIdx >= activeOrderedStopIndices.length) {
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
        directKm: s.directFromOriginKm,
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
          ? "Taxa de entrega aplicada ao pedido!"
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

  function buildOnMyWayWhatsAppText(
    order: Order,
    stopNumber: number,
    etaHHMM: string | null
  ): string {
    const firstName = order.customerName.trim().split(/\s+/)[0] || "cliente";
    const etaPart = etaHHMM
      ? ` Nossa previsão de chegada aí é por volta de *${etaHHMM}*.`
      : "";
    return `Olá, *${firstName}*! 🚗🍃 Já saímos com suas frutas fresquinhas da *${state.settings.storeName}*! Sua entrega é a nossa *${stopNumber}ª parada* desta rota.${etaPart} Até já!`;
  }

  function handleSendOnMyWayWhatsApp(
    order: Order,
    stopNumber: number,
    etaHHMM: string | null
  ) {
    const msg = buildOnMyWayWhatsAppText(order, stopNumber, etaHHMM);
    const opened = openWhatsAppChat(order.customerPhone, msg);
    if (!opened) {
      navigator.clipboard.writeText(msg).then(() => {
        notify(
          `Cliente sem DDD — aviso de chegada de ${order.customerName} copiado!`
        );
      });
    }
  }

  async function handleDriverMarkPaid(order: Order) {
    try {
      await apiRequest(`/api/admin/orders/${order.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          paymentStatus: order.paymentStatus === "paid" ? "unpaid" : "paid",
          paymentMethod: order.paymentStatus === "paid" ? null : "pix",
        }),
      });
      await onRefresh();
      notify(`Status de pagamento de ${order.customerName} atualizado!`);
    } catch (err: any) {
      notify(err?.message || "Erro ao atualizar pagamento.", "error");
    }
  }

  async function handleDriverMarkDeliveredAndNext(order: Order) {
    try {
      await apiRequest(`/api/admin/orders/${order.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "delivered" }),
      });
      await onRefresh();
      if (
        computedSummary &&
        driverStopPos < computedSummary.stopFees.length - 1
      ) {
        setDriverStopPos((p) => p + 1);
        notify(`✅ ${order.customerName} entregue! Avançando p/ próxima parada.`);
      } else {
        notify(`🏁 Última parada (${order.customerName}) entregue! Rota concluída!`);
      }
    } catch (err: any) {
      notify(err?.message || "Erro ao registrar entrega.", "error");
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

  const totalSavedOnOrdersFeesBRL = useMemo(() => {
    if (!computedSummary) return 0;
    let sum = 0;
    for (const s of computedSummary.stopFees) {
      const ord = deliveryOrders.find((o) => o.id === s.orderId);
      if (ord) sum += ord.deliveryFee || 0;
    }
    return roundCurrency(sum);
  }, [computedSummary, deliveryOrders]);

  const alreadyLoggedRouteFuelToday = useMemo(() => {
    return state.expenses.some(
      (e) =>
        e.fairId === activeFair.id &&
        e.category === "freight" &&
        e.description.toLowerCase().includes("rota de entregas")
    );
  }, [state.expenses, activeFair.id]);

  const googleMapsUrl = buildFullGoogleMapsRouteUrl();
  const learnedNeighList = state.neighborhoodFees || [];
  const pendingInShiftCount = visibleDeliveryOrders.filter(
    (o) => o.status !== "delivered"
  ).length;
  const tripCap = Math.max(1, Math.round(parseDecimalInput(tripCapacityStr) ?? 5));
  const totalTripsCount = Math.ceil(pendingInShiftCount / tripCap);

  return (
    <div className="space-y-5">
      {/* 1. HEADER + ACTION SHORTCUTS (QUICK QUOTE & NEIGHBORHOOD TABLE) */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-brand-leaf text-white flex items-center justify-center shrink-0 shadow-xs">
              <Route size={20} />
            </div>
            <div>
              <h2 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
                Roteirizador de Entregas, ETA & Taxa Justa
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Melhor rota real, distância entre paradas, previsão de chegada,
                modo motorista, guia do porta-malas e taxa honesta no WhatsApp.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setShowQuickQuote((v) => !v)}
              className={`h-9 px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition ${
                showQuickQuote
                  ? "bg-amber-500 text-white border-amber-500"
                  : "border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100"
              }`}
            >
              <Zap size={14} />
              Cotar Frete Avulso
            </button>

            <button
              type="button"
              onClick={() => setShowNeighTable((v) => !v)}
              className={`h-9 px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition ${
                showNeighTable
                  ? "bg-brand-leaf text-white border-brand-leaf"
                  : "border-slate-200 hover:bg-slate-50 text-slate-700"
              }`}
            >
              <MapPin size={14} className="text-brand-leaf" />
              Tabela Bairros ({learnedNeighList.length})
            </button>

            <button
              type="button"
              onClick={handleSaveVehicleSettings}
              className="h-9 px-3.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-extrabold flex items-center gap-1.5 transition"
            >
              <Save size={14} className="text-brand-leaf" />
              Salvar Padrões
            </button>
          </div>
        </div>

        {/* COLLAPSIBLE: QUICK STANDALONE FREIGHT QUOTE SIMULATOR */}
        {showQuickQuote && (
          <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-extrabold text-sm text-amber-950 flex items-center gap-1.5">
                  <Zap size={15} className="text-amber-600" />
                  Simulador Rápido de Frete p/ Cliente no WhatsApp
                </h3>
                <p className="text-xs text-amber-900/80">
                  Cliente perguntou quanto custa a entrega antes de pedir? Digite
                  a rua, CEP ou bairro abaixo (ou pergunte na Bibi IA!).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickQuote(false)}
                className="p-1 rounded-lg text-amber-900 hover:bg-amber-100"
              >
                <X size={16} />
              </button>
            </div>

            <form
              onSubmit={handleRunQuickQuote}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2"
            >
              <input
                type="text"
                value={quoteAddr}
                onChange={(e) => setQuoteAddr(e.target.value)}
                placeholder="Rua, Número ou CEP (ex: Rua Padre Valdevino, 500)"
                className="sm:col-span-6 h-10 px-3 rounded-xl border border-amber-300 bg-white text-xs font-semibold"
              />
              <input
                type="text"
                value={quoteNeigh}
                onChange={(e) => setQuoteNeigh(e.target.value)}
                placeholder="Bairro (ex: Aldeota)"
                className="sm:col-span-3 h-10 px-3 rounded-xl border border-amber-300 bg-white text-xs font-semibold"
              />
              <button
                type="submit"
                disabled={quoting}
                className="sm:col-span-3 h-10 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5"
              >
                {quoting ? (
                  <>
                    <Loader2 size={14} className="animate-spin" /> Calculando...
                  </>
                ) : (
                  <>
                    <Calculator size={14} /> Calcular Frete
                  </>
                )}
              </button>
            </form>

            {quoteResult && (
              <div className="rounded-xl bg-white border border-amber-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <p className="font-bold text-slate-900">
                    📍 {quoteResult.resolvedDisplayName}
                  </p>
                  <p className="text-slate-600 font-mono">
                    Distância:{" "}
                    <strong>
                      {quoteResult.oneWayKm.toFixed(2).replace(".", ",")} km
                    </strong>{" "}
                    (~{quoteResult.oneWayMin} min) · Gasolina ida/volta:{" "}
                    <strong>
                      {formatCurrency(quoteResult.fuelCostRoundTripBRL)}
                    </strong>
                  </p>
                  <p className="text-sm font-extrabold text-brand-leaf">
                    Taxa Sugerida Honesta:{" "}
                    {formatCurrency(quoteResult.suggestedFeeBRL)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(quoteResult.whatsappQuoteText);
                    notify("Resposta pronta para o cliente copiada!");
                  }}
                  className="h-9 px-3.5 rounded-xl bg-[#1FAF5A] hover:bg-[#17944A] text-white text-xs font-extrabold flex items-center gap-1.5 shrink-0"
                >
                  <Copy size={13} />
                  Copiar Resposta p/ WhatsApp
                </button>
              </div>
            )}
          </div>
        )}

        {/* COLLAPSIBLE: LEARNED NEIGHBORHOOD TABLE + FREE DELIVERY MAX KM */}
        {showNeighTable && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display font-extrabold text-sm text-emerald-950">
                  🏘️ Tabela Automática de Frete por Bairro (Cardápio Online)
                </h3>
                <p className="text-emerald-900/80">
                  Sempre que você calcula rotas, o sistema aprende a distância e
                  a taxa média de cada bairro para preencher sozinho quando o
                  cliente faz pedido no link! Você também pode fixar valores
                  abaixo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNeighTable(false)}
                className="p-1 rounded-lg text-emerald-900 hover:bg-emerald-100"
              >
                <X size={16} />
              </button>
            </div>

            <form
              onSubmit={handleSaveNeighborhoodRule}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2"
            >
              <input
                type="text"
                value={newNeighName}
                onChange={(e) => setNewNeighName(e.target.value)}
                placeholder="Nome do Bairro (ex: Conjunto Ceará)"
                className="sm:col-span-5 h-9 px-3 rounded-xl border border-emerald-300 bg-white text-xs font-semibold"
              />
              <input
                type="text"
                inputMode="decimal"
                value={newNeighKm}
                onChange={(e) => setNewNeighKm(e.target.value)}
                placeholder="Km médio (opc.)"
                className="sm:col-span-3 h-9 px-3 rounded-xl border border-emerald-300 bg-white text-xs font-mono"
              />
              <input
                type="text"
                inputMode="decimal"
                value={newNeighFee}
                onChange={(e) => setNewNeighFee(e.target.value)}
                placeholder="Taxa R$ (ex: 5,00)"
                className="sm:col-span-2 h-9 px-3 rounded-xl border border-emerald-300 bg-white text-xs font-mono font-bold"
              />
              <button
                type="submit"
                className="sm:col-span-2 h-9 px-3 rounded-xl bg-brand-leaf text-white font-extrabold flex items-center justify-center gap-1"
              >
                <Plus size={13} /> Fixar
              </button>
            </form>

            {learnedNeighList.length === 0 ? (
              <p className="text-slate-500 italic">
                Nenhum bairro aprendido ainda — calcule sua primeira rota ou fixe
                um bairro acima!
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto">
                {learnedNeighList.map((n) => (
                  <div
                    key={n.key}
                    className="rounded-xl bg-white border border-emerald-200/80 px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-slate-900 block truncate">
                        {n.neighborhood}
                        {n.manualOverride && (
                          <span className="ml-1 text-[9px] px-1 py-0.2 rounded bg-emerald-100 text-emerald-800">
                            Fixado
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">
                        ~{n.avgKm.toFixed(1).replace(".", ",")} km →{" "}
                        <strong className="text-brand-leaf">
                          {formatCurrency(n.suggestedFee)}
                        </strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteNeighborhoodRule(n.key)}
                      className="p-1 text-slate-400 hover:text-rose-600"
                      title="Remover bairro"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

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

        {/* ETA Departure Clock + Fairness Formula + Free Delivery Max Km */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 items-end">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              🕒 Horário de Saída
            </label>
            <input
              type="time"
              value={departureTime}
              onChange={(e) => setDepartureTime(e.target.value)}
              className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-mono font-extrabold text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              ⏱️ Min. na porta/cliente
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={avgStopMinStr}
              onChange={(e) => setAvgStopMinStr(e.target.value)}
              placeholder="4"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-800"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Divisão Honesta da Taxa
            </label>
            <select
              value={splitMode}
              onChange={(e) => setSplitMode(e.target.value as FeeSplitMode)}
              className="w-full h-10 px-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800"
            >
              <option value="proportional">Proporcional (Rota real)</option>
              <option value="direct">Individual (Base ↔ Casa)</option>
              <option value="equal">Divisão igual</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Adicional fixo/parada (R$)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={extraPerStopStr}
              onChange={(e) => setExtraPerStopStr(e.target.value)}
              placeholder="0,00"
              className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-800"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Arredondamento
            </label>
            <select
              value={roundingMode}
              onChange={(e) =>
                setRoundingMode(e.target.value as FeeRoundingMode)
              }
              className="w-full h-10 px-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800"
            >
              <option value="0.5">Múltiplos R$ 0,50</option>
              <option value="1">Inteiro R$ 1,00</option>
              <option value="exact">Centavos exatos</option>
            </select>
          </div>

          <div>
            <label
              className="block text-[11px] font-bold text-slate-600 mb-1"
              title="Se houver frete grátis acima de R$ X, limita a gratuidade total até esse raio em km; acima disso cobra só o excedente!"
            >
              Raio Máx. Frete Grátis (km)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={freeMaxKmStr}
              onChange={(e) => setFreeMaxKmStr(e.target.value)}
              placeholder="Sem limite (ex: 5)"
              className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-800"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/70 border border-emerald-200 rounded-xl px-3.5 py-2 text-xs">
          <label className="inline-flex items-center gap-2 font-extrabold text-emerald-950 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeReturn}
              onChange={(e) => setIncludeReturn(e.target.checked)}
              className="rounded text-brand-leaf focus:ring-brand-leaf"
            />
            <span>Incluir retorno para a base no cálculo da rota e gasolina</span>
          </label>
          <span className="font-mono text-emerald-900">
            Custo puro do carro:{" "}
            <strong>{formatCurrency(pureFuelCostPerKm)}/km</strong>
          </span>
        </div>
      </div>

      {/* 2. SHIFT FILTER + MULTI-TRIP SPLITTER + DELIVERY ORDERS */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900">
              Entregas a Domicílio ({visibleDeliveryOrders.length} de{" "}
              {deliveryOrders.length})
            </h3>
            <p className="text-xs text-slate-500">
              Filtre por turno (Manhã/Tarde/Noite) ou divida em viagens conforme
              a capacidade do carro.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {visibleDeliveryOrders.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setSelectedOrderIds(
                    selectedOrderIds.length === visibleDeliveryOrders.length
                      ? []
                      : visibleDeliveryOrders.map((o) => o.id)
                  )
                }
                className="h-10 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700"
              >
                {selectedOrderIds.length === visibleDeliveryOrders.length
                  ? "Desmarcar"
                  : "Marcar turno"}
              </button>
            )}

            <button
              type="button"
              disabled={calculating || selectedOrderIds.length === 0}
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
                  <span>Calcular Melhor Rota ({selectedOrderIds.length})</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Shift Filter Pills + Multi-Trip Batch Selector */}
        {deliveryOrders.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1 border-t border-slate-100">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {(["all", ...DELIVERY_SHIFTS] as const).map((sh) => {
                const count =
                  sh === "all"
                    ? deliveryOrders.length
                    : deliveryOrders.filter(
                        (o) => (o.deliveryShift || "any") === sh
                      ).length;
                return (
                  <button
                    key={sh}
                    type="button"
                    onClick={() => {
                      setShiftFilter(sh);
                      const nextOrders =
                        sh === "all"
                          ? deliveryOrders
                          : deliveryOrders.filter(
                              (o) => (o.deliveryShift || "any") === sh
                            );
                      setSelectedOrderIds(
                        nextOrders
                          .filter((o) => o.status !== "delivered")
                          .map((o) => o.id)
                      );
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-extrabold shrink-0 transition ${
                      shiftFilter === sh
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {sh === "all" ? "Todos os Turnos" : DELIVERY_SHIFT_LABELS[sh]}{" "}
                    ({count})
                  </button>
                );
              })}
            </div>

            {pendingInShiftCount > 2 && (
              <div className="flex items-center gap-1.5 flex-wrap text-xs">
                <span className="text-slate-500 font-bold">
                  Cabem no carro:
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={tripCapacityStr}
                  onChange={(e) => setTripCapacityStr(e.target.value)}
                  className="w-12 h-8 px-2 rounded-lg border border-slate-300 text-center font-mono font-bold"
                />
                {Array.from({ length: totalTripsCount }, (_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectBatchTrip(idx)}
                    className="h-8 px-2.5 rounded-lg bg-sky-50 border border-sky-200 hover:bg-sky-100 text-sky-900 font-extrabold text-[11px]"
                  >
                    Viagem {idx + 1}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {visibleDeliveryOrders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-xs sm:text-sm text-slate-500">
            Nenhuma entrega encontrada neste turno.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {visibleDeliveryOrders.map((ord) => {
              const checked = selectedOrderIds.includes(ord.id);
              const missingAddr =
                !ord.address.trim() && !ord.neighborhood.trim();
              const isEditingAddr = editingAddrOrderId === ord.id;
              const ordTotals = computeOrderTotals(ord, avgCostByFruitId);
              const fragility = summarizeOrderFragility(ord.items);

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
                          {fragility.hasThermal ? (
                            <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded bg-sky-100 text-sky-900">
                              ❄️ Térmica
                            </span>
                          ) : fragility.hasFragile ? (
                            <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-900">
                              🍓 Frágil
                            </span>
                          ) : null}
                          <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-white border border-slate-200 text-slate-700">
                            Taxa: {formatCurrency(ord.deliveryFee)}
                          </span>
                          {typeof ord.pinnedLat === "number" && (
                            <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded bg-purple-100 text-purple-900">
                              📍 Pino Fixo
                            </span>
                          )}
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

                    <div className="flex items-center gap-1 shrink-0">
                      <select
                        value={ord.deliveryShift || "any"}
                        onChange={(e) =>
                          handleChangeOrderShift(
                            ord.id,
                            e.target.value as DeliveryShift
                          )
                        }
                        title="Turno preferencial de entrega"
                        className="h-7 px-1.5 rounded-lg border border-slate-200 bg-white text-[10px] font-bold text-slate-700"
                      >
                        {DELIVERY_SHIFTS.map((s) => (
                          <option key={s} value={s}>
                            {DELIVERY_SHIFT_LABELS[s]}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingAddrOrderId(isEditingAddr ? null : ord.id);
                          setEditAddrText(ord.address || "");
                          setEditNeighText(ord.neighborhood || "");
                          setEditPinLinkText(
                            typeof ord.pinnedLat === "number" &&
                              typeof ord.pinnedLon === "number"
                              ? `${ord.pinnedLat}, ${ord.pinnedLon}`
                              : ""
                          );
                        }}
                        title="Editar endereço ou colar link/pino do Google Maps"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-brand-leaf hover:bg-white"
                      >
                        <Pencil size={14} />
                      </button>
                    </div>
                  </div>

                  {isEditingAddr && (
                    <div className="mt-2.5 pt-2.5 border-t border-slate-200/80 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={editAddrText}
                          onChange={(e) => setEditAddrText(e.target.value)}
                          placeholder="Rua / Av. e Número (ou CEP)"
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
                      <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                        <input
                          type="text"
                          value={editPinLinkText}
                          onChange={(e) => setEditPinLinkText(e.target.value)}
                          placeholder="📍 Opcional: Cole link do Google Maps/WhatsApp (@lat,lon) ou -3.7365, -38.5150"
                          className="flex-1 h-9 px-2.5 rounded-xl border border-purple-300 bg-purple-50/40 text-xs font-mono"
                        />
                        {typeof ord.pinnedLat === "number" && (
                          <button
                            type="button"
                            onClick={() => handleClearOrderPin(ord.id)}
                            className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 text-[11px] font-bold bg-white"
                          >
                            Limpar Pino
                          </button>
                        )}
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
                          {savingAddr ? "Salvando..." : "Salvar Endereço / Pino"}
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

      {/* 3. UNRESOLVED ADDRESSES WARNING */}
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
                <strong>{u.customerName}</strong> ({u.address || "sem rua"}{" "}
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

      {/* 4. ROUTE DASHBOARD: KPIs + DRIVER MODE + TRUNK GUIDE + MAP + STOPS */}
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
                <span>Duração & Horário Fim</span>
                <Clock size={15} className="text-sky-600" />
              </div>
              <div className="mt-1.5 font-mono text-xl sm:text-2xl font-extrabold text-slate-900">
                ~{computedSummary.totalTripWithStopsMin} min
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Saída {departureTime || "—"} → Fim{" "}
                <strong>{computedSummary.returnHomeEtaHHMM || "—"}</strong>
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

          {/* Balanço Financeiro Real do Frete + 1-Clique Lançar Gasolina na Feira */}
          <div
            className={`rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
              totalSavedOnOrdersFeesBRL >= computedSummary.totalFuelCostBRL
                ? "bg-emerald-50/80 border-emerald-200"
                : "bg-amber-50/80 border-amber-300"
            }`}
          >
            <div className="space-y-0.5">
              <div className="font-extrabold text-slate-900 text-xs sm:text-sm flex items-center gap-1.5 flex-wrap">
                <Fuel size={15} className="text-brand-leaf" />
                <span>Balanço Real do Combustível desta Rota:</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-mono ${
                    totalSavedOnOrdersFeesBRL >=
                    computedSummary.totalFuelCostBRL
                      ? "bg-emerald-200/80 text-emerald-950"
                      : "bg-amber-200/80 text-amber-950"
                  }`}
                >
                  {totalSavedOnOrdersFeesBRL >= computedSummary.totalFuelCostBRL
                    ? `Frete se pagou (+${formatCurrency(
                        totalSavedOnOrdersFeesBRL -
                          computedSummary.totalFuelCostBRL
                      )})`
                    : `Subsidiado do lucro (${formatCurrency(
                        totalSavedOnOrdersFeesBRL -
                          computedSummary.totalFuelCostBRL
                      )})`}
                </span>
              </div>
              <p className="text-slate-600">
                Taxas já salvas nos pedidos:{" "}
                <strong className="font-mono text-slate-900">
                  {formatCurrency(totalSavedOnOrdersFeesBRL)}
                </strong>{" "}
                (simuladas:{" "}
                <strong className="font-mono">
                  {formatCurrency(totalTypedFeesBRL)}
                </strong>
                ) vs Gasolina real:{" "}
                <strong className="font-mono text-rose-700">
                  {formatCurrency(computedSummary.totalFuelCostBRL)}
                </strong>
              </p>
            </div>

            <button
              type="button"
              disabled={loggingFuelExpense}
              onClick={handleLogRouteFuelAsExpense}
              className={`h-9 px-3.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 transition ${
                alreadyLoggedRouteFuelToday
                  ? "border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50"
                  : "bg-rose-600 hover:bg-rose-700 text-white shadow-2xs"
              }`}
            >
              <Fuel size={13} />
              <span>
                {loggingFuelExpense
                  ? "Lançando..."
                  : alreadyLoggedRouteFuelToday
                  ? "✓ Combustível já lançado (+ Lançar outro)"
                  : `Lançar ${formatCurrency(
                      computedSummary.totalFuelCostBRL
                    )} nos Gastos da Feira`}
              </span>
            </button>
          </div>

          {/* Action Bar: COMEÇAR ENTREGAS (WAZE/MAPS + BOTÃO FLUTUANTE) + PDF + ENTREGADOR + DRIVER MODE */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900">
                  🗺️ Mapa & Navegação de Rua ({activeFair.name})
                </h3>
                <p className="text-xs text-slate-500">
                  Base: <strong>{routeData.nodes[0]?.resolvedDisplayName}</strong>
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setStartRunModalOpen(true)}
                  className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-md cursor-pointer transition"
                >
                  <Play size={15} fill="currentColor" />
                  🚀 Começar Entregas (Waze / Maps + Botão Flutuante)
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const firstUndelivered = computedSummary.stopFees.findIndex(
                      (sf) => {
                        const o = deliveryOrders.find(
                          (x) => x.id === sf.orderId
                        );
                        return o && o.status !== "delivered";
                      }
                    );
                    setDriverStopPos(
                      firstUndelivered >= 0 ? firstUndelivered : 0
                    );
                    setDriverModeOpen(true);
                  }}
                  className="h-9 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition"
                >
                  <Compass size={14} className="text-brand-lime" />
                  🚘 Tela Cheia
                </button>

                <button
                  type="button"
                  onClick={() => setShowTrunkGuide((v) => !v)}
                  className={`h-9 px-3 rounded-xl border text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition ${
                    showTrunkGuide
                      ? "bg-amber-600 text-white border-amber-600"
                      : "border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100"
                  }`}
                >
                  <Box size={14} />
                  📦 Porta-Malas
                </button>

                <button
                  type="button"
                  disabled={exportingRoutePdf}
                  onClick={handleExportRoutePdf}
                  className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-extrabold inline-flex items-center gap-1.5"
                >
                  <FileDown size={14} className="text-brand-red" />
                  {exportingRoutePdf ? "Gerando..." : "Folha PDF"}
                </button>

                <button
                  type="button"
                  onClick={handleShareRouteWithDriverWhatsApp}
                  className="h-9 px-3 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-950 text-xs font-extrabold inline-flex items-center gap-1.5"
                >
                  <Share2 size={13} />
                  Enviar p/ Entregador
                </button>

                {manualStopOrder && (
                  <button
                    type="button"
                    onClick={() => setManualStopOrder(null)}
                    className="h-9 px-3 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    Ordem Ótima
                  </button>
                )}

                {googleMapsUrl && (
                  <a
                    href={googleMapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="h-9 px-3 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <Navigation size={13} />
                    Rota Toda Maps
                    <ExternalLink size={12} />
                  </a>
                )}
              </div>
            </div>

            {/* COLLAPSIBLE: TRUNK LOADING GUIDE (REVERSE LIFO + THERMAL/FRAGILE ALERTS) */}
            {showTrunkGuide && (
              <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="font-display font-extrabold text-sm text-amber-950">
                      📦 Ordem para Arrumar o Carro (Do Fundo p/ Porta)
                    </h4>
                    <p className="text-amber-900/80">
                      Coloque primeiro no fundo as últimas entregas e deixe na
                      frente as primeiras paradas. Itens frágeis/cortados vão por
                      cima ou na caixa térmica!
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowTrunkGuide(false)}
                    className="p-1 rounded-lg text-amber-900 hover:bg-amber-100"
                  >
                    <X size={15} />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {[...computedSummary.stopFees]
                    .reverse()
                    .map((sf, loadStepIdx) => {
                      const ord = deliveryOrders.find(
                        (o) => o.id === sf.orderId
                      );
                      if (!ord) return null;
                      const fragility = summarizeOrderFragility(ord.items);
                      const activeItemsCount = ord.items.filter(
                        (i) => !i.outOfStock
                      ).length;
                      const totalStops = computedSummary.stopFees.length;
                      const positionHint =
                        sf.stopNumber === 1
                          ? "🚪 Deixar bem na porta / banco (1ª a sair!)"
                          : sf.stopNumber === totalStops
                          ? "🧱 Colocar primeiro no fundo (última entrega)"
                          : `📦 Carregar em ${loadStepIdx + 1}º lugar`;

                      return (
                        <div
                          key={sf.orderId}
                          className="rounded-xl bg-white border border-amber-200 p-3 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
                              {positionHint}
                            </span>
                            <span className="px-2 py-0.2 rounded-full bg-brand-red text-white font-mono text-[10px] font-extrabold">
                              Parada #{sf.stopNumber}
                            </span>
                          </div>
                          <p className="font-extrabold text-slate-900 text-xs sm:text-sm">
                            {ord.customerName}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {activeItemsCount}{" "}
                            {activeItemsCount === 1 ? "item" : "itens"} na sacola
                          </p>
                          {fragility.hasThermal && (
                            <p className="text-[11px] font-extrabold text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-2 py-1 flex items-center gap-1">
                              <Snowflake size={12} /> Caixa Térmica:{" "}
                              {fragility.flaggedNames.join(", ")}
                            </p>
                          )}
                          {!fragility.hasThermal && fragility.hasFragile && (
                            <p className="text-[11px] font-bold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                              🍓 Cuidado p/ não amassar:{" "}
                              {fragility.flaggedNames.join(", ")}
                            </p>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            <RouteOsmMap
              nodes={routeData.nodes}
              orderedStopIndices={activeOrderedStopIndices}
              polylineCoords={manualStopOrder ? [] : routeData.polylineCoords}
              includeReturn={includeReturn}
            />
          </div>

          {/* LEG-BY-LEG SEQUENCE + ETA + ON MY WAY + FAIR FEE APPLY + WHATSAPP */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="font-display text-base font-extrabold text-slate-900">
                  Ordem das Entregas, Distância Entre Elas, ETA & Taxa Justa
                </h3>
                <p className="text-xs text-slate-500">
                  Clique em <strong>Aplicar Todas as Taxas</strong> para gravar
                  nos pedidos, e use <strong>🚗 Avisar que saí</strong> ou{" "}
                  <strong>Enviar Conta + Taxa</strong> em 1 toque!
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
            <div className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl bg-slate-900 text-white text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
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
              {departureTime && (
                <span className="px-2.5 py-1 rounded-lg bg-white/15 font-mono font-extrabold shrink-0">
                  🕒 Partida {departureTime}
                </span>
              )}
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

                const fragility = summarizeOrderFragility(order.items);
                const wazeUrl = `https://waze.com/ul?ll=${node.lat},${node.lon}&navigate=yes`;
                const gmapsStopUrl = `https://www.google.com/maps/dir/?api=1&destination=${node.lat},${node.lon}&travelmode=driving`;

                return (
                  <div key={sf.orderId} className="space-y-1.5">
                    {/* Connector Leg Pill */}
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
                              {sf.etaHHMM && (
                                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-full bg-sky-100 text-sky-900">
                                  🕒 Chegada ~{sf.etaHHMM}
                                </span>
                              )}
                              {order.status === "delivered" && (
                                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-brand-leaf text-white">
                                  Entregue ✓
                                </span>
                              )}
                              {fragility.hasThermal && (
                                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-900">
                                  ❄️ Térmica
                                </span>
                              )}
                              {feeIsAppliedOnOrder ? (
                                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                  ✓ Taxa salva ({formatCurrency(order.deliveryFee)})
                                </span>
                              ) : (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                                  Taxa atual: {formatCurrency(order.deliveryFee)}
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
                              Direto da base:{" "}
                              <strong>
                                {sf.directFromOriginKm
                                  .toFixed(2)
                                  .replace(".", ",")}{" "}
                                km
                              </strong>{" "}
                              · Desvio na rota:{" "}
                              <strong>
                                +{sf.marginalDetourKm.toFixed(2).replace(".", ",")} km (
                                {formatCurrency(sf.marginalDetourFuelBRL)})
                              </strong>{" "}
                              · Rateio:{" "}
                              <strong>
                                {formatCurrency(sf.allocatedFuelCostBRL)}
                              </strong>
                            </p>
                            {!previewTotals.hasMissingCosts &&
                              sf.marginalDetourFuelBRL >
                                previewTotals.orderProfit + typedFeeVal && (
                                <p className="mt-1.5 text-[11px] font-extrabold text-amber-950 bg-amber-100/90 border border-amber-300 rounded-xl px-2.5 py-1 inline-flex items-center gap-1.5">
                                  <AlertTriangle
                                    size={13}
                                    className="text-amber-700 shrink-0"
                                  />
                                  <span>
                                    Desvio come o lucro: esta parada custa{" "}
                                    {formatCurrency(sf.marginalDetourFuelBRL)} de
                                    gasolina extra, mas o pedido rende{" "}
                                    {formatCurrency(
                                      previewTotals.orderProfit + typedFeeVal
                                    )}{" "}
                                    (lucro frutas + taxa). Ajuste a taxa ou
                                    combine retirada!
                                  </span>
                                </p>
                              )}
                          </div>
                        </div>

                        {/* Reorder + Pin + Waze + Google Maps */}
                        <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAddrOrderId(order.id);
                              setEditAddrText(order.address || "");
                              setEditNeighText(order.neighborhood || "");
                              setEditPinLinkText(
                                `${node.lat.toFixed(6)}, ${node.lon.toFixed(6)}`
                              );
                              window.scrollTo({ top: 320, behavior: "smooth" });
                            }}
                            title="Ajustar pino exato ou colar link do Google Maps"
                            className="h-8 px-2 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-900 text-[11px] font-extrabold inline-flex items-center gap-1"
                          >
                            <Pin size={12} /> Pino
                          </button>
                          <button
                            type="button"
                            disabled={posIdx === 0}
                            onClick={() => moveStopInSequence(posIdx, -1)}
                            title="Subir na ordem"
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
                            title="Descer na ordem"
                            className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center disabled:opacity-35"
                          >
                            <ArrowDown size={14} />
                          </button>
                          <a
                            href={wazeUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="h-8 px-2.5 rounded-lg border border-cyan-300 bg-cyan-50 hover:bg-cyan-100 text-cyan-900 text-[11px] font-extrabold inline-flex items-center gap-1"
                          >
                            🧭 Waze
                          </a>
                          <a
                            href={gmapsStopUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="h-8 px-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-[11px] font-extrabold inline-flex items-center gap-1"
                          >
                            <MapPin size={12} /> Maps
                          </a>
                        </div>
                      </div>

                      {/* Fee Input + On My Way ETA + Send WhatsApp Bill */}
                      <div className="pt-2.5 border-t border-slate-200/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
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
                                  Salvar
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
                            <div className="font-mono text-slate-800">
                              Frutas {formatCurrency(previewTotals.itemsSubtotal)}{" "}
                              + Taxa {formatCurrency(typedFeeVal)} ={" "}
                              <strong>
                                Total {formatCurrency(previewTotals.total)}
                              </strong>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              handleSendOnMyWayWhatsApp(
                                order,
                                sf.stopNumber,
                                sf.etaHHMM
                              )
                            }
                            className="h-9 px-3 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-950 text-xs font-extrabold flex items-center gap-1.5"
                            title="Avisar cliente que você saiu para entrega com horário previsto"
                          >
                            <Car size={13} />
                            Avisar que saí {sf.etaHHMM ? `(~${sf.etaHHMM})` : ""}
                          </button>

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
                            Conta + Taxa WhatsApp
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Return Leg to Base */}
              {includeReturn &&
                computedSummary.legs.some((l) => l.isReturnLeg) &&
                (() => {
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
                      <div className="flex items-center justify-between gap-2.5 px-3.5 py-2 rounded-2xl bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold">
                        <span>🏁 Chegada de volta à Base da Feira da Bibi</span>
                        {computedSummary.returnHomeEtaHHMM && (
                          <span className="font-mono font-extrabold">
                            ~{computedSummary.returnHomeEtaHHMM}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })()}
            </div>
          </div>
        </div>
      )}

      {/* 5. FULL-SCREEN STREET DRIVER HUD MODAL ("MODO MOTORISTA NA RUA") */}
      {driverModeOpen &&
        routeData &&
        computedSummary &&
        computedSummary.stopFees[driverStopPos] &&
        (() => {
          const sf = computedSummary.stopFees[driverStopPos];
          const node = routeData.nodes[sf.nodeIndex];
          const order = deliveryOrders.find((o) => o.id === sf.orderId);
          if (!node || !order) return null;

          const totals = computeOrderTotals(order, avgCostByFruitId);
          const fragility = summarizeOrderFragility(order.items);
          const wazeUrl = `https://waze.com/ul?ll=${node.lat},${node.lon}&navigate=yes`;
          const gmapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${node.lat},${node.lon}&travelmode=driving`;

          return (
            <div className="fixed inset-0 z-50 bg-slate-950/95 text-white flex flex-col justify-between p-4 sm:p-6 overflow-y-auto">
              {/* Top Bar */}
              <div className="max-w-lg w-full mx-auto space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-3 py-1 rounded-full bg-brand-red text-white font-mono text-xs font-extrabold">
                      Parada {driverStopPos + 1} de{" "}
                      {computedSummary.stopFees.length}
                    </span>
                    {sf.etaHHMM && (
                      <span className="px-2.5 py-1 rounded-full bg-white/10 text-sky-300 font-mono text-xs font-bold">
                        🕒 ~{sf.etaHHMM}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setDriverModeOpen(false)}
                    className="h-9 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-extrabold flex items-center gap-1"
                  >
                    <X size={15} /> Sair do Modo Rua
                  </button>
                </div>

                {/* Prev / Next Stop Switcher */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={driverStopPos === 0}
                    onClick={() => setDriverStopPos((p) => Math.max(0, p - 1))}
                    className="h-10 px-3 rounded-xl bg-white/10 disabled:opacity-30 text-xs font-bold flex items-center gap-1"
                  >
                    <ChevronLeft size={16} /> Anterior
                  </button>
                  <span className="text-xs font-mono text-slate-300">
                    +{sf.legFromPrevKm.toFixed(1).replace(".", ",")} km (~
                    {sf.legFromPrevMin} min deste trecho)
                  </span>
                  <button
                    type="button"
                    disabled={
                      driverStopPos >= computedSummary.stopFees.length - 1
                    }
                    onClick={() =>
                      setDriverStopPos((p) =>
                        Math.min(computedSummary.stopFees.length - 1, p + 1)
                      )
                    }
                    className="h-10 px-3 rounded-xl bg-white/10 disabled:opacity-30 text-xs font-bold flex items-center gap-1"
                  >
                    Próxima <ChevronRight size={16} />
                  </button>
                </div>

                {/* Customer & Address Hero Card */}
                <div className="rounded-3xl bg-white text-slate-900 p-5 space-y-3 shadow-2xl">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-display text-xl font-extrabold text-slate-900">
                        {order.customerName}
                      </h3>
                      <p className="text-sm font-semibold text-slate-700 mt-1">
                        📍 {order.address}
                        {order.neighborhood ? ` — ${order.neighborhood}` : ""}
                      </p>
                      {order.notes && (
                        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-1.5 mt-2 font-semibold">
                          📝 Obs: {order.notes}
                        </p>
                      )}
                    </div>
                    {order.status === "delivered" && (
                      <span className="px-2.5 py-1 rounded-full bg-brand-leaf text-white text-xs font-extrabold shrink-0">
                        Entregue ✓
                      </span>
                    )}
                  </div>

                  {/* Big Payment Status Banner */}
                  <div
                    className={`rounded-2xl p-3.5 flex items-center justify-between gap-2 ${
                      order.paymentStatus === "paid"
                        ? "bg-emerald-100 border border-emerald-300 text-emerald-950"
                        : "bg-amber-100 border-2 border-amber-400 text-amber-950"
                    }`}
                  >
                    <div>
                      <span className="text-[11px] font-extrabold uppercase block">
                        {order.paymentStatus === "paid"
                          ? "✅ Pedido já está Pago"
                          : "💰 Falta Cobrar / Confirmar Pix"}
                      </span>
                      <strong className="font-mono text-lg font-extrabold">
                        {formatCurrency(totals.total)}
                      </strong>
                      <span className="text-xs block">
                        (Frutas {formatCurrency(totals.itemsSubtotal)} + Frete{" "}
                        {formatCurrency(totals.deliveryFee)})
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDriverMarkPaid(order)}
                      className={`h-10 px-3.5 rounded-xl text-xs font-extrabold flex items-center gap-1 ${
                        order.paymentStatus === "paid"
                          ? "bg-white text-emerald-900 border border-emerald-300"
                          : "bg-slate-900 text-white"
                      }`}
                    >
                      <DollarSign size={14} />
                      {order.paymentStatus === "paid"
                        ? "Desfazer Pago"
                        : "Marcar Pago ✓"}
                    </button>
                  </div>

                  {/* Thermal / Fragile Alert */}
                  {(fragility.hasThermal || fragility.hasFragile) && (
                    <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-xs font-extrabold text-sky-950 flex items-center gap-2">
                      <Snowflake size={16} className="text-sky-600 shrink-0" />
                      <span>
                        Lembrar da Caixa Térmica / Frágeis:{" "}
                        {fragility.flaggedNames.join(", ")}
                      </span>
                    </div>
                  )}

                  {/* Bag Contents */}
                  <div className="pt-2 border-t border-slate-100 space-y-1">
                    <span className="text-[11px] font-extrabold uppercase text-slate-400">
                      Conferência da Sacola ({order.items.length} itens):
                    </span>
                    <div className="max-h-36 overflow-y-auto space-y-1 text-xs">
                      {order.items.map((it) => (
                        <div
                          key={it.id}
                          className={`flex items-center justify-between ${
                            it.outOfStock ? "line-through opacity-50" : ""
                          }`}
                        >
                          <span className="font-semibold text-slate-800">
                            {it.emoji} {it.fruitName}
                          </span>
                          <span className="font-mono text-slate-600">
                            {it.outOfStock
                              ? "Em falta"
                              : `${it.actualQty ?? it.orderedQty} ${
                                  SALE_UNIT_SHORT[
                                    it.actualQty !== null
                                      ? it.unit
                                      : it.orderUnit || it.unit
                                  ]
                                }`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Big Navigation & WhatsApp Buttons */}
                <div className="grid grid-cols-2 gap-2.5">
                  <a
                    href={wazeUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="h-12 rounded-2xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg"
                  >
                    🧭 Abrir no Waze
                  </a>
                  <a
                    href={gmapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="h-12 rounded-2xl bg-sky-600 hover:bg-sky-500 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg"
                  >
                    🗺️ Google Maps
                  </a>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      handleSendOnMyWayWhatsApp(
                        order,
                        sf.stopNumber,
                        sf.etaHHMM
                      )
                    }
                    className="h-11 rounded-2xl bg-white/15 hover:bg-white/20 text-white font-extrabold text-xs flex items-center justify-center gap-1.5"
                  >
                    🚗 Avisar "Estou a caminho"
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleSendWhatsAppWithAppliedOrTypedFee(order)
                    }
                    className="h-11 rounded-2xl bg-white/15 hover:bg-white/20 text-white font-extrabold text-xs flex items-center justify-center gap-1.5"
                  >
                    📲 Enviar Conta + Pix
                  </button>
                </div>

                {/* Giant Primary Complete Stop Button */}
                <button
                  type="button"
                  onClick={() => handleDriverMarkDeliveredAndNext(order)}
                  className="w-full h-14 rounded-2xl bg-[#1FAF5A] hover:bg-[#18984D] text-white font-display font-extrabold text-base flex items-center justify-center gap-2 shadow-xl cursor-pointer"
                >
                  <CheckCircle2 size={20} />
                  {driverStopPos < computedSummary.stopFees.length - 1
                    ? "Marcar Entregue e Ir p/ Próxima →"
                    : "Marcar Última Entrega Concluída 🏁"}
                </button>
              </div>
            </div>
          );
        })()}

      {/* 6. MODAL "COMEÇAR ENTREGAS" (CHOOSE WAZE / GOOGLE MAPS + FLOATING PIP BUTTON) */}
      {startRunModalOpen && routeData && computedSummary && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-extrabold text-slate-900">
                  🚀 Começar Entregas na Rua
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Escolha seu aplicativo de GPS preferido. Ao iniciar, o sistema
                  abre direto o caminho da próxima entrega no aplicativo e ativa
                  o <strong>Botão / Mini-Janela Flutuante da Feira da Bibi</strong>{" "}
                  para marcar <em>Estou indo</em>, <em>Pago</em> e{" "}
                  <em>Entregue → Próxima Parada</em>!
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStartRunModalOpen(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setPreferredNavApp("waze")}
                className={`p-3.5 rounded-2xl border-2 text-left transition ${
                  preferredNavApp === "waze"
                    ? "border-cyan-500 bg-cyan-50/70 shadow-xs"
                    : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <div className="text-lg">🟣 Waze</div>
                <div className="text-xs font-extrabold text-slate-900 mt-1">
                  Abrir direto no Waze
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Alertas de trânsito e radares em tempo real
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPreferredNavApp("google_maps")}
                className={`p-3.5 rounded-2xl border-2 text-left transition ${
                  preferredNavApp === "google_maps"
                    ? "border-blue-600 bg-blue-50/70 shadow-xs"
                    : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <div className="text-lg">🗺️ Google Maps</div>
                <div className="text-xs font-extrabold text-slate-900 mt-1">
                  Abrir no Google Maps
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Navegação curva a curva nativa do Maps
                </div>
              </button>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => handleStartDeliveriesRun(preferredNavApp, true)}
                className="w-full py-3.5 px-4 rounded-2xl bg-brand-leaf hover:bg-brand-emerald text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg"
              >
                <PictureInPicture2 size={17} />
                <span>
                  Iniciar no{" "}
                  {preferredNavApp === "waze" ? "Waze" : "Google Maps"} + Janela
                  Flutuante
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleStartDeliveriesRun(preferredNavApp, false)}
                className="w-full py-2.5 px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center justify-center gap-1.5"
              >
                <ExternalLink size={14} />
                <span>
                  Iniciar no{" "}
                  {preferredNavApp === "waze" ? "Waze" : "Google Maps"} (apenas
                  botão flutuante interno)
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
