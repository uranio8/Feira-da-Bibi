import {
  FeeRoundingMode,
  FeeSplitMode,
  normalizeText,
  OrderItem,
  roundCurrency,
  SaleUnit,
} from "./schema.js";

export interface RouteGeoNode {
  index: number; // 0 = origin, 1..K = delivery stops
  kind: "origin" | "stop";
  orderId?: string;
  customerName: string;
  address: string;
  neighborhood: string;
  lat: number;
  lon: number;
  resolvedDisplayName: string;
  precision: "exact" | "street" | "neighborhood";
  pinned?: boolean;
}

export interface UnresolvedRouteStop {
  orderId: string;
  customerName: string;
  address: string;
  neighborhood: string;
  reason: string;
}

export interface OptimizeRouteRequest {
  fairId: string;
  originAddress: string;
  defaultCity: string;
  orderIds: string[];
  includeReturnToOrigin: boolean;
  vehicleKmPerLiter?: number;
  fuelPricePerLiter?: number;
  extraFeePerStop?: number;
  feeSplitMode?: FeeSplitMode;
  feeRounding?: FeeRoundingMode;
  defaultDepartureTime?: string;
  avgStopMinutes?: number;
}

export interface OptimizeRouteResponse {
  nodes: RouteGeoNode[]; // nodes[0] is origin, nodes[1..K] are geocoded stops
  unresolvedStops: UnresolvedRouteStop[];
  optimalStopNodeIndices: number[]; // permutation of [1..K]
  distanceKmMatrix: number[][]; // (K+1) x (K+1)
  durationMinMatrix: number[][]; // (K+1) x (K+1)
  matrixSource: "osrm_road" | "haversine_estimated";
  polylineCoords: Array<[number, number]>; // [lat, lon] points along the road
}

export interface QuickFreightQuoteRequest {
  address: string;
  neighborhood?: string;
  originAddress?: string;
  defaultCity?: string;
  kmPerLiter?: number;
  fuelPricePerLiter?: number;
  includeReturn?: boolean;
  extraFeePerStop?: number;
  rounding?: FeeRoundingMode;
}

export interface QuickFreightQuoteResponse {
  address: string;
  neighborhood: string;
  resolvedDisplayName: string;
  precision: "exact" | "street" | "neighborhood";
  lat: number;
  lon: number;
  oneWayKm: number;
  oneWayMin: number;
  roundTripKm: number;
  fuelCostOneWayBRL: number;
  fuelCostRoundTripBRL: number;
  rawSuggestedFeeBRL: number;
  suggestedFeeBRL: number;
  whatsappQuoteText: string;
}

export interface ComputedRouteLeg {
  fromNodeIndex: number;
  toNodeIndex: number;
  fromLabel: string;
  toLabel: string;
  isReturnLeg: boolean;
  orderId?: string;
  stopNumber?: number;
  distanceKm: number;
  durationMin: number;
  fuelLiters: number;
  fuelCostBRL: number;
  etaHHMM?: string;
}

export interface ComputedStopFee {
  nodeIndex: number;
  stopNumber: number;
  orderId: string;
  customerName: string;
  legFromPrevKm: number;
  legFromPrevMin: number;
  fromPrevLabel: string;
  directFromOriginKm: number;
  directFromOriginMin: number;
  allocatedFuelCostBRL: number;
  extraStopCostBRL: number;
  rawSuggestedFeeBRL: number;
  suggestedFeeBRL: number;
  marginalDetourKm: number;
  marginalDetourFuelBRL: number;
  etaHHMM: string | null;
}

export interface ComputedRouteSummary {
  legs: ComputedRouteLeg[];
  stopFees: ComputedStopFee[];
  totalDistanceKm: number;
  totalDurationMin: number;
  totalTripWithStopsMin: number;
  returnHomeEtaHHMM: string | null;
  totalFuelLiters: number;
  totalFuelCostBRL: number;
  costPerKmBRL: number;
  totalSuggestedFeesBRL: number;
}

export function applyFeeRounding(
  rawVal: number,
  mode: FeeRoundingMode
): number {
  if (rawVal <= 0) return 0;
  if (mode === "1") {
    return Math.max(1, Math.round(rawVal));
  }
  if (mode === "0.5") {
    return Math.max(0.5, Math.round(rawVal * 2) / 2);
  }
  return roundCurrency(rawVal);
}

