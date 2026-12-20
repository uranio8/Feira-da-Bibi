import { storage } from "./storage.js";
import {
  CachedGeocodePoint,
  DatabaseState,
  LearnedNeighborhoodFee,
  normalizeText,
  roundCurrency,
} from "../shared/schema.js";
import {
  applyFeeRounding,
  OptimizeRouteRequest,
  OptimizeRouteResponse,
  parseLatLonOrGoogleMapsUrl,
  QuickFreightQuoteRequest,
  QuickFreightQuoteResponse,
  RouteGeoNode,
  UnresolvedRouteStop,
} from "../shared/routeTypes.js";

const USER_AGENT = "FeiraDaBibi-DeliveryPlanner/2.0 (fortaleza-hortifruti)";

function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 5000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, {
    ...options,
    signal: controller.signal,
  }).finally(() => clearTimeout(timer));
}

export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isInsideBrazil(lat: number, lon: number): boolean {
  return lat >= -34.5 && lat <= 6.0 && lon >= -74.5 && lon <= -32.0;
}

function tryParseDirectCoordinates(
  raw: string
): { lat: number; lon: number } | null {
  // Matches "@-3.732,-38.526" (Google Maps URL) or "-3.732, -38.526"
  const m = raw.match(/(-?\d{1,2}\.\d{3,})\s*[,;/\s]\s*(-?\d{1,3}\.\d{3,})/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (Number.isFinite(lat) && Number.isFinite(lon) && isInsideBrazil(lat, lon)) {
    return { lat, lon };
  }
  return null;
}

function stripAddressComplements(addr: string): {
  withNumber: string;
  streetOnly: string;
} {
  let clean = addr
    .replace(/\([^)]*\)/g, " ")
    .replace(
      /\b(?:apto?\.?|apartamento|bloco|bl\.?|casa|cs|lote|lt|quadra|qd|sala|loja|fundos|altos|proximo\s+a.*|perto\s+d.*|em\s+frente.*)\b[\s\w-]*/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .replace(/^[,\s-]+|[,\s-]+$/g, "")
    .trim();

  if (!clean) clean = addr.trim();

  // Keep street + first house number (e.g. "Av. Alanis Maria Laurindo de Oliveira, 152")
  const numMatch = clean.match(/^([^,\d]+?)[,\s]+(\d{1,5})\b/);
  const withNumber = numMatch
    ? `${numMatch[1].trim()}, ${numMatch[2]}`
    : clean;
  const streetOnly = numMatch
    ? numMatch[1].trim()
    : clean.replace(/[,]\s*\d+.*$/, "").trim();

  return { withNumber, streetOnly };
}

async function enrichWithViaCepIfPresent(raw: string): Promise<{
  street?: string;
  neighborhood?: string;
  cityUf?: string;
} | null> {
  const cepMatch = raw.match(/\b(\d{5})-?(\d{3})\b/);
  if (!cepMatch) return null;
  const cep = `${cepMatch[1]}${cepMatch[2]}`;
  try {
    const res = await fetchWithTimeout(
      `https://viacep.com.br/ws/${cep}/json/`,
      {},
      3000
    );
    if (!res.ok) return null;
    const data: any = await res.json();
    if (data?.erro) return null;
    return {
      street: data.logradouro || undefined,
      neighborhood: data.bairro || undefined,
      cityUf:
        data.localidade && data.uf
          ? `${data.localidade}, ${data.uf}, Brasil`
          : undefined,
    };
  } catch {
    return null;
  }
}

async function queryPhoton(
  query: string,
  biasLat = -3.7319,
  biasLon = -38.5267
): Promise<{ lat: number; lon: number; displayName: string } | null> {
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(
      query
    )}&lat=${biasLat}&lon=${biasLon}&limit=4`;
    const res = await fetchWithTimeout(
      url,
      { headers: { "User-Agent": USER_AGENT } },
      4200
    );
    if (!res.ok) return null;
    const data: any = await res.json();
    const features: any[] = data?.features || [];
    for (const f of features) {
      const coords = f?.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const [lon, lat] = [Number(coords[0]), Number(coords[1])];
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (!isInsideBrazil(lat, lon)) continue;
      const p = f.properties || {};
      if (p.countrycode && String(p.countrycode).toUpperCase() !== "BR") {
        continue;
      }
      const labelParts = [
        p.street || p.name,
        p.housenumber,
        p.district || p.suburb,
        p.city,
        p.state,
      ].filter(Boolean);
      return {
        lat,
        lon,
        displayName: labelParts.join(", ") || query,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function queryNominatim(
  query: string
): Promise<{ lat: number; lon: number; displayName: string } | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=br&limit=2&q=${encodeURIComponent(
      query
    )}`;
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          "User-Agent": USER_AGENT,
          "Accept-Language": "pt-BR,pt;q=0.9",
        },
      },
      4500
    );
    if (!res.ok) return null;
    const list: any[] = await res.json();
    if (!Array.isArray(list) || list.length === 0) return null;
    const item = list[0];
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !isInsideBrazil(lat, lon)) {
      return null;
    }
    return {
      lat,
      lon,
      displayName: String(item.display_name || query)
        .split(",")
        .slice(0, 4)
        .join(",")
        .trim(),
    };
  } catch {
    return null;
  }
}

