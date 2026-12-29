import type {
  AuthPrincipal,
  HubInboxResponse,
  OpenCodeAgent,
  OpenCodeFormRequest,
  OpenCodeMessage,
  OpenCodeModel,
  OpenCodeModelRef,
  OpenCodeProject,
  OpenCodeSession,
  PublicUser,
  ServerAccessRule,
  ServerConfig,
  ServerPublicConfig,
  ServerRuntimeStatus,
  UserRole,
} from "../../shared/types";

const TOKEN_KEY = "opencode_hub_token";

export function getSavedToken(): string {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function saveToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getSavedToken();
  const res = await fetch(path, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    throw new Error("UNAUTHORIZED");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `HTTP ${res.status}`);
  }
  return json as T;
}

export const api = {
  verifyAuth: (token: string) =>
    fetch("/api/auth/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }).then((r) => r.ok),

  login: async (username: string, password: string) => {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || "Usuario o contraseña inválidos");
    }
    return json as { ok: boolean; token: string; user: AuthPrincipal };
  },

  getMe: () => apiFetch<{ user: AuthPrincipal }>("/api/v1/me"),

  listUsers: () => apiFetch<{ users: PublicUser[] }>("/api/v1/users"),

  createUser: (body: {
    username: string;
    displayName?: string;
    password: string;
    role?: UserRole;
    enabled?: boolean;
    access?: ServerAccessRule[];
  }) =>
    apiFetch<{ user: PublicUser; apiKey: string }>("/api/v1/users", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateUser: (
    userId: string,
    body: {
      displayName?: string;
      password?: string;
      role?: UserRole;
      enabled?: boolean;
      access?: ServerAccessRule[];
      rotateApiKey?: boolean;
    },
  ) =>
    apiFetch<{ user: PublicUser; apiKey?: string }>(
      `/api/v1/users/${encodeURIComponent(userId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    ),

  deleteUser: (userId: string) =>
    apiFetch<{ ok: boolean }>(`/api/v1/users/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    }),

  getInbox: (refresh = false) =>
    apiFetch<HubInboxResponse>(`/api/v1/inbox${refresh ? "?refresh=true" : ""}`),

  getServers: () =>
    apiFetch<{ configs: ServerPublicConfig[]; statuses: ServerRuntimeStatus[] }>(
      "/api/v1/servers",
    ),

  refreshServers: () =>
    apiFetch<{ statuses: ServerRuntimeStatus[] }>("/api/v1/servers/refresh", {
      method: "POST",
    }),

  getHubSshPubkey: () =>
    apiFetch<{ pubKey: string; command: string }>("/api/v1/hub/ssh-pubkey"),

  rescanServer: (serverId: string) =>
    apiFetch<{
      status: ServerRuntimeStatus;
      projects: OpenCodeProject[];
      sessions: OpenCodeSession[];
    }>(`/api/v1/servers/${encodeURIComponent(serverId)}/rescan`, {
      method: "POST",
    }),

  probeSsh: (body: {
    sshTarget: string;
    sshPort?: number;
    sshKeyPath?: string;
    remoteServiceJsonPath?: string;
  }) =>
    apiFetch<{
      ok: boolean;
      hostname: string;
      remoteUrl: string;
      remotePort: number;
      version?: string;
      hasPassword: boolean;
    }>("/api/v1/servers/probe-ssh", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  saveServer: (body: Partial<ServerConfig>) =>
    apiFetch<{ config: ServerPublicConfig; status: ServerRuntimeStatus }>(
      "/api/v1/servers",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  updateServer: (serverId: string, body: Partial<ServerConfig>) =>
    apiFetch<{ config: ServerPublicConfig; status: ServerRuntimeStatus }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    ),

  deleteServer: (serverId: string) =>
    apiFetch<{ ok: boolean }>(`/api/v1/servers/${encodeURIComponent(serverId)}`, {
      method: "DELETE",
    }),

  getProjects: (serverId: string) =>
    apiFetch<{ data: OpenCodeProject[] }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/projects`,
    ),

  getAgents: (serverId: string) =>
    apiFetch<{ data: OpenCodeAgent[] }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/agents`,
    ),

  getModels: (serverId: string) =>
    apiFetch<{ data: OpenCodeModel[]; defaultModel: OpenCodeModel | null }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/models`,
    ),

  getSessions: (serverId: string) =>
    apiFetch<{ data: OpenCodeSession[] }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions?limit=200`,
    ),

  searchSessions: (q: string) =>
    apiFetch<{
      data: Array<OpenCodeSession & { serverId: string; serverName: string }>;
    }>(`/api/v1/sessions/search?q=${encodeURIComponent(q)}`),

  createSession: (
    serverId: string,
    body: {
      directory: string;
      title?: string;
      agent?: string;
      model?: OpenCodeModelRef;
      prompt?: string;
    },
  ) =>
    apiFetch<OpenCodeSession>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  getMessages: (serverId: string, sessionId: string, limit = 60) =>
    apiFetch<{ data: OpenCodeMessage[] }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions/${encodeURIComponent(sessionId)}/messages?limit=${limit}`,
    ),

  sendPrompt: (serverId: string, sessionId: string, text: string) =>
    apiFetch<{ ok: boolean }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions/${encodeURIComponent(sessionId)}/prompt`,
      {
        method: "POST",
        body: JSON.stringify({ text }),
      },
    ),

  interruptSession: (serverId: string, sessionId: string) =>
    apiFetch<{ ok: boolean }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions/${encodeURIComponent(sessionId)}/interrupt`,
      { method: "POST" },
    ),

  setAgent: (serverId: string, sessionId: string, agent: string) =>
    apiFetch<{ ok: boolean }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions/${encodeURIComponent(sessionId)}/agent`,
      {
        method: "POST",
        body: JSON.stringify({ agent }),
      },
    ),

  setModel: (serverId: string, sessionId: string, model: OpenCodeModelRef) =>
    apiFetch<{ ok: boolean }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions/${encodeURIComponent(sessionId)}/model`,
      {
        method: "POST",
        body: JSON.stringify({ model }),
      },
    ),

  getDiff: (serverId: string, sessionId: string) =>
    apiFetch<{ data: unknown }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions/${encodeURIComponent(sessionId)}/diff`,
    ),

  replyPermission: (
    serverId: string,
    sessionId: string,
    requestId: string,
    decision: "once" | "always" | "reject",
  ) =>
    apiFetch<{ ok: boolean }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions/${encodeURIComponent(sessionId)}/permissions/${encodeURIComponent(requestId)}/reply`,
      {
        method: "POST",
        body: JSON.stringify({ decision }),
      },
    ),

  getSessionForms: (serverId: string, sessionId: string) =>
    apiFetch<{ data: OpenCodeFormRequest[] }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions/${encodeURIComponent(sessionId)}/forms`,
    ),

  replyForm: (
    serverId: string,
    sessionId: string,
    formId: string,
    answer: Record<string, string | number | boolean | string[]>,
  ) =>
    apiFetch<{ ok: boolean }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions/${encodeURIComponent(sessionId)}/forms/${encodeURIComponent(formId)}/reply`,
      {
        method: "POST",
        body: JSON.stringify({ answer }),
      },
    ),

  cancelForm: (
    serverId: string,
    sessionId: string,
    formId: string,
    message?: string,
  ) => {
    const qs = message ? `?${new URLSearchParams({ message }).toString()}` : "";
    return apiFetch<{ ok: boolean }>(
      `/api/v1/servers/${encodeURIComponent(serverId)}/sessions/${encodeURIComponent(sessionId)}/forms/${encodeURIComponent(formId)}${qs}`,
      { method: "DELETE" },
    );
  },
};
