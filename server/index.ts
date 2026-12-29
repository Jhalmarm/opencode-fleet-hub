import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { DATA_DIR, loadOrCreateSecrets } from "./config.js";
import { HubManager } from "./hub-manager.js";
import { createApiRouter } from "./routes.js";
import { UserStore } from "./users.js";

const PORT = Number(process.env.HUB_PORT || 3880);
const HOST = process.env.HUB_HOST || "0.0.0.0";

async function main() {
  const secrets = loadOrCreateSecrets();
  const users = new UserStore(secrets);
  const hub = new HubManager();
  await hub.start();

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    next();
  });
  app.use(cors());
  app.use(express.json({ limit: "4mb" }));

  // Mount API + MCP
  const apiRouter = createApiRouter(hub, users);
  app.use("/api", apiRouter);
  // Also mount /mcp at root for convenience (same auth middleware inside apiRouter)
  app.use((req, res, next) => {
    if (req.path === "/mcp") {
      req.url = "/mcp";
      apiRouter(req, res, next);
      return;
    }
    next();
  });

  // Serve built PWA frontend if present
  const webDist = path.join(process.cwd(), "web", "dist");
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/") || req.path === "/mcp") {
        next();
        return;
      }
      res.sendFile(path.join(webDist, "index.html"));
    });
  }

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof err === "object" && err !== null && "status" in err && typeof (err as { status?: number }).status === "number"
        ? (err as { status: number }).status
        : 500;
    const message = err instanceof Error ? err.message : String(err);
    if (status >= 500) console.error("[hub error]", message);
    res.status(status).json({ error: message });
  });

  const server = app.listen(PORT, HOST, () => {
    console.log(`OpenCode Fleet Hub listening on http://${HOST}:${PORT}`);
    console.log(`MCP endpoint:     http://${HOST}:${PORT}/mcp`);
    console.log(`OpenAPI spec:     http://${HOST}:${PORT}/api/v1/openapi.json`);
    console.log(`Secrets stored:   ${path.join(DATA_DIR, "hub-secrets.json")}`);
  });

  const shutdown = () => {
    console.log("Shutting down OpenCode Fleet Hub...");
    hub.stop();
    server.closeAllConnections?.();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
