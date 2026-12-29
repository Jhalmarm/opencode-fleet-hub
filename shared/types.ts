export type ServerMode = "local" | "ssh" | "http";

export interface ServerConfig {
  id: string;
  name: string;
  mode: ServerMode;
  enabled: boolean;
  tags?: string[];
  // For mode === "local"
  serviceJsonPath?: string;
  // For mode === "ssh"
  sshTarget?: string; // e.g. "ubuntu@10.0.0.10"
  sshPort?: number;
  sshKeyPath?: string;
  remoteServiceJsonPath?: string; // default "~/.local/state/opencode/service.json"
  remoteUrl?: string; // optional override e.g. "http://127.0.0.1:49374"
  // For mode === "http" or manual override
  url?: string;
  password?: string;
}

export interface ServerPublicConfig extends Omit<ServerConfig, "password"> {
  hasPassword: boolean;
}

export interface OpenCodeInfo {
  hostname?: string;
  version?: string;
  pid?: number;
  urls?: string[];
}

export interface OpenCodeProject {
  id: string;
  canonical: string;
  sandboxes?: string[];
  time?: {
    active?: number;
    created?: number;
    updated?: number;
  };
}

export interface OpenCodeAgent {
  id: string;
  name: string;
  description?: string;
  mode?: string;
  hidden?: boolean;
}

export interface OpenCodeModelRef {
  id: string;
  providerID: string;
  variant?: string;
}

export interface OpenCodeModel {
  id: string;
  modelID?: string;
  providerID: string;
  name?: string;
  type?: string;
  enabled?: boolean;
  variants?: Array<{ id: string } | string>;
  limit?: {
    context?: number;
    output?: number;
  };
}

export interface OpenCodeSession {
  id: string;
  title?: string;
  agent?: string;
  projectID?: string;
  parentID?: string | null;
  outcome?: string;
  cost?: number;
  location?: {
    directory?: string;
  };
  model?: {
    id: string;
    providerID: string;
    variant?: string;
  };
  time?: {
    created?: number;
    updated?: number;
    busy?: number;
    idle?: number;
    viewed?: number;
  };
  tokens?: {
    input?: number;
    output?: number;
    reasoning?: number;
    cache?: { read?: number; write?: number };
  };
}

export interface OpenCodePermissionRequest {
  id: string;
  sessionID: string;
  permission?: string;
  action?: string;
  resource?: string;
  patterns?: string[];
  metadata?: Record<string, unknown>;
  description?: string;
  title?: string;
  [key: string]: unknown;
}

export interface FormOption {
  value: string;
  label: string;
  description?: string;
}

export interface FormWhen {
  key: string;
  op: "eq" | "neq";
  value: string | number | boolean;
}

export interface FormField {
  key: string;
  type: "string" | "number" | "integer" | "boolean" | "multiselect" | "external";
  title?: string;
  description?: string;
  required?: boolean;
  hidden?: boolean;
  when?: FormWhen[];
  options?: FormOption[];
  custom?: boolean;
  placeholder?: string;
  default?: string | number | boolean | string[];
  format?: "email" | "uri" | "date" | "date-time";
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  url?: string;
}

export interface OpenCodeFormRequest {
  id: string;
  sessionID: string;
  title?: string;
  fields?: FormField[];
  metadata?: Record<string, unknown>;
  questions?: Array<{
    id?: string;
    header?: string;
    question: string;
    multiple?: boolean;
    options?: Array<{ label: string; description?: string }>;
  }>;
  [key: string]: unknown;
}

export interface OpenCodeMessagePart {
  type: string;
  text?: string;
  tool?: string;
  name?: string;
  callID?: string;
  id?: string;
  state?: {
    status?: string;
    input?: unknown;
    output?: unknown;
    error?: unknown;
    title?: string;
  };
  input?: unknown;
  output?: unknown;
  error?: unknown;
  [key: string]: unknown;
}

export interface OpenCodeMessage {
  id: string;
  type: string; // "user" | "assistant" | "idle" | "shell" | "compaction" | "agent-switched" | ...
  time?: {
    created?: number;
    streamed?: number;
    completed?: number;
  };
  agent?: string;
  model?: {
    id: string;
    providerID: string;
    variant?: string;
  };
  text?: string;
  content?: OpenCodeMessagePart[] | string;
  outcome?: string;
  cost?: number;
  tokens?: {
    input?: number;
    output?: number;
    reasoning?: number;
    cache?: { read?: number; write?: number };
  };
  [key: string]: unknown;
}

export interface ServerRuntimeStatus {
  id: string;
  name: string;
  mode: ServerMode;
  enabled: boolean;
  tags: string[];
  sshTarget?: string;
  online: boolean;
  error?: string;
  latencyMs?: number;
  lastCheckedAt: number;
  info?: OpenCodeInfo;
  activeSessionIds: string[];
  pendingPermissions: Array<OpenCodePermissionRequest & { serverId: string; serverName: string }>;
  pendingForms: Array<OpenCodeFormRequest & { serverId: string; serverName: string }>;
  sessionCount: number;
  projectCount: number;
}

export interface HubInboxResponse {
  servers: ServerRuntimeStatus[];
  permissions: Array<OpenCodePermissionRequest & { serverId: string; serverName: string }>;
  forms: Array<OpenCodeFormRequest & { serverId: string; serverName: string }>;
  activeSessions: Array<OpenCodeSession & { serverId: string; serverName: string }>;
}

export interface HubEvent {
  type: string;
  serverId?: string;
  serverName?: string;
  timestamp: number;
  payload: unknown;
}

export type UserRole = "admin" | "member";

export interface ServerAccessRule {
  serverId: string;
  /** Empty or undefined = all directories on this server */
  allowedDirectories?: string[];
  /** Empty or undefined = all sessions in allowed directories */
  allowedSessionIds?: string[];
  canSendPrompt: boolean;
  canCreateSession: boolean;
  canApprovePermissions: boolean;
}

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  enabled: boolean;
  passwordHash: string;
  apiKey: string;
  access: ServerAccessRule[];
  createdAt: number;
  updatedAt: number;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  enabled: boolean;
  access: ServerAccessRule[];
  apiKeyPreview?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AuthPrincipal {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  access: ServerAccessRule[];
}
