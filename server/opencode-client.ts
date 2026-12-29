import type {
  OpenCodeAgent,
  OpenCodeFormRequest,
  OpenCodeInfo,
  OpenCodeMessage,
  OpenCodeModel,
  OpenCodePermissionRequest,
  OpenCodeProject,
  OpenCodeSession,
} from "../shared/types.js";

export class OpenCodeClient {
  private readonly baseUrl: string;
  private readonly authHeader: string;

  constructor(baseUrl: string, password: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    const encoded = Buffer.from(`opencode:${password}`).toString("base64");
    this.authHeader = `Basic ${encoded}`;
  }

  private async request<T>(
    path: string,
    init?: RequestInit & { timeoutMs?: number },
  ): Promise<T> {
    const controller = new AbortController();
    const timeoutMs = init?.timeoutMs ?? 15000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          Authorization: this.authHeader,
          Accept: "application/json",
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
          ...(init?.headers || {}),
        },
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`OpenCode API ${res.status} ${path}: ${text.slice(0, 300)}`);
      }

      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        return (await res.json()) as T;
      }
      return (await res.text()) as unknown as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async getInfo(): Promise<OpenCodeInfo> {
    return this.request<OpenCodeInfo>("/api/info", { timeoutMs: 5000 });
  }

  async getProjects(): Promise<OpenCodeProject[]> {
    const res = await this.request<OpenCodeProject[] | { data?: OpenCodeProject[] }>(
      "/api/project",
    );
    return Array.isArray(res) ? res : res.data || [];
  }

  async getAgents(): Promise<OpenCodeAgent[]> {
    const res = await this.request<OpenCodeAgent[] | { data?: OpenCodeAgent[] }>(
      "/api/agent",
    );
    return Array.isArray(res) ? res : res.data || [];
  }

  async getModels(): Promise<OpenCodeModel[]> {
    const res = await this.request<OpenCodeModel[] | { data?: OpenCodeModel[] }>(
      "/api/model",
    );
    const list = Array.isArray(res) ? res : res?.data || [];
    return list
      .filter((m) => m && m.id && m.providerID && m.enabled !== false && (!m.type || m.type === "chat"))
      .map((m) => ({
        id: m.id,
        modelID: m.modelID,
        providerID: m.providerID,
        name: m.name,
        type: m.type,
        enabled: m.enabled,
        limit: m.limit,
        variants: Array.isArray(m.variants)
          ? m.variants.map((v) => (typeof v === "string" ? v : v.id)).filter(Boolean)
          : [],
      }));
  }

  async getDefaultModel(): Promise<OpenCodeModel | null> {
    try {
      const res = await this.request<OpenCodeModel | { data?: OpenCodeModel }>(
        "/api/model/default",
      );
      const model =
        res && typeof res === "object" && "data" in res ? res.data : (res as OpenCodeModel);
      if (!model || !model.id || !model.providerID) return null;
      return {
        id: model.id,
        modelID: model.modelID,
        providerID: model.providerID,
        name: model.name,
        type: model.type,
        enabled: model.enabled,
        limit: model.limit,
        variants: Array.isArray(model.variants)
          ? model.variants.map((v) => (typeof v === "string" ? v : v.id)).filter(Boolean)
          : [],
      };
    } catch {
      return null;
    }
  }

  async getSessions(params?: {
    limit?: number;
    directory?: string;
    project?: string;
    search?: string;
    archived?: boolean;
    parentID?: string | "null";
  }): Promise<OpenCodeSession[]> {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.directory) qs.set("directory", params.directory);
    if (params?.project) qs.set("project", params.project);
    if (params?.search) qs.set("search", params.search);
    if (params?.archived !== undefined) qs.set("archived", String(params.archived));
    if (params?.parentID !== undefined) qs.set("parentID", String(params.parentID));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    const res = await this.request<{ data?: OpenCodeSession[] } | OpenCodeSession[]>(
      `/api/session${query}`,
    );
    return Array.isArray(res) ? res : res.data || [];
  }

  async getActiveSessionIds(): Promise<string[]> {
    const res = await this.request<
      { data?: Record<string, unknown> | OpenCodeSession[] } | Record<string, unknown> | OpenCodeSession[]
    >("/api/session/active");
    const payload =
      res && typeof res === "object" && "data" in res && res.data !== undefined
        ? res.data
        : res;
    if (Array.isArray(payload)) {
      return payload.map((s) => s.id).filter(Boolean);
    }
    if (payload && typeof payload === "object") {
      return Object.keys(payload);
    }
    return [];
  }

  async getSession(sessionID: string): Promise<OpenCodeSession> {
    const res = await this.request<{ data?: OpenCodeSession } | OpenCodeSession>(
      `/api/session/${encodeURIComponent(sessionID)}`,
    );
    return "data" in res && res.data ? res.data : (res as OpenCodeSession);
  }

  async createSession(body: {
    directory?: string;
    title?: string;
    agent?: string;
    model?: { id: string; providerID: string; variant?: string };
  }): Promise<OpenCodeSession> {
    const payload: Record<string, unknown> = {};
    if (body.directory) payload.location = { directory: body.directory };
    if (body.title) payload.title = body.title;
    if (body.agent) payload.agent = body.agent;
    if (body.model) payload.model = body.model;
    const res = await this.request<{ data?: OpenCodeSession } | OpenCodeSession>(
      "/api/session",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
    return "data" in res && res.data ? res.data : (res as OpenCodeSession);
  }

  async deleteSession(sessionID: string): Promise<unknown> {
    return this.request(`/api/session/${encodeURIComponent(sessionID)}`, {
      method: "DELETE",
    });
  }

  async getMessages(
    sessionID: string,
    limit = 60,
  ): Promise<{ data: OpenCodeMessage[]; cursor?: { next?: string; previous?: string } }> {
    const res = await this.request<
      { data?: OpenCodeMessage[]; cursor?: { next?: string; previous?: string } } | OpenCodeMessage[]
    >(`/api/session/${encodeURIComponent(sessionID)}/message?limit=${limit}&order=desc`);
    if (Array.isArray(res)) {
      return { data: res.reverse() };
    }
    return {
      data: [...(res.data || [])].reverse(),
      cursor: res.cursor,
    };
  }

  async sendPrompt(
    sessionID: string,
    text: string,
  ): Promise<unknown> {
    return this.request(`/api/session/${encodeURIComponent(sessionID)}/prompt`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
  }

  async interruptSession(sessionID: string): Promise<unknown> {
    return this.request(`/api/session/${encodeURIComponent(sessionID)}/interrupt`, {
      method: "POST",
    });
  }

  async setAgent(sessionID: string, agent: string): Promise<unknown> {
    return this.request(`/api/session/${encodeURIComponent(sessionID)}/agent`, {
      method: "POST",
      body: JSON.stringify({ agent }),
    });
  }

  async setModel(
    sessionID: string,
    model: { id: string; providerID: string; variant?: string },
  ): Promise<unknown> {
    return this.request(`/api/session/${encodeURIComponent(sessionID)}/model`, {
      method: "POST",
      body: JSON.stringify({ model }),
    });
  }

  async getDiff(sessionID: string): Promise<unknown> {
    return this.request(`/api/session/${encodeURIComponent(sessionID)}/diff`);
  }

  async getPermissions(directory?: string): Promise<OpenCodePermissionRequest[]> {
    const res = await this.request<
      { data?: OpenCodePermissionRequest[] } | OpenCodePermissionRequest[]
    >(`/api/permission/request${directory ? "?" + new URLSearchParams({ "location[directory]": directory }) : ""}`, { timeoutMs: 4000 });
    return Array.isArray(res) ? res : res.data || [];
  }

  async replyPermission(
    sessionID: string,
    requestID: string,
    decision: "once" | "always" | "reject",
    message?: string,
  ): Promise<unknown> {
    // Derive the workspace from OpenCode, never from the approval payload.
    const session = await this.getSession(sessionID);
    const directory = session.location?.directory;
    const qs = directory ? "?" + new URLSearchParams({ "location[directory]": directory }) : "";
    return this.request(
      `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(requestID)}/reply${qs}`,
      {
        method: "POST",
        body: JSON.stringify(message ? { decision, message } : { decision }),
      },
    );
  }

  async getForms(directory?: string): Promise<OpenCodeFormRequest[]> {
    const qs = directory
      ? `?${new URLSearchParams({ "location[directory]": directory }).toString()}`
      : "";
    const res = await this.request<
      { data?: OpenCodeFormRequest[] } | OpenCodeFormRequest[]
    >(`/api/form${qs}`);
    return Array.isArray(res) ? res : res.data || [];
  }

  async getSessionForms(sessionID: string): Promise<OpenCodeFormRequest[]> {
    const res = await this.request<
      { data?: OpenCodeFormRequest[] } | OpenCodeFormRequest[]
    >(`/api/session/${encodeURIComponent(sessionID)}/form`);
    return Array.isArray(res) ? res : res.data || [];
  }

  async replyForm(
    sessionID: string,
    formID: string,
    answer: Record<string, string | number | boolean | string[]>,
  ): Promise<unknown> {
    return this.request(
      `/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}/reply`,
      {
        method: "POST",
        body: JSON.stringify({ answer }),
      },
    );
  }

  async cancelForm(
    sessionID: string,
    formID: string,
    message?: string,
  ): Promise<unknown> {
    const qs = message ? `?${new URLSearchParams({ message }).toString()}` : "";
    return this.request(
      `/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}${qs}`,
      { method: "DELETE" },
    );
  }

  async streamEvents(
    onEvent: (event: { type?: string; data: unknown }) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/event`, {
      headers: {
        Authorization: this.authHeader,
        Accept: "text/event-stream",
      },
      signal,
    });
    if (!res.ok || !res.body) {
      throw new Error(`SSE failed with status ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() || "";

      for (const chunk of chunks) {
        let eventType: string | undefined;
        const dataLines: string[] = [];
        for (const line of chunk.split("\n")) {
          if (line.startsWith("event:")) {
            eventType = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trim());
          }
        }
        if (dataLines.length === 0) continue;
        const raw = dataLines.join("\n");
        try {
          const parsed = JSON.parse(raw);
          onEvent({
            type: eventType || parsed?.type,
            data: parsed,
          });
        } catch {
          onEvent({ type: eventType, data: raw });
        }
      }
    }
  }
}
