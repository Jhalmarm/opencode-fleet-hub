import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  AuthPrincipal,
  OpenCodeSession,
  PublicUser,
  ServerAccessRule,
  UserRecord,
  UserRole,
} from "../shared/types.js";
import { DATA_DIR, type HubSecrets } from "./config.js";

const USERS_FILE = path.join(DATA_DIR, "users.json");

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateUserApiKey(): string {
  return `ocu_${crypto.randomBytes(24).toString("hex")}`;
}

export class UserStore {
  private users = new Map<string, UserRecord>();
  private readonly secrets: HubSecrets;

  constructor(secrets: HubSecrets) {
    this.secrets = secrets;
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(USERS_FILE)) {
      this.save();
      return;
    }
    try {
      const list = JSON.parse(fs.readFileSync(USERS_FILE, "utf8")) as UserRecord[];
      if (Array.isArray(list)) {
        for (const u of list) {
          this.users.set(u.id, u);
        }
      }
    } catch {
      // ignore corrupted file
    }
  }

  private save(): void {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    }
    fs.writeFileSync(
      USERS_FILE,
      JSON.stringify([...this.users.values()], null, 2),
      { mode: 0o600 },
    );
  }

  toPublic(u: UserRecord): PublicUser {
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      enabled: u.enabled,
      access: u.access,
      apiKeyPreview: u.apiKey ? `${u.apiKey.slice(0, 8)}…${u.apiKey.slice(-4)}` : undefined,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    };
  }

  listPublic(): PublicUser[] {
    return [...this.users.values()].map((u) => this.toPublic(u));
  }

  getById(id: string): UserRecord | undefined {
    return this.users.get(id);
  }

  createUser(input: {
    username: string;
    displayName?: string;
    password: string;
    role?: UserRole;
    enabled?: boolean;
    access?: ServerAccessRule[];
  }): { user: PublicUser; apiKey: string } {
    const username = input.username.trim().toLowerCase();
    if (!username || !/^[a-z0-9._-]{2,40}$/.test(username)) {
      throw new Error("username inválido (usa 2-40 caracteres: letras, números, . _ -)");
    }
    if (username === "admin") {
      throw new Error("El usuario 'admin' está reservado para el Super Usuario");
    }
    for (const existing of this.users.values()) {
      if (existing.username === username) {
        throw new Error(`El usuario '${username}' ya existe`);
      }
    }
    const trimmedPassword = (input.password || "").trim();
    if (!trimmedPassword || trimmedPassword.length < 4) {
      throw new Error("La contraseña debe tener al menos 4 caracteres");
    }

    const now = Date.now();
    const record: UserRecord = {
      id: `usr_${crypto.randomBytes(6).toString("hex")}`,
      username,
      displayName: input.displayName?.trim() || username,
      role: input.role === "admin" ? "admin" : "member",
      enabled: input.enabled ?? true,
      passwordHash: hashPassword(trimmedPassword),
      apiKey: generateUserApiKey(),
      access: normalizeAccessRules(input.access),
      createdAt: now,
      updatedAt: now,
    };

    this.users.set(record.id, record);
    this.save();
    return { user: this.toPublic(record), apiKey: record.apiKey };
  }

  updateUser(
    id: string,
    patch: {
      displayName?: string;
      password?: string;
      role?: UserRole;
      enabled?: boolean;
      access?: ServerAccessRule[];
      rotateApiKey?: boolean;
    },
  ): { user: PublicUser; apiKey?: string } {
    const existing = this.users.get(id);
    if (!existing) {
      throw new Error("Usuario no encontrado");
    }

    let rotatedKey: string | undefined;
    if (patch.displayName !== undefined) {
      existing.displayName = patch.displayName.trim() || existing.username;
    }
    if (patch.password && patch.password.trim()) {
      if (patch.password.trim().length < 4) {
        throw new Error("La contraseña debe tener al menos 4 caracteres");
      }
      existing.passwordHash = hashPassword(patch.password.trim());
    }
    if (patch.role === "admin" || patch.role === "member") {
      existing.role = patch.role;
    }
    if (patch.enabled !== undefined) {
      existing.enabled = Boolean(patch.enabled);
    }
    if (patch.access !== undefined) {
      existing.access = normalizeAccessRules(patch.access);
    }
    if (patch.rotateApiKey) {
      existing.apiKey = generateUserApiKey();
      rotatedKey = existing.apiKey;
    }

    existing.updatedAt = Date.now();
    this.users.set(existing.id, existing);
    this.save();
    return { user: this.toPublic(existing), apiKey: rotatedKey };
  }

  deleteUser(id: string): boolean {
    if (!this.users.has(id)) return false;
    this.users.delete(id);
    this.save();
    return true;
  }

  /** Sign a short-lived/30d session token for web login */
  issueSessionToken(principal: AuthPrincipal): string {
    const payload = Buffer.from(
      JSON.stringify({
        uid: principal.id,
        exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
      }),
    ).toString("base64url");
    const sig = crypto
      .createHmac("sha256", this.secrets.apiKey)
      .update(payload)
      .digest("base64url");
    return `ocs_${payload}.${sig}`;
  }

  private superAdminPrincipal(): AuthPrincipal {
    return {
      id: "super-admin",
      username: "admin",
      displayName: "Super Admin",
      role: "admin",
      access: [],
    };
  }

  private toPrincipal(u: UserRecord): AuthPrincipal {
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      access: u.access,
    };
  }

  /** Authenticate username + password, or personal/admin API key */
  login(usernameInput: string, passwordInput: string): { token: string; principal: AuthPrincipal } | null {
    const username = usernameInput.trim().toLowerCase();
    const password = passwordInput.trim();
    if (!password) return null;

    // 1. Personal user API Key login (works even if username field was left as "admin" or blank)
    if (password.startsWith("ocu_")) {
      for (const u of this.users.values()) {
        if (u.enabled && u.apiKey && timingSafeEqualStr(password, u.apiKey)) {
          const principal = this.toPrincipal(u);
          return { token: this.issueSessionToken(principal), principal };
        }
      }
    }

    // 2. Super admin login: HUB_API_KEY anywhere, or username empty/"admin" with HUB_PASSWORD
    if (timingSafeEqualStr(password, this.secrets.apiKey)) {
      const principal = this.superAdminPrincipal();
      return { token: this.issueSessionToken(principal), principal };
    }
    if (!username || username === "admin") {
      if (timingSafeEqualStr(password, this.secrets.hubPassword)) {
        const principal = this.superAdminPrincipal();
        return { token: this.issueSessionToken(principal), principal };
      }
      if (username === "admin") return null;
    }

    // 3. Named user password login (matches username or displayName)
    for (const u of this.users.values()) {
      if (!u.enabled) continue;
      const matchesUser =
        u.username === username || u.displayName.toLowerCase() === username;
      if (
        matchesUser &&
        (verifyPassword(password, u.passwordHash) ||
          verifyPassword(passwordInput, u.passwordHash))
      ) {
        const principal = this.toPrincipal(u);
        return { token: this.issueSessionToken(principal), principal };
      }
    }

    return null;
  }

  /** Resolve any Bearer token: HUB_PASSWORD, HUB_API_KEY, user apiKey (ocu_...), or session token (ocs_...) */
  resolveToken(token: string): AuthPrincipal | null {
    if (!token) return null;

    if (
      timingSafeEqualStr(token, this.secrets.hubPassword) ||
      timingSafeEqualStr(token, this.secrets.apiKey)
    ) {
      return this.superAdminPrincipal();
    }

    if (token.startsWith("ocs_")) {
      const raw = token.slice(4);
      const [payload, sig] = raw.split(".");
      if (!payload || !sig) return null;
      const expected = crypto
        .createHmac("sha256", this.secrets.apiKey)
        .update(payload)
        .digest("base64url");
      if (!timingSafeEqualStr(sig, expected)) return null;
      try {
        const decoded = JSON.parse(
          Buffer.from(payload, "base64url").toString("utf8"),
        ) as { uid: string; exp: number };
        if (decoded.exp < Date.now()) return null;
        if (decoded.uid === "super-admin") return this.superAdminPrincipal();
        const u = this.users.get(decoded.uid);
        if (!u || !u.enabled) return null;
        return this.toPrincipal(u);
      } catch {
        return null;
      }
    }

    if (token.startsWith("ocu_")) {
      for (const u of this.users.values()) {
        if (u.enabled && u.apiKey && timingSafeEqualStr(token, u.apiKey)) {
          return this.toPrincipal(u);
        }
      }
    }

    return null;
  }
}

