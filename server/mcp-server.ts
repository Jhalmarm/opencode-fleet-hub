import type { Request, Response } from "express";
import type { AuthPrincipal } from "../shared/types.js";
import type { HubManager } from "./hub-manager.js";
import {
  canAccessDirectory,
  canAccessServer,
  canAccessSession,
  getServerRule,
} from "./users.js";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: "hub_list_servers",
    description:
      "Lista los servidores OpenCode permitidos para tu usuario con su estado (online/offline), latencia, versión y conteos.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "hub_inbox",
    description:
      "Devuelve la bandeja unificada de atención permitida para tu usuario: permisos pendientes, preguntas y sesiones activas.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "hub_list_projects",
    description: "Lista las carpetas/proyectos permitidos en un servidor OpenCode específico.",
    inputSchema: {
      type: "object",
      properties: {
        serverId: { type: "string", description: "ID del servidor en el Hub" },
      },
      required: ["serverId"],
    },
  },
  {
    name: "hub_list_sessions",
    description:
      "Lista las sesiones de OpenCode permitidas de un servidor (o de todos los servidores permitidos si omites serverId).",
    inputSchema: {
      type: "object",
      properties: {
        serverId: { type: "string", description: "ID del servidor (opcional)" },
        search: { type: "string", description: "Filtro por título de sesión" },
        directory: { type: "string", description: "Ruta exacta del directorio del proyecto" },
        limit: { type: "number", description: "Máximo de sesiones por servidor (default 25)" },
      },
    },
  },
  {
    name: "hub_read_session",
    description: "Lee los mensajes recientes de una sesión de OpenCode permitida.",
    inputSchema: {
      type: "object",
      properties: {
        serverId: { type: "string" },
        sessionId: { type: "string" },
        limit: { type: "number", description: "Cantidad de mensajes recientes (default 20)" },
      },
      required: ["serverId", "sessionId"],
    },
  },
  {
    name: "hub_send_prompt",
    description: "Envía un mensaje/instrucción a una sesión existente de OpenCode permitida.",
    inputSchema: {
      type: "object",
      properties: {
        serverId: { type: "string" },
        sessionId: { type: "string" },
        text: { type: "string", description: "Instrucción o prompt para el agente" },
      },
      required: ["serverId", "sessionId", "text"],
    },
  },
  {
    name: "hub_create_session",
    description: "Crea una nueva sesión de OpenCode en un servidor y carpeta permitidos.",
    inputSchema: {
      type: "object",
      properties: {
        serverId: { type: "string" },
        directory: { type: "string", description: "Ruta absoluta del proyecto/servicio en ese servidor" },
        title: { type: "string" },
        agent: { type: "string", description: "ID del agente (ej. build, devops, qa, arq)" },
        prompt: { type: "string", description: "Prompt inicial opcional" },
      },
      required: ["serverId", "directory"],
    },
  },
  {
    name: "hub_interrupt_session",
    description: "Interrumpe/detiene la ejecución actual de una sesión de OpenCode permitida.",
    inputSchema: {
      type: "object",
      properties: {
        serverId: { type: "string" },
        sessionId: { type: "string" },
      },
      required: ["serverId", "sessionId"],
    },
  },
  {
    name: "hub_reply_permission",
    description: "Aprueba o rechaza una solicitud de permiso pendiente de un agente OpenCode.",
    inputSchema: {
      type: "object",
      properties: {
        serverId: { type: "string" },
        sessionId: { type: "string" },
        requestId: { type: "string" },
        decision: { type: "string", enum: ["once", "always", "reject"] },
        message: { type: "string", description: "Mensaje opcional" },
      },
      required: ["serverId", "sessionId", "requestId", "decision"],
    },
  },
  {
    name: "hub_get_diff",
    description: "Obtiene el diff de cambios realizados en el último turno de una sesión.",
    inputSchema: {
      type: "object",
      properties: {
        serverId: { type: "string" },
        sessionId: { type: "string" },
      },
      required: ["serverId", "sessionId"],
    },
  },
];

async function assertSessionAccess(
  hub: HubManager,
  user: AuthPrincipal,
  serverId: string,
  sessionId: string,
) {
  if (!canAccessServer(user, serverId)) {
    throw new Error(`Sin acceso al servidor '${serverId}'`);
  }
  const client = await hub.getClient(serverId);
  const sess = await client.getSession(sessionId);
  if (!canAccessSession(user, serverId, sess)) {
    throw new Error(`Sin acceso a la sesión '${sessionId}'`);
  }
  return { client, sess };
}

