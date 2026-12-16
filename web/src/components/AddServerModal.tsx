import { Check, CheckCircle2, Copy, Loader2, Server, Terminal, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ServerMode } from "../../../shared/types";
import { api } from "../api";

interface Props {
  onClose: () => void;
  onSaved: (serverId?: string) => void;
}

export function AddServerModal({ onClose, onSaved }: Props) {
  const [mode, setMode] = useState<ServerMode>("ssh");
  const [name, setName] = useState("");
  const [sshTarget, setSshTarget] = useState("");
  const [sshPort, setSshPort] = useState("22");
  const [remoteServiceJsonPath, setRemoteServiceJsonPath] = useState("");
  const [url, setUrl] = useState("");
  const [password, setPassword] = useState("");
  const [tags, setTags] = useState("ssh");

  const [sshCommand, setSshCommand] = useState<string>("");
  const [copiedCmd, setCopiedCmd] = useState(false);

  const [probing, setProbing] = useState(false);
  const [probeInfo, setProbeInfo] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getHubSshPubkey()
      .then((res) => setSshCommand(res.command))
      .catch(() => {});
  }, []);

  const handleCopyCommand = () => {
    if (!sshCommand) return;
    void navigator.clipboard.writeText(sshCommand);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 2000);
  };

  const handleProbe = async () => {
    setError(null);
    setProbeInfo(null);
    setProbing(true);
    try {
      const res = await api.probeSsh({
        sshTarget: sshTarget.trim(),
        sshPort: Number(sshPort) || 22,
        remoteServiceJsonPath: remoteServiceJsonPath.trim() || undefined,
      });
      if (!name.trim()) {
        setName(res.hostname);
      }
      setProbeInfo(
        `Detectado: ${res.hostname} · OpenCode v${res.version || "2"} en ${res.remoteUrl}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const saved = await api.saveServer({
        name: name.trim() || sshTarget.trim(),
        mode,
        enabled: true,
        tags: tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        ...(mode === "ssh"
          ? {
              sshTarget: sshTarget.trim(),
              sshPort: Number(sshPort) || 22,
              remoteServiceJsonPath: remoteServiceJsonPath.trim() || undefined,
            }
          : {}),
        ...(mode === "http" ? { url: url.trim(), password: password.trim() } : {}),
        ...(mode === "local" && remoteServiceJsonPath.trim()
          ? { serviceJsonPath: remoteServiceJsonPath.trim() }
          : {}),
      });
      // Immediately rescan to hydrate projects & sessions
      if (saved.status?.id) {
        await api.rescanServer(saved.status.id).catch(() => {});
      }
      onSaved(saved.status?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-xl bg-zinc-900 border border-zinc-800 rounded-t-2xl sm:rounded-2xl p-5 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2 font-semibold text-zinc-100">
            <Server className="w-4 h-4 text-emerald-400" />
            Agregar servidor OpenCode
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-sm">
          <div className="grid grid-cols-3 gap-2">
            {(["ssh", "local", "http"] as ServerMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`py-2 rounded-lg border text-xs font-medium uppercase tracking-wide ${
                  mode === m
                    ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                    : "bg-zinc-950 border-zinc-800 text-zinc-400"
                }`}
              >
                {m === "ssh" ? "SSH Túnel" : m === "local" ? "Local" : "HTTP Directo"}
              </button>
            ))}
          </div>

          {mode === "ssh" && (
            <>
              {/* Step 1: Copy SSH command */}
              {sshCommand && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5" />
                      Paso 1: Pega esto en el servidor remoto
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyCommand}
                      className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-100 flex items-center gap-1 shrink-0"
                    >
                      {copiedCmd ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedCmd ? "Copiado" : "Copiar comando"}
                    </button>
                  </div>
                  <pre className="text-[11px] font-mono text-zinc-300 bg-zinc-900/90 p-2.5 rounded-lg overflow-x-auto whitespace-pre-wrap break-all select-all">
                    {sshCommand}
                  </pre>
                </div>
              )}

              {/* Step 2: Target + Probe */}
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Paso 2: Destino SSH (usuario@IP)
                </label>
                <div className="flex gap-2">
                  <input
                    value={sshTarget}
                    onChange={(e) => setSshTarget(e.target.value)}
                    placeholder="ubuntu@10.0.0.20"
                    className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
                    required
                  />
                  <button
                    type="button"
                    onClick={handleProbe}
                    disabled={probing}
                    className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-100 shrink-0 flex items-center gap-1.5"
                  >
                    {probing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Probar SSH
                  </button>
                </div>
                <p className="text-[11px] text-zinc-500 mt-1">
                  Si OpenCode estaba detenido en el servidor remoto, el Hub intenta levantarlo automáticamente.
                </p>
              </div>

              {probeInfo && (
                <div className="flex items-center gap-2 text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-800/60 rounded-lg px-3 py-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{probeInfo}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Puerto SSH</label>
                  <input
                    value={sshPort}
                    onChange={(e) => setSshPort(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">
                    service.json remoto (opcional)
                  </label>
                  <input
                    value={remoteServiceJsonPath}
                    onChange={(e) => setRemoteServiceJsonPath(e.target.value)}
                    placeholder="~/.local/state/opencode/service.json"
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </>
          )}

          {mode === "http" && (
            <>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">URL OpenCode</label>
                <input
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="http://10.0.0.20:49374"
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
                  required
                />
              </div>
            </>
          )}

          {mode === "local" && (
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Ruta a service.json local
              </label>
              <input
                value={remoteServiceJsonPath}
                onChange={(e) => setRemoteServiceJsonPath(e.target.value)}
                placeholder="~/.local/state/opencode/service.json"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
              />
            </div>
          )}

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              Paso 3: Nombre / Alias en el Hub
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej: srv-prod-01"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
              required
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              Etiquetas (separadas por coma)
            </label>
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          {error && (
            <div className="text-xs text-red-300 bg-red-950/40 border border-red-800/60 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-zinc-400 hover:bg-zinc-800 text-xs font-medium"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Guardar y escanear sesiones
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