function normalizeAccessRules(rules?: ServerAccessRule[]): ServerAccessRule[] {
  if (!Array.isArray(rules)) return [];
  return rules
    .filter((r) => r && typeof r.serverId === "string" && r.serverId.trim())
    .map((r) => ({
      serverId: r.serverId.trim(),
      allowedDirectories: Array.isArray(r.allowedDirectories)
        ? r.allowedDirectories.map((d) => d.trim()).filter(Boolean)
        : [],
      allowedSessionIds: Array.isArray(r.allowedSessionIds)
        ? r.allowedSessionIds.map((s) => s.trim()).filter(Boolean)
        : [],
      canSendPrompt: Boolean(r.canSendPrompt),
      canCreateSession: Boolean(r.canCreateSession),
      canApprovePermissions: Boolean(r.canApprovePermissions),
    }));
}

// --- RBAC Helper Functions ---

export function isAdmin(user: AuthPrincipal): boolean {
  return user.role === "admin";
}

export function getServerRule(
  user: AuthPrincipal,
  serverId: string,
): ServerAccessRule | null {
  if (isAdmin(user)) {
    return {
      serverId,
      allowedDirectories: [],
      allowedSessionIds: [],
      canSendPrompt: true,
      canCreateSession: true,
      canApprovePermissions: true,
    };
  }
  return user.access.find((r) => r.serverId === serverId) || null;
}