export async function geocodeBrazilianAddress(params: {
  address: string;
  neighborhood: string;
  defaultCity: string;
  cache: Record<string, CachedGeocodePoint>;
  newCacheEntries: Record<string, CachedGeocodePoint>;
  biasLat?: number;
  biasLon?: number;
}): Promise<CachedGeocodePoint | null> {
  const rawAddr = (params.address || "").trim();
  const rawNeigh = (params.neighborhood || "").trim();
  const city = (params.defaultCity || "Fortaleza, CE, Brasil").trim();

  if (!rawAddr && !rawNeigh) return null;

  // 1. Direct coordinates or Google Maps @lat,lon link
  const direct = tryParseDirectCoordinates(rawAddr);
  if (direct) {
    return {
      lat: direct.lat,
      lon: direct.lon,
      displayName: `${direct.lat.toFixed(5)}, ${direct.lon.toFixed(5)}`,
      precision: "exact",
      updatedAt: new Date().toISOString(),
    };
  }

  const cacheKey = normalizeText(`${rawAddr}|${rawNeigh}|${city}`);
  if (params.cache[cacheKey]) {
    return params.cache[cacheKey];
  }
  if (params.newCacheEntries[cacheKey]) {
    return params.newCacheEntries[cacheKey];
  }

  // 2. Enrich via CEP if present
  const cepInfo = await enrichWithViaCepIfPresent(rawAddr);
  const effectiveNeigh = rawNeigh || cepInfo?.neighborhood || "";
  const effectiveCity = cepInfo?.cityUf || city;

  const { withNumber, streetOnly } = stripAddressComplements(
    cepInfo?.street && !/[a-zA-Z]{3,}/.test(rawAddr.replace(/\d{5}-?\d{3}/g, ""))
      ? `${cepInfo.street}, ${rawAddr.replace(/\d{5}-?\d{3}/g, "").trim()}`
      : rawAddr
  );

  const candidates: Array<{
    q: string;
    precision: "exact" | "street" | "neighborhood";
  }> = [];

  if (withNumber) {
    if (effectiveNeigh) {
      candidates.push({
        q: `${withNumber}, ${effectiveNeigh}, ${effectiveCity}`,
        precision: "exact",
      });
    }
    candidates.push({
      q: `${withNumber}, ${effectiveCity}`,
      precision: "exact",
    });
  }

  if (streetOnly && streetOnly !== withNumber) {
    if (effectiveNeigh) {
      candidates.push({
        q: `${streetOnly}, ${effectiveNeigh}, ${effectiveCity}`,
        precision: "street",
      });
    }
    candidates.push({
      q: `${streetOnly}, ${effectiveCity}`,
      precision: "street",
    });
  }

  if (effectiveNeigh) {
    candidates.push({
      q: `${effectiveNeigh}, ${effectiveCity}`,
      precision: "neighborhood",
    });
  }

  for (const cand of candidates) {
    const found =
      (await queryPhoton(cand.q, params.biasLat, params.biasLon)) ||
      (await queryNominatim(cand.q));

    if (found) {
      // Sanity check: if biased to a city origin, reject crazy >180km jumps in another state when neighborhood fallback
      if (
        params.biasLat !== undefined &&
        params.biasLon !== undefined &&
        haversineKm(params.biasLat, params.biasLon, found.lat, found.lon) > 250
      ) {
        continue;
      }

      const point: CachedGeocodePoint = {
        lat: found.lat,
        lon: found.lon,
        displayName: found.displayName,
        precision: cand.precision,
        updatedAt: new Date().toISOString(),
      };
      params.newCacheEntries[cacheKey] = point;
      return point;
    }
  }

  return null;
}

