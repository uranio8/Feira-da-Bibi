import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import pg from "pg";
import { DatabaseState, FairCycle, FruitItem } from "../shared/schema.js";

const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const DATA_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), "feira-da-bibi-data")
  : path.resolve(process.cwd(), "data");
const DATA_FILE = path.join(DATA_DIR, "feira-da-bibi.json");
const FLYERS_FILE = path.join(DATA_DIR, "feira-da-bibi-flyers.json");

function getNextTuesdayInfo(): { dateStr: string; label: string } {
  const now = new Date();
  const day = now.getDay();
  const daysUntilTuesday = day <= 2 ? 2 - day : 9 - day;
  const target = new Date(now);
  target.setDate(now.getDate() + daysUntilTuesday);
  const yyyy = target.getFullYear();
  const mm = String(target.getMonth() + 1).padStart(2, "0");
  const dd = String(target.getDate()).padStart(2, "0");
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    label: `Feira de Terça · ${dd}/${mm}`,
  };
}

export function createBibiOfficialFruits(): FruitItem[] {
  const items: Array<Omit<FruitItem, "id">> = [
    { name: "Abacate (grande)", emoji: "🥑", category: "tropicais", saleUnit: "kg", stepQty: 1, pricingMode: "fixed", salePrice: 4.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Pode pedir por unidade (pesado na hora) ou kg", active: true },
    { name: "Abacaxi", emoji: "🍍", category: "tropicais", saleUnit: "un", stepQty: 1, pricingMode: "fixed", salePrice: 7.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Graúdo e selecionado", active: true },
    { name: "Acerola (350g)", emoji: "🍒", category: "tropicais", saleUnit: "fatia", stepQty: 1, pricingMode: "fixed", salePrice: 4.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Pacote / porção de 350g", active: true },
    { name: "Banana (maçã)", emoji: "🍌", category: "frutas_dia", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 6.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Selecionada", active: true },
    { name: "Banana (prata 1ª)", emoji: "🍌", category: "frutas_dia", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 6.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Primeira qualidade", active: true },
    { name: "Cajá (umbú)", emoji: "🟡", category: "tropicais", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 12.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Ótimo para suco e polpa", active: true },
    { name: "Caqui", emoji: "🍅", category: "especiais", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 40.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Selecionado", active: true },
    { name: "Goiaba (polpa)", emoji: "🍈", category: "tropicais", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 3.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Madura ideal para suco/polpa", active: true },
    { name: "Goiaba Paluma (consumo)", emoji: "🍈", category: "tropicais", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 6.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Firme para mesa", active: true },
    { name: "Jenipapo", emoji: "🟤", category: "tropicais", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 14.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Fresco", active: true },
    { name: "Kiwi", emoji: "🥝", category: "especiais", saleUnit: "kg", stepQty: 1, pricingMode: "fixed", salePrice: 30.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Pode pedir por unidades (pesado na balança)", active: true },
    { name: "Laranja", emoji: "🍊", category: "citricas", saleUnit: "kg", stepQty: 1, pricingMode: "fixed", salePrice: 3.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Pode pedir por unidades ou kg", active: true },
    { name: "Limão", emoji: "🍋", category: "citricas", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 5.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Cheio de caldo", active: true },
    { name: "Maçã Fuji", emoji: "🍎", category: "frutas_dia", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 18.0, targetMarginPercent: 45, availableInCatalog: true, notes: "R$ 9,00 a cada 0,5 kg", active: true },
    { name: "Mamão Formosa", emoji: "🍈", category: "frutas_dia", saleUnit: "kg", stepQty: 1, pricingMode: "fixed", salePrice: 4.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Peça por unidades (pesado na balança)", active: true },
    { name: "Mamão Papaia", emoji: "🍈", category: "frutas_dia", saleUnit: "kg", stepQty: 1, pricingMode: "fixed", salePrice: 7.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Peça por unidades (pesado na balança)", active: true },
    { name: "Manga Kate", emoji: "🥭", category: "tropicais", saleUnit: "kg", stepQty: 1, pricingMode: "fixed", salePrice: 4.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Peça por unidades ou kg", active: true },
    { name: "Manga Tommy", emoji: "🥭", category: "tropicais", saleUnit: "kg", stepQty: 1, pricingMode: "fixed", salePrice: 5.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Peça por unidades ou kg", active: true },
    { name: "Maracujá (polpa 200g)", emoji: "🟡", category: "tropicais", saleUnit: "un", stepQty: 1, pricingMode: "fixed", salePrice: 6.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Polpa 200g pronta", active: true },
    { name: "Melancia", emoji: "🍉", category: "tropicais", saleUnit: "kg", stepQty: 1, pricingMode: "fixed", salePrice: 4.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Inteira ou banda pesada", active: true },
    { name: "Milho", emoji: "🌽", category: "outros", saleUnit: "un", stepQty: 1, pricingMode: "fixed", salePrice: 1.5, targetMarginPercent: 45, availableInCatalog: true, notes: "R$ 1,50 por espiga", active: true },
    { name: "Mix de Frutas", emoji: "🥗", category: "especiais", saleUnit: "bandeja", stepQty: 1, pricingMode: "fixed", salePrice: 22.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Pronto para consumo", active: true },
    { name: "Morango", emoji: "🍓", category: "especiais", saleUnit: "bandeja", stepQty: 1, pricingMode: "fixed", salePrice: 12.5, targetMarginPercent: 45, availableInCatalog: true, notes: "Bandeja fresca selecionada", active: true },
    { name: "Murici", emoji: "🟡", category: "tropicais", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 14.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Selecionado", active: true },
    { name: "Pitaya", emoji: "🐉", category: "especiais", saleUnit: "kg", stepQty: 1, pricingMode: "fixed", salePrice: 50.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Peça por unidades (pesada na hora)", active: true },
    { name: "Uva", emoji: "🍇", category: "especiais", saleUnit: "kg", stepQty: 0.5, pricingMode: "fixed", salePrice: 10.0, targetMarginPercent: 45, availableInCatalog: true, notes: "Docinha e fresca", active: true },
  ];

  return items.map((item) => ({
    ...item,
    id: crypto.randomUUID(),
  }));
}

function createDefaultFruits(): FruitItem[] {
  return createBibiOfficialFruits();
}

export function createInitialState(): DatabaseState {
  const nextTue = getNextTuesdayInfo();
  const fairId = crypto.randomUUID();
  const initialFair: FairCycle = {
    id: fairId,
    name: nextTue.label,
    date: nextTue.dateStr,
    status: "planning",
    plannedExtras: {},
    notes: "",
    createdAt: new Date().toISOString(),
  };

  return {
    settings: {
      storeName: "Feira da Bibi",
      tagline: "Frutas Sob Encomenda · Toda Terça-feira",
      whatsapp: "(85) 99919-4318",
      pixKey: "(85) 99919-4318",
      pixReceiver: "Feira da Bibi",
      defaultDeliveryFee: 5.0,
      freeDeliveryMinOrder: null,
      defaultMarginPercent: 45,
      catalogStatus: "open",
      catalogBannerNote:
        "Encomendas abertas para a feira de terça-feira! Entregas a domicílio.",
      showDefaultFlyerInCatalog: true,
      adminPin: process.env.ADMIN_PIN || "1234",
    },
    activeFairId: fairId,
    fruits: createDefaultFruits(),
    customers: [],
    fairs: [initialFair],
    batches: [],
    prepConversions: [],
    flyers: [],
    orders: [],
    wastes: [],
    expenses: [],
  };
}

class AppStorage {
  private state: DatabaseState | null = null;
  private pool: pg.Pool | null = null;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private lastDbUpdatedAtMs = 0;
  private lastFreshCheckAtMs = 0;
  private localVersion = 1;

  getVersionTag(): string {
    return this.pool
      ? `pg-${Math.round(this.lastDbUpdatedAtMs)}`
      : `local-${this.localVersion}`;
  }

  private getDbConnectionString(): string | undefined {
    return (
      process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.NEON_DATABASE_URL
    );
  }

  isEphemeralServerlessStorage(): boolean {
    return IS_SERVERLESS && !this.pool;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = this._doInit();
    await this.initPromise;
    this.initialized = true;
  }

  private async _doInit(): Promise<void> {
    const connStr = this.getDbConnectionString();
    if (connStr) {
      try {
        this.pool = new pg.Pool({
          connectionString: connStr,
          max: 5,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 6000,
          ssl: connStr.includes("localhost")
            ? false
            : { rejectUnauthorized: false },
        });
        await this.pool.query(`
          CREATE TABLE IF NOT EXISTS feira_da_bibi_state (
            id TEXT PRIMARY KEY,
            payload JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE TABLE IF NOT EXISTS feira_da_bibi_flyers (
            id TEXT PRIMARY KEY,
            mime_type TEXT NOT NULL,
            data_base64 TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
        `);
        const res = await this.pool.query(
          `SELECT payload, (EXTRACT(EPOCH FROM updated_at) * 1000)::double precision AS ts
           FROM feira_da_bibi_state WHERE id = 'main'`
        );
        if (res.rows.length > 0) {
          this.state = this.migrateState(res.rows[0].payload as DatabaseState);
          this.lastDbUpdatedAtMs = Number(res.rows[0].ts) || Date.now();
          this.lastFreshCheckAtMs = Date.now();
        } else {
          this.state = createInitialState();
          await this.persistFileOrDb(this.state);
        }
        console.log("[storage] Conectado ao PostgreSQL com sucesso.");
        return;
      } catch (err) {
        console.error("[storage] Falha no PostgreSQL, usando arquivo local:", err);
        this.pool = null;
      }
    }

    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DATA_FILE)) {
      try {
        const raw = fs.readFileSync(DATA_FILE, "utf-8");
        this.state = this.migrateState(JSON.parse(raw) as DatabaseState);
      } catch (err) {
        console.error("[storage] Erro ao ler estado salvo, iniciando padrão:", err);
        this.state = createInitialState();
        await this.persistFileOrDb(this.state);
      }
    } else {
      this.state = createInitialState();
      await this.persistFileOrDb(this.state);
    }
    console.log(`[storage] Persistência local ativa em ${DATA_FILE}`);
  }

  async ensureFresh(force = false): Promise<void> {
    await this.init();
    if (!this.pool) return;

    const now = Date.now();
    if (!force && this.state && now - this.lastFreshCheckAtMs < 600) {
      return;
    }

    // Conditional fetch: transfers 0 bytes of JSONB when updated_at has not changed!
    const res = await this.pool.query(
      `SELECT
         CASE WHEN (EXTRACT(EPOCH FROM updated_at) * 1000)::double precision > $1
              THEN payload
              ELSE NULL
         END AS payload,
         (EXTRACT(EPOCH FROM updated_at) * 1000)::double precision AS ts
       FROM feira_da_bibi_state
       WHERE id = 'main'`,
      [this.lastDbUpdatedAtMs]
    );
    this.lastFreshCheckAtMs = Date.now();
    if (res.rows.length > 0) {
      const row = res.rows[0];
      if (row.payload !== null && row.payload !== undefined) {
        this.state = this.migrateState(row.payload as DatabaseState);
      }
      if (row.ts) {
        this.lastDbUpdatedAtMs = Number(row.ts);
      }
    }
  }

  private migrateState(raw: Partial<DatabaseState>): DatabaseState {
    const fallback = createInitialState();
    const fairs =
      Array.isArray(raw.fairs) && raw.fairs.length > 0 ? raw.fairs : fallback.fairs;
    const activeFairId =
      raw.activeFairId && fairs.some((f) => f.id === raw.activeFairId)
        ? raw.activeFairId
        : fairs[0].id;

    return {
      settings: { ...fallback.settings, ...(raw.settings || {}) },
      activeFairId,
      fruits: Array.isArray(raw.fruits) ? raw.fruits : fallback.fruits,
      customers: Array.isArray(raw.customers) ? raw.customers : [],
      fairs: fairs.map((f) => ({
        ...f,
        plannedExtras: f.plannedExtras || {},
        shoppingChecked: f.shoppingChecked || {},
      })),
      batches: Array.isArray(raw.batches) ? raw.batches : [],
      prepConversions: Array.isArray(raw.prepConversions) ? raw.prepConversions : [],
      flyers: Array.isArray(raw.flyers) ? raw.flyers : [],
      aiLearning: raw.aiLearning,
      geocodeCache:
        raw.geocodeCache && typeof raw.geocodeCache === "object"
          ? raw.geocodeCache
          : {},
      neighborhoodFees: Array.isArray(raw.neighborhoodFees)
        ? raw.neighborhoodFees
        : [],
      orders: Array.isArray(raw.orders) ? raw.orders : [],
      wastes: Array.isArray(raw.wastes) ? raw.wastes : [],
      expenses: Array.isArray(raw.expenses) ? raw.expenses : [],
    };
  }

  private async persistFileOrDb(snapshot: DatabaseState): Promise<void> {
    if (this.pool) {
      const res = await this.pool.query(
        `INSERT INTO feira_da_bibi_state (id, payload, updated_at)
         VALUES ('main', $1::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
         RETURNING (EXTRACT(EPOCH FROM updated_at) * 1000)::double precision AS ts`,
        [JSON.stringify(snapshot)]
      );
      if (res.rows[0]?.ts) {
        this.lastDbUpdatedAtMs = Number(res.rows[0].ts);
        this.lastFreshCheckAtMs = Date.now();
      }
      return;
    }

    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${DATA_FILE}.tmp`;
    await fs.promises.writeFile(tmpFile, JSON.stringify(snapshot), "utf-8");
    await fs.promises.rename(tmpFile, DATA_FILE);
  }

  getState(): DatabaseState {
    if (!this.state) {
      throw new Error("Storage not initialized");
    }
    return this.state;
  }

  async update(mutator: (draft: DatabaseState) => void): Promise<DatabaseState> {
    await this.init();

    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        const res = await client.query(
          `SELECT
             CASE WHEN (EXTRACT(EPOCH FROM updated_at) * 1000)::double precision > $1
                  THEN payload
                  ELSE NULL
             END AS payload
           FROM feira_da_bibi_state
           WHERE id = 'main'
           FOR UPDATE`,
          [this.state ? this.lastDbUpdatedAtMs : 0]
        );
        const current =
          res.rows.length === 0
            ? createInitialState()
            : res.rows[0].payload !== null && res.rows[0].payload !== undefined
            ? this.migrateState(res.rows[0].payload as DatabaseState)
            : this.state
            ? (structuredClone(this.state) as DatabaseState)
            : createInitialState();

        mutator(current);
        const upRes = await client.query(
          `INSERT INTO feira_da_bibi_state (id, payload, updated_at)
           VALUES ('main', $1::jsonb, NOW())
           ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
           RETURNING (EXTRACT(EPOCH FROM updated_at) * 1000)::double precision AS ts`,
          [JSON.stringify(current)]
        );
        await client.query("COMMIT");
        this.state = current;
        if (upRes.rows[0]?.ts) {
          this.lastDbUpdatedAtMs = Number(upRes.rows[0].ts);
        }
        this.lastFreshCheckAtMs = Date.now();
        return current;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }

    const state = this.getState();
    mutator(state);
    this.localVersion += 1;
    const snapshot: DatabaseState = structuredClone(state);
    this.writeChain = this.writeChain
      .catch(() => {})
      .then(() => this.persistFileOrDb(snapshot));
    await this.writeChain;
    return state;
  }

  async replaceState(newState: Partial<DatabaseState>): Promise<DatabaseState> {
    await this.init();
    this.state = this.migrateState(newState);
    this.localVersion += 1;
    const snapshot: DatabaseState = structuredClone(this.state);
    this.writeChain = this.writeChain
      .catch(() => {})
      .then(() => this.persistFileOrDb(snapshot));
    await this.writeChain;
    return this.state;
  }

  private readLocalFlyersMap(): Record<string, { mimeType: string; dataBase64: string }> {
    try {
      if (fs.existsSync(FLYERS_FILE)) {
        return JSON.parse(fs.readFileSync(FLYERS_FILE, "utf-8"));
      }
    } catch {
      // ignore
    }
    return {};
  }

  async saveFlyerBinary(
    id: string,
    mimeType: string,
    dataBase64: string
  ): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO feira_da_bibi_flyers (id, mime_type, data_base64, created_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (id) DO UPDATE SET mime_type = EXCLUDED.mime_type, data_base64 = EXCLUDED.data_base64`,
        [id, mimeType, dataBase64]
      );
      return;
    }
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const map = this.readLocalFlyersMap();
    map[id] = { mimeType, dataBase64 };
    fs.writeFileSync(FLYERS_FILE, JSON.stringify(map), "utf-8");
  }

  async getFlyerBinary(
    id: string
  ): Promise<{ mimeType: string; buffer: Buffer } | null> {
    await this.init();
    if (this.pool) {
      const res = await this.pool.query(
        "SELECT mime_type, data_base64 FROM feira_da_bibi_flyers WHERE id = $1",
        [id]
      );
      if (res.rows.length === 0) return null;
      return {
        mimeType: res.rows[0].mime_type,
        buffer: Buffer.from(res.rows[0].data_base64, "base64"),
      };
    }
    const map = this.readLocalFlyersMap();
    const entry = map[id];
    if (!entry) return null;
    return {
      mimeType: entry.mimeType,
      buffer: Buffer.from(entry.dataBase64, "base64"),
    };
  }

  async deleteFlyerBinary(id: string): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.query("DELETE FROM feira_da_bibi_flyers WHERE id = $1", [id]);
      return;
    }
    const map = this.readLocalFlyersMap();
    if (map[id]) {
      delete map[id];
      fs.writeFileSync(FLYERS_FILE, JSON.stringify(map), "utf-8");
    }
  }
}

export const storage = new AppStorage();
