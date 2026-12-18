import { FeeRoundingMode, FeeSplitMode, roundCurrency } from "./schema";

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
}

export interface ComputedRouteSummary {
  legs: ComputedRouteLeg[];
  stopFees: ComputedStopFee[];
  totalDistanceKm: number;
  totalDurationMin: number;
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

  const legs: ComputedRouteLeg[] = [];
  let prevIdx = 0;

  orderedStopNodeIndices.forEach((currIdx, i) => {
    const fromNode = nodes[prevIdx];
    const toNode = nodes[currIdx];
    if (!fromNode || !toNode) return;

    const distKm = Number((distanceKmMatrix[prevIdx]?.[currIdx] ?? 0).toFixed(2));
    const durMin = Math.max(
      1,
      Math.round(durationMinMatrix[prevIdx]?.[currIdx] ?? distKm * 2.2)
    );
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
    });

    prevIdx = currIdx;
  });

  if (includeReturnToOrigin && orderedStopNodeIndices.length > 0 && prevIdx !== 0) {
    const fromNode = nodes[prevIdx];
    const distKm = Number((distanceKmMatrix[prevIdx]?.[0] ?? 0).toFixed(2));
    const durMin = Math.max(
      1,
      Math.round(durationMinMatrix[prevIdx]?.[0] ?? distKm * 2.2)
    );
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
    });
  }

  const totalDistanceKm = Number(
    legs.reduce((acc, l) => acc + l.distanceKm, 0).toFixed(2)
  );
  const totalDurationMin = legs.reduce((acc, l) => acc + l.durationMin, 0);
  const totalFuelLiters = Number((totalDistanceKm / kmPerL).toFixed(3));
  const totalFuelCostBRL = roundCurrency(totalFuelLiters * fuelPrice);

  // Direct distances from origin (node 0) to each stop for fair proportional sharing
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
        // "proportional": distributes 100% of actual shared route fuel proportionally to how far each customer lives from base
        allocatedFuel =
          totalFuelCostBRL * (directWeights[i] / totalDirectWeight);
      }

      const allocatedFuelRounded = roundCurrency(allocatedFuel);
      const rawFee = roundCurrency(allocatedFuel + extraPerStop);
      const suggested = applyFeeRounding(rawFee, rounding);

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
    totalFuelLiters,
    totalFuelCostBRL,
    costPerKmBRL: roundCurrency(costPerKmBRL),
    totalSuggestedFeesBRL,
  };
}
