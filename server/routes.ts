import type { Express, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { storage, createBibiOfficialFruits } from "./storage.js";
import {
  batchInputSchema,
  computeCatalogDeliveryFee,
  Customer,
  DELIVERY_SHIFTS,
  ExtraExpense,
  FairCycle,
  FlyerMeta,
  fruitInputSchema,
  GEMINI_MODEL_TIERS,
  loginSchema,
  normalizeText,
  Order,
  orderInputSchema,
  OrderItem,
  PrepConversion,
  prepConversionInputSchema,
  publicOrderInputSchema,
  PublicSettings,
  PurchaseBatch,
  roundCurrency,
  WasteRecord,
} from "../shared/schema.js";
import { computeFairAnalytics } from "../shared/analytics.js";
import {
  getActiveGeminiKey,
  handleBibiAssistantChat,
  markFruitOutOfStockInState,
  undoBibiAction,
} from "./bibiAssistant.js";
import {
  applyExplicitTeaching,
  ensureAiLearning,
  recordLearnedInteraction,
} from "./bibiLearning.js";
import {
  handleOptimizeDeliveryRoute,
  handleQuickFreightQuote,
  upsertLearnedNeighborhoodEntry,
} from "./deliveryRouter.js";
import { parseLatLonOrGoogleMapsUrl } from "../shared/routeTypes.js";

const TOKEN_SECRET =
  process.env.SESSION_SECRET || "feira-da-bibi-secret-key-2026-fortaleza";

function createToken(pin: string): string {
  const payload = `admin:${Date.now()}`;
  const sig = crypto
    .createHmac("sha256", `${TOKEN_SECRET}:${pin}`)
    .update(payload)
    .digest("hex");
  return Buffer.from(`${payload}:${sig}`).toString("base64url");
}

function verifyToken(token: string | undefined, currentPin: string): boolean {
  if (!token) return false;
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf-8");
    const parts = decoded.split(":");
    if (parts.length !== 3) return false;
    const [role, ts, sig] = parts;
    if (role !== "admin") return false;
    const expected = crypto
      .createHmac("sha256", `${TOKEN_SECRET}:${currentPin}`)
      .update(`${role}:${ts}`)
      .digest("hex");
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  } catch {
    return false;
  }
}

function getActivePin(): string {
  return process.env.ADMIN_PIN || storage.getState().settings.adminPin || "1234";
}

function toPublicSettings(): PublicSettings {
  const { adminPin: _pin, geminiApiKey: _aiKey, ...rest } = storage.getState().settings;
  return rest;
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7)
    : (req.query.token as string | undefined);
  if (!verifyToken(token, getActivePin())) {
    res.status(401).json({ message: "Sessão expirada ou senha inválida." });
    return;
  }
  next();
}

function upsertCustomerHelper(
  customers: Customer[],
  data: {
    customerId?: string | null;
    name: string;
    phone: string;
    address: string;
    neighborhood: string;
    deliveryFee: number;
  }
): string {
  const cleanPhone = data.phone.replace(/\D/g, "");
  const normName = normalizeText(data.name);

  let existing = data.customerId
    ? customers.find((c) => c.id === data.customerId)
    : undefined;

  if (!existing && cleanPhone.length >= 8) {
    existing = customers.find((c) => c.phone.replace(/\D/g, "") === cleanPhone);
  }
  if (!existing && normName) {
    existing = customers.find((c) => normalizeText(c.name) === normName);
  }

  if (existing) {
    if (data.phone.trim()) existing.phone = data.phone.trim();
    if (data.address.trim()) existing.address = data.address.trim();
    if (data.neighborhood.trim()) existing.neighborhood = data.neighborhood.trim();
    if (data.deliveryFee >= 0) existing.defaultDeliveryFee = data.deliveryFee;
    return existing.id;
  }

  const created: Customer = {
    id: crypto.randomUUID(),
    name: data.name.trim(),
    phone: data.phone.trim(),
    address: data.address.trim(),
    neighborhood: data.neighborhood.trim(),
    defaultDeliveryFee: data.deliveryFee,
    notes: "",
    createdAt: new Date().toISOString(),
  };
  customers.unshift(created);
  return created.id;
}