// ============================================================================
// OSRM DISTANCE MATRIX + HELD-KARP / 2-OPT TSP ROUTE SOLVER
// ============================================================================

function buildHaversineFallbackMatrices(nodes: RouteGeoNode[]): {
  distanceKmMatrix: number[][];
  durationMinMatrix: number[][];
} {
  const n = nodes.length;
  const ROAD_FACTOR = 1.32; // Typical Brazilian urban street tortuosity vs straight line
  const AVG_KM_PER_MIN = 0.44; // ~26.4 km/h urban traffic average

  const distanceKmMatrix: number[][] = Array.from({ length: n }, () =>
    Array(n).fill(0)
  );
  const durationMinMatrix: number[][] = Array.from({ length: n }, () =>
    Array(n).fill(0)
  );

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const straight = haversineKm(
        nodes[i].lat,
        nodes[i].lon,
        nodes[j].lat,
        nodes[j].lon
      );
      const roadKm = Math.max(0.2, Number((straight * ROAD_FACTOR).toFixed(2)));
      distanceKmMatrix[i][j] = roadKm;
      durationMinMatrix[i][j] = Math.max(1, Math.round(roadKm / AVG_KM_PER_MIN + 1));
    }
  }

  return { distanceKmMatrix, durationMinMatrix };
}

async function buildRoadMatrices(nodes: RouteGeoNode[]): Promise<{
  distanceKmMatrix: number[][];
  durationMinMatrix: number[][];
  source: "osrm_road" | "haversine_estimated";
}> {
  const fallback = buildHaversineFallbackMatrices(nodes);
  if (nodes.length < 2) {
    return { ...fallback, source: "osrm_road" };
  }

  try {
    const coordStr = nodes
      .map((n) => `${n.lon.toFixed(6)},${n.lat.toFixed(6)}`)
      .join(";");
    const url = `https://router.project-osrm.org/table/v1/driving/${coordStr}?annotations=distance,duration`;
    const res = await fetchWithTimeout(
      url,
      { headers: { "User-Agent": USER_AGENT } },
      5500
    );
    if (!res.ok) return { ...fallback, source: "haversine_estimated" };

    const data: any = await res.json();
    if (data?.code !== "Ok" || !Array.isArray(data.distances)) {
      return { ...fallback, source: "haversine_estimated" };
    }

    const n = nodes.length;
    const distanceKmMatrix: number[][] = Array.from({ length: n }, () =>
      Array(n).fill(0)
    );
    const durationMinMatrix: number[][] = Array.from({ length: n }, () =>
      Array(n).fill(0)
    );

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const rawMeters = data.distances?.[i]?.[j];
        const rawSeconds = data.durations?.[i]?.[j];
        distanceKmMatrix[i][j] =
          typeof rawMeters === "number" && rawMeters > 0
            ? Number((rawMeters / 1000).toFixed(2))
            : fallback.distanceKmMatrix[i][j];
        durationMinMatrix[i][j] =
          typeof rawSeconds === "number" && rawSeconds > 0
            ? Math.max(1, Math.round(rawSeconds / 60))
            : fallback.durationMinMatrix[i][j];
      }
    }

    return { distanceKmMatrix, durationMinMatrix, source: "osrm_road" };
  } catch {
    return { ...fallback, source: "haversine_estimated" };
  }
}