async function executeMcpTool(
  hub: HubManager,
  user: AuthPrincipal,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
    case "hub_list_servers": {
      const all = await hub.refreshAll();
      return all.filter((s) => canAccessServer(user, s.id));
    }

    case "hub_inbox": {
      await hub.refreshAll();
      const inbox = await hub.getInbox();
      const allowedServerIds = new Set(
        inbox.servers.filter((s) => canAccessServer(user, s.id)).map((s) => s.id),
      );
      return {
        servers: inbox.servers.filter((s) => allowedServerIds.has(s.id)),
        activeSessions: inbox.activeSessions.filter((s) =>
          canAccessSession(user, s.serverId, s),
        ),
        permissions: inbox.permissions.filter((p) => allowedServerIds.has(p.serverId)),
        forms: inbox.forms.filter((f) => allowedServerIds.has(f.serverId)),
      };
    }

    case "hub_list_projects": {
      const serverId = String(args.serverId);
      if (!canAccessServer(user, serverId)) {
        throw new Error(`Sin acceso al servidor '${serverId}'`);
      }
      const client = await hub.getClient(serverId);
      const projects = await client.getProjects();
      return projects.filter((p) => canAccessDirectory(user, serverId, p.canonical));
    }

    case "hub_list_sessions": {
      const limit = typeof args.limit === "number" ? args.limit : 25;
      const search = typeof args.search === "string" ? args.search : undefined;
      const directory = typeof args.directory === "string" ? args.directory : undefined;

      if (typeof args.serverId === "string" && args.serverId) {
        if (!canAccessServer(user, args.serverId)) {
          throw new Error(`Sin acceso al servidor '${args.serverId}'`);
        }
        const client = await hub.getClient(args.serverId);
        const list = await client.getSessions({ limit, search, directory, archived: false });
        return list.filter((sess) => canAccessSession(user, args.serverId as string, sess));
      }

      const online = hub
        .getStatuses()
        .filter((s) => s.online && canAccessServer(user, s.id));
      const results = await Promise.all(
        online.map(async (s) => {
          try {
            const client = await hub.getClient(s.id);
            const sessions = await client.getSessions({
              limit,
              search,
              directory,
              archived: false,
            });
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
      return results.flat();
    }

    case "hub_read_session": {
      const serverId = String(args.serverId);
      const sessionId = String(args.sessionId);
      const { client } = await assertSessionAccess(hub, user, serverId, sessionId);
      const limit = typeof args.limit === "number" ? args.limit : 20;
      return client.getMessages(sessionId, limit);
    }

    case "hub_send_prompt": {
      const serverId = String(args.serverId);
      const sessionId = String(args.sessionId);
      const rule = getServerRule(user, serverId);
      if (!rule?.canSendPrompt) {
        throw new Error("Tu perfil no tiene permiso para enviar mensajes en este servidor");
      }
      const { client } = await assertSessionAccess(hub, user, serverId, sessionId);
      return client.sendPrompt(sessionId, String(args.text));
    }

    case "hub_create_session": {
      const serverId = String(args.serverId);
      const directory = String(args.directory);
      const rule = getServerRule(user, serverId);
      if (!rule?.canCreateSession || !canAccessDirectory(user, serverId, directory)) {
        throw new Error("Tu perfil no tiene permiso para crear sesiones en esta carpeta");
      }
      const client = await hub.getClient(serverId);
      const session = await client.createSession({
        directory,
        title: typeof args.title === "string" ? args.title : undefined,
        agent: typeof args.agent === "string" ? args.agent : undefined,
      });
      if (typeof args.prompt === "string" && args.prompt.trim()) {
        await client.sendPrompt(session.id, args.prompt);
      }
      return session;
    }

    case "hub_interrupt_session": {
      const serverId = String(args.serverId);
      const sessionId = String(args.sessionId);
      const rule = getServerRule(user, serverId);
      if (!rule?.canSendPrompt) {
        throw new Error("Sin permiso para interrumpir sesiones en este servidor");
      }
      const { client } = await assertSessionAccess(hub, user, serverId, sessionId);
      return client.interruptSession(sessionId);
    }

    case "hub_reply_permission": {
      const serverId = String(args.serverId);
      const sessionId = String(args.sessionId);
      const rule = getServerRule(user, serverId);
      if (!rule?.canApprovePermissions) {
        throw new Error("Tu perfil no tiene permiso para aprobar permisos en este servidor");
      }
      const { client } = await assertSessionAccess(hub, user, serverId, sessionId);
      return client.replyPermission(
        sessionId,
        String(args.requestId),
        args.decision as "once" | "always" | "reject",
        typeof args.message === "string" ? args.message : undefined,
      );
    }

    case "hub_get_diff": {
      const serverId = String(args.serverId);
      const sessionId = String(args.sessionId);
      const { client } = await assertSessionAccess(hub, user, serverId, sessionId);
      return client.getDiff(sessionId);
    }

    default:
      throw new Error(`Unknown MCP tool: ${name}`);
  }
}

export function createMcpHandler(hub: HubManager) {
  return async (req: Request, res: Response) => {
    const user = (req as Request & { user?: AuthPrincipal }).user;
    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const body = req.body as JsonRpcRequest;
    if (!body || body.jsonrpc !== "2.0" || !body.method) {
      res.status(400).json({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid JSON-RPC request" },
      });
      return;
    }

    const id = body.id ?? null;

    try {
      if (body.method === "initialize") {
        res.json({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "opencode-hub", version: "0.2.0" },
          },
        });
        return;
      }

      if (body.method === "notifications/initialized" || body.method === "ping") {
        res.json({ jsonrpc: "2.0", id, result: {} });
        return;
      }

      if (body.method === "tools/list") {
        res.json({
          jsonrpc: "2.0",
          id,
          result: { tools: MCP_TOOLS },
        });
        return;
      }

      if (body.method === "tools/call") {
        const toolName = String(body.params?.name || "");
        const toolArgs = (body.params?.arguments || {}) as Record<string, unknown>;
        const data = await executeMcpTool(hub, user, toolName, toolArgs);
        res.json({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          },
        });
        return;
      }

      res.json({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${body.method}` },
      });
    } catch (err) {
      res.json({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message: err instanceof Error ? err.message : String(err),
        },
      });
    }
  };
}