export function registerRoutes(app: Express) {
  // --- AUTH ---
  app.post("/api/auth/login", (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Informe a senha." });
      return;
    }
    const currentPin = getActivePin();
    if (parsed.data.pin.trim() !== currentPin) {
      res.status(401).json({ message: "Senha incorreta. Tente novamente." });
      return;
    }
    const token = createToken(currentPin);
    res.json({ token, settings: toPublicSettings() });
  });

  app.get("/api/auth/check", (req, res) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;
    const valid = verifyToken(token, getActivePin());
    res.json({
      authenticated: valid,
      usingDefaultPin: getActivePin() === "1234" && !process.env.ADMIN_PIN,
    });
  });

  // --- PUBLIC FLYERS & CATALOG ---
  app.get("/api/public/flyers/:id", async (req, res) => {
    try {
      const found = await storage.getFlyerBinary(req.params.id);
      if (!found) {
        res.status(404).send("Arte não encontrada");
        return;
      }
      res.setHeader("Content-Type", found.mimeType);
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.send(found.buffer);
    } catch {
      res.status(500).send("Erro ao carregar arte");
    }
  });

  app.get("/api/public/catalog", (_req, res) => {
    const state = storage.getState();
    const activeFair =
      state.fairs.find((f) => f.id === state.activeFairId) || state.fairs[0];

    const { fruitSummaries } = computeFairAnalytics(
      state,
      activeFair,
      state.batches,
      state.orders,
      state.wastes,
      state.expenses
    );

    const catalogItems = fruitSummaries
      .filter((s) => {
        if (!s.fruit.active || !s.fruit.availableInCatalog) return false;
        if (state.settings.catalogStatus === "ready_stock_only") {
          return s.availableReadyStockQty > 0;
        }
        return true;
      })
      .map((s) => ({
        id: s.fruit.id,
        name: s.fruit.name,
        emoji: s.fruit.emoji,
        category: s.fruit.category,
        saleUnit: s.fruit.saleUnit,
        stepQty: s.fruit.stepQty,
        pricingMode: s.fruit.pricingMode,
        salePrice: s.fruit.salePrice,
        notes: s.fruit.notes,
        availableReadyStockQty: s.availableReadyStockQty,
      }));

    const publicFlyers: FlyerMeta[] = [];
    if (state.settings.showDefaultFlyerInCatalog !== false) {
      publicFlyers.push({
        id: "default",
        title: "Arte Oficial Feira da Bibi",
        url: "/arte-feira-da-bibi.jpg",
        visibleInCatalog: true,
        isDefault: true,
        createdAt: "",
      });
    }
    for (const fl of state.flyers || []) {
      if (fl.visibleInCatalog) {
        publicFlyers.push(fl);
      }
    }

    res.json({
      settings: toPublicSettings(),
      fair: {
        id: activeFair.id,
        name: activeFair.name,
        date: activeFair.date,
        status: activeFair.status,
      },
      fruits: catalogItems,
      flyers: publicFlyers,
      neighborhoodFees: state.neighborhoodFees || [],
    });
  });

  app.post("/api/public/orders", async (req, res) => {
    const parsed = publicOrderInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message || "Dados inválidos no pedido.",
      });
      return;
    }

    const state = storage.getState();
    if (state.settings.catalogStatus === "closed") {
      res.status(400).json({
        message: "O cardápio de pedidos está temporariamente fechado.",
      });
      return;
    }

    const data = parsed.data;
    if (data.fulfillmentType === "delivery" && data.address.trim().length < 4) {
      res.status(400).json({
        message: "Informe o endereço completo para entrega a domicílio.",
      });
      return;
    }

    const activeFair =
      state.fairs.find((f) => f.id === state.activeFairId) || state.fairs[0];

    const { fruitSummaries } = computeFairAnalytics(
      state,
      activeFair,
      state.batches,
      state.orders,
      state.wastes,
      state.expenses
    );

    const orderItems: OrderItem[] = [];
    let estimatedSubtotal = 0;

    for (const rawItem of data.items) {
      const summary = fruitSummaries.find((s) => s.fruit.id === rawItem.fruitId);
      if (!summary || !summary.fruit.active || !summary.fruit.availableInCatalog) {
        res.status(400).json({ message: "Um dos itens selecionados não está mais disponível." });
        return;
      }
      if (
        state.settings.catalogStatus === "ready_stock_only" &&
        rawItem.orderedQty > summary.availableReadyStockQty + 0.001
      ) {
        res.status(400).json({
          message: `Temos apenas ${summary.availableReadyStockQty} ${summary.fruit.saleUnit} disponíveis de ${summary.fruit.name} na pronta entrega.`,
        });
        return;
      }

      const reqUnit = rawItem.orderUnit || summary.fruit.saleUnit;
      const price = summary.fruit.salePrice;
      if (price !== null && reqUnit === summary.fruit.saleUnit) {
        estimatedSubtotal += rawItem.orderedQty * price;
      }

      orderItems.push({
        id: crypto.randomUUID(),
        fruitId: summary.fruit.id,
        fruitName: summary.fruit.name,
        emoji: summary.fruit.emoji,
        unit: summary.fruit.saleUnit,
        orderUnit: reqUnit,
        orderedQty: rawItem.orderedQty,
        actualQty: null,
        customUnitCost: null,
        unitPrice: price,
        separated: false,
        itemNotes: rawItem.itemNotes.trim(),
      });
    }

    const feeCalc = computeCatalogDeliveryFee({
      fulfillmentType: data.fulfillmentType,
      subtotal: estimatedSubtotal,
      neighborhood: data.neighborhood,
      settings: toPublicSettings(),
      neighborhoodFees: state.neighborhoodFees,
    });
    const deliveryFee = feeCalc.fee;

    let createdOrder!: Order;
    await storage.update((draft) => {
      const customerId = upsertCustomerHelper(draft.customers, {
        name: data.customerName,
        phone: data.customerPhone,
        address: data.address,
        neighborhood: data.neighborhood,
        deliveryFee,
      });

      createdOrder = {
        id: crypto.randomUUID(),
        fairId: activeFair.id,
        customerId,
        customerName: data.customerName.trim(),
        customerPhone: data.customerPhone.trim(),
        source: "online_catalog",
        orderType:
          draft.settings.catalogStatus === "ready_stock_only"
            ? "ready_stock"
            : "preorder",
        fulfillmentType: data.fulfillmentType,
        deliveryShift: data.deliveryShift || "any",
        address: data.address.trim(),
        neighborhood: data.neighborhood.trim(),
        deliveryFee,
        discount: 0,
        status: "pending",
        paymentStatus: "unpaid",
        paymentMethod: null,
        notes: data.notes.trim(),
        items: orderItems,
        createdAt: new Date().toISOString(),
      };
      draft.orders.unshift(createdOrder);
    });

    res.status(201).json({ order: createdOrder });
  });

  // --- PROTECTED ADMIN API ---
  app.get("/api/admin/state", requireAdmin, (req, res) => {
    const stateVersion = storage.getVersionTag();
    const clientSince = typeof req.query.since === "string" ? req.query.since : "";
    if (clientSince && clientSince === stateVersion) {
      res.json({ unchanged: true, stateVersion });
      return;
    }

    const state = storage.getState();
    const geminiInfo = getActiveGeminiKey(state);
    const { geocodeCache: _geo, ...clientState } = state;
    res.json({
      ...clientState,
      stateVersion,
      settings: toPublicSettings(),
      usingDefaultPin: getActivePin() === "1234" && !process.env.ADMIN_PIN,
      ephemeralStorageWarning: storage.isEphemeralServerlessStorage(),
      aiConfig: {
        hasGeminiKey: Boolean(geminiInfo.key),
        source: geminiInfo.source,
      },
    });
  });

  app.patch("/api/admin/settings", requireAdmin, async (req, res) => {
    const body = req.body || {};
    let newToken: string | undefined;

    await storage.update((draft) => {
      if (typeof body.storeName === "string" && body.storeName.trim()) {
        draft.settings.storeName = body.storeName.trim();
      }
      if (typeof body.tagline === "string") {
        draft.settings.tagline = body.tagline.trim();
      }
      if (typeof body.whatsapp === "string") {
        draft.settings.whatsapp = body.whatsapp.trim();
      }
      if (typeof body.pixKey === "string") {
        draft.settings.pixKey = body.pixKey.trim();
      }
      if (typeof body.pixReceiver === "string") {
        draft.settings.pixReceiver = body.pixReceiver.trim();
      }
      if (typeof body.defaultDeliveryFee === "number" && body.defaultDeliveryFee >= 0) {
        draft.settings.defaultDeliveryFee = roundCurrency(body.defaultDeliveryFee);
      }
      if (body.freeDeliveryMinOrder === null || typeof body.freeDeliveryMinOrder === "number") {
        draft.settings.freeDeliveryMinOrder =
          body.freeDeliveryMinOrder && body.freeDeliveryMinOrder > 0
            ? roundCurrency(body.freeDeliveryMinOrder)
            : null;
      }
      if (typeof body.defaultMarginPercent === "number" && body.defaultMarginPercent >= 0) {
        draft.settings.defaultMarginPercent = body.defaultMarginPercent;
      }
      if (["open", "ready_stock_only", "closed"].includes(body.catalogStatus)) {
        draft.settings.catalogStatus = body.catalogStatus;
      }
      if (typeof body.catalogBannerNote === "string") {
        draft.settings.catalogBannerNote = body.catalogBannerNote.trim();
      }
      if (typeof body.newPin === "string" && body.newPin.trim().length >= 4) {
        draft.settings.adminPin = body.newPin.trim();
        newToken = createToken(getActivePin());
      }
      if (typeof body.geminiApiKey === "string") {
        draft.settings.geminiApiKey = body.geminiApiKey.trim();
      }
      if (GEMINI_MODEL_TIERS.includes(body.geminiModelPreference)) {
        draft.settings.geminiModelPreference = body.geminiModelPreference;
      }
      if (typeof body.deliveryOriginAddress === "string") {
        draft.settings.deliveryOriginAddress = body.deliveryOriginAddress.trim();
      }
      if (typeof body.deliveryDefaultCity === "string") {
        draft.settings.deliveryDefaultCity = body.deliveryDefaultCity.trim();
      }
      if (typeof body.vehicleKmPerLiter === "number" && body.vehicleKmPerLiter > 0) {
        draft.settings.vehicleKmPerLiter = body.vehicleKmPerLiter;
      }
      if (typeof body.fuelPricePerLiter === "number" && body.fuelPricePerLiter >= 0) {
        draft.settings.fuelPricePerLiter = roundCurrency(body.fuelPricePerLiter);
      }
      if (typeof body.includeReturnInRoute === "boolean") {
        draft.settings.includeReturnInRoute = body.includeReturnInRoute;
      }
      if (typeof body.extraFeePerStop === "number" && body.extraFeePerStop >= 0) {
        draft.settings.extraFeePerStop = roundCurrency(body.extraFeePerStop);
      }
      if (["proportional", "direct", "equal"].includes(body.feeSplitMode)) {
        draft.settings.feeSplitMode = body.feeSplitMode;
      }
      if (["exact", "0.5", "1"].includes(body.feeRounding)) {
        draft.settings.feeRounding = body.feeRounding;
      }
      if (body.freeDeliveryMaxKm === null || typeof body.freeDeliveryMaxKm === "number") {
        draft.settings.freeDeliveryMaxKm =
          body.freeDeliveryMaxKm && body.freeDeliveryMaxKm > 0
            ? Number(body.freeDeliveryMaxKm)
            : null;
      }
      if (typeof body.defaultDepartureTime === "string") {
        draft.settings.defaultDepartureTime = body.defaultDepartureTime.trim();
      }
      if (typeof body.avgStopMinutes === "number" && body.avgStopMinutes >= 0) {
        draft.settings.avgStopMinutes = body.avgStopMinutes;
      }
      if (["waze", "google_maps"].includes(body.preferredNavApp)) {
        draft.settings.preferredNavApp = body.preferredNavApp;
      }
    });

    res.json({ settings: toPublicSettings(), newToken });
  });

  // --- PROMOTIONAL FLYERS (ARTES DE DIVULGAÇÃO) ---
  app.post("/api/admin/flyers", requireAdmin, async (req, res) => {
    const { title, dataUrl, visibleInCatalog } = req.body || {};
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
      res.status(400).json({ message: "Envie um arquivo de imagem válido (JPG, PNG ou WebP)." });
      return;
    }
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) {
      res.status(400).json({ message: "Formato de imagem inválido." });
      return;
    }
    const [, mimeType, base64Payload] = match;
    if (base64Payload.length > 3_500_000) {
      res.status(400).json({ message: "A imagem é muito grande (máximo ~2,5 MB após otimização)." });
      return;
    }

    const id = crypto.randomUUID();
    await storage.saveFlyerBinary(id, mimeType, base64Payload);

    const meta: FlyerMeta = {
      id,
      title:
        typeof title === "string" && title.trim()
          ? title.trim()
          : `Arte ${new Date().toLocaleDateString("pt-BR")}`,
      url: `/api/public/flyers/${id}`,
      visibleInCatalog: visibleInCatalog !== false,
      createdAt: new Date().toISOString(),
    };

    await storage.update((draft) => {
      if (!draft.flyers) draft.flyers = [];
      draft.flyers.unshift(meta);
    });

    res.status(201).json(meta);
  });

  app.patch("/api/admin/flyers/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const body = req.body || {};

    if (id === "default") {
      await storage.update((draft) => {
        if (typeof body.visibleInCatalog === "boolean") {
          draft.settings.showDefaultFlyerInCatalog = body.visibleInCatalog;
        }
      });
      res.json({ ok: true });
      return;
    }

    let found = false;
    await storage.update((draft) => {
      const fl = (draft.flyers || []).find((x) => x.id === id);
      if (!fl) return;
      found = true;
      if (typeof body.visibleInCatalog === "boolean") {
        fl.visibleInCatalog = body.visibleInCatalog;
      }
      if (typeof body.title === "string" && body.title.trim()) {
        fl.title = body.title.trim();
      }
    });

    if (!found) {
      res.status(404).json({ message: "Arte não encontrada." });
      return;
    }
    res.json({ ok: true });
  });

  app.delete("/api/admin/flyers/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    if (id === "default") {
      res.status(400).json({ message: "A arte padrão original não pode ser excluída (apenas ocultada)." });
      return;
    }
    await storage.deleteFlyerBinary(id);
    await storage.update((draft) => {
      draft.flyers = (draft.flyers || []).filter((x) => x.id !== id);
    });
    res.json({ ok: true });
  });

  // --- FAIRS (CICLOS DE TERÇA-FEIRA) ---
  app.post("/api/admin/fairs", requireAdmin, async (req, res) => {
    const { name, date, copyPlannedExtras, resetAfterPurchasePrices } = req.body || {};
    if (!name || !date) {
      res.status(400).json({ message: "Informe nome e data da feira." });
      return;
    }

    let created!: FairCycle;
    await storage.update((draft) => {
      const prevActive = draft.fairs.find((f) => f.id === draft.activeFairId);
      created = {
        id: crypto.randomUUID(),
        name: String(name).trim(),
        date: String(date).trim(),
        status: "planning",
        plannedExtras:
          copyPlannedExtras && prevActive ? { ...prevActive.plannedExtras } : {},
        notes: "",
        createdAt: new Date().toISOString(),
      };
      draft.fairs.unshift(created);
      draft.activeFairId = created.id;

      if (resetAfterPurchasePrices) {
        for (const fruit of draft.fruits) {
          if (fruit.pricingMode === "after_purchase") {
            fruit.salePrice = null;
          }
        }
      }
    });

    res.status(201).json(created);
  });

  app.patch("/api/admin/fairs/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const body = req.body || {};
    let updated: FairCycle | undefined;

    await storage.update((draft) => {
      if (body.activate === true && draft.fairs.some((f) => f.id === id)) {
        draft.activeFairId = id;
      }
      const fair = draft.fairs.find((f) => f.id === id);
      if (!fair) return;
      if (typeof body.name === "string" && body.name.trim()) fair.name = body.name.trim();
      if (typeof body.date === "string" && body.date.trim()) fair.date = body.date.trim();
      if (["planning", "buying", "separating", "completed"].includes(body.status)) {
        fair.status = body.status;
      }
      if (typeof body.notes === "string") fair.notes = body.notes;
      if (body.plannedExtras && typeof body.plannedExtras === "object") {
        fair.plannedExtras = { ...fair.plannedExtras, ...body.plannedExtras };
      }
      if (body.shoppingChecked && typeof body.shoppingChecked === "object") {
        fair.shoppingChecked = {
          ...(fair.shoppingChecked || {}),
          ...body.shoppingChecked,
        };
      }
      updated = fair;
    });

    if (!updated) {
      res.status(404).json({ message: "Feira não encontrada." });
      return;
    }
    res.json(updated);
  });

  app.delete("/api/admin/fairs/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const state = storage.getState();
    if (state.fairs.length <= 1) {
      res.status(400).json({ message: "É necessário manter pelo menos uma feira cadastrada." });
      return;
    }

    await storage.update((draft) => {
      draft.fairs = draft.fairs.filter((f) => f.id !== id);
      draft.batches = draft.batches.filter((b) => b.fairId !== id);
      draft.prepConversions = (draft.prepConversions || []).filter((p) => p.fairId !== id);
      draft.orders = draft.orders.filter((o) => o.fairId !== id);
      draft.wastes = draft.wastes.filter((w) => w.fairId !== id);
      draft.expenses = draft.expenses.filter((e) => e.fairId !== id);
      if (draft.activeFairId === id) {
        draft.activeFairId = draft.fairs[0].id;
      }
    });

    res.json({ ok: true });
  });

  // --- FRUITS CATALOG ---
  app.post("/api/admin/fruits/load-official-table", requireAdmin, async (req, res) => {
    const replaceClean = Boolean(req.body?.replaceClean);
    await storage.update((draft) => {
      const official = createBibiOfficialFruits();
      const hasAnyReferences = draft.orders.length > 0 || draft.batches.length > 0;
      if (replaceClean && !hasAnyReferences) {
        draft.fruits = official;
        return;
      }
      for (const off of official) {
        const existing = draft.fruits.find(
          (f) => normalizeText(f.name) === normalizeText(off.name)
        );
        if (existing) {
          existing.saleUnit = off.saleUnit;
          existing.salePrice = off.salePrice;
          existing.pricingMode = off.pricingMode;
          existing.emoji = off.emoji;
          existing.notes = off.notes;
          existing.active = true;
          existing.availableInCatalog = true;
        } else {
          draft.fruits.push(off);
        }
      }
      draft.fruits.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    });
    res.json({ ok: true });
  });

  app.post("/api/admin/fruits", requireAdmin, async (req, res) => {
    const parsed = fruitInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: parsed.error.issues[0]?.message || "Dados inválidos." });
      return;
    }
    const pullNow = Boolean(req.body?.pullNow);
    const pullFairId = String(req.body?.fairId || "");

    let createdId = "";
    await storage.update((draft) => {
      const item = {
        ...parsed.data,
        id: crypto.randomUUID(),
      };
      createdId = item.id;
      draft.fruits.push(item);

      if (
        pullNow &&
        item.sourceFruitId &&
        item.sourceQtyPerYield &&
        item.yieldQty
      ) {
        const srcFruit = draft.fruits.find((f) => f.id === item.sourceFruitId);
        const targetFair = pullFairId || draft.activeFairId;
        if (srcFruit && targetFair) {
          if (!draft.prepConversions) draft.prepConversions = [];
          draft.prepConversions.unshift({
            id: crypto.randomUUID(),
            fairId: targetFair,
            sourceFruitId: srcFruit.id,
            sourceFruitName: srcFruit.name,
            sourceUnit: srcFruit.saleUnit,
            sourceQtyUsed: item.sourceQtyPerYield,
            targetFruitId: item.id,
            targetFruitName: item.name,
            yieldQty: item.yieldQty,
            portionDesc: item.portionDesc || "",
            notes: "",
            createdAt: new Date().toISOString(),
          });
        }
      }
    });
    res.status(201).json({ id: createdId });
  });

  app.patch("/api/admin/fruits/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const body = req.body || {};
    let found = false;

    await storage.update((draft) => {
      const fruit = draft.fruits.find((f) => f.id === id);
      if (!fruit) return;
      found = true;

      const prevUnit = fruit.saleUnit;
      if (typeof body.name === "string" && body.name.trim()) fruit.name = body.name.trim();
      if (typeof body.emoji === "string" && body.emoji.trim()) fruit.emoji = body.emoji.trim();
      if (body.category) fruit.category = body.category;
      if (body.saleUnit) fruit.saleUnit = body.saleUnit;
      if (typeof body.stepQty === "number" && body.stepQty > 0) fruit.stepQty = body.stepQty;
      if (body.pricingMode) fruit.pricingMode = body.pricingMode;
      if (body.salePrice === null || typeof body.salePrice === "number") {
        fruit.salePrice =
          body.salePrice !== null ? roundCurrency(body.salePrice) : null;
      }
      if (body.targetMarginPercent === null || typeof body.targetMarginPercent === "number") {
        fruit.targetMarginPercent = body.targetMarginPercent;
      }
      if (typeof body.availableInCatalog === "boolean") {
        fruit.availableInCatalog = body.availableInCatalog;
      }
      if (typeof body.notes === "string") fruit.notes = body.notes;
      if (typeof body.active === "boolean") fruit.active = body.active;
      if (body.sourceFruitId !== undefined) {
        fruit.sourceFruitId = body.sourceFruitId || null;
      }
      if (body.sourceQtyPerYield !== undefined) {
        fruit.sourceQtyPerYield =
          typeof body.sourceQtyPerYield === "number" && body.sourceQtyPerYield > 0
            ? body.sourceQtyPerYield
            : null;
      }
      if (body.yieldQty !== undefined) {
        fruit.yieldQty =
          typeof body.yieldQty === "number" && body.yieldQty > 0
            ? body.yieldQty
            : null;
      }
      if (typeof body.portionDesc === "string") {
        fruit.portionDesc = body.portionDesc.trim();
      }

      // Sync updated fruit metadata (name, emoji, unit) and price on active fair open records
      const targetFairId = body.fairId || draft.activeFairId;
      for (const batch of draft.batches) {
        if (batch.fairId === targetFairId && batch.fruitId === fruit.id) {
          batch.fruitName = fruit.name;
          batch.saleUnit = fruit.saleUnit;
        }
      }
      for (const order of draft.orders) {
        if (order.fairId === targetFairId && order.status !== "cancelled") {
          for (const item of order.items) {
            if (item.fruitId === fruit.id) {
              item.fruitName = fruit.name;
              item.emoji = fruit.emoji;
              if (prevUnit !== fruit.saleUnit) {
                if (item.orderUnit === prevUnit) {
                  item.orderUnit = fruit.saleUnit;
                }
                item.unit = fruit.saleUnit;
              }
              if (
                body.syncOpenOrdersPrice &&
                fruit.salePrice !== null &&
                order.paymentStatus === "unpaid"
              ) {
                item.unitPrice = fruit.salePrice;
              }
            }
          }
        }
      }
    });

    if (!found) {
      res.status(404).json({ message: "Fruta não encontrada." });
      return;
    }
    res.json({ ok: true });
  });

  app.delete("/api/admin/fruits/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    await storage.update((draft) => {
      const used =
        draft.orders.some((o) => o.items.some((i) => i.fruitId === id)) ||
        draft.batches.some((b) => b.fruitId === id) ||
        (draft.prepConversions || []).some(
          (p) => p.sourceFruitId === id || p.targetFruitId === id
        );
      if (used) {
        const f = draft.fruits.find((x) => x.id === id);
        if (f) {
          f.active = false;
          f.availableInCatalog = false;
        }
      } else {
        draft.fruits = draft.fruits.filter((f) => f.id !== id);
      }
    });
    res.json({ ok: true });
  });

  app.post("/api/admin/fruits/:id/out-of-stock", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const { fairId, hideFromCatalog } = req.body || {};
    const state = storage.getState();
    const targetFairId = fairId || state.activeFairId;
    try {
      const result = await markFruitOutOfStockInState(
        id,
        targetFairId,
        hideFromCatalog !== false
      );
      res.json(result);
    } catch (err: any) {
      res.status(404).json({ message: err?.message || "Fruta não encontrada." });
    }
  });

  // --- PREP CONVERSIONS (CORTAR FRUTA JÁ COMPRADA -> PACOTES CORTADOS) ---
  app.post("/api/admin/preps", requireAdmin, async (req, res) => {
    const parsed = prepConversionInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message || "Dados inválidos para o corte.",
      });
      return;
    }
    const data = parsed.data;
    if (data.sourceFruitId === data.targetFruitId) {
      res.status(400).json({
        message: "A fruta inteira de origem deve ser diferente do produto cortado.",
      });
      return;
    }

    let created!: PrepConversion;
    try {
      await storage.update((draft) => {
        const src = draft.fruits.find((f) => f.id === data.sourceFruitId);
        const tgt = draft.fruits.find((f) => f.id === data.targetFruitId);
        if (!src || !tgt) throw new Error("Fruta não encontrada.");

        if (!draft.prepConversions) draft.prepConversions = [];
        created = {
          id: crypto.randomUUID(),
          fairId: data.fairId,
          sourceFruitId: src.id,
          sourceFruitName: src.name,
          sourceUnit: src.saleUnit,
          sourceQtyUsed: data.sourceQtyUsed,
          targetFruitId: tgt.id,
          targetFruitName: tgt.name,
          yieldQty: data.yieldQty,
          portionDesc: data.portionDesc.trim(),
          notes: data.notes.trim(),
          createdAt: new Date().toISOString(),
        };
        draft.prepConversions.unshift(created);

        // Keep recipe defaults synced on target fruit for future weeks
        tgt.sourceFruitId = src.id;
        tgt.sourceQtyPerYield = data.sourceQtyUsed;
        tgt.yieldQty = data.yieldQty;
        if (data.portionDesc.trim()) tgt.portionDesc = data.portionDesc.trim();

        if (data.updateTargetSalePrice && data.updateTargetSalePrice > 0) {
          const newPrice = roundCurrency(data.updateTargetSalePrice);
          tgt.salePrice = newPrice;
          for (const order of draft.orders) {
            if (
              order.fairId === data.fairId &&
              order.status !== "cancelled" &&
              order.paymentStatus === "unpaid"
            ) {
              for (const item of order.items) {
                if (item.fruitId === tgt.id) {
                  item.unitPrice = newPrice;
                }
              }
            }
          }
        }
      });
    } catch (err: any) {
      res.status(400).json({ message: err?.message || "Erro ao registrar corte." });
      return;
    }
    res.status(201).json(created);
  });

  app.patch("/api/admin/preps/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const body = req.body || {};
    let updated: PrepConversion | undefined;

    await storage.update((draft) => {
      const prep = (draft.prepConversions || []).find((p) => p.id === id);
      if (!prep) return;
      if (typeof body.sourceQtyUsed === "number" && body.sourceQtyUsed > 0) {
        prep.sourceQtyUsed = body.sourceQtyUsed;
      }
      if (typeof body.yieldQty === "number" && body.yieldQty > 0) {
        prep.yieldQty = body.yieldQty;
      }
      if (typeof body.portionDesc === "string") {
        prep.portionDesc = body.portionDesc.trim();
      }
      if (typeof body.notes === "string") {
        prep.notes = body.notes.trim();
      }
      updated = prep;
    });

    if (!updated) {
      res.status(404).json({ message: "Registro de corte não encontrado." });
      return;
    }
    res.json(updated);
  });

  app.delete("/api/admin/preps/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    await storage.update((draft) => {
      draft.prepConversions = (draft.prepConversions || []).filter((p) => p.id !== id);
    });
    res.json({ ok: true });
  });

  // --- BATCHES (COMPRAS DE LOTES / CEASA) ---
  app.post("/api/admin/batches", requireAdmin, async (req, res) => {
    const parsed = batchInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: parsed.error.issues[0]?.message || "Dados inválidos." });
      return;
    }

    const data = parsed.data;
    if (data.mode === "kg" && (!data.weightKg || data.weightKg <= 0)) {
      res.status(400).json({ message: "Informe o peso comprado em quilos." });
      return;
    }
    if (data.mode === "unit" && (!data.quantityUnits || data.quantityUnits <= 0)) {
      res.status(400).json({ message: "Informe a quantidade de unidades/bandejas compradas." });
      return;
    }

    let created!: PurchaseBatch;
    await storage.update((draft) => {
      const fruit = draft.fruits.find((f) => f.id === data.fruitId);
      if (!fruit) throw new Error("Fruta não encontrada");

      const costPerKg =
        data.weightKg && data.weightKg > 0
          ? roundCurrency(data.totalPrice / data.weightKg)
          : null;
      const costPerUnit =
        data.quantityUnits && data.quantityUnits > 0
          ? roundCurrency(data.totalPrice / data.quantityUnits)
          : null;

      created = {
        id: crypto.randomUUID(),
        fairId: data.fairId,
        fruitId: fruit.id,
        fruitName: fruit.name,
        saleUnit: fruit.saleUnit,
        mode: data.mode,
        quantityUnits: data.quantityUnits,
        weightKg: data.weightKg,
        totalPrice: roundCurrency(data.totalPrice),
        costPerKg,
        costPerUnit,
        supplier: data.supplier.trim(),
        createdAt: new Date().toISOString(),
      };
      draft.batches.unshift(created);

      if (data.applySuggestedPrice && data.applySuggestedPrice > 0) {
        const newPrice = roundCurrency(data.applySuggestedPrice);
        fruit.salePrice = newPrice;
        for (const order of draft.orders) {
          if (
            order.fairId === data.fairId &&
            order.status !== "cancelled" &&
            order.paymentStatus === "unpaid"
          ) {
            for (const item of order.items) {
              if (item.fruitId === fruit.id) {
                item.unitPrice = newPrice;
              }
            }
          }
        }
      }
    });

    res.status(201).json(created);
  });

  app.patch("/api/admin/batches/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const body = req.body || {};

    let updated: PurchaseBatch | undefined;
    try {
      await storage.update((draft) => {
        const batch = draft.batches.find((b) => b.id === id);
        if (!batch) return;

        const targetFruitId =
          typeof body.fruitId === "string" && body.fruitId ? body.fruitId : batch.fruitId;
        const fruit = draft.fruits.find((f) => f.id === targetFruitId);
        if (!fruit) throw new Error("Fruta não encontrada.");

        const mode: "unit" | "kg" =
          body.mode === "unit" || body.mode === "kg" ? body.mode : batch.mode;

        const totalPrice =
          typeof body.totalPrice === "number" && body.totalPrice > 0
            ? roundCurrency(body.totalPrice)
            : batch.totalPrice;

        const weightKg =
          body.weightKg === null
            ? null
            : typeof body.weightKg === "number" && body.weightKg > 0
            ? body.weightKg
            : body.weightKg === undefined
            ? batch.weightKg
            : null;

        const quantityUnits =
          mode === "kg"
            ? null
            : body.quantityUnits === null
            ? null
            : typeof body.quantityUnits === "number" && body.quantityUnits > 0
            ? body.quantityUnits
            : body.quantityUnits === undefined
            ? batch.quantityUnits
            : null;

        if (mode === "kg" && (!weightKg || weightKg <= 0)) {
          throw new Error("Informe o peso comprado em quilos.");
        }
        if (mode === "unit" && (!quantityUnits || quantityUnits <= 0)) {
          throw new Error("Informe a quantidade comprada.");
        }

        batch.fruitId = fruit.id;
        batch.fruitName = fruit.name;
        batch.saleUnit = fruit.saleUnit;
        batch.mode = mode;
        batch.totalPrice = totalPrice;
        batch.weightKg = weightKg;
        batch.quantityUnits = quantityUnits;
        batch.costPerKg =
          weightKg && weightKg > 0 ? roundCurrency(totalPrice / weightKg) : null;
        batch.costPerUnit =
          quantityUnits && quantityUnits > 0
            ? roundCurrency(totalPrice / quantityUnits)
            : null;

        if (typeof body.supplier === "string") {
          batch.supplier = body.supplier.trim();
        }

        if (body.updateSalePrice !== undefined && body.updateSalePrice !== null) {
          const newPrice = roundCurrency(Number(body.updateSalePrice));
          if (newPrice > 0) {
            fruit.salePrice = newPrice;
            for (const order of draft.orders) {
              if (
                order.fairId === batch.fairId &&
                order.status !== "cancelled" &&
                order.paymentStatus === "unpaid"
              ) {
                for (const item of order.items) {
                  if (item.fruitId === fruit.id) {
                    item.unitPrice = newPrice;
                  }
                }
              }
            }
          }
        }

        updated = batch;
      });
    } catch (err: any) {
      res.status(400).json({ message: err?.message || "Erro ao atualizar lote." });
      return;
    }

    if (!updated) {
      res.status(404).json({ message: "Lote não encontrado." });
      return;
    }
    res.json(updated);
  });

  app.delete("/api/admin/batches/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    await storage.update((draft) => {
      draft.batches = draft.batches.filter((b) => b.id !== id);
    });
    res.json({ ok: true });
  });

  app.delete("/api/admin/batches", requireAdmin, async (req, res) => {
    const fairId = String(req.query.fairId || "");
    const mode = req.query.mode as string | undefined;
    if (!fairId) {
      res.status(400).json({ message: "Informe a feira." });
      return;
    }
    await storage.update((draft) => {
      draft.batches = draft.batches.filter((b) => {
        if (b.fairId !== fairId) return true;
        if (mode && b.mode !== mode) return true;
        return false;
      });
    });
    res.json({ ok: true });
  });

  // --- ORDERS (ENCOMENDAS & PRONTA ENTREGA) ---
  app.post("/api/admin/orders", requireAdmin, async (req, res) => {
    const parsed = orderInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: parsed.error.issues[0]?.message || "Dados inválidos." });
      return;
    }
    const data = parsed.data;
    let created!: Order;

    await storage.update((draft) => {
      const customerId = upsertCustomerHelper(draft.customers, {
        customerId: data.customerId,
        name: data.customerName,
        phone: data.customerPhone,
        address: data.address,
        neighborhood: data.neighborhood,
        deliveryFee: data.deliveryFee,
      });

      const items: OrderItem[] = data.items.map((raw) => {
        const fruit = draft.fruits.find((f) => f.id === raw.fruitId);
        const saleUnit = fruit?.saleUnit || "kg";
        return {
          id: raw.id || crypto.randomUUID(),
          fruitId: raw.fruitId,
          fruitName: fruit?.name || "Fruta",
          emoji: fruit?.emoji || "🍎",
          unit: saleUnit,
          orderUnit: raw.orderUnit || saleUnit,
          orderedQty: raw.orderedQty,
          actualQty: raw.actualQty ?? null,
          customUnitCost: raw.customUnitCost ?? null,
          unitPrice:
            raw.unitPrice !== undefined ? raw.unitPrice : fruit?.salePrice ?? null,
          separated: raw.separated ?? false,
          itemNotes: raw.itemNotes || "",
        };
      });

      created = {
        id: crypto.randomUUID(),
        fairId: data.fairId,
        customerId,
        customerName: data.customerName.trim(),
        customerPhone: data.customerPhone.trim(),
        source: data.source,
        orderType: data.orderType,
        fulfillmentType: data.fulfillmentType,
        deliveryShift: data.deliveryShift || "any",
        address: data.address.trim(),
        neighborhood: data.neighborhood.trim(),
        deliveryFee: roundCurrency(data.deliveryFee),
        discount: roundCurrency(data.discount),
        status: data.status,
        paymentStatus: data.paymentStatus,
        paymentMethod: data.paymentMethod,
        notes: data.notes.trim(),
        items,
        createdAt: new Date().toISOString(),
      };
      draft.orders.unshift(created);
    });

    res.status(201).json(created);
  });

  app.patch("/api/admin/orders/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const body = req.body || {};
    let updated: Order | undefined;

    await storage.update((draft) => {
      const order = draft.orders.find((o) => o.id === id);
      if (!order) return;

      if (typeof body.customerName === "string" && body.customerName.trim()) {
        order.customerName = body.customerName.trim();
      }
      if (typeof body.customerPhone === "string") {
        order.customerPhone = body.customerPhone.trim();
      }
      if (body.orderType) order.orderType = body.orderType;
      if (body.fulfillmentType) order.fulfillmentType = body.fulfillmentType;
      if (body.deliveryShift && DELIVERY_SHIFTS.includes(body.deliveryShift)) {
        order.deliveryShift = body.deliveryShift;
      }
      if (typeof body.address === "string") order.address = body.address.trim();
      if (typeof body.neighborhood === "string") {
        order.neighborhood = body.neighborhood.trim();
      }
      if (typeof body.deliveryFee === "number" && body.deliveryFee >= 0) {
        order.deliveryFee = roundCurrency(body.deliveryFee);
      }
      if (typeof body.discount === "number" && body.discount >= 0) {
        order.discount = roundCurrency(body.discount);
      }
      if (body.status) order.status = body.status;
      if (body.paymentStatus) order.paymentStatus = body.paymentStatus;
      if (body.paymentMethod !== undefined) order.paymentMethod = body.paymentMethod;
      if (typeof body.notes === "string") order.notes = body.notes.trim();

      if (Array.isArray(body.items)) {
        order.items = body.items.map((raw: any) => {
          const fruit = draft.fruits.find((f) => f.id === raw.fruitId);
          const saleUnit = raw.unit || fruit?.saleUnit || "kg";
          return {
            id: raw.id || crypto.randomUUID(),
            fruitId: raw.fruitId,
            fruitName: raw.fruitName || fruit?.name || "Fruta",
            emoji: raw.emoji || fruit?.emoji || "🍎",
            unit: saleUnit,
            orderUnit: raw.orderUnit || saleUnit,
            orderedQty: Number(raw.orderedQty) || 0,
            actualQty:
              raw.actualQty === null || raw.actualQty === undefined || raw.actualQty === ""
                ? null
                : Number(raw.actualQty),
            customUnitCost:
              raw.customUnitCost === null ||
              raw.customUnitCost === undefined ||
              raw.customUnitCost === ""
                ? null
                : roundCurrency(Number(raw.customUnitCost)),
            unitPrice:
              raw.unitPrice === null || raw.unitPrice === undefined || raw.unitPrice === ""
                ? null
                : roundCurrency(Number(raw.unitPrice)),
            separated: Boolean(raw.separated),
            outOfStock: Boolean(raw.outOfStock),
            itemNotes: String(raw.itemNotes || ""),
          };
        });
      }

      if (body.itemPatch && typeof body.itemPatch === "object") {
        const ip = body.itemPatch;
        const item = order.items.find((x) => x.id === ip.itemId);
        if (item) {
          if (typeof ip.separated === "boolean") item.separated = ip.separated;
          if (typeof ip.outOfStock === "boolean") item.outOfStock = ip.outOfStock;
          if (ip.actualQty !== undefined) {
            item.actualQty =
              ip.actualQty === null || ip.actualQty === ""
                ? null
                : Number(ip.actualQty);
          }
          if (ip.customUnitCost !== undefined) {
            item.customUnitCost =
              ip.customUnitCost === null || ip.customUnitCost === ""
                ? null
                : roundCurrency(Number(ip.customUnitCost));
          }
          if (ip.unitPrice !== undefined) {
            item.unitPrice =
              ip.unitPrice === null || ip.unitPrice === ""
                ? null
                : roundCurrency(Number(ip.unitPrice));
          }
          if (typeof ip.itemNotes === "string") {
            item.itemNotes = ip.itemNotes;
          }

          if (ip.autoUpdateOrderStatus !== false) {
            const allDone = order.items.every((x) => x.separated);
            if (allDone && order.status !== "delivered") {
              order.status = "separated";
            } else if (!allDone && order.status === "separated") {
              order.status = "confirmed";
            }
          }
        }
      }

      updated = order;
    });

    if (!updated) {
      res.status(404).json({ message: "Pedido não encontrado." });
      return;
    }
    res.json(updated);
  });

  app.delete("/api/admin/orders/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    await storage.update((draft) => {
      draft.orders = draft.orders.filter((o) => o.id !== id);
    });
    res.json({ ok: true });
  });

  // --- CUSTOMERS ---
  app.patch("/api/admin/customers/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const body = req.body || {};
    await storage.update((draft) => {
      const c = draft.customers.find((x) => x.id === id);
      if (!c) return;
      if (typeof body.name === "string" && body.name.trim()) c.name = body.name.trim();
      if (typeof body.phone === "string") c.phone = body.phone.trim();
      if (typeof body.address === "string") c.address = body.address.trim();
      if (typeof body.neighborhood === "string") c.neighborhood = body.neighborhood.trim();
      if (typeof body.defaultDeliveryFee === "number") {
        c.defaultDeliveryFee = roundCurrency(body.defaultDeliveryFee);
      }
      if (typeof body.notes === "string") c.notes = body.notes;
    });
    res.json({ ok: true });
  });

  app.delete("/api/admin/customers/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    await storage.update((draft) => {
      draft.customers = draft.customers.filter((c) => c.id !== id);
    });
    res.json({ ok: true });
  });

  // --- WASTES (QUEBRAS / PERDAS) ---
  app.post("/api/admin/wastes", requireAdmin, async (req, res) => {
    const { fairId, fruitId, quantity, reason, notes } = req.body || {};
    if (!fairId || !fruitId || !quantity || quantity <= 0) {
      res.status(400).json({ message: "Informe a fruta e a quantidade perdida." });
      return;
    }

    let created!: WasteRecord;
    await storage.update((draft) => {
      const fruit = draft.fruits.find((f) => f.id === fruitId);
      const fair = draft.fairs.find((f) => f.id === fairId);
      if (!fruit || !fair) throw new Error("Fruta ou feira inválida");

      const { fruitSummaries } = computeFairAnalytics(
        draft,
        fair,
        draft.batches,
        draft.orders,
        draft.wastes,
        draft.expenses
      );
      const summary = fruitSummaries.find((s) => s.fruit.id === fruitId);
      const unitCost = summary?.avgCostInSaleUnit ?? 0;
      const estimatedCostLost = roundCurrency(Number(quantity) * unitCost);

      created = {
        id: crypto.randomUUID(),
        fairId,
        fruitId: fruit.id,
        fruitName: fruit.name,
        unit: fruit.saleUnit,
        quantity: Number(quantity),
        reason: reason || "spoiled",
        estimatedCostLost,
        notes: String(notes || "").trim(),
        createdAt: new Date().toISOString(),
      };
      draft.wastes.unshift(created);
    });

    res.status(201).json(created);
  });

  app.delete("/api/admin/wastes/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    await storage.update((draft) => {
      draft.wastes = draft.wastes.filter((w) => w.id !== id);
    });
    res.json({ ok: true });
  });

  // --- EXTRA EXPENSES (COMBUSTÍVEL, EMBALAGENS, ETC.) ---
  app.post("/api/admin/expenses", requireAdmin, async (req, res) => {
    const { fairId, description, category, amount } = req.body || {};
    if (!fairId || !description || !amount || Number(amount) <= 0) {
      res.status(400).json({ message: "Informe a descrição e o valor da despesa." });
      return;
    }

    let created!: ExtraExpense;
    await storage.update((draft) => {
      created = {
        id: crypto.randomUUID(),
        fairId,
        description: String(description).trim(),
        category: category || "other",
        amount: roundCurrency(Number(amount)),
        createdAt: new Date().toISOString(),
      };
      draft.expenses.unshift(created);
    });

    res.status(201).json(created);
  });

  app.delete("/api/admin/expenses/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    await storage.update((draft) => {
      draft.expenses = draft.expenses.filter((e) => e.id !== id);
    });
    res.json({ ok: true });
  });

  // --- DELIVERY ROUTE OPTIMIZER & FAIR DELIVERY FEE CALCULATOR ---
  app.post("/api/admin/routes/optimize", requireAdmin, async (req, res) => {
    try {
      const result = await handleOptimizeDeliveryRoute(req.body || {});
      res.json(result);
    } catch (err: any) {
      res.status(400).json({
        message: err?.message || "Erro ao calcular rota de entrega.",
      });
    }
  });

  app.post("/api/admin/routes/apply-fees", requireAdmin, async (req, res) => {
    const { fees } = req.body || {};
    if (!Array.isArray(fees) || fees.length === 0) {
      res.status(400).json({ message: "Informe as taxas a aplicar." });
      return;
    }

    let updatedCount = 0;
    await storage.update((draft) => {
      for (const entry of fees) {
        if (!entry || typeof entry.orderId !== "string") continue;
        const feeVal = Number(entry.deliveryFee);
        if (!Number.isFinite(feeVal) || feeVal < 0) continue;

        const order = draft.orders.find((o) => o.id === entry.orderId);
        if (order) {
          order.deliveryFee = roundCurrency(feeVal);
          updatedCount += 1;

          if (entry.saveOnCustomer && order.customerId) {
            const cust = draft.customers.find((c) => c.id === order.customerId);
            if (cust) {
              cust.defaultDeliveryFee = roundCurrency(feeVal);
            }
          }
          if (order.neighborhood.trim() && feeVal > 0) {
            upsertLearnedNeighborhoodEntry(
              draft,
              order.neighborhood,
              Number(entry.directKm) || 0,
              feeVal,
              false
            );
          }
        }
      }
    });

    res.json({ ok: true, updatedCount });
  });

  app.post("/api/admin/routes/quote", requireAdmin, async (req, res) => {
    try {
      const quote = await handleQuickFreightQuote(req.body || {});
      res.json(quote);
    } catch (err: any) {
      res.status(400).json({
        message: err?.message || "Erro ao calcular cotação de frete.",
      });
    }
  });

  app.post("/api/admin/routes/neighborhood-fees", requireAdmin, async (req, res) => {
    const { neighborhood, avgKm, suggestedFee } = req.body || {};
    if (typeof neighborhood !== "string" || !neighborhood.trim()) {
      res.status(400).json({ message: "Informe o nome do bairro." });
      return;
    }
    const fee = Number(suggestedFee);
    if (!Number.isFinite(fee) || fee < 0) {
      res.status(400).json({ message: "Informe uma taxa válida." });
      return;
    }
    await storage.update((draft) => {
      upsertLearnedNeighborhoodEntry(
        draft,
        neighborhood.trim(),
        Number(avgKm) || 0,
        fee,
        true
      );
    });
    res.json({ ok: true });
  });

  app.delete("/api/admin/routes/neighborhood-fees/:key", requireAdmin, async (req, res) => {
    const key = normalizeText(req.params.key || "");
    await storage.update((draft) => {
      draft.neighborhoodFees = (draft.neighborhoodFees || []).filter(
        (n) => n.key !== key
      );
    });
    res.json({ ok: true });
  });

  app.post("/api/admin/routes/pin-stop", requireAdmin, async (req, res) => {
    const { orderId, rawLocation, clear } = req.body || {};
    if (typeof orderId !== "string" || !orderId.trim()) {
      res.status(400).json({ message: "Informe o pedido." });
      return;
    }

    if (clear) {
      await storage.update((draft) => {
        const ord = draft.orders.find((o) => o.id === orderId);
        if (!ord) return;
        ord.pinnedLat = null;
        ord.pinnedLon = null;
        const cust = ord.customerId
          ? draft.customers.find((c) => c.id === ord.customerId)
          : draft.customers.find(
              (c) => normalizeText(c.name) === normalizeText(ord.customerName)
            );
        if (cust) {
          cust.pinnedLat = null;
          cust.pinnedLon = null;
        }
      });
      res.json({ ok: true, cleared: true });
      return;
    }

    const parsed = parseLatLonOrGoogleMapsUrl(String(rawLocation || ""));
    if (!parsed) {
      res.status(400).json({
        message:
          "Cole um link do Google Maps/WhatsApp (contendo @lat,lon ou ?q=lat,lon) ou coordenadas no formato -3.7365, -38.5150.",
      });
      return;
    }

    let found = false;
    await storage.update((draft) => {
      const ord = draft.orders.find((o) => o.id === orderId);
      if (!ord) return;
      found = true;
      ord.pinnedLat = parsed.lat;
      ord.pinnedLon = parsed.lon;
      const cust = ord.customerId
        ? draft.customers.find((c) => c.id === ord.customerId)
        : draft.customers.find(
            (c) => normalizeText(c.name) === normalizeText(ord.customerName)
          );
      if (cust) {
        cust.pinnedLat = parsed.lat;
        cust.pinnedLon = parsed.lon;
      }
    });

    if (!found) {
      res.status(404).json({ message: "Pedido não encontrado." });
      return;
    }
    res.json({ ok: true, lat: parsed.lat, lon: parsed.lon });
  });

  // --- BIBI IA (CONVERSATIONAL ASSISTANT FOR CEASA & FINANCIALS) ---
  app.post("/api/admin/ai/chat", requireAdmin, async (req, res) => {
    try {
      const result = await handleBibiAssistantChat(req.body || {});
      res.json(result);
    } catch (err: any) {
      res.status(500).json({
        message: err?.message || "Erro ao processar mensagem na Bibi IA.",
      });
    }
  });

  app.post("/api/admin/ai/undo", requireAdmin, async (req, res) => {
    const { type, id } = req.body || {};
    if (!type || !id) {
      res.status(400).json({ message: "Informe o tipo e o ID do lançamento." });
      return;
    }
    const out = await undoBibiAction(type, id);
    res.json(out);
  });

  app.post("/api/admin/ai/teach", requireAdmin, async (req, res) => {
    const body = req.body || {};
    let result!: { summary: string };
    await storage.update((draft) => {
      result = applyExplicitTeaching(draft, body);
    });
    res.json({ ok: true, ...result });
  });

  app.post("/api/admin/ai/feedback", requireAdmin, async (req, res) => {
    const { phrase, intent, fruitId, positive } = req.body || {};
    await storage.update((draft) => {
      const learning = ensureAiLearning(draft);
      if (positive) {
        learning.stats.positiveFeedbackCount += 1;
        if (typeof phrase === "string" && phrase.trim() && intent) {
          recordLearnedInteraction(draft, {
            text: phrase.trim(),
            intent,
            fruitId: fruitId || null,
            weight: 1.5,
          });
        }
      }
    });
    res.json({ ok: true });
  });

  app.delete("/api/admin/ai/learning/alias", requireAdmin, async (req, res) => {
    const { alias } = req.body || {};
    await storage.update((draft) => {
      const learning = ensureAiLearning(draft);
      learning.fruitAliases = learning.fruitAliases.filter(
        (a) => a.alias !== alias
      );
    });
    res.json({ ok: true });
  });

  app.delete("/api/admin/ai/learning/example/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    await storage.update((draft) => {
      const learning = ensureAiLearning(draft);
      learning.trainingExamples = learning.trainingExamples.filter(
        (e) => e.id !== id
      );
    });
    res.json({ ok: true });
  });

  app.delete("/api/admin/ai/learning/note", requireAdmin, async (req, res) => {
    const { note } = req.body || {};
    await storage.update((draft) => {
      const learning = ensureAiLearning(draft);
      learning.customNotes = learning.customNotes.filter((n) => n !== note);
    });
    res.json({ ok: true });
  });

  app.delete("/api/admin/ai/learning/box/:id", requireAdmin, async (req, res) => {
    const { id } = req.params;
    await storage.update((draft) => {
      const learning = ensureAiLearning(draft);
      learning.boxConversions = (learning.boxConversions || []).filter(
        (b) => b.id !== id
      );
    });
    res.json({ ok: true });
  });

  // --- BACKUP & RESTORE ---
  app.get("/api/admin/backup", requireAdmin, (_req, res) => {
    const state = storage.getState();
    const { adminPin: _pin, geminiApiKey: _aiKey, ...safeSettings } = state.settings;
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="backup-feira-da-bibi-${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.json({ ...state, settings: safeSettings });
  });

  app.post("/api/admin/restore", requireAdmin, async (req, res) => {
    const body = req.body;
    if (!body || !Array.isArray(body.fairs) || !Array.isArray(body.fruits)) {
      res.status(400).json({ message: "Arquivo de backup inválido." });
      return;
    }
    const currentPin = storage.getState().settings.adminPin;
    const currentGeminiKey = storage.getState().settings.geminiApiKey;
    await storage.replaceState({
      ...body,
      settings: {
        ...(body.settings || {}),
        adminPin: currentPin,
        geminiApiKey: currentGeminiKey,
      },
    });
    res.json({ ok: true });
  });
}