export function solveOptimalStopOrder(
  distanceKmMatrix: number[][],
  includeReturnToOrigin: boolean
): number[] {
  // Nodes: 0 = origin, 1..K = stops
  const totalNodes = distanceKmMatrix.length;
  const k = totalNodes - 1;
  if (k <= 0) return [];
  if (k === 1) return [1];

  const routeCost = (order: number[]): number => {
    let cost = 0;
    let prev = 0;
    for (const idx of order) {
      cost += distanceKmMatrix[prev][idx] ?? 0;
      prev = idx;
    }
    if (includeReturnToOrigin) {
      cost += distanceKmMatrix[prev][0] ?? 0;
    }
    return cost;
  };

  // Exact Held-Karp Dynamic Programming TSP for up to 11 stops (runs in < 2ms!)
  if (k <= 11) {
    const fullMask = (1 << k) - 1;
    const dp: number[][] = Array.from({ length: 1 << k }, () =>
      Array(k).fill(Infinity)
    );
    const parent: number[][] = Array.from({ length: 1 << k }, () =>
      Array(k).fill(-1)
    );

    for (let i = 0; i < k; i++) {
      dp[1 << i][i] = distanceKmMatrix[0][i + 1];
    }

    for (let mask = 1; mask <= fullMask; mask++) {
      for (let last = 0; last < k; last++) {
        if (!(mask & (1 << last))) continue;
        const currCost = dp[mask][last];
        if (!Number.isFinite(currCost)) continue;

        for (let next = 0; next < k; next++) {
          if (mask & (1 << next)) continue;
          const nextMask = mask | (1 << next);
          const cand = currCost + distanceKmMatrix[last + 1][next + 1];
          if (cand < dp[nextMask][next]) {
            dp[nextMask][next] = cand;
            parent[nextMask][next] = last;
          }
        }
      }
    }

    let bestEnd = 0;
    let bestTotal = Infinity;
    for (let last = 0; last < k; last++) {
      const cand =
        dp[fullMask][last] +
        (includeReturnToOrigin ? distanceKmMatrix[last + 1][0] : 0);
      if (cand < bestTotal) {
        bestTotal = cand;
        bestEnd = last;
      }
    }

    const path: number[] = [];
    let currMask = fullMask;
    let curr = bestEnd;
    while (curr !== -1) {
      path.push(curr + 1);
      const prev = parent[currMask][curr];
      currMask ^= 1 << curr;
      curr = prev;
    }
    path.reverse();

    if (includeReturnToOrigin && path.length >= 2) {
      const rev = [...path].reverse();
      const fwdCost = routeCost(path);
      const revCost = routeCost(rev);
      // If reverse loop has virtually identical total road distance (within 0.35 km) and starts closer to base, start with the closer customer!
      if (
        revCost <= fwdCost + 0.35 &&
        distanceKmMatrix[0][rev[0]] + 0.1 < distanceKmMatrix[0][path[0]]
      ) {
        return rev;
      }
    }

    return path;
  }

  // Nearest-Neighbor + 2-Opt refinement for larger routes (12+ stops)
  const unvisited = new Set<number>();
  for (let i = 1; i <= k; i++) unvisited.add(i);

  const tour: number[] = [];
  let curr = 0;
  while (unvisited.size > 0) {
    let bestNext = -1;
    let bestDist = Infinity;
    for (const cand of Array.from(unvisited)) {
      const d = distanceKmMatrix[curr][cand];
      if (d < bestDist) {
        bestDist = d;
        bestNext = cand;
      }
    }
    tour.push(bestNext);
    unvisited.delete(bestNext);
    curr = bestNext;
  }

  // 2-Opt local search
  let improved = true;
  let guard = 0;
  while (improved && guard < 120) {
    improved = false;
    guard++;
    let bestCost = routeCost(tour);
    for (let i = 0; i < tour.length - 1; i++) {
      for (let j = i + 1; j < tour.length; j++) {
        const candidate = [
          ...tour.slice(0, i),
          ...tour.slice(i, j + 1).reverse(),
          ...tour.slice(j + 1),
        ];
        const candCost = routeCost(candidate);
        if (candCost + 0.001 < bestCost) {
          tour.splice(0, tour.length, ...candidate);
          bestCost = candCost;
          improved = true;
        }
      }
    }
  }

  return tour;
}

