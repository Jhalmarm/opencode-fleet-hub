import { Loader2, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import type {
  OpenCodeAgent,
  OpenCodeProject,
  ServerRuntimeStatus,
} from "../../../shared/types";
import { api } from "../api";

interface Props {
  servers: ServerRuntimeStatus[];
  initialServerId?: string;
  onClose: () => void;
  onCreated: (serverId: string, sessionId: string) => void;
}

export function NewSessionModal({
  servers,
  initialServerId,
  onClose,
  onCreated,
}: Props) {
  const onlineServers = servers.filter((s) => s.online);
  const [serverId, setServerId] = useState(
    initialServerId || onlineServers[0]?.id || "",
  );
  const [projects, setProjects] = useState<OpenCodeProject[]>([]);
  const [agents, setAgents] = useState<OpenCodeAgent[]>([]);
  const [directory, setDirectory] = useState("");
  const [agent, setAgent] = useState("");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!serverId) return;
    let active = true;
    Promise.all([api.getProjects(serverId), api.getAgents(serverId)])
      .then(([p, a]) => {
        if (!active) return;
        const projs = p.data.filter((x) => x.canonical !== "/");
        setProjects(projs);
        if (projs[0] && !directory) setDirectory(projs[0].canonical);
        const primaryAgents = a.data.filter((x) => !x.hidden && x.mode !== "subagent");
        setAgents(primaryAgents);
        if (primaryAgents[0]) setAgent(primaryAgents[0].id);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [serverId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverId || !directory.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const sess = await api.createSession(serverId, {
        directory: directory.trim(),
        title: title.trim() || undefined,
        agent: agent || undefined,
        prompt: prompt.trim() || undefined,
      });
      onCreated(serverId, sess.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-zinc-900 border border-zinc-800 rounded-t-2xl sm:rounded-2xl p-5 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2 font-semibold text-zinc-100">
            <Plus className="w-4 h-4 text-emerald-400" />
            Nueva sesión OpenCode
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-sm">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Servidor</label>
            <select
              value={serverId}
              onChange={(e) => {
                setServerId(e.target.value);
                setDirectory("");
              }}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
            >
              {onlineServers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.info?.hostname || s.id})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              Carpeta / Proyecto en el servidor
            </label>
            <input
              list="hub-project-dirs"
              value={directory}
              onChange={(e) => setDirectory(e.target.value)}
              placeholder="/srv/my-project"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm font-mono"
              required
            />
            <datalist id="hub-project-dirs">
              {projects.map((p) => (
                <option key={p.id} value={p.canonical} />
              ))}
            </datalist>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Agente / Rol</label>
              <select
                value={agent}
                onChange={(e) => setAgent(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name || a.id}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Título (opcional)
              </label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej: Revisar logs nginx"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              Primer prompt (opcional)
            </label>
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe la tarea o verificación..."
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm resize-none"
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
              disabled={loading}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1.5"
            >
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Crear sesión
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
