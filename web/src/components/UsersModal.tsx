import {
  Check,
  Copy,
  Folder,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Shield,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import type {
  OpenCodeProject,
  OpenCodeSession,
  PublicUser,
  ServerAccessRule,
  ServerRuntimeStatus,
  UserRole,
} from "../../../shared/types";
import { api } from "../api";

interface Props {
  servers: ServerRuntimeStatus[];
  onClose: () => void;
}

export function UsersModal({ servers, onClose }: Props) {
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);

  // Form state
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("member");
  const [enabled, setEnabled] = useState(true);
  const [access, setAccess] = useState<ServerAccessRule[]>([]);

  // Loaded directories & sessions per server for picker
  const [serverProjects, setServerProjects] = useState<Record<string, OpenCodeProject[]>>({});
  const [serverSessions, setServerSessions] = useState<Record<string, OpenCodeSession[]>>({});
  const [loadingServerId, setLoadingServerId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const res = await api.listUsers();
      setUsers(res.users);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchUsers();
  }, []);

  const startNew = () => {
    setEditingId("new");
    setUsername("");
    setDisplayName("");
    setPassword("");
    setRole("member");
    setEnabled(true);
    setAccess([]);
    setError(null);
    setRevealedKey(null);
  };

  const startEdit = (u: PublicUser) => {
    setEditingId(u.id);
    setUsername(u.username);
    setDisplayName(u.displayName);
    setPassword("");
    setRole(u.role);
    setEnabled(u.enabled);
    setAccess(u.access.map((r) => ({ ...r })));
    setError(null);
    setRevealedKey(null);
  };

  const loadServerCatalog = async (serverId: string) => {
    setLoadingServerId(serverId);
    try {
      const [p, s] = await Promise.all([
        api.getProjects(serverId).catch(() => ({ data: [] })),
        api.getSessions(serverId).catch(() => ({ data: [] })),
      ]);
      setServerProjects((prev) => ({
        ...prev,
        [serverId]: p.data.filter((x) => x.canonical !== "/"),
      }));
      setServerSessions((prev) => ({ ...prev, [serverId]: s.data }));
    } finally {
      setLoadingServerId(null);
    }
  };

  const toggleServer = (serverId: string) => {
    const exists = access.find((r) => r.serverId === serverId);
    if (exists) {
      setAccess((prev) => prev.filter((r) => r.serverId !== serverId));
    } else {
      setAccess((prev) => [
        ...prev,
        {
          serverId,
          allowedDirectories: [],
          allowedSessionIds: [],
          canSendPrompt: true,
          canCreateSession: false,
          canApprovePermissions: false,
        },
      ]);
      if (!serverProjects[serverId]) {
        void loadServerCatalog(serverId);
      }
    }
  };

  const updateRule = (serverId: string, patch: Partial<ServerAccessRule>) => {
    setAccess((prev) =>
      prev.map((r) => (r.serverId === serverId ? { ...r, ...patch } : r)),
    );
  };

  const toggleDirectory = (serverId: string, dir: string) => {
    const rule = access.find((r) => r.serverId === serverId);
    if (!rule) return;
    const current = rule.allowedDirectories || [];
    const next = current.includes(dir)
      ? current.filter((d) => d !== dir)
      : [...current, dir];
    updateRule(serverId, { allowedDirectories: next });
  };

  const toggleSessionId = (serverId: string, sid: string) => {
    const rule = access.find((r) => r.serverId === serverId);
    if (!rule) return;
    const current = rule.allowedSessionIds || [];
    const next = current.includes(sid)
      ? current.filter((x) => x !== sid)
      : [...current, sid];
    updateRule(serverId, { allowedSessionIds: next });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (editingId === "new") {
        const res = await api.createUser({
          username: username.trim(),
          displayName: displayName.trim() || username.trim(),
          password,
          role,
          enabled,
          access: role === "admin" ? [] : access,
        });
        setRevealedKey(res.apiKey);
        await fetchUsers();
        setEditingId(res.user.id);
      } else if (editingId) {
        const res = await api.updateUser(editingId, {
          displayName: displayName.trim(),
          password: password.trim() || undefined,
          role,
          enabled,
          access: role === "admin" ? [] : access,
        });
        if (res.apiKey) setRevealedKey(res.apiKey);
        await fetchUsers();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRotateKey = async () => {
    if (!editingId || editingId === "new") return;
    if (!confirm("¿Regenerar la API Key de este usuario? La anterior dejará de funcionar.")) return;
    const res = await api.updateUser(editingId, { rotateApiKey: true });
    if (res.apiKey) setRevealedKey(res.apiKey);
    await fetchUsers();
  };

  const handleDelete = async (id: string) => {
    if (!confirm("¿Eliminar este perfil de usuario?")) return;
    await api.deleteUser(id);
    if (editingId === id) setEditingId(null);
    await fetchUsers();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-3xl bg-zinc-900 border border-zinc-800 rounded-t-2xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 font-semibold text-zinc-100">
            <Users className="w-4 h-4 text-emerald-400" />
            Perfiles de Usuario y Permisos
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Users list */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs uppercase tracking-wider text-zinc-400">
                Usuarios registrados ({users.length})
              </span>
              <button
                type="button"
                onClick={startNew}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Nuevo perfil
              </button>
            </div>

            {loading ? (
              <div className="text-xs text-zinc-500 py-4 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Cargando usuarios...
              </div>
            ) : users.length === 0 ? (
              <div className="text-xs text-zinc-500 bg-zinc-950/60 border border-zinc-800 rounded-xl p-4">
                Solo existe el Super Admin integrado. Crea un perfil (por ejemplo, para tu asistente) y selecciona exactamente qué servidores, carpetas o sesiones puede ver y operar.
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-2">
                {users.map((u) => (
                  <div
                    key={u.id}
                    className={`rounded-xl border p-3 flex items-center justify-between gap-2 ${
                      editingId === u.id
                        ? "bg-emerald-950/20 border-emerald-500/50"
                        : "bg-zinc-950/60 border-zinc-800"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => startEdit(u)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-medium text-zinc-100 truncate">
                          {u.displayName}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 uppercase">
                          {u.role}
                        </span>
                        {!u.enabled && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-950 text-red-300">
                            desactivado
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-zinc-500 truncate">
                        @{u.username} ·{" "}
                        {u.role === "admin"
                          ? "Acceso total"
                          : `${u.access.length} servidor(es)`}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(u.id)}
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-zinc-800"
                      title="Eliminar usuario"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Editor form */}
          {editingId && (
            <form
              onSubmit={handleSave}
              className="border-t border-zinc-800 pt-4 space-y-4 text-sm"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-zinc-100 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-400" />
                  {editingId === "new" ? "Crear nuevo perfil" : `Editando @${username}`}
                </h3>
                {editingId !== "new" && (
                  <button
                    type="button"
                    onClick={handleRotateKey}
                    className="text-xs text-zinc-400 hover:text-emerald-400 flex items-center gap-1"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> Regenerar API Key
                  </button>
                )}
              </div>

              {revealedKey && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3 space-y-1.5">
                  <div className="text-xs font-medium text-emerald-300">
                    API Key personal (guárdala ahora, no se volverá a mostrar completa):
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-xs bg-zinc-950 px-2.5 py-1.5 rounded font-mono text-zinc-100 break-all">
                      {revealedKey}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(revealedKey);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                      className="px-2.5 py-1.5 rounded bg-zinc-800 text-xs text-zinc-100 flex items-center gap-1 shrink-0"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? "Copiada" : "Copiar"}
                    </button>
                  </div>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Usuario (login)</label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    disabled={editingId !== "new"}
                    placeholder="asistente"
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm disabled:opacity-50"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Nombre visible</label>
                  <input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Asistente Operaciones"
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">
                    {editingId === "new" ? "Contraseña" : "Nueva contraseña (dejar vacío para mantener)"}
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required={editingId === "new"}
                    placeholder="••••••••"
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Rol</label>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value as UserRole)}
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
                    >
                      <option value="member">Restringido</option>
                      <option value="admin">Super Admin</option>
                    </select>
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => setEnabled(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      Activo
                    </label>
                  </div>
                </div>
              </div>

              {/* Granular access per server */}
              {role === "member" && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Accesos permitidos por servidor, carpeta y sesión
                  </div>

                  {servers.map((srv) => {
                    const rule = access.find((r) => r.serverId === srv.id);
                    const projects = serverProjects[srv.id] || [];
                    const sessions = serverSessions[srv.id] || [];

                    return (
                      <div
                        key={srv.id}
                        className={`rounded-xl border p-3 space-y-2.5 ${
                          rule
                            ? "border-emerald-500/40 bg-zinc-950/80"
                            : "border-zinc-800 bg-zinc-950/30"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(rule)}
                              onChange={() => toggleServer(srv.id)}
                              className="accent-emerald-500"
                            />
                            <Server className="w-3.5 h-3.5 text-emerald-400" />
                            <span className="font-medium text-xs text-zinc-100">
                              {srv.name}
                            </span>
                            <span className="text-[10px] text-zinc-500">
                              ({srv.online ? `${srv.projectCount} proy / ${srv.sessionCount} ses` : "offline"})
                            </span>
                          </label>

                          {rule && (
                            <button
                              type="button"
                              onClick={() => loadServerCatalog(srv.id)}
                              className="text-[11px] text-emerald-400 hover:underline flex items-center gap-1"
                            >
                              <RefreshCw
                                className={`w-3 h-3 ${loadingServerId === srv.id ? "animate-spin" : ""}`}
                              />
                              Cargar carpetas/sesiones
                            </button>
                          )}
                        </div>

                        {rule && (
                          <div className="pl-5 space-y-2.5 border-l border-zinc-800">
                            {/* Capabilities */}
                            <div className="flex flex-wrap gap-3 text-xs text-zinc-300">
                              <label className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={rule.canSendPrompt}
                                  onChange={(e) =>
                                    updateRule(srv.id, { canSendPrompt: e.target.checked })
                                  }
                                  className="accent-emerald-500"
                                />
                                Enviar mensajes
                              </label>
                              <label className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={rule.canCreateSession}
                                  onChange={(e) =>
                                    updateRule(srv.id, { canCreateSession: e.target.checked })
                                  }
                                  className="accent-emerald-500"
                                />
                                Crear sesiones
                              </label>
                              <label className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={rule.canApprovePermissions}
                                  onChange={(e) =>
                                    updateRule(srv.id, {
                                      canApprovePermissions: e.target.checked,
                                    })
                                  }
                                  className="accent-emerald-500"
                                />
                                Aprobar permisos
                              </label>
                            </div>

                            {/* Directories */}
                            <div className="space-y-1">
                              <div className="text-[11px] text-zinc-400">
                                Carpetas permitidas{" "}
                                <span className="text-zinc-500">
                                  (si no marcas ninguna ni sesiones específicas = todas)
                                </span>
                              </div>
                              {projects.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {projects.map((p) => {
                                    const active = (rule.allowedDirectories || []).includes(
                                      p.canonical,
                                    );
                                    return (
                                      <button
                                        key={p.id}
                                        type="button"
                                        onClick={() => toggleDirectory(srv.id, p.canonical)}
                                        className={`px-2 py-1 rounded-md text-[11px] font-mono border flex items-center gap-1 ${
                                          active
                                            ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                                            : "bg-zinc-900 border-zinc-800 text-zinc-400"
                                        }`}
                                      >
                                        <Folder className="w-3 h-3" />
                                        {p.canonical}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            {/* Specific sessions */}
                            {sessions.length > 0 && (
                              <div className="space-y-1">
                                <div className="text-[11px] text-zinc-400">
                                  O elegir sesiones puntuales ({(rule.allowedSessionIds || []).length} seleccionadas):
                                </div>
                                <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                                  {sessions.slice(0, 30).map((s) => {
                                    const active = (rule.allowedSessionIds || []).includes(s.id);
                                    return (
                                      <label
                                        key={s.id}
                                        className="flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer hover:bg-zinc-900/70 px-1.5 py-1 rounded"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={active}
                                          onChange={() => toggleSessionId(srv.id, s.id)}
                                          className="accent-emerald-500"
                                        />
                                        <span className="truncate flex-1">
                                          {s.title || s.id}
                                        </span>
                                        <span className="text-[10px] font-mono text-zinc-500 truncate max-w-[140px]">
                                          {s.agent} · {s.location?.directory}
                                        </span>
                                      </label>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {error && (
                <div className="text-xs text-red-300 bg-red-950/40 border border-red-800/60 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="px-4 py-2 rounded-lg text-zinc-400 hover:bg-zinc-800 text-xs font-medium"
                >
                  Cerrar editor
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1.5"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Guardar perfil
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
