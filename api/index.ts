import express from "express";
import { storage } from "../server/storage.js";
import { registerRoutes } from "../server/routes.js";

const app = express();
app.use(express.json({ limit: "5mb" }));

app.use((req, _res, next) => {
  if (!req.url.startsWith("/api")) {
    req.url = `/api${req.url.startsWith("/") ? "" : "/"}${req.url}`;
  }
  next();
});

app.use(async (_req, _res, next) => {
  try {
    await storage.ensureFresh();
    next();
  } catch (err) {
    console.error("[api] Storage init/refresh error:", err);
    next(err);
  }
});

registerRoutes(app);

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[api] Unhandled error:", err);
  res.status(500).json({
    message: err?.message || "Erro interno no servidor.",
  });
});

export default app;
