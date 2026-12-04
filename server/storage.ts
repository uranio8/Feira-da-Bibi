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

function createDefaultFruits(): FruitItem[] {
  const items: Array<Omit<FruitItem, "id">> = [
    {
      name: "Banana Prata",
      emoji: "🍌",
      category: "frutas_dia",
      saleUnit: "kg",
      stepQty: 0.5,
      pricingMode: "fixed",
      salePrice: 7.5,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Penca selecionada no ponto ideal",
      active: true,
    },
    {
      name: "Morango Bandeja",
      emoji: "🍓",
      category: "especiais",
      saleUnit: "bandeja",
      stepQty: 1,
      pricingMode: "fixed",
      salePrice: 12.0,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Bandeja fresca ~250g",
      active: true,
    },
    {
      name: "Uva Vitória (Sem Semente)",
      emoji: "🍇",
      category: "especiais",
      saleUnit: "bandeja",
      stepQty: 1,
      pricingMode: "fixed",
      salePrice: 14.0,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Docinha, bandeja ~500g",
      active: true,
    },
    {
      name: "Manga Palmer",
      emoji: "🥭",
      category: "tropicais",
      saleUnit: "kg",
      stepQty: 0.5,
      pricingMode: "after_purchase",
      salePrice: null,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Sem fiapo · Preço definido na compra de terça",
      active: true,
    },
    {
      name: "Maçã Gala",
      emoji: "🍎",
      category: "frutas_dia",
      saleUnit: "kg",
      stepQty: 0.5,
      pricingMode: "fixed",
      salePrice: 12.9,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Crocante e selecionada",
      active: true,
    },
    {
      name: "Mamão Formosa",
      emoji: "🍈",
      category: "frutas_dia",
      saleUnit: "kg",
      stepQty: 0.5,
      pricingMode: "after_purchase",
      salePrice: null,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Unidade pesa em média 1,5kg a 2,2kg",
      active: true,
    },
    {
      name: "Laranja Pera",
      emoji: "🍊",
      category: "citricas",
      saleUnit: "kg",
      stepQty: 1,
      pricingMode: "fixed",
      salePrice: 6.5,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Ótima para suco",
      active: true,
    },
    {
      name: "Abacaxi Pérola",
      emoji: "🍍",
      category: "tropicais",
      saleUnit: "un",
      stepQty: 1,
      pricingMode: "fixed",
      salePrice: 8.5,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Graúdo e doce",
      active: true,
    },
    {
      name: "Abacate",
      emoji: "🥑",
      category: "tropicais",
      saleUnit: "kg",
      stepQty: 0.5,
      pricingMode: "after_purchase",
      salePrice: null,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Preço calculado pelo lote do dia",
      active: true,
    },
    {
      name: "Melancia",
      emoji: "🍉",
      category: "tropicais",
      saleUnit: "kg",
      stepQty: 1,
      pricingMode: "fixed",
      salePrice: 4.5,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Inteira ou banda pesada na hora",
      active: true,
    },
    {
      name: "Limão Taiti",
      emoji: "🍋",
      category: "citricas",
      saleUnit: "kg",
      stepQty: 0.5,
      pricingMode: "fixed",
      salePrice: 6.9,
      targetMarginPercent: 50,
      availableInCatalog: true,
      notes: "Casca fina com bastante caldo",
      active: true,
    },
    {
      name: "Maracujá",
      emoji: "🟡",
      category: "tropicais",
      saleUnit: "kg",
      stepQty: 0.5,
      pricingMode: "after_purchase",
      salePrice: null,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Pesado e cheio de polpa",
      active: true,
    },
    {
      name: "Tangerina Pokan",
      emoji: "🍊",
      category: "citricas",
      saleUnit: "kg",
      stepQty: 0.5,
      pricingMode: "after_purchase",
      salePrice: null,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Fácil de descascar",
      active: true,
    },
    {
      name: "Kiwi",
      emoji: "🥝",
      category: "especiais",
      saleUnit: "kg",
      stepQty: 0.25,
      pricingMode: "after_purchase",
      salePrice: null,
      targetMarginPercent: 45,
      availableInCatalog: true,
      notes: "Importado selecionado",
      active: true,
    },
  ];

  return items.map((item) => ({
    ...item,
    id: crypto.randomUUID(),
  }));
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
      adminPin: process.env.ADMIN_PIN || "1234",
    },
    activeFairId: fairId,
    fruits: createDefaultFruits(),
    customers: [],
    fairs: [initialFair],
    batches: [],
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
        `);
        const res = await this.pool.query(
          "SELECT payload FROM feira_da_bibi_state WHERE id = 'main'"
        );
        if (res.rows.length > 0) {
          this.state = this.migrateState(res.rows[0].payload as DatabaseState);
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

  async ensureFresh(): Promise<void> {
    await this.init();
    if (this.pool) {
      const res = await this.pool.query(
        "SELECT payload FROM feira_da_bibi_state WHERE id = 'main'"
      );
      if (res.rows.length > 0) {
        this.state = this.migrateState(res.rows[0].payload as DatabaseState);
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
      })),
      batches: Array.isArray(raw.batches) ? raw.batches : [],
      orders: Array.isArray(raw.orders) ? raw.orders : [],
      wastes: Array.isArray(raw.wastes) ? raw.wastes : [],
      expenses: Array.isArray(raw.expenses) ? raw.expenses : [],
    };
  }

  private async persistFileOrDb(snapshot: DatabaseState): Promise<void> {
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO feira_da_bibi_state (id, payload, updated_at)
         VALUES ('main', $1::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
        [JSON.stringify(snapshot)]
      );
      return;
    }

    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(snapshot, null, 2), "utf-8");
    fs.renameSync(tmpFile, DATA_FILE);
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
          "SELECT payload FROM feira_da_bibi_state WHERE id = 'main' FOR UPDATE"
        );
        const current =
          res.rows.length > 0
            ? this.migrateState(res.rows[0].payload as DatabaseState)
            : createInitialState();
        mutator(current);
        await client.query(
          `INSERT INTO feira_da_bibi_state (id, payload, updated_at)
           VALUES ('main', $1::jsonb, NOW())
           ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
          [JSON.stringify(current)]
        );
        await client.query("COMMIT");
        this.state = current;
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
    const snapshot: DatabaseState = JSON.parse(JSON.stringify(state));
    this.writeChain = this.writeChain.then(() => this.persistFileOrDb(snapshot));
    await this.writeChain;
    return state;
  }

  async replaceState(newState: Partial<DatabaseState>): Promise<DatabaseState> {
    await this.init();
    this.state = this.migrateState(newState);
    const snapshot: DatabaseState = JSON.parse(JSON.stringify(this.state));
    this.writeChain = this.writeChain.then(() => this.persistFileOrDb(snapshot));
    await this.writeChain;
    return this.state;
  }
}

export const storage = new AppStorage();
