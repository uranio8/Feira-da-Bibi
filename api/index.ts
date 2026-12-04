import express from "express";
import { storage } from "../server/storage";
import { registerRoutes } from "../server/routes";

const app = express();
app.use(express.json({ limit: "5mb" }));

app.use(async (_req, _res, next) => {
  try {
    await storage.ensureFresh();
    next();
  } catch (err) {
    next(err);
  }
});

registerRoutes(app);

export default app;