/**
 * Extracts exact latitude & longitude from raw "-3.73, -38.52" coordinates OR
 * WhatsApp / Google Maps / Waze location URLs (@lat,lon | ?q=lat,lon | ll=lat,lon | !3dlat!4dlon).
 */
export function parseLatLonOrGoogleMapsUrl(
  rawInput: string
): { lat: number; lon: number } | null {
  const s = (rawInput || "").trim();
  if (!s) return null;

  const isValidCoord = (lat: number, lon: number) =>
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    (Math.abs(lat) > 0.01 || Math.abs(lon) > 0.01);

  // 1. Google Maps !3dLAT!4dLON pin marker (exact pin rather than viewport center)
  const bangMatch = s.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (bangMatch) {
    const lat = Number(bangMatch[1]);
    const lon = Number(bangMatch[2]);
    if (isValidCoord(lat, lon)) return { lat, lon };
  }

  // 2. Query params ?q=LAT,LON or ll=LAT,LON or destination=LAT,LON or geo:LAT,LON or @LAT,LON
  const urlPatterns = [
    /[?&](?:q|query|ll|daddr|destination|center)=(-?\d+\.\d+)(?:%2C|,|\s)+(-?\d+\.\d+)/i,
    /@(-?\d+\.\d+),(-?\d+\.\d+)/,
    /geo:(-?\d+\.\d+),(-?\d+\.\d+)/i,
    /maps\/search\/(-?\d+\.\d+)[,\s+]+(-?\d+\.\d+)/i,
  ];
  for (const pat of urlPatterns) {
    const m = s.match(pat);
    if (m) {
      const lat = Number(m[1]);
      const lon = Number(m[2]);
      if (isValidCoord(lat, lon)) return { lat, lon };
    }
  }

  // 3. Direct coordinate pair "-3.7365, -38.5150"
  const direct = s.match(/^\s*(-?\d{1,2}\.\d{3,})\s*[,;/\s]\s*(-?\d{1,3}\.\d{3,})\s*$/);
  if (direct) {
    const lat = Number(direct[1]);
    const lon = Number(direct[2]);
    if (isValidCoord(lat, lon)) return { lat, lon };
  }

  return null;
}

