import express from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { createServer } from "http";
import { storage } from "./storage.js";
import { registerRoutes } from "./routes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  await storage.init();

  const app = express();
  app.use(express.json({ limit: "5mb" }));

  registerRoutes(app);

  const server = createServer(app);
  const isProd = process.env.NODE_ENV === "production";

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: { server } },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPublic = path.resolve(__dirname, "public");
    const fallbackPublic = path.resolve(process.cwd(), "dist", "public");
    const staticDir = fs.existsSync(distPublic) ? distPublic : fallbackPublic;

    app.use(express.static(staticDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(staticDir, "index.html"));
    });
  }

  const port = Number(process.env.PORT || 5000);
  server.listen(port, "0.0.0.0", () => {
    console.log(`[Feira da Bibi] Servidor rodando em http://localhost:${port}`);
  });
}

main().catch((err) => {
  console.error("Erro fatal ao iniciar servidor:", err);
  process.exit(1);
});
