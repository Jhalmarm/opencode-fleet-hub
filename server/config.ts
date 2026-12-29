import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ServerConfig, ServerPublicConfig } from "../shared/types.js";

const execFileAsync = promisify(execFile);

const ROOT_DIR = process.cwd();
export const DATA_DIR = process.env.HUB_DATA_DIR
  ? path.resolve(process.env.HUB_DATA_DIR)
  : path.join(ROOT_DIR, "data");
const SERVERS_FILE = path.join(DATA_DIR, "servers.json");
const SECRETS_FILE = path.join(DATA_DIR, "hub-secrets.json");

export interface HubSecrets {
  hubPassword: string;
  apiKey: string;
}

export function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

export function resolveHubSshKeyPath(): string {
  if (process.env.HUB_SSH_KEY_PATH) {
    return path.resolve(process.env.HUB_SSH_KEY_PATH);
  }
  const legacyHomeKey = path.join(os.homedir(), ".ssh", "opencode_hub_ed25519");
  if (fs.existsSync(legacyHomeKey)) {
    return legacyHomeKey;
  }
  return path.join(DATA_DIR, "hub_ed25519");
}

export function ensureHubSshKeypair(): { keyPath: string; pubKey: string } {
  ensureDataDir();
  const keyPath = resolveHubSshKeyPath();
  const pubPath = `${keyPath}.pub`;

  if (!fs.existsSync(pubPath)) {
    const dir = path.dirname(keyPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    execFileSync("ssh-keygen", [
      "-t",
      "ed25519",
      "-N",
      "",
      "-C",
      `opencode-hub@${os.hostname()}`,
      "-f",
      keyPath,
    ]);
  }

  const pubKey = fs.readFileSync(pubPath, "utf8").trim();
  return { keyPath, pubKey };
}

export function loadOrCreateSecrets(): HubSecrets {
  ensureDataDir();
  let fileSecrets: Partial<HubSecrets> = {};
  if (fs.existsSync(SECRETS_FILE)) {
    try {
      fileSecrets = JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8"));
    } catch {
      fileSecrets = {};
    }
  }

  const hubPassword =
    process.env.HUB_PASSWORD ||
    fileSecrets.hubPassword ||
    crypto.randomBytes(16).toString("hex");
  const apiKey =
    process.env.HUB_API_KEY ||
    fileSecrets.apiKey ||
    `och_${crypto.randomBytes(24).toString("hex")}`;

  if (!fileSecrets.hubPassword || !fileSecrets.apiKey) {
    fs.writeFileSync(
      SECRETS_FILE,
      JSON.stringify({ hubPassword, apiKey }, null, 2),
      { mode: 0o600 },
    );
  }

  return { hubPassword, apiKey };
}

function defaultServers(): ServerConfig[] {
  const candidates: ServerConfig[] = [];
  const seenPaths = new Set<string>();

  const addCandidate = (id: string, label: string, svcPath: string, tags: string[]) => {
    const resolved = path.resolve(svcPath);
    if (seenPaths.has(resolved) || !fs.existsSync(resolved)) return;
    seenPaths.add(resolved);
    candidates.push({
      id,
      name: label,
      mode: "local",
      enabled: true,
      tags,
      serviceJsonPath: resolved,
    });
  };

  if (process.env.OPENCODE_SERVICE_JSON) {
    addCandidate(
      "local-env",
      `${os.hostname()} (local)`,
      process.env.OPENCODE_SERVICE_JSON,
      ["hub", "local"],
    );
  }

  const homeServiceJson = path.join(
    os.homedir(),
    ".local/state/opencode/service.json",
  );
  addCandidate(
    "local-default",
    `${os.hostname()} (${os.userInfo().username})`,
    homeServiceJson,
    ["hub", "local"],
  );

  // Auto-discover user-level OpenCode background services on multi-user Linux hosts
  if (fs.existsSync("/home")) {
    try {
      for (const entry of fs.readdirSync("/home", { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const userSvc = path.join(
          "/home",
          entry.name,
          ".local/state/opencode/service.json",
        );
        addCandidate(
          `local-${entry.name.toLowerCase().replace(/[^a-z0-9_-]/g, "")}`,
          `${os.hostname()} (${entry.name})`,
          userSvc,
          ["hub", "local"],
        );
      }
    } catch {
      // ignore permission errors when non-root
    }
  }

  return candidates;
}

export function loadServers(): ServerConfig[] {
  ensureDataDir();
  if (!fs.existsSync(SERVERS_FILE)) {
    const initial = defaultServers();
    saveServers(initial);
    return initial;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(SERVERS_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveServers(servers: ServerConfig[]): void {
  ensureDataDir();
  fs.writeFileSync(SERVERS_FILE, JSON.stringify(servers, null, 2), {
    mode: 0o600,
  });
}

export function toPublicServer(s: ServerConfig): ServerPublicConfig {
  const { password, ...rest } = s;
  return {
    ...rest,
    hasPassword: Boolean(password),
  };
}

export function readLocalServiceJson(serviceJsonPath?: string): {
  url: string;
  password: string;
} | null {
  const target =
    serviceJsonPath ||
    path.join(os.homedir(), ".local/state/opencode/service.json");
  if (!fs.existsSync(target)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(target, "utf8"));
    if (typeof raw?.url === "string" && typeof raw?.password === "string") {
      return { url: raw.url, password: raw.password };
    }
    return null;
  } catch {
    return null;
  }
}

const START_V2_SNIPPET =
  'NVM_BIN=$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | tail -n1); ' +
  'export PATH="$HOME/.opencode/bin:${NVM_BIN:+$NVM_BIN:}$PATH"; ' +
  'for bin in "${NVM_BIN:+$NVM_BIN/opencode}" "$HOME/.opencode/bin/opencode" "$(command -v opencode 2>/dev/null)" /usr/bin/opencode /usr/local/bin/opencode; do ' +
  '[ -n "$bin" ] && [ -x "$bin" ] || continue; ' +
  'ver=$("$bin" --version 2>/dev/null || true); ' +
  'case "$ver" in *2.*) st=$("$bin" service status 2>/dev/null || true); case "$st" in http*) ;; *) "$bin" service start >/dev/null 2>&1 || true ;; esac; break ;; esac; ' +
  "done";

export async function ensureLocalOpenCodeRunning(serviceJsonPath?: string): Promise<void> {
  const target =
    serviceJsonPath ||
    path.join(os.homedir(), ".local/state/opencode/service.json");
  const resolved = path.resolve(target);

  try {
    // If running as root on Linux and serviceJson belongs to /home/<user>/..., start as that user
    const homeMatch = resolved.match(/^\/home\/([a-zA-Z0-9._-]+)\//);
    if (
      typeof process.getuid === "function" &&
      process.getuid() === 0 &&
      homeMatch &&
      homeMatch[1] !== os.userInfo().username
    ) {
      await execFileAsync("su", ["-", homeMatch[1], "-c", START_V2_SNIPPET], {
        timeout: 12000,
      });
      return;
    }

    await execFileAsync("sh", ["-lc", START_V2_SNIPPET], { timeout: 12000 });
  } catch {
    // best-effort auto-start
  }
}