export function parseTimeHHMMToMinutes(hhmm?: string): number | null {
  if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm.trim())) return null;
  const [h, m] = hhmm.trim().split(":").map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function formatMinutesToHHMM(totalMin: number): string {
  const wrapped = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(wrapped / 60)).padStart(2, "0");
  const mm = String(wrapped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function isFragileOrCoolerItem(
  fruitName: string,
  saleUnit: SaleUnit
): { fragile: boolean; thermal: boolean } {
  const norm = normalizeText(fruitName);
  const thermal =
    saleUnit === "cortada" ||
    /\b(polpa|cortad|picad|pote|salada|mix)\b/.test(norm);
  const fragile =
    thermal ||
    saleUnit === "bandeja" ||
    /\b(morango|uva|amora|acerola|caqui|kiwi|papaia|mamao|pessego|ameixa|figo)\b/.test(
      norm
    );
  return { fragile, thermal };
}

export function summarizeOrderFragility(items: OrderItem[]): {
  hasThermal: boolean;
  hasFragile: boolean;
  flaggedNames: string[];
} {
  let hasThermal = false;
  let hasFragile = false;
  const flaggedNames: string[] = [];

  for (const it of items) {
    if (it.outOfStock) continue;
    const check = isFragileOrCoolerItem(it.fruitName, it.unit);
    if (check.thermal) hasThermal = true;
    if (check.fragile) {
      hasFragile = true;
      flaggedNames.push(`${it.emoji} ${it.fruitName}`);
    }
  }
  return { hasThermal, hasFragile, flaggedNames };
}

export function computeRouteMetricsAndFairFees(params: {
  nodes: RouteGeoNode[];
  orderedStopNodeIndices: number[];
  distanceKmMatrix: number[][];
  durationMinMatrix: number[][];
  kmPerLiter: number;
  fuelPricePerLiter: number;
  includeReturnToOrigin: boolean;
  extraFeePerStop: number;
  splitMode: FeeSplitMode;
  rounding: FeeRoundingMode;
  departureTimeHHMM?: string;
  avgStopMinutes?: number;
}): ComputedRouteSummary {
  const {
    nodes,
    orderedStopNodeIndices,
    distanceKmMatrix,
    durationMinMatrix,
    includeReturnToOrigin,
    splitMode,
    rounding,
  } = params;

  const kmPerL = params.kmPerLiter > 0 ? params.kmPerLiter : 10;
  const fuelPrice = params.fuelPricePerLiter >= 0 ? params.fuelPricePerLiter : 0;
  const extraPerStop = params.extraFeePerStop >= 0 ? params.extraFeePerStop : 0;
  const costPerKmBRL = kmPerL > 0 ? fuelPrice / kmPerL : 0;
  const stopWaitMin = Math.max(0, params.avgStopMinutes ?? 4);
  const startClockMin = parseTimeHHMMToMinutes(params.departureTimeHHMM);

  const legs: ComputedRouteLeg[] = [];
  let prevIdx = 0;
  let elapsedMin = 0;

  orderedStopNodeIndices.forEach((currIdx, i) => {
    const fromNode = nodes[prevIdx];
    const toNode = nodes[currIdx];
    if (!fromNode || !toNode) return;

    const distKm = Number((distanceKmMatrix[prevIdx]?.[currIdx] ?? 0).toFixed(2));
    const durMin = Math.max(
      1,
      Math.round(durationMinMatrix[prevIdx]?.[currIdx] ?? distKm * 2.2)
    );
    elapsedMin += durMin;
    const etaHHMM =
      startClockMin !== null
        ? formatMinutesToHHMM(startClockMin + elapsedMin)
        : undefined;

    const liters = distKm / kmPerL;
    const fuelCost = roundCurrency(liters * fuelPrice);

    legs.push({
      fromNodeIndex: prevIdx,
      toNodeIndex: currIdx,
      fromLabel:
        prevIdx === 0
          ? "Base / Ponto de Partida"
          : `${i}ª Parada (${fromNode.customerName})`,
      toLabel: `${i + 1}ª Parada (${toNode.customerName})`,
      isReturnLeg: false,
      orderId: toNode.orderId,
      stopNumber: i + 1,
      distanceKm: distKm,
      durationMin: durMin,
      fuelLiters: Number(liters.toFixed(3)),
      fuelCostBRL: fuelCost,
      etaHHMM,
    });

    // Add stop dwell time before departing to next stop
    elapsedMin += stopWaitMin;
    prevIdx = currIdx;
  });

  let returnHomeEtaHHMM: string | null = null;
  if (includeReturnToOrigin && orderedStopNodeIndices.length > 0 && prevIdx !== 0) {
    const fromNode = nodes[prevIdx];
    const distKm = Number((distanceKmMatrix[prevIdx]?.[0] ?? 0).toFixed(2));
    const durMin = Math.max(
      1,
      Math.round(durationMinMatrix[prevIdx]?.[0] ?? distKm * 2.2)
    );
    elapsedMin += durMin;
    returnHomeEtaHHMM =
      startClockMin !== null
        ? formatMinutesToHHMM(startClockMin + elapsedMin)
        : null;

    const liters = distKm / kmPerL;
    const fuelCost = roundCurrency(liters * fuelPrice);

    legs.push({
      fromNodeIndex: prevIdx,
      toNodeIndex: 0,
      fromLabel: `${orderedStopNodeIndices.length}ª Parada (${
        fromNode?.customerName || ""
      })`,
      toLabel: "Retorno à Base / Casa",
      isReturnLeg: true,
      distanceKm: distKm,
      durationMin: durMin,
      fuelLiters: Number(liters.toFixed(3)),
      fuelCostBRL: fuelCost,
      etaHHMM: returnHomeEtaHHMM || undefined,
    });
  } else if (startClockMin !== null && orderedStopNodeIndices.length > 0) {
    returnHomeEtaHHMM = formatMinutesToHHMM(startClockMin + elapsedMin);
  }

  const totalDistanceKm = Number(
    legs.reduce((acc, l) => acc + l.distanceKm, 0).toFixed(2)
  );
  const totalDurationMin = legs.reduce((acc, l) => acc + l.durationMin, 0);
  const totalTripWithStopsMin = elapsedMin;
  const totalFuelLiters = Number((totalDistanceKm / kmPerL).toFixed(3));
  const totalFuelCostBRL = roundCurrency(totalFuelLiters * fuelPrice);

  const directWeights = orderedStopNodeIndices.map((idx) =>
    Math.max(0.25, distanceKmMatrix[0]?.[idx] ?? 1)
  );
  const totalDirectWeight =
    directWeights.reduce((acc, w) => acc + w, 0) || 1;
  const stopsCount = Math.max(1, orderedStopNodeIndices.length);

  const stopFees: ComputedStopFee[] = orderedStopNodeIndices.map(
    (nodeIdx, i) => {
      const node = nodes[nodeIdx];
      const leg = legs[i];
      const directKm = Number((distanceKmMatrix[0]?.[nodeIdx] ?? 0).toFixed(2));
      const directMin = Math.max(
        1,
        Math.round(durationMinMatrix[0]?.[nodeIdx] ?? directKm * 2.2)
      );

      let allocatedFuel = 0;
      if (splitMode === "equal") {
        allocatedFuel = totalFuelCostBRL / stopsCount;
      } else if (splitMode === "direct") {
        const tripMultiplier = includeReturnToOrigin ? 2 : 1;
        allocatedFuel = directKm * tripMultiplier * costPerKmBRL;
      } else {
        allocatedFuel =
          totalFuelCostBRL * (directWeights[i] / totalDirectWeight);
      }

      const allocatedFuelRounded = roundCurrency(allocatedFuel);
      const rawFee = roundCurrency(allocatedFuel + extraPerStop);
      const suggested = applyFeeRounding(rawFee, rounding);

      // Marginal detour km & fuel cost added specifically by visiting this stop
      const prevNodeIdx = i === 0 ? 0 : orderedStopNodeIndices[i - 1];
      const nextNodeIdx =
        i < orderedStopNodeIndices.length - 1
          ? orderedStopNodeIndices[i + 1]
          : includeReturnToOrigin
          ? 0
          : null;
      const distIn = distanceKmMatrix[prevNodeIdx]?.[nodeIdx] ?? 0;
      const marginalDetourKm =
        nextNodeIdx !== null
          ? Number(
              Math.max(
                0,
                distIn +
                  (distanceKmMatrix[nodeIdx]?.[nextNodeIdx] ?? 0) -
                  (distanceKmMatrix[prevNodeIdx]?.[nextNodeIdx] ?? 0)
              ).toFixed(2)
            )
          : Number(Math.max(0, distIn).toFixed(2));
      const marginalDetourFuelBRL = roundCurrency(
        marginalDetourKm * costPerKmBRL
      );

      return {
        nodeIndex: nodeIdx,
        stopNumber: i + 1,
        orderId: node?.orderId || "",
        customerName: node?.customerName || "",
        legFromPrevKm: leg?.distanceKm ?? 0,
        legFromPrevMin: leg?.durationMin ?? 0,
        fromPrevLabel: leg?.fromLabel ?? "Base",
        directFromOriginKm: directKm,
        directFromOriginMin: directMin,
        allocatedFuelCostBRL: allocatedFuelRounded,
        extraStopCostBRL: roundCurrency(extraPerStop),
        rawSuggestedFeeBRL: rawFee,
        suggestedFeeBRL: suggested,
        marginalDetourKm,
        marginalDetourFuelBRL,
        etaHHMM: leg?.etaHHMM ?? null,
      };
    }
  );

  const totalSuggestedFeesBRL = roundCurrency(
    stopFees.reduce((acc, s) => acc + s.suggestedFeeBRL, 0)
  );

  return {
    legs,
    stopFees,
    totalDistanceKm,
    totalDurationMin,
    totalTripWithStopsMin,
    returnHomeEtaHHMM,
    totalFuelLiters,
    totalFuelCostBRL,
    costPerKmBRL: roundCurrency(costPerKmBRL),
    totalSuggestedFeesBRL,
  };
}