export function canAccessServer(user: AuthPrincipal, serverId: string): boolean {
  return getServerRule(user, serverId) !== null;
}

export function canAccessDirectory(
  user: AuthPrincipal,
  serverId: string,
  directory?: string,
): boolean {
  const rule = getServerRule(user, serverId);
  if (!rule) return false;
  if (!rule.allowedDirectories || rule.allowedDirectories.length === 0) {
    return true;
  }
  if (!directory) return false;
  const norm = directory.replace(/\/+$/, "");
  return rule.allowedDirectories.some((allowed) => {
    const a = allowed.replace(/\/+$/, "");
    return norm === a || norm.startsWith(`${a}/`);
  });
}

export function canAccessSession(
  user: AuthPrincipal,
  serverId: string,
  session: Pick<OpenCodeSession, "id" | "location">,
): boolean {
  const rule = getServerRule(user, serverId);
  if (!rule) return false;

  const hasDirFilter = Boolean(rule.allowedDirectories && rule.allowedDirectories.length > 0);
  const hasSessFilter = Boolean(rule.allowedSessionIds && rule.allowedSessionIds.length > 0);

  if (!hasDirFilter && !hasSessFilter) return true;

  // If explicit session IDs are listed, matching session ID grants access
  if (hasSessFilter && rule.allowedSessionIds!.includes(session.id)) {
    return true;
  }

  // If directory filter is set, check directory match (unless session filter is exclusive and directory filter is empty)
  if (hasDirFilter) {
    return canAccessDirectory(user, serverId, session.location?.directory);
  }

  return false;
}
