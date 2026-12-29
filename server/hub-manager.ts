import { EventEmitter } from "node:events";
import type {
  HubEvent,
  HubInboxResponse,
  OpenCodeSession,
  ServerConfig,
  ServerRuntimeStatus,
} from "../shared/types.js";
import {
  ensureLocalOpenCodeRunning,
  loadServers,
  readLocalServiceJson,
  saveServers,
} from "./config.js";
import { OpenCodeClient } from "./opencode-client.js";
import { TunnelManager } from "./tunnel-manager.js";

export class HubManager extends EventEmitter {
  private servers = new Map<string, ServerConfig>();
  private clients = new Map<string, OpenCodeClient>();
  private statuses = new Map<string, ServerRuntimeStatus>();
  private sseControllers = new Map<string, AbortController>();
  private readonly tunnels = new TunnelManager();
  private pollTimer?: NodeJS.Timeout;

  constructor() {
    super();
    for (const cfg of loadServers()) {
      this.servers.set(cfg.id, cfg);
    }
  }

  async start(): Promise<void> {
    await this.refreshAll();
    this.pollTimer = setInterval(() => {
      void this.refreshAll();
    }, 15000);
  }

  stop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    for (const ctrl of this.sseControllers.values()) {
      ctrl.abort();
    }
    this.sseControllers.clear();
    this.tunnels.closeAll();
  }

  listConfigs(): ServerConfig[] {
    return [...this.servers.values()];
  }

  getConfig(id: string): ServerConfig | undefined {
    return this.servers.get(id);
  }

  async upsertServer(cfg: ServerConfig): Promise<ServerRuntimeStatus> {
    const existing = this.servers.get(cfg.id);
    if (existing) {
      this.stopServerConnection(cfg.id);
    }
    // Preserve password if editing without sending a new password
    const merged: ServerConfig = {
      ...cfg,
      password: cfg.password || existing?.password,
    };
    this.servers.set(merged.id, merged);
    saveServers(this.listConfigs());
    return this.refreshServer(merged.id);
  }

  removeServer(id: string): boolean {
    if (!this.servers.has(id)) return false;
    this.stopServerConnection(id);
    this.servers.delete(id);
    this.statuses.delete(id);
    saveServers(this.listConfigs());
    this.broadcast({
      type: "hub.servers.updated",
      timestamp: Date.now(),
      payload: { removedId: id },
    });
    return true;
  }

  private stopServerConnection(id: string): void {
    this.sseControllers.get(id)?.abort();
    this.sseControllers.delete(id);
    this.clients.delete(id);
    this.tunnels.closeTunnel(id);
  }

  async getClient(serverId: string): Promise<OpenCodeClient> {
    const cfg = this.servers.get(serverId);
    if (!cfg) {
      throw new Error(`Servidor '${serverId}' no encontrado`);
    }
    if (!cfg.enabled) {
      throw new Error(`Servidor '${serverId}' está deshabilitado`);
    }

    const cached = this.clients.get(serverId);
    if (cached) return cached;

    let url: string;
    let password: string;

    if (cfg.mode === "local") {
      const local = readLocalServiceJson(cfg.serviceJsonPath);
      url = cfg.url || local?.url || "";
      password = cfg.password || local?.password || "";
      if (!url || !password) {
        throw new Error(
          `No se pudo leer service.json local (${cfg.serviceJsonPath || "default"})`,
        );
      }
    } else if (cfg.mode === "ssh") {
      const tun = await this.tunnels.ensureTunnel(cfg);
      url = tun.localUrl;
      password = tun.password;
    } else {
      if (!cfg.url || !cfg.password) {
        throw new Error(`Servidor HTTP '${cfg.name}' requiere url y password`);
      }
      url = cfg.url;
      password = cfg.password;
    }

    const client = new OpenCodeClient(url, password);
    this.clients.set(serverId, client);
    this.ensureSseSubscription(cfg, client);
    return client;
  }

  private ensureSseSubscription(cfg: ServerConfig, client: OpenCodeClient): void {
    if (this.sseControllers.has(cfg.id)) return;
    const controller = new AbortController();
    this.sseControllers.set(cfg.id, controller);

    const runLoop = async () => {
      while (!controller.signal.aborted) {
        try {
          await client.streamEvents((evt) => {
            this.broadcast({
              type: evt.type || "opencode.event",
              serverId: cfg.id,
              serverName: cfg.name,
              timestamp: Date.now(),
              payload: evt.data,
            });
            // Keep inbox fresh on key lifecycle events
            if (
              evt.type &&
              (evt.type.startsWith("permission.") ||
                evt.type.startsWith("form.") ||
                evt.type === "session.execution.started" ||
                evt.type === "session.execution.succeeded" ||
                evt.type === "session.execution.failed" ||
                evt.type === "session.execution.interrupted" ||
                evt.type === "session.idle" ||
                evt.type === "session.created")
            ) {
              void this.refreshServer(cfg.id);
            }
          }, controller.signal);
        } catch {
          if (controller.signal.aborted) break;
          await new Promise((r) => setTimeout(r, 4000));
        }
      }
    };

    void runLoop();
  }

  private broadcast(event: HubEvent): void {
    this.emit("event", event);
  }

  async refreshAll(): Promise<ServerRuntimeStatus[]> {
    const ids = [...this.servers.keys()];
    return Promise.all(ids.map((id) => this.refreshServer(id)));
  }

  async refreshServer(serverId: string, isRetry = false): Promise<ServerRuntimeStatus> {
    const cfg = this.servers.get(serverId);
    if (!cfg) {
      throw new Error(`Servidor '${serverId}' no encontrado`);
    }

    const base: ServerRuntimeStatus = {
      id: cfg.id,
      name: cfg.name,
      mode: cfg.mode,
      enabled: cfg.enabled,
      tags: cfg.tags || [],
      sshTarget: cfg.sshTarget,
      online: false,
      lastCheckedAt: Date.now(),
      activeSessionIds: [],
      pendingPermissions: [],
      pendingForms: [],
      sessionCount: 0,
      projectCount: 0,
    };

    if (!cfg.enabled) {
      this.statuses.set(cfg.id, base);
      return base;
    }

    const start = Date.now();
    try {
      const client = await this.getClient(cfg.id);
      const [info, projects, sessions, activeSessionIds, defaultPermissions, defaultForms] =
        await Promise.all([
          client.getInfo(),
          client.getProjects().catch(() => []),
          client.getSessions({ limit: 200, archived: false, parentID: "null" }).catch(() => []),
          client.getActiveSessionIds().catch(() => []),
          client.getPermissions().catch(() => []),
          client.getForms().catch(() => []),
        ]);

      // Collect pending forms across active sessions and known project directories
      // because GET /api/form without location[directory] only inspects the default location.
      const formsById = new Map<string, (typeof defaultForms)[number]>();
      for (const f of defaultForms) formsById.set(f.id, f);

      const extraFormLookups: Array<Promise<typeof defaultForms>> = [];
      for (const sid of activeSessionIds) {
        extraFormLookups.push(client.getSessionForms(sid).catch(() => []));
      }
      const seenDirs = new Set<string>();
      for (const p of projects) {
        if (!p.canonical || p.canonical === "/" || seenDirs.has(p.canonical)) continue;
        seenDirs.add(p.canonical);
        extraFormLookups.push(client.getForms(p.canonical).catch(() => []));
      }
      // Permissions are workspace scoped. Also include active worktrees
      // whose paths differ from the project's canonical directory.
      const active = new Set(activeSessionIds);
      const dirs = new Set<string>();
      for (const session of sessions) {
        const dir = session.location?.directory;
        if (dir && active.has(session.id)) dirs.add(dir);
      }
      for (const dir of seenDirs) dirs.add(dir);
      const queue = [...dirs];
      const permissionsByKey = new Map<string, (typeof defaultPermissions)[number]>();
      const merge = (list: typeof defaultPermissions) => {
        if (!Array.isArray(list)) return;
        for (const p of list) {
          if (!p?.id || !p.sessionID) continue;
          const key = JSON.stringify([p.sessionID, p.id]);
          if (permissionsByKey.has(key)) continue;
          const resources = Array.isArray(p.resources) ? p.resources.filter(r => typeof r === "string") : [];
          permissionsByKey.set(key, !p.resource && resources.length
            ? { ...p, resource: [p.action || p.permission, ...resources].filter(Boolean).join(" · ") }
            : p);
        }
      };
      merge(defaultPermissions);
      // Bound simultaneous requests per server and isolate workspace errors.
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
        while (queue.length) {
          const dir = queue.shift()!;
          merge(await client.getPermissions(dir).catch(() => []));
        }
      }));
      const permissions = [...permissionsByKey.values()];
      if (extraFormLookups.length > 0) {
        const extraLists = await Promise.all(extraFormLookups);
        for (const list of extraLists) {
          for (const f of list) formsById.set(f.id, f);
        }
      }
      const forms = [...formsById.values()];

      const status: ServerRuntimeStatus = {
        ...base,
        online: true,
        latencyMs: Date.now() - start,
        info,
        activeSessionIds,
        pendingPermissions: permissions.map((p) => ({
          ...p,
          serverId: cfg.id,
          serverName: cfg.name,
        })),
        pendingForms: forms.map((f) => ({
          ...f,
          serverId: cfg.id,
          serverName: cfg.name,
        })),
        sessionCount: sessions.length,
        projectCount: projects.length,
      };
      this.statuses.set(cfg.id, status);
      return status;
    } catch (err) {
      // Tear down cached client, SSE stream, AND stale SSH tunnel so next attempt re-probes & auto-starts OpenCode
      this.stopServerConnection(cfg.id);

      if (!isRetry) {
        if (cfg.mode === "local") {
          await ensureLocalOpenCodeRunning(cfg.serviceJsonPath);
        }
        return this.refreshServer(serverId, true);
      }

      const status: ServerRuntimeStatus = {
        ...base,
        online: false,
        error: err instanceof Error ? err.message : String(err),
      };
      this.statuses.set(cfg.id, status);
      return status;
    }
  }

  getStatuses(): ServerRuntimeStatus[] {
    return [...this.statuses.values()];
  }

  async getInbox(): Promise<HubInboxResponse> {
    const servers = this.getStatuses();
    const permissions = servers.flatMap((s) => s.pendingPermissions);
    const forms = servers.flatMap((s) => s.pendingForms);

    const activeResults = await Promise.all(
      servers
        .filter((s) => s.online && s.activeSessionIds.length > 0)
        .map(async (s) => {
          try {
            const client = await this.getClient(s.id);
            const active = await Promise.all(
              s.activeSessionIds.map((id) =>
                client.getSession(id).catch(() => ({ id } as OpenCodeSession)),
              ),
            );
            return active.map((sess) => ({
              ...sess,
              serverId: s.id,
              serverName: s.name,
            }));
          } catch {
            return [] as Array<OpenCodeSession & { serverId: string; serverName: string }>;
          }
        }),
    );

    return {
      servers,
      permissions,
      forms,
      activeSessions: activeResults.flat(),
    };
  }
}