async function fetchRoadPolyline(
  nodes: RouteGeoNode[],
  orderedStopIndices: number[],
  includeReturnToOrigin: boolean
): Promise<Array<[number, number]>> {
  const seqIndices = [
    0,
    ...orderedStopIndices,
    ...(includeReturnToOrigin && orderedStopIndices.length > 0 ? [0] : []),
  ];
  const straightFallback: Array<[number, number]> = seqIndices
    .map((idx) => nodes[idx])
    .filter(Boolean)
    .map((n) => [n.lat, n.lon]);

  if (seqIndices.length < 2) return straightFallback;

  try {
    const coordStr = seqIndices
      .map((idx) => nodes[idx])
      .filter(Boolean)
      .map((n) => `${n.lon.toFixed(6)},${n.lat.toFixed(6)}`)
      .join(";");
    const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`;
    const res = await fetchWithTimeout(
      url,
      { headers: { "User-Agent": USER_AGENT } },
      4500
    );
    if (!res.ok) return straightFallback;
    const data: any = await res.json();
    const coords: any[] = data?.routes?.[0]?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) return straightFallback;

    // GeoJSON is [lon, lat]; convert to [lat, lon] and downsample to max ~250 points for super light JSON
    const step = Math.max(1, Math.floor(coords.length / 240));
    const poly: Array<[number, number]> = [];
    for (let i = 0; i < coords.length; i += step) {
      poly.push([Number(coords[i][1]), Number(coords[i][0])]);
    }
    const last = coords[coords.length - 1];
    poly.push([Number(last[1]), Number(last[0])]);
    return poly;
  } catch {
    return straightFallback;
  }
}

export function upsertLearnedNeighborhoodEntry(
  draft: DatabaseState,
  rawNeighborhood: string,
  kmFromOrigin: number,
  feeBRL: number,
  isManualOverride = false
) {
  const cleanName = (rawNeighborhood || "").trim();
  const key = normalizeText(cleanName);
  if (!key || cleanName.length < 2) return;

  if (!Array.isArray(draft.neighborhoodFees)) {
    draft.neighborhoodFees = [];
  }

  const existing = draft.neighborhoodFees.find((n) => n.key === key);
  if (existing) {
    if (existing.manualOverride && !isManualOverride) {
      // Preserve manual price override, only refine avgKm if > 0
      if (kmFromOrigin > 0) {
        existing.avgKm = Number(
          ((existing.avgKm * existing.samples + kmFromOrigin) /
            (existing.samples + 1)).toFixed(2)
        );
        existing.samples += 1;
      }
      return;
    }

    if (isManualOverride) {
      existing.neighborhood = cleanName;
      if (kmFromOrigin > 0) existing.avgKm = Number(kmFromOrigin.toFixed(2));
      existing.suggestedFee = roundCurrency(feeBRL);
      existing.manualOverride = true;
      existing.updatedAt = new Date().toISOString();
    } else {
      const n = existing.samples;
      existing.avgKm = Number(
        ((existing.avgKm * n + kmFromOrigin) / (n + 1)).toFixed(2)
      );
      existing.suggestedFee = roundCurrency(
        (existing.suggestedFee * n + feeBRL) / (n + 1)
      );
      existing.samples = n + 1;
      existing.updatedAt = new Date().toISOString();
    }
  } else {
    draft.neighborhoodFees.push({
      key,
      neighborhood: cleanName,
      avgKm: Number(Math.max(0.3, kmFromOrigin).toFixed(2)),
      suggestedFee: roundCurrency(feeBRL),
      samples: 1,
      manualOverride: isManualOverride,
      updatedAt: new Date().toISOString(),
    });
  }

  draft.neighborhoodFees.sort((a, b) =>
    a.neighborhood.localeCompare(b.neighborhood, "pt-BR", {
      sensitivity: "base",
    })
  );
}

export async function handleQuickFreightQuote(
  req: QuickFreightQuoteRequest
): Promise<QuickFreightQuoteResponse> {
  const state = storage.getState();
  const originAddr = (
    req.originAddress ||
    state.settings.deliveryOriginAddress ||
    ""
  ).trim();
  const defaultCity = (
    req.defaultCity ||
    state.settings.deliveryDefaultCity ||
    "Fortaleza, CE, Brasil"
  ).trim();

  if (!originAddr) {
    throw new Error(
      "Configure primeiro o Endereço de Saída (Base da Feira da Bibi) na aba Rotas & Frete."
    );
  }

  const destAddr = (req.address || "").trim();
  const destNeigh = (req.neighborhood || "").trim();
  if (!destAddr && !destNeigh) {
    throw new Error("Informe a rua, CEP ou bairro do cliente para cotar o frete.");
  }

  const existingCache = state.geocodeCache || {};
  const newCacheEntries: Record<string, CachedGeocodePoint> = {};

  const originGeo = await geocodeBrazilianAddress({
    address: originAddr,
    neighborhood: "",
    defaultCity,
    cache: existingCache,
    newCacheEntries,
  });

  if (!originGeo) {
    throw new Error(
      `Não foi possível localizar o endereço base "${originAddr}".`
    );
  }

  const destGeo = await geocodeBrazilianAddress({
    address: destAddr,
    neighborhood: destNeigh,
    defaultCity,
    cache: existingCache,
    newCacheEntries,
    biasLat: originGeo.lat,
    biasLon: originGeo.lon,
  });

  if (!destGeo) {
    throw new Error(
      `Não encontramos "${destAddr || destNeigh}" no mapa. Tente informar Rua + Bairro ou CEP.`
    );
  }

  if (Object.keys(newCacheEntries).length > 0) {
    await storage.update((draft) => {
      draft.geocodeCache = {
        ...(draft.geocodeCache || {}),
        ...newCacheEntries,
      };
    });
  }

  const nodes: RouteGeoNode[] = [
    {
      index: 0,
      kind: "origin",
      customerName: "Base",
      address: originAddr,
      neighborhood: "",
      lat: originGeo.lat,
      lon: originGeo.lon,
      resolvedDisplayName: originGeo.displayName,
      precision: originGeo.precision,
    },
    {
      index: 1,
      kind: "stop",
      customerName: "Cotação",
      address: destAddr,
      neighborhood: destNeigh,
      lat: destGeo.lat,
      lon: destGeo.lon,
      resolvedDisplayName: destGeo.displayName,
      precision: destGeo.precision,
    },
  ];

  const { distanceKmMatrix, durationMinMatrix } = await buildRoadMatrices(nodes);
  const oneWayKm = Number((distanceKmMatrix[0]?.[1] ?? 1).toFixed(2));
  const backKm = Number((distanceKmMatrix[1]?.[0] ?? oneWayKm).toFixed(2));
  const oneWayMin = Math.max(1, Math.round(durationMinMatrix[0]?.[1] ?? 5));
  const roundTripKm = Number((oneWayKm + backKm).toFixed(2));

  const kmPerL =
    req.kmPerLiter ?? state.settings.vehicleKmPerLiter ?? 10.5;
  const fuelPrice =
    req.fuelPricePerLiter ?? state.settings.fuelPricePerLiter ?? 6.29;
  const includeReturn =
    req.includeReturn ?? state.settings.includeReturnInRoute ?? true;
  const extraPerStop =
    req.extraFeePerStop ?? state.settings.extraFeePerStop ?? 0;
  const rounding =
    req.rounding ?? state.settings.feeRounding ?? "0.5";

  const fuelCostOneWayBRL = roundCurrency((oneWayKm / kmPerL) * fuelPrice);
  const fuelCostRoundTripBRL = roundCurrency((roundTripKm / kmPerL) * fuelPrice);

  const baseFuel = includeReturn ? fuelCostRoundTripBRL : fuelCostOneWayBRL;
  const rawSuggestedFeeBRL = roundCurrency(baseFuel + extraPerStop);
  const suggestedFeeBRL = applyFeeRounding(rawSuggestedFeeBRL, rounding);

  const placeLabel = [destAddr, destNeigh].filter(Boolean).join(" - ");
  const feeFormatted = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(suggestedFeeBRL);

  const freeMin = state.settings.freeDeliveryMinOrder;
  const maxFreeKm = state.settings.freeDeliveryMaxKm;
  let freeHint = "";
  if (freeMin && freeMin > 0) {
    if (!maxFreeKm || oneWayKm <= maxFreeKm) {
      freeHint = ` (Em pedidos a partir de R$ ${freeMin.toFixed(0)}, a entrega sai grátis!)`;
    }
  }

  const whatsappQuoteText = `Olá! 😊 A taxa de entrega da *${state.settings.storeName}* para *${placeLabel}* (~${oneWayKm
    .toFixed(1)
    .replace(".", ",")} km) fica *${feeFormatted}*${freeHint}. Posso anotar seu pedido para terça-feira? 🍓🍃`;

  return {
    address: destAddr,
    neighborhood: destNeigh,
    resolvedDisplayName: destGeo.displayName,
    precision: destGeo.precision,
    lat: destGeo.lat,
    lon: destGeo.lon,
    oneWayKm,
    oneWayMin,
    roundTripKm,
    fuelCostOneWayBRL,
    fuelCostRoundTripBRL,
    rawSuggestedFeeBRL,
    suggestedFeeBRL,
    whatsappQuoteText,
  };
}

export async function handleOptimizeDeliveryRoute(
  req: OptimizeRouteRequest
): Promise<OptimizeRouteResponse> {
  const state = storage.getState();
  const originAddr = (req.originAddress || "").trim();
  const defaultCity = (req.defaultCity || "Fortaleza, CE, Brasil").trim();

  if (!originAddr) {
    throw new Error(
      "Informe o endereço de saída (ponto de partida da Feira da Bibi)."
    );
  }

  const existingCache = state.geocodeCache || {};
  const newCacheEntries: Record<string, CachedGeocodePoint> = {};

  // 1. Geocode origin
  const originGeo = await geocodeBrazilianAddress({
    address: originAddr,
    neighborhood: "",
    defaultCity,
    cache: existingCache,
    newCacheEntries,
  });

  if (!originGeo) {
    throw new Error(
      `Não conseguimos localizar o endereço de saída "${originAddr}". Tente informar Rua, Número e Bairro (ou Cidade).`
    );
  }

  const nodes: RouteGeoNode[] = [
    {
      index: 0,
      kind: "origin",
      customerName: "Ponto de Partida (Base)",
      address: originAddr,
      neighborhood: "",
      lat: originGeo.lat,
      lon: originGeo.lon,
      resolvedDisplayName: originGeo.displayName,
      precision: originGeo.precision,
    },
  ];

  const unresolvedStops: UnresolvedRouteStop[] = [];

  const targetOrders = state.orders.filter(
    (o) =>
      o.fairId === req.fairId &&
      o.status !== "cancelled" &&
      req.orderIds.includes(o.id)
  );

  for (const order of targetOrders) {
    // 1. Check pinned coordinates on the order or on the linked saved customer, or URL pasted in address!
    const linkedCust = order.customerId
      ? state.customers.find((c) => c.id === order.customerId)
      : state.customers.find(
          (c) => normalizeText(c.name) === normalizeText(order.customerName)
        );
    const urlCoords = parseLatLonOrGoogleMapsUrl(order.address);
    const pinnedLat =
      typeof order.pinnedLat === "number"
        ? order.pinnedLat
        : urlCoords
        ? urlCoords.lat
        : typeof linkedCust?.pinnedLat === "number"
        ? linkedCust.pinnedLat
        : null;
    const pinnedLon =
      typeof order.pinnedLon === "number"
        ? order.pinnedLon
        : urlCoords
        ? urlCoords.lon
        : typeof linkedCust?.pinnedLon === "number"
        ? linkedCust.pinnedLon
        : null;

    if (pinnedLat !== null && pinnedLon !== null) {
      nodes.push({
        index: nodes.length,
        kind: "stop",
        orderId: order.id,
        customerName: order.customerName,
        address: order.address,
        neighborhood: order.neighborhood,
        lat: pinnedLat,
        lon: pinnedLon,
        resolvedDisplayName: `📍 Pino Exato (${pinnedLat.toFixed(5)}, ${pinnedLon.toFixed(5)})`,
        precision: "exact",
        pinned: true,
      });
      continue;
    }

    if (!order.address.trim() && !order.neighborhood.trim()) {
      unresolvedStops.push({
        orderId: order.id,
        customerName: order.customerName,
        address: order.address,
        neighborhood: order.neighborhood,
        reason: "Pedido sem endereço e sem bairro preenchidos.",
      });
      continue;
    }

    const geo = await geocodeBrazilianAddress({
      address: order.address,
      neighborhood: order.neighborhood,
      defaultCity,
      cache: existingCache,
      newCacheEntries,
      biasLat: originGeo.lat,
      biasLon: originGeo.lon,
    });

    if (!geo) {
      unresolvedStops.push({
        orderId: order.id,
        customerName: order.customerName,
        address: order.address,
        neighborhood: order.neighborhood,
        reason:
          "Endereço não encontrado no mapa. Verifique a grafia da rua ou informe o bairro/CEP.",
      });
      continue;
    }

    nodes.push({
      index: nodes.length,
      kind: "stop",
      orderId: order.id,
      customerName: order.customerName,
      address: order.address,
      neighborhood: order.neighborhood,
      lat: geo.lat,
      lon: geo.lon,
      resolvedDisplayName: geo.displayName,
      precision: geo.precision,
    });
  }

  const { distanceKmMatrix, durationMinMatrix, source } =
    await buildRoadMatrices(nodes);

  const optimalStopNodeIndices = solveOptimalStopOrder(
    distanceKmMatrix,
    req.includeReturnToOrigin
  );

  // Persist settings, geocode cache, AND auto-learned neighborhood distances/fees!
  await storage.update((draft) => {
    draft.settings.deliveryOriginAddress = originAddr;
    draft.settings.deliveryDefaultCity = defaultCity;
    const kmPerL =
      typeof req.vehicleKmPerLiter === "number" && req.vehicleKmPerLiter > 0
        ? req.vehicleKmPerLiter
        : draft.settings.vehicleKmPerLiter ?? 10.5;
    const fuelP =
      typeof req.fuelPricePerLiter === "number" && req.fuelPricePerLiter >= 0
        ? roundCurrency(req.fuelPricePerLiter)
        : draft.settings.fuelPricePerLiter ?? 6.29;
    const incRet =
      typeof req.includeReturnToOrigin === "boolean"
        ? req.includeReturnToOrigin
        : draft.settings.includeReturnInRoute ?? true;
    const extraStop =
      typeof req.extraFeePerStop === "number" && req.extraFeePerStop >= 0
        ? roundCurrency(req.extraFeePerStop)
        : draft.settings.extraFeePerStop ?? 0;
    const rounding = req.feeRounding || draft.settings.feeRounding || "0.5";

    draft.settings.vehicleKmPerLiter = kmPerL;
    draft.settings.fuelPricePerLiter = fuelP;
    draft.settings.includeReturnInRoute = incRet;
    draft.settings.extraFeePerStop = extraStop;
    if (req.feeSplitMode) draft.settings.feeSplitMode = req.feeSplitMode;
    draft.settings.feeRounding = rounding;
    if (typeof req.defaultDepartureTime === "string") {
      draft.settings.defaultDepartureTime = req.defaultDepartureTime;
    }
    if (typeof req.avgStopMinutes === "number" && req.avgStopMinutes >= 0) {
      draft.settings.avgStopMinutes = req.avgStopMinutes;
    }

    if (Object.keys(newCacheEntries).length > 0) {
      const merged = { ...(draft.geocodeCache || {}), ...newCacheEntries };
      const keys = Object.keys(merged);
      if (keys.length > 500) {
        for (const k of keys.slice(0, keys.length - 500)) {
          delete merged[k];
        }
      }
      draft.geocodeCache = merged;
    }

    // Auto-learn neighborhood average distance & suggested fee from real route stops
    const costPerKm = kmPerL > 0 ? fuelP / kmPerL : 0;
    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n.neighborhood.trim()) continue;
      const directKm = distanceKmMatrix[0]?.[i] ?? 0;
      if (directKm <= 0) continue;
      const estFuel = directKm * (incRet ? 1.5 : 1.0) * costPerKm;
      const estFee = applyFeeRounding(estFuel + extraStop, rounding);
      upsertLearnedNeighborhoodEntry(draft, n.neighborhood, directKm, estFee, false);
    }
  });

  const polylineCoords = await fetchRoadPolyline(
    nodes,
    optimalStopNodeIndices,
    req.includeReturnToOrigin
  );

  return {
    nodes,
    unresolvedStops,
    optimalStopNodeIndices,
    distanceKmMatrix,
    durationMinMatrix,
    matrixSource: source,
    polylineCoords,
  };
}
