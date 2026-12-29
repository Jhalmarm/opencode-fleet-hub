import crypto from "node:crypto";
import type { NextFunction, Request, Response, Router } from "express";
import express from "express";
import type { AuthPrincipal, HubEvent, ServerConfig } from "../shared/types.js";
import { ensureHubSshKeypair, toPublicServer } from "./config.js";
import type { HubManager } from "./hub-manager.js";
import { createMcpHandler } from "./mcp-server.js";
import { probeSshOpenCode } from "./tunnel-manager.js";
import {
  type UserStore,
  canAccessDirectory,
  canAccessServer,
  canAccessSession,
  getServerRule,
  isAdmin,
} from "./users.js";

type AuthedRequest = Request & { user: AuthPrincipal };

function getUser(req: Request): AuthPrincipal {
  return (req as unknown as AuthedRequest).user;
}

function getClientIp(req: Request): string {
  const cfIp = req.headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim()) return cfIp.trim();
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  return req.ip || "unknown";
}

const LOGIN_MAX_FAILS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

interface RateEntry {
  fails: number;
  resetAt: number;
}

export function createApiRouter(hub: HubManager, users: UserStore): Router {
  const router = express.Router();
  const loginAttempts = new Map<string, RateEntry>();

  const checkLoginRateLimit = (ip: string): { blocked: boolean; retryAfterSec: number } => {
    const now = Date.now();
    // Prune expired entries occasionally
    if (loginAttempts.size > 500) {
      for (const [k, v] of loginAttempts) {
        if (v.resetAt <= now) loginAttempts.delete(k);
      }
    }
    const entry = loginAttempts.get(ip);
    if (!entry) return { blocked: false, retryAfterSec: 0 };
    if (entry.resetAt <= now) {
      loginAttempts.delete(ip);
      return { blocked: false, retryAfterSec: 0 };
    }
    if (entry.fails >= LOGIN_MAX_FAILS) {
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      };
    }
    return { blocked: false, retryAfterSec: 0 };
  };

  const recordLoginFailure = (ip: string): number => {
    const now = Date.now();
    const entry = loginAttempts.get(ip);
    if (!entry || entry.resetAt <= now) {
      loginAttempts.set(ip, { fails: 1, resetAt: now + LOGIN_WINDOW_MS });
      return LOGIN_MAX_FAILS - 1;
    }
    entry.fails += 1;
    return Math.max(0, LOGIN_MAX_FAILS - entry.fails);
  };

  const clearLoginFailures = (ip: string): void => {
    loginAttempts.delete(ip);
  };

  // Public health endpoint
  router.get("/health", (_req, res) => {
    res.json({ ok: true, service: "opencode-hub", version: "0.2.0" });
  });

  // Backwards-compatible token verification
  router.post("/auth/verify", (req, res) => {
    const ip = getClientIp(req);
    const limit = checkLoginRateLimit(ip);
    if (limit.blocked) {
      res.setHeader("Retry-After", String(limit.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Demasiados intentos fallidos. Espera ${Math.ceil(limit.retryAfterSec / 60)} min.`,
      });
      return;
    }

    const token = String(req.body?.token || "");
    const principal = users.resolveToken(token);
    if (!principal) {
      recordLoginFailure(ip);
      res.status(401).json({ ok: false, error: "Credenciales inválidas" });
      return;
    }
    clearLoginFailures(ip);
    res.json({ ok: true, user: principal });
  });

  // Username + Password login (returns signed session token)
  router.post("/auth/login", (req, res) => {
    const ip = getClientIp(req);
    const limit = checkLoginRateLimit(ip);
    if (limit.blocked) {
      res.setHeader("Retry-After", String(limit.retryAfterSec));
      console.log(`[auth/login] ip=${ip} BLOCKED retryAfter=${limit.retryAfterSec}s`);
      res.status(429).json({
        ok: false,
        error: `Demasiados intentos fallidos. Espera ${Math.ceil(limit.retryAfterSec / 60)} min.`,
      });
      return;
    }

    const username = String(req.body?.username || "");
    const password = String(req.body?.password || "");
    const result = users.login(username, password);
    console.log(
      `[auth/login] ip=${ip} user=${JSON.stringify(username)} passLen=${password.length} isKey=${password.trim().startsWith("ocu_") || password.trim().startsWith("och_")} ok=${Boolean(result)}`,
    );
    if (!result) {
      const remaining = recordLoginFailure(ip);
      res.status(401).json({
        ok: false,
        error:
          remaining > 0
            ? `Usuario o contraseña inválidos (${remaining} intento${remaining === 1 ? "" : "s"} restante${remaining === 1 ? "" : "s"})`
            : "Demasiados intentos fallidos. Bloqueado temporalmente por 15 min.",
      });
      return;
    }
    clearLoginFailures(ip);
    res.json({ ok: true, token: result.token, user: result.principal });
  });

  // Auth middleware
  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization || "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const queryToken = typeof req.query.token === "string" ? req.query.token : "";
    const candidate = bearer || queryToken;

    const principal = users.resolveToken(candidate);
    if (!principal) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    (req as unknown as AuthedRequest).user = principal;
    next();
  };

  const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    const user = getUser(req);
    if (!user || !isAdmin(user)) {
      res.status(403).json({ error: "Requiere permisos de Super Admin" });
      return;
    }
    next();
  };

  async function verifySessionAccess(
    user: AuthPrincipal,
    serverId: string,
    sessionId: string,
  ) {
    if (!canAccessServer(user, serverId)) {
      const err = new Error("Sin acceso a este servidor") as Error & { status?: number };
      err.status = 403;
      throw err;
    }
    const client = await hub.getClient(serverId);
    if (isAdmin(user)) return { client };
    const sess = await client.getSession(sessionId);
    if (!canAccessSession(user, serverId, sess)) {
      const err = new Error("Sin acceso a esta sesión") as Error & { status?: number };
      err.status = 403;
      throw err;
    }
    return { client, sess };
  }

  // OpenAPI spec
  router.get("/v1/openapi.json", requireAuth, (req, res) => {
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const host = req.headers["x-forwarded-host"] || req.get("host");
    res.json({
      openapi: "3.1.0",
      info: {
        title: "OpenCode Fleet Hub API",
        version: "0.2.0",
        description:
          "API unificada con control de acceso por perfil para múltiples servidores y sesiones de OpenCode V2.",
      },
      servers: [{ url: `${proto}://${host}/api/v1` }],
      components: {
        securitySchemes: {
          BearerAuth: { type: "http", scheme: "bearer" },
        },
      },
      security: [{ BearerAuth: [] }],
      paths: {
        "/me": {
          get: { operationId: "getMe", summary: "Perfil autenticado y permisos", responses: { "200": { description: "OK" } } },
        },
        "/inbox": {
          get: { operationId: "getInbox", summary: "Estado de servidores, permisos y sesiones activas permitidas", responses: { "200": { description: "OK" } } },
        },
        "/servers": {
          get: { operationId: "listServers", summary: "Lista servidores permitidos", responses: { "200": { description: "OK" } } },
        },
        "/servers/{serverId}/projects": {
          get: {
            operationId: "listServerProjects",
            summary: "Lista proyectos/carpetas permitidos en un servidor",
            parameters: [{ name: "serverId", in: "path", required: true, schema: { type: "string" } }],
            responses: { "200": { description: "OK" } },
          },
        },
        "/servers/{serverId}/sessions": {
          get: {
            operationId: "listServerSessions",
            summary: "Lista sesiones permitidas en un servidor",
            parameters: [
              { name: "serverId", in: "path", required: true, schema: { type: "string" } },
              { name: "search", in: "query", schema: { type: "string" } },
              { name: "directory", in: "query", schema: { type: "string" } },
              { name: "limit", in: "query", schema: { type: "integer" } },
            ],
            responses: { "200": { description: "OK" } },
          },
          post: {
            operationId: "createServerSession",
            summary: "Crea una nueva sesión en una carpeta permitida",
            parameters: [{ name: "serverId", in: "path", required: true, schema: { type: "string" } }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      directory: { type: "string" },
                      title: { type: "string" },
                      agent: { type: "string" },
                      prompt: { type: "string" },
                    },
                    required: ["directory"],
                  },
                },
              },
            },
            responses: { "200": { description: "Created" } },
          },
        },
        "/servers/{serverId}/sessions/{sessionId}/messages": {
          get: {
            operationId: "getSessionMessages",
            summary: "Lee el historial de mensajes de una sesión",
            parameters: [
              { name: "serverId", in: "path", required: true, schema: { type: "string" } },
              { name: "sessionId", in: "path", required: true, schema: { type: "string" } },
              { name: "limit", in: "query", schema: { type: "integer" } },
            ],
            responses: { "200": { description: "OK" } },
          },
        },
        "/servers/{serverId}/sessions/{sessionId}/prompt": {
          post: {
            operationId: "sendSessionPrompt",
            summary: "Envía un prompt a una sesión",
            parameters: [
              { name: "serverId", in: "path", required: true, schema: { type: "string" } },
              { name: "sessionId", in: "path", required: true, schema: { type: "string" } },
            ],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { text: { type: "string" } },
                    required: ["text"],
                  },
                },
              },
            },
            responses: { "200": { description: "OK" } },
          },
        },
        "/servers/{serverId}/sessions/{sessionId}/interrupt": {
          post: {
            operationId: "interruptSession",
            summary: "Detiene la ejecución actual de una sesión",
            parameters: [
              { name: "serverId", in: "path", required: true, schema: { type: "string" } },
              { name: "sessionId", in: "path", required: true, schema: { type: "string" } },
            ],
            responses: { "200": { description: "OK" } },
          },
        },
        "/servers/{serverId}/sessions/{sessionId}/permissions/{requestId}/reply": {
          post: {
            operationId: "replyPermission",
            summary: "Aprueba o rechaza un permiso pendiente",
            parameters: [
              { name: "serverId", in: "path", required: true, schema: { type: "string" } },
              { name: "sessionId", in: "path", required: true, schema: { type: "string" } },
              { name: "requestId", in: "path", required: true, schema: { type: "string" } },
            ],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      decision: { type: "string", enum: ["once", "always", "reject"] },
                      message: { type: "string" },
                    },
                    required: ["decision"],
                  },
                },
              },
            },
            responses: { "200": { description: "OK" } },
          },
        },
      },
    });
  });

  // MCP Endpoint
  router.post("/mcp", requireAuth, createMcpHandler(hub));

  // Protected v1 routes
  const v1 = express.Router();
  v1.use(requireAuth);

  // Current authenticated principal
  v1.get("/me", (req, res) => {
    res.json({ user: getUser(req) });
  });

  // --- User Management (Super Admin only) ---
  v1.get("/users", requireAdmin, (_req, res) => {
    res.json({ users: users.listPublic() });
  });

  v1.post("/users", requireAdmin, (req, res, next) => {
    try {
      const result = users.createUser({
        username: String(req.body?.username || ""),
        displayName: typeof req.body?.displayName === "string" ? req.body.displayName : undefined,
        password: String(req.body?.password || ""),
        role: req.body?.role === "admin" ? "admin" : "member",
        enabled: req.body?.enabled ?? true,
        access: req.body?.access,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  v1.patch("/users/:userId", requireAdmin, (req, res, next) => {
    try {
      const result = users.updateUser(String(req.params.userId), {
        displayName: typeof req.body?.displayName === "string" ? req.body.displayName : undefined,
        password: typeof req.body?.password === "string" ? req.body.password : undefined,
        role: req.body?.role,
        enabled: req.body?.enabled,
        access: req.body?.access,
        rotateApiKey: Boolean(req.body?.rotateApiKey),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  v1.delete("/users/:userId", requireAdmin, (req, res) => {
    const ok = users.deleteUser(String(req.params.userId));
    if (!ok) {
      res.status(404).json({ error: "Usuario no encontrado" });
      return;
    }
    res.json({ ok: true });
  });

  // Unified SSE stream (filtered to servers user can access)
  v1.get("/events", (req, res) => {
    const user = getUser(req);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    res.write(`event: hub.connected\ndata: ${JSON.stringify({ timestamp: Date.now() })}\n\n`);

    const onEvent = (evt: HubEvent) => {
      if (evt.serverId && !canAccessServer(user, evt.serverId)) return;
      res.write(`event: hub.event\ndata: ${JSON.stringify(evt)}\n\n`);
    };

    const heartbeat = setInterval(() => {
      res.write(`: ping ${Date.now()}\n\n`);
    }, 20000);

    hub.on("event", onEvent);
    req.on("close", () => {
      clearInterval(heartbeat);
      hub.off("event", onEvent);
    });
  });

  // Global inbox (RBAC filtered)
  v1.get("/inbox", async (req, res, next) => {
    try {
      const user = getUser(req);
      if (req.query.refresh === "true") {
        await hub.refreshAll();
      }
      const inbox = await hub.getInbox();
      if (isAdmin(user)) {
        res.json(inbox);
        return;
      }

      const allowedServers = inbox.servers.filter((s) => canAccessServer(user, s.id));
      const allowedActive = inbox.activeSessions.filter((s) =>
        canAccessSession(user, s.serverId, s),
      );

      // Filter permissions & forms by checking session access
      const allowedPerms: typeof inbox.permissions = [];
      for (const perm of inbox.permissions) {
        if (!canAccessServer(user, perm.serverId)) continue;
        try {
          const client = await hub.getClient(perm.serverId);
          const sess = await client.getSession(perm.sessionID);
          if (canAccessSession(user, perm.serverId, sess)) {
            allowedPerms.push(perm);
          }
        } catch {
          // skip
        }
      }

      const allowedForms: typeof inbox.forms = [];
      for (const form of inbox.forms) {
        if (!canAccessServer(user, form.serverId)) continue;
        try {
          const client = await hub.getClient(form.serverId);
          const sess = await client.getSession(form.sessionID);
          if (canAccessSession(user, form.serverId, sess)) {
            allowedForms.push(form);
          }
        } catch {
          // skip
        }
      }

      res.json({
        servers: allowedServers.map((s) => ({
          ...s,
          pendingPermissions: allowedPerms.filter((p) => p.serverId === s.id),
          pendingForms: allowedForms.filter((f) => f.serverId === s.id),
          activeSessionIds: allowedActive
            .filter((a) => a.serverId === s.id)
            .map((a) => a.id),
        })),
        permissions: allowedPerms,
        forms: allowedForms,
        activeSessions: allowedActive,
      });
    } catch (err) {
      next(err);
    }
  });

  // Global search across allowed online servers
  v1.get("/sessions/search", async (req, res, next) => {
    try {
      const user = getUser(req);
      const search = typeof req.query.q === "string" ? req.query.q : undefined;
      const limit = Number(req.query.limit || 20);
      const online = hub
        .getStatuses()
        .filter((s) => s.online && canAccessServer(user, s.id));
      const all = await Promise.all(
        online.map(async (s) => {
          try {
            const client = await hub.getClient(s.id);
            const sessions = await client.getSessions({ search, limit, archived: false });
            return sessions
              .filter((sess) => canAccessSession(user, s.id, sess))
              .map((sess) => ({
                ...sess,
                serverId: s.id,
                serverName: s.name,
              }));
          } catch {
            return [];
          }
        }),
      );
      const flat = all
        .flat()
        .sort((a, b) => (b.time?.updated || 0) - (a.time?.updated || 0));
      res.json({ data: flat });
    } catch (err) {
      next(err);
    }
  });

  // Server list (filtered) & admin server management
  v1.get("/servers", (req, res) => {
    const user = getUser(req);
    res.json({
      configs: hub
        .listConfigs()
        .filter((c) => canAccessServer(user, c.id))
        .map(toPublicServer),
      statuses: hub.getStatuses().filter((s) => canAccessServer(user, s.id)),
    });
  });

  v1.post("/servers/refresh", async (req, res, next) => {
    try {
      const user = getUser(req);
      const statuses = await hub.refreshAll();
      res.json({
        statuses: statuses.filter((s) => canAccessServer(user, s.id)),
      });
    } catch (err) {
      next(err);
    }
  });

  // Hub SSH public key + ready-to-paste setup command (admin only, auto-generates keypair if needed)
  v1.get("/hub/ssh-pubkey", requireAdmin, (_req, res, next) => {
    try {
      const { pubKey } = ensureHubSshKeypair();
      const command = `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo "${pubKey}" >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`;
      res.json({ pubKey, command });
    } catch (err) {
      next(err);
    }
  });

  // Rescan a single server (re-reads service.json / reconnects tunnel / returns fresh projects & sessions)
  v1.post("/servers/:serverId/rescan", async (req, res, next) => {
    try {
      const user = getUser(req);
      const serverId = String(req.params.serverId);
      if (!canAccessServer(user, serverId)) {
        res.status(403).json({ error: "Sin acceso a este servidor" });
        return;
      }
      const status = await hub.refreshServer(serverId);
      if (!status.online) {
        res.json({ status, projects: [], sessions: [] });
        return;
      }
      const client = await hub.getClient(serverId);
      const [projects, sessions] = await Promise.all([
        client.getProjects().catch(() => []),
        client.getSessions({ limit: 200, archived: false, parentID: "null" }).catch(() => []),
      ]);
      res.json({
        status,
        projects: projects.filter((p) => canAccessDirectory(user, serverId, p.canonical)),
        sessions: sessions.filter((s) => canAccessSession(user, serverId, s)),
      });
    } catch (err) {
      next(err);
    }
  });

  v1.post("/servers/probe-ssh", requireAdmin, async (req, res, next) => {
    try {
      const result = await probeSshOpenCode({
        sshTarget: req.body?.sshTarget,
        sshPort: req.body?.sshPort ? Number(req.body.sshPort) : undefined,
        sshKeyPath: req.body?.sshKeyPath || undefined,
        remoteServiceJsonPath: req.body?.remoteServiceJsonPath || undefined,
        remoteUrl: req.body?.remoteUrl || undefined,
        password: req.body?.password || undefined,
        autoStart: req.body?.autoStart !== false,
      });
      res.json({
        ok: true,
        hostname: result.hostname,
        remoteUrl: result.remoteUrl,
        remotePort: result.remotePort,
        version: result.version,
        hasPassword: Boolean(result.password),
      });
    } catch (err) {
      next(err);
    }
  });

  v1.post("/servers", requireAdmin, async (req, res, next) => {
    try {
      const body = req.body as Partial<ServerConfig>;
      if (!body.name || !body.mode) {
        res.status(400).json({ error: "name y mode son requeridos" });
        return;
      }
      const id =
        body.id?.trim() ||
        body.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") +
          "-" +
          crypto.randomBytes(2).toString("hex");

      const cfg: ServerConfig = {
        id,
        name: body.name.trim(),
        mode: body.mode,
        enabled: body.enabled ?? true,
        tags: Array.isArray(body.tags) ? body.tags : [],
        serviceJsonPath: body.serviceJsonPath || undefined,
        sshTarget: body.sshTarget || undefined,
        sshPort: body.sshPort ? Number(body.sshPort) : undefined,
        sshKeyPath: body.sshKeyPath || undefined,
        remoteServiceJsonPath: body.remoteServiceJsonPath || undefined,
        remoteUrl: body.remoteUrl || undefined,
        url: body.url || undefined,
        password: body.password || undefined,
      };

      const status = await hub.upsertServer(cfg);
      const savedCfg = hub.getConfig(id) || cfg;
      res.json({ config: toPublicServer(savedCfg), status });
    } catch (err) {
      next(err);
    }
  });

  v1.patch("/servers/:serverId", requireAdmin, async (req, res, next) => {
    try {
      const serverId = String(req.params.serverId);
      const existing = hub.getConfig(serverId);
      if (!existing) {
        res.status(404).json({ error: "Servidor no encontrado" });
        return;
      }
      const body = req.body as Partial<ServerConfig>;
      const nextMode = body.mode || existing.mode;
      const nextName =
        typeof body.name === "string" && body.name.trim()
          ? body.name.trim()
          : existing.name;

      const updated: ServerConfig = {
        ...existing,
        id: existing.id,
        name: nextName,
        mode: nextMode,
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled,
        tags: Array.isArray(body.tags) ? body.tags : existing.tags || [],
        serviceJsonPath:
          body.serviceJsonPath !== undefined
            ? body.serviceJsonPath.trim() || undefined
            : existing.serviceJsonPath,
        sshTarget:
          body.sshTarget !== undefined
            ? body.sshTarget.trim() || undefined
            : existing.sshTarget,
        sshPort:
          body.sshPort !== undefined
            ? Number(body.sshPort) || 22
            : existing.sshPort,
        sshKeyPath:
          body.sshKeyPath !== undefined
            ? body.sshKeyPath.trim() || undefined
            : existing.sshKeyPath,
        remoteServiceJsonPath:
          body.remoteServiceJsonPath !== undefined
            ? body.remoteServiceJsonPath.trim() || undefined
            : existing.remoteServiceJsonPath,
        remoteUrl:
          body.remoteUrl !== undefined
            ? body.remoteUrl.trim() || undefined
            : existing.remoteUrl,
        url:
          body.url !== undefined ? body.url.trim() || undefined : existing.url,
        password:
          typeof body.password === "string" && body.password.trim()
            ? body.password.trim()
            : existing.password,
      };

      const status = await hub.upsertServer(updated);
      const savedCfg = hub.getConfig(serverId) || updated;
      res.json({ config: toPublicServer(savedCfg), status });
    } catch (err) {
      next(err);
    }
  });

  v1.delete("/servers/:serverId", requireAdmin, (req, res) => {
    const removed = hub.removeServer(String(req.params.serverId));
    if (!removed) {
      res.status(404).json({ error: "Servidor no encontrado" });
      return;
    }
    res.json({ ok: true });
  });

  // Per-server proxies (RBAC enforced)
  v1.get("/servers/:serverId/projects", async (req, res, next) => {
    try {
      const user = getUser(req);
      if (!canAccessServer(user, req.params.serverId)) {
        res.status(403).json({ error: "Sin acceso a este servidor" });
        return;
      }
      const client = await hub.getClient(req.params.serverId);
      const data = await client.getProjects();
      res.json({
        data: data.filter((p) =>
          canAccessDirectory(user, req.params.serverId, p.canonical),
        ),
      });
    } catch (err) {
      next(err);
    }
  });

  v1.get("/servers/:serverId/agents", async (req, res, next) => {
    try {
      const user = getUser(req);
      if (!canAccessServer(user, req.params.serverId)) {
        res.status(403).json({ error: "Sin acceso a este servidor" });
        return;
      }
      const client = await hub.getClient(req.params.serverId);
      const data = await client.getAgents();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  });

  v1.get("/servers/:serverId/models", async (req, res, next) => {
    try {
      const user = getUser(req);
      if (!canAccessServer(user, req.params.serverId)) {
        res.status(403).json({ error: "Sin acceso a este servidor" });
        return;
      }
      const client = await hub.getClient(req.params.serverId);
      const [data, defaultModel] = await Promise.all([
        client.getModels(),
        client.getDefaultModel(),
      ]);
      res.json({ data, defaultModel });
    } catch (err) {
      next(err);
    }
  });

  v1.get("/servers/:serverId/sessions", async (req, res, next) => {
    try {
      const user = getUser(req);
      if (!canAccessServer(user, req.params.serverId)) {
        res.status(403).json({ error: "Sin acceso a este servidor" });
        return;
      }
      const client = await hub.getClient(req.params.serverId);
      const includeSubagents = req.query.includeSubagents === "true";
      const data = await client.getSessions({
        limit: Number(req.query.limit || 200),
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        directory: typeof req.query.directory === "string" ? req.query.directory : undefined,
        project: typeof req.query.project === "string" ? req.query.project : undefined,
        archived: req.query.archived === "true" ? true : false,
        ...(includeSubagents ? {} : { parentID: "null" }),
      });
      res.json({
        data: data.filter((s) => canAccessSession(user, req.params.serverId, s)),
      });
    } catch (err) {
      next(err);
    }
  });

  v1.post("/servers/:serverId/sessions", async (req, res, next) => {
    try {
      const user = getUser(req);
      const rule = getServerRule(user, req.params.serverId);
      const directory = typeof req.body?.directory === "string" ? req.body.directory : "";
      if (!rule?.canCreateSession || !canAccessDirectory(user, req.params.serverId, directory)) {
        res.status(403).json({ error: "Sin permiso para crear sesiones en esta carpeta" });
        return;
      }
      const client = await hub.getClient(req.params.serverId);
      const session = await client.createSession({
        directory,
        title: req.body?.title,
        agent: req.body?.agent,
        model: req.body?.model,
      });
      if (typeof req.body?.prompt === "string" && req.body.prompt.trim()) {
        await client.sendPrompt(session.id, req.body.prompt.trim());
      }
      res.json(session);
    } catch (err) {
      next(err);
    }
  });

  v1.get("/servers/:serverId/sessions/:sessionId", async (req, res, next) => {
    try {
      const { client } = await verifySessionAccess(
        getUser(req),
        req.params.serverId,
        req.params.sessionId,
      );
      const data = await client.getSession(req.params.sessionId);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  v1.get("/servers/:serverId/sessions/:sessionId/messages", async (req, res, next) => {
    try {
      const { client } = await verifySessionAccess(
        getUser(req),
        req.params.serverId,
        req.params.sessionId,
      );
      const limit = Number(req.query.limit || 60);
      const data = await client.getMessages(req.params.sessionId, limit);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  v1.post("/servers/:serverId/sessions/:sessionId/prompt", async (req, res, next) => {
    try {
      const user = getUser(req);
      const rule = getServerRule(user, req.params.serverId);
      if (!rule?.canSendPrompt) {
        res.status(403).json({ error: "Tu perfil es solo lectura en este servidor" });
        return;
      }
      const text = String(req.body?.text || "").trim();
      if (!text) {
        res.status(400).json({ error: "text es requerido" });
        return;
      }
      const { client } = await verifySessionAccess(
        user,
        req.params.serverId,
        req.params.sessionId,
      );
      const data = await client.sendPrompt(req.params.sessionId, text);
      res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  });

  v1.post("/servers/:serverId/sessions/:sessionId/interrupt", async (req, res, next) => {
    try {
      const user = getUser(req);
      const rule = getServerRule(user, req.params.serverId);
      if (!rule?.canSendPrompt) {
        res.status(403).json({ error: "Sin permiso para interrumpir sesiones" });
        return;
      }
      const { client } = await verifySessionAccess(
        user,
        req.params.serverId,
        req.params.sessionId,
      );
      const data = await client.interruptSession(req.params.sessionId);
      res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  });

  v1.post("/servers/:serverId/sessions/:sessionId/agent", async (req, res, next) => {
    try {
      const user = getUser(req);
      const rule = getServerRule(user, req.params.serverId);
      if (!rule?.canSendPrompt) {
        res.status(403).json({ error: "Sin permiso para cambiar agente" });
        return;
      }
      const { client } = await verifySessionAccess(
        user,
        req.params.serverId,
        req.params.sessionId,
      );
      const data = await client.setAgent(req.params.sessionId, String(req.body?.agent));
      res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  });

  v1.post("/servers/:serverId/sessions/:sessionId/model", async (req, res, next) => {
    try {
      const user = getUser(req);
      const rule = getServerRule(user, req.params.serverId);
      if (!rule?.canSendPrompt) {
        res.status(403).json({ error: "Sin permiso para cambiar modelo" });
        return;
      }
      const model = req.body?.model;
      if (!model || typeof model.id !== "string" || typeof model.providerID !== "string") {
        res.status(400).json({ error: "model.id y model.providerID son requeridos" });
        return;
      }
      const { client } = await verifySessionAccess(
        user,
        req.params.serverId,
        req.params.sessionId,
      );
      const data = await client.setModel(req.params.sessionId, {
        id: model.id,
        providerID: model.providerID,
        ...(typeof model.variant === "string" && model.variant ? { variant: model.variant } : {}),
      });
      res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  });

  v1.get("/servers/:serverId/sessions/:sessionId/diff", async (req, res, next) => {
    try {
      const { client } = await verifySessionAccess(
        getUser(req),
        req.params.serverId,
        req.params.sessionId,
      );
      const data = await client.getDiff(req.params.sessionId);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  });

  v1.post(
    "/servers/:serverId/sessions/:sessionId/permissions/:requestId/reply",
    async (req, res, next) => {
      try {
        const user = getUser(req);
        const rule = getServerRule(user, req.params.serverId);
        if (!rule?.canApprovePermissions) {
          res.status(403).json({ error: "Tu perfil no puede aprobar permisos en este servidor" });
          return;
        }
        const decision = req.body?.decision as "once" | "always" | "reject";
        if (!["once", "always", "reject"].includes(decision)) {
          res.status(400).json({ error: "decision debe ser once, always o reject" });
          return;
        }
        const { client } = await verifySessionAccess(
          user,
          req.params.serverId,
          req.params.sessionId,
        );
        const data = await client.replyPermission(
          req.params.sessionId,
          req.params.requestId,
          decision,
          typeof req.body?.message === "string" ? req.body.message : undefined,
        );
        void hub.refreshServer(req.params.serverId);
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  v1.get(
    "/servers/:serverId/sessions/:sessionId/forms",
    async (req, res, next) => {
      try {
        const { client } = await verifySessionAccess(
          getUser(req),
          req.params.serverId,
          req.params.sessionId,
        );
        const data = await client.getSessionForms(req.params.sessionId);
        res.json({ data });
      } catch (err) {
        next(err);
      }
    },
  );

  v1.post(
    "/servers/:serverId/sessions/:sessionId/forms/:formId/reply",
    async (req, res, next) => {
      try {
        const user = getUser(req);
        const rule = getServerRule(user, req.params.serverId);
        if (!rule?.canSendPrompt) {
          res.status(403).json({ error: "Sin permiso para responder formularios" });
          return;
        }
        const { client } = await verifySessionAccess(
          user,
          req.params.serverId,
          req.params.sessionId,
        );
        const data = await client.replyForm(
          req.params.sessionId,
          req.params.formId,
          (req.body?.answer || {}) as Record<string, string | number | boolean | string[]>,
        );
        void hub.refreshServer(req.params.serverId);
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  v1.delete(
    "/servers/:serverId/sessions/:sessionId/forms/:formId",
    async (req, res, next) => {
      try {
        const user = getUser(req);
        const rule = getServerRule(user, req.params.serverId);
        if (!rule?.canSendPrompt) {
          res.status(403).json({ error: "Sin permiso para cancelar formularios" });
          return;
        }
        const { client } = await verifySessionAccess(
          user,
          req.params.serverId,
          req.params.sessionId,
        );
        const message = typeof req.query.message === "string" ? req.query.message : undefined;
        const data = await client.cancelForm(
          req.params.sessionId,
          req.params.formId,
          message,
        );
        void hub.refreshServer(req.params.serverId);
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.use("/v1", v1);
  return router;
}
