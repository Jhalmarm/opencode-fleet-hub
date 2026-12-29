import { type ChildProcess, execFile, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { promisify } from "node:util";
import type { ServerConfig } from "../shared/types.js";
import { resolveHubSshKeyPath } from "./config.js";

const execFileAsync = promisify(execFile);

export interface SshProbeResult {
  hostname: string;
  remoteUrl: string;
  remotePort: number;
  password: string;
  version?: string;
}

interface ActiveTunnel {
  serverId: string;
  localPort: number;
  remotePort: number;
  password: string;
  process: ChildProcess | null;
  stopped: boolean;
  reconnectTimer?: NodeJS.Timeout;
  lastError?: string;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        reject(new Error("Failed to allocate local port"));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
  });
}

function waitForPortOpen(port: number, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.createConnection({ host: "127.0.0.1", port });
      sock.once("connect", () => {
        sock.destroy();
        resolve();
      });
      sock.once("error", () => {
        sock.destroy();
        if (Date.now() >= deadline) {
          reject(new Error(`SSH tunnel did not open local port ${port} in time`));
        } else {
          setTimeout(attempt, 200);
        }
      });
    };
    attempt();
  });
}

function buildSshBaseArgs(cfg: Pick<ServerConfig, "sshPort" | "sshKeyPath">): string[] {
  const args = [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=8",
    "-o",
    "StrictHostKeyChecking=accept-new",
  ];
  if (cfg.sshPort) {
    args.push("-p", String(cfg.sshPort));
  }
  const defaultKey = resolveHubSshKeyPath();
  const keyToUse = cfg.sshKeyPath || (fs.existsSync(defaultKey) ? defaultKey : undefined);
  if (keyToUse) {
    args.push("-i", keyToUse);
  }
  return args;
}

export async function probeSshOpenCode(
  cfg: Pick<ServerConfig, "sshTarget" | "sshPort" | "sshKeyPath" | "remoteServiceJsonPath" | "remoteUrl" | "password"> & {
    autoStart?: boolean;
  },
): Promise<SshProbeResult> {
  if (!cfg.sshTarget) {
    throw new Error("sshTarget is required");
  }
  const servicePath =
    cfg.remoteServiceJsonPath || "$HOME/.local/state/opencode/service.json";

  // Optionally ensure OpenCode V2 background service is running, then read hostname + service.json in one SSH round-trip
  const startSnippet = cfg.autoStart
    ? 'NVM_BIN=$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | tail -n1); ' +
      'export PATH="$HOME/.opencode/bin:${NVM_BIN:+$NVM_BIN:}$PATH"; ' +
      'for bin in "${NVM_BIN:+$NVM_BIN/opencode}" "$HOME/.opencode/bin/opencode" "$(command -v opencode 2>/dev/null)" /usr/bin/opencode /usr/local/bin/opencode; do ' +
      '[ -n "$bin" ] && [ -x "$bin" ] || continue; ' +
      'ver=$("$bin" --version 2>/dev/null || true); ' +
      'case "$ver" in *2.*) st=$("$bin" service status 2>/dev/null || true); case "$st" in http*) ;; *) "$bin" service start >/dev/null 2>&1 || true ;; esac; break ;; esac; ' +
      'done; '
    : "";
  const remoteCmd = `sh -lc '${startSnippet}printf "HOST=%s\\n" "$(hostname)"; if [ -f ${servicePath} ]; then cat ${servicePath}; else echo "{}"; fi'`;
  const args = [...buildSshBaseArgs(cfg), cfg.sshTarget, remoteCmd];

  const { stdout } = await execFileAsync("ssh", args, { timeout: 18000 });
  const lines = stdout.trim().split("\n");
  const hostLine = lines[0]?.startsWith("HOST=") ? lines.shift()!.slice(5).trim() : cfg.sshTarget;
  const jsonText = lines.join("\n").trim() || "{}";

  let parsed: { url?: string; password?: string; version?: string } = {};
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    parsed = {};
  }

  const remoteUrl = cfg.remoteUrl || parsed.url;
  const password = cfg.password || parsed.password;

  if (!remoteUrl) {
    throw new Error(
      `No se encontró service.json de OpenCode en ${cfg.sshTarget} (${servicePath}). Asegúrate de que 'opencode service status' esté corriendo.`,
    );
  }
  if (!password) {
    throw new Error(
      `No se encontró contraseña de OpenCode en ${cfg.sshTarget}. Especifica password manualmente o revisa service.json.`,
    );
  }

  const parsedUrl = new URL(remoteUrl);
  const remotePort = Number(parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80));

  return {
    hostname: hostLine,
    remoteUrl,
    remotePort,
    password,
    version: parsed.version,
  };
}

export class TunnelManager {
  private tunnels = new Map<string, ActiveTunnel>();

  async ensureTunnel(
    cfg: ServerConfig,
  ): Promise<{ localUrl: string; password: string }> {
    const existing = this.tunnels.get(cfg.id);
    if (existing && !existing.stopped && existing.process && !existing.process.killed) {
      return {
        localUrl: `http://127.0.0.1:${existing.localPort}`,
        password: existing.password,
      };
    }

    const probe = await probeSshOpenCode({ ...cfg, autoStart: true });
    const localPort = existing?.localPort || (await getFreePort());

    const tunnel: ActiveTunnel = {
      serverId: cfg.id,
      localPort,
      remotePort: probe.remotePort,
      password: probe.password,
      process: null,
      stopped: false,
    };
    this.tunnels.set(cfg.id, tunnel);
    this.spawnTunnelProcess(cfg, tunnel);

    await waitForPortOpen(localPort, 8000);
    return {
      localUrl: `http://127.0.0.1:${localPort}`,
      password: tunnel.password,
    };
  }

  private spawnTunnelProcess(cfg: ServerConfig, tunnel: ActiveTunnel): void {
    if (tunnel.stopped || !cfg.sshTarget) return;

    const args = [
      ...buildSshBaseArgs(cfg),
      "-N",
      "-o",
      "ServerAliveInterval=15",
      "-o",
      "ServerAliveCountMax=3",
      "-o",
      "ExitOnForwardFailure=yes",
      "-L",
      `127.0.0.1:${tunnel.localPort}:127.0.0.1:${tunnel.remotePort}`,
      cfg.sshTarget,
    ];

    const child = spawn("ssh", args, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    tunnel.process = child;

    let stderrBuf = "";
    child.stderr?.on("data", (chunk) => {
      stderrBuf += chunk.toString();
      if (stderrBuf.length > 500) stderrBuf = stderrBuf.slice(-500);
    });

    child.on("exit", (code) => {
      tunnel.process = null;
      if (tunnel.stopped) return;
      tunnel.lastError = stderrBuf.trim() || `SSH exited with code ${code}`;
      tunnel.reconnectTimer = setTimeout(() => {
        if (!tunnel.stopped) {
          this.spawnTunnelProcess(cfg, tunnel);
        }
      }, 5000);
    });
  }

  closeTunnel(serverId: string): void {
    const tunnel = this.tunnels.get(serverId);
    if (!tunnel) return;
    tunnel.stopped = true;
    if (tunnel.reconnectTimer) {
      clearTimeout(tunnel.reconnectTimer);
    }
    if (tunnel.process && !tunnel.process.killed) {
      tunnel.process.kill("SIGTERM");
    }
    this.tunnels.delete(serverId);
  }

  closeAll(): void {
    for (const id of [...this.tunnels.keys()]) {
      this.closeTunnel(id);
    }
  }
}
