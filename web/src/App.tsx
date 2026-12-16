import {
  Activity,
  AlertTriangle,
  Check,
  ChevronRight,
  FileDiff,
  Folder,
  KeyRound,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  ShieldAlert,
  Square,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AuthPrincipal,
  HubInboxResponse,
  OpenCodeAgent,
  OpenCodeMessage,
  OpenCodeSession,
} from "../../shared/types";
import { api, clearToken, getSavedToken, saveToken } from "./api";
import { AddServerModal } from "./components/AddServerModal";
import { MessageView } from "./components/MessageView";
import { NewSessionModal } from "./components/NewSessionModal";
import { UsersModal } from "./components/UsersModal";

interface SelectedSession {
  serverId: string;
  serverName: string;
  sessionId: string;
}

function relativeTime(ts?: number): string {
  if (!ts) return "";
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "ahora";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

export function App() {
  const [authed, setAuthed] = useState(Boolean(getSavedToken()));
  const [me, setMe] = useState<AuthPrincipal | null>(null);
  const [loginUser, setLoginUser] = useState("admin");
  const [loginInput, setLoginInput] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);

  const [inbox, setInbox] = useState<HubInboxResponse | null>(null);
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [serverSessions, setServerSessions] = useState<Record<string, OpenCodeSession[]>>({});
  const [serverAgents, setServerAgents] = useState<Record<string, OpenCodeAgent[]>>({});
  const [selected, setSelected] = useState<SelectedSession | null>(null);

  const [messages, setMessages] = useState<OpenCodeMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [composer, setComposer] = useState("");
  const [sending, setSending] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<
    Array<OpenCodeSession & { serverId: string; serverName: string }> | null
  >(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showAddServer, setShowAddServer] = useState(false);
  const [showNewSession, setShowNewSession] = useState(false);
  const [showUsers, setShowUsers] = useState(false);
  const [diffText, setDiffText] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [rescanningId, setRescanningId] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);

  const isAdminUser = me?.role === "admin";

  const getRuleForServer = useCallback(
    (serverId: string) => {
      if (!me) return null;
      if (me.role === "admin") {
        return {
          serverId,
          canSendPrompt: true,
          canCreateSession: true,
          canApprovePermissions: true,
        };
      }
      return me.access.find((r) => r.serverId === serverId) || null;
    },
    [me],
  );

  const loadInbox = useCallback(async (forceRefresh = false) => {
    try {
      const [meRes, data] = await Promise.all([
        api.getMe(),
        api.getInbox(forceRefresh),
      ]);
      setMe(meRes.user);
      setInbox(data);
      setSelectedServerId((prev) => prev || data.servers[0]?.id || null);
    } catch (err) {
      if (err instanceof Error && err.message === "UNAUTHORIZED") {
        clearToken();
        setMe(null);
        setAuthed(false);
      }
    }
  }, []);

  const loadServerData = useCallback(async (serverId: string) => {
    try {
      const [sess, agents] = await Promise.all([
        api.getSessions(serverId),
        api.getAgents(serverId).catch(() => ({ data: [] })),
      ]);
      setServerSessions((prev) => ({ ...prev, [serverId]: sess.data }));
      setServerAgents((prev) => ({ ...prev, [serverId]: agents.data }));
    } catch {
      // server may be offline
    }
  }, []);

  const handleRescanServer = useCallback(
    async (serverId: string) => {
      setRescanningId(serverId);
      try {
        const res = await api.rescanServer(serverId);
        setServerSessions((prev) => ({ ...prev, [serverId]: res.sessions }));
        await loadInbox(false);
        void loadServerData(serverId);
      } catch (err) {
        alert(err instanceof Error ? err.message : String(err));
      } finally {
        setRescanningId(null);
      }
    },
    [loadInbox, loadServerData],
  );

  const loadMessages = useCallback(async (serverId: string, sessionId: string) => {
    setLoadingMsgs(true);
    try {
      const res = await api.getMessages(serverId, sessionId, 80);
      setMessages(res.data);
    } finally {
      setLoadingMsgs(false);
    }
  }, []);

  // Initial load + SSE live stream
  useEffect(() => {
    if (!authed) return;
    void loadInbox(false);

    const token = getSavedToken();
    const es = new EventSource(`/api/v1/events?token=${encodeURIComponent(token)}`);
    es.addEventListener("hub.event", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data);
        if (
          parsed?.type?.startsWith("permission.") ||
          parsed?.type?.startsWith("form.") ||
          parsed?.type?.startsWith("session.execution") ||
          parsed?.type === "session.idle" ||
          parsed?.type === "session.created"
        ) {
          void loadInbox(false);
          if (parsed.serverId) {
            void loadServerData(parsed.serverId);
          }
        }
        // Refresh currently open chat on message/text/tool updates
        if (
          selected &&
          parsed.serverId === selected.serverId &&
          (parsed.type?.startsWith("session.text") ||
            parsed.type?.startsWith("session.tool") ||
            parsed.type?.startsWith("session.execution") ||
            parsed.type === "session.idle")
        ) {
          void loadMessages(selected.serverId, selected.sessionId);
        }
      } catch {
        // ignore
      }
    });

    const interval = setInterval(() => void loadInbox(false), 15000);
    return () => {
      es.close();
      clearInterval(interval);
    };
  }, [authed, loadInbox, loadServerData, loadMessages, selected]);

  // Load sessions when expanding a server
  useEffect(() => {
    if (!authed || !selectedServerId) return;
    void loadServerData(selectedServerId);
  }, [authed, selectedServerId, loadServerData]);

  // Load messages when selecting a session
  useEffect(() => {
    if (!selected) return;
    void loadMessages(selected.serverId, selected.sessionId);
  }, [selected, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  // Global search debounce
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    const t = setTimeout(() => {
      api
        .searchSessions(searchQuery.trim())
        .then((r) => setSearchResults(r.data))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      const res = await api.login(loginUser.trim(), loginInput.trim());
      saveToken(res.token);
      setMe(res.user);
      setAuthed(true);
    } catch (err) {
      setLoginError(
        err instanceof Error ? err.message : "Usuario o contraseña inválidos",
      );
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !composer.trim() || sending) return;
    const text = composer.trim();
    setComposer("");
    setSending(true);
    try {
      await api.sendPrompt(selected.serverId, selected.sessionId, text);
      await loadMessages(selected.serverId, selected.sessionId);
      void loadInbox(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
      setComposer(text);
    } finally {
      setSending(false);
    }
  };

  const handlePermission = async (
    serverId: string,
    sessionId: string,
    requestId: string,
    decision: "once" | "always" | "reject",
  ) => {
    try {
      await api.replyPermission(serverId, sessionId, requestId, decision);
      await loadInbox(true);
      if (selected?.serverId === serverId && selected?.sessionId === sessionId) {
        void loadMessages(serverId, sessionId);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  };

  const handleShowDiff = async () => {
    if (!selected) return;
    try {
      const res = await api.getDiff(selected.serverId, selected.sessionId);
      setDiffText(
        typeof res.data === "string"
          ? res.data
          : JSON.stringify(res.data, null, 2),
      );
    } catch (err) {
      setDiffText(`Error cargando diff: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // Group sessions of selected server by folder/directory
  const groupedSessions = useMemo(() => {
    if (!selectedServerId) return [];
    const list = serverSessions[selectedServerId] || [];
    const byDir = new Map<string, OpenCodeSession[]>();
    for (const s of list) {
      const dir = s.location?.directory || "(sin carpeta)";
      if (!byDir.has(dir)) byDir.set(dir, []);
      byDir.get(dir)!.push(s);
    }
    return [...byDir.entries()];
  }, [selectedServerId, serverSessions]);

  const currentSessionMeta = useMemo(() => {
    if (!selected) return null;
    const list = serverSessions[selected.serverId] || [];
    return list.find((s) => s.id === selected.sessionId) || null;
  }, [selected, serverSessions]);

  const currentServerStatus = useMemo(() => {
    if (!selected || !inbox) return null;
    return inbox.servers.find((s) => s.id === selected.serverId) || null;
  }, [selected, inbox]);

  const isSelectedBusy = Boolean(
    selected && currentServerStatus?.activeSessionIds.includes(selected.sessionId),
  );

  const selectedPermissions = useMemo(() => {
    if (!selected || !inbox) return [];
    return inbox.permissions.filter(
      (p) => p.serverId === selected.serverId && p.sessionID === selected.sessionId,
    );
  }, [selected, inbox]);

  if (!authed) {
    return (
      <div className="h-full flex items-center justify-center p-4 bg-zinc-950">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
              <KeyRound className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h1 className="font-semibold text-zinc-100">OpenCode Fleet Hub</h1>
              <p className="text-xs text-zinc-400">Orquestador multi-servidor</p>
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              Usuario
            </label>
            <input
              value={loginUser}
              onChange={(e) => setLoginUser(e.target.value)}
              placeholder="admin o tu usuario"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-emerald-500"
              autoFocus
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              Contraseña o API Key
            </label>
            <input
              type="password"
              value={loginInput}
              onChange={(e) => setLoginInput(e.target.value)}
              placeholder="Ingresa tu contraseña"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-emerald-500"
            />
          </div>

          {loginError && (
            <div className="text-xs text-red-400">{loginError}</div>
          )}

          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium"
          >
            Entrar al Hub
          </button>
        </form>
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-zinc-950 border-r border-zinc-800/80">
      {/* Header */}
      <div className="p-3 border-b border-zinc-800/80 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            setSelected(null);
            setDrawerOpen(false);
          }}
          className="flex items-center gap-2 text-left"
        >
          <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
            <Server className="w-4 h-4 text-emerald-400" />
          </div>
          <div>
            <div className="text-sm font-semibold leading-tight">OpenCode Hub</div>
            <div className="text-[11px] text-zinc-500 truncate max-w-[130px]">
              {me ? `${me.displayName}` : ""} · {inbox?.servers.filter((s) => s.online).length || 0}/
              {inbox?.servers.length || 0}
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Refrescar flota"
            onClick={async () => {
              setRefreshing(true);
              await loadInbox(true);
              if (selectedServerId) await loadServerData(selectedServerId);
              setRefreshing(false);
            }}
            className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
          </button>
          {isAdminUser && (
            <>
              <button
                type="button"
                title="Perfiles de usuario y permisos"
                onClick={() => setShowUsers(true)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-emerald-400"
              >
                <Users className="w-4 h-4" />
              </button>
              <button
                type="button"
                title="Agregar servidor"
                onClick={() => setShowAddServer(true)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-emerald-400"
              >
                <Plus className="w-4 h-4" />
              </button>
            </>
          )}
          <button
            type="button"
            title="Cerrar sesión"
            onClick={() => {
              clearToken();
              setMe(null);
              setAuthed(false);
            }}
            className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="p-2.5 border-b border-zinc-800/60">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar sesión en toda la red..."
            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      {/* Inbox shortcut */}
      <button
        type="button"
        onClick={() => {
          setSelected(null);
          setDrawerOpen(false);
        }}
        className={`mx-2.5 mt-2.5 px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between ${
          !selected
            ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
            : "bg-zinc-900/70 text-zinc-300 hover:bg-zinc-800/80 border border-zinc-800"
        }`}
      >
        <span className="flex items-center gap-2">
          <Activity className="w-3.5 h-3.5" />
          Bandeja de Flota
        </span>
        {(inbox?.permissions.length || 0) > 0 && (
          <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-zinc-950 text-[10px] font-bold">
            {inbox?.permissions.length}
          </span>
        )}
      </button>

      {/* Search Results OR Servers + Sessions */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
        {searchResults ? (
          <div className="space-y-1">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 px-1">
              Resultados ({searchResults.length})
            </div>
            {searchResults.map((s) => (
              <button
                key={`${s.serverId}:${s.id}`}
                type="button"
                onClick={() => {
                  setSelected({
                    serverId: s.serverId,
                    serverName: s.serverName,
                    sessionId: s.id,
                  });
                  setDrawerOpen(false);
                }}
                className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-zinc-900 border border-transparent hover:border-zinc-800"
              >
                <div className="text-xs font-medium text-zinc-100 truncate">
                  {s.title || s.id}
                </div>
                <div className="text-[11px] text-zinc-500 truncate">
                  {s.serverName} · {s.location?.directory}
                </div>
              </button>
            ))}
          </div>
        ) : (
          <>
            {/* Server list */}
            <div className="space-y-1">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] uppercase tracking-wider text-zinc-500">
                  Servidores ({inbox?.servers.length || 0})
                </span>
                {(isAdminUser ||
                  (selectedServerId && getRuleForServer(selectedServerId)?.canCreateSession)) && (
                  <button
                    type="button"
                    onClick={() => setShowNewSession(true)}
                    className="text-[11px] text-emerald-400 hover:underline"
                  >
                    + Sesión
                  </button>
                )}
              </div>
              {(inbox?.servers || []).map((srv) => {
                const isSelectedSrv = selectedServerId === srv.id;
                return (
                  <div
                    key={srv.id}
                    className={`rounded-lg border transition-colors ${
                      isSelectedSrv
                        ? "bg-zinc-900 border-zinc-700"
                        : "bg-zinc-950 border-zinc-900 hover:border-zinc-800"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedServerId(srv.id)}
                      className="w-full flex items-center gap-2 px-2.5 py-2 text-left"
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          srv.online ? "bg-emerald-400" : "bg-red-500"
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-zinc-100 truncate">
                          {srv.name}
                        </div>
                        <div className="text-[10px] text-zinc-500 truncate">
                          {srv.online
                            ? `${srv.sessionCount} sesiones · ${srv.latencyMs || 0}ms`
                            : srv.error || "offline"}
                        </div>
                      </div>
                      {srv.pendingPermissions.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-semibold">
                          {srv.pendingPermissions.length}
                        </span>
                      )}
                      {srv.activeSessionIds.length > 0 && (
                        <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Folders & Sessions of selected server */}
            {selectedServerId && (
              <div className="space-y-2 pt-1 border-t border-zinc-800/80">
                <div className="flex items-center justify-between px-1 gap-1">
                  <span className="text-[11px] uppercase tracking-wider text-zinc-500 truncate">
                    Carpetas y Sesiones
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      title="Reescanear proyectos y sesiones de este servidor"
                      onClick={() => void handleRescanServer(selectedServerId)}
                      disabled={rescanningId === selectedServerId}
                      className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-300 hover:text-emerald-400 flex items-center gap-1"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${rescanningId === selectedServerId ? "animate-spin" : ""}`}
                      />
                      Reescanear
                    </button>
                    {(isAdminUser || getRuleForServer(selectedServerId)?.canCreateSession) && (
                      <button
                        type="button"
                        title="Crear nueva sesión en este servidor"
                        onClick={() => setShowNewSession(true)}
                        className="px-1.5 py-0.5 rounded bg-emerald-600/20 border border-emerald-500/40 text-[10px] text-emerald-300 hover:bg-emerald-600/30 flex items-center gap-0.5"
                      >
                        <Plus className="w-3 h-3" /> Nueva
                      </button>
                    )}
                    {isAdminUser &&
                      !selectedServerId.startsWith("local-") && (
                        <button
                          type="button"
                          title="Eliminar servidor"
                          onClick={async () => {
                            if (!confirm("¿Quitar este servidor del Hub?")) return;
                            await api.deleteServer(selectedServerId);
                            setSelectedServerId(null);
                            await loadInbox(false);
                          }}
                          className="p-0.5 text-zinc-600 hover:text-red-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                  </div>
                </div>

                {groupedSessions.length === 0 ? (
                  <div className="text-xs text-zinc-500 px-2 py-3 text-center">
                    Sin sesiones visibles en este servidor
                  </div>
                ) : (
                  groupedSessions.map(([dir, sessions]) => (
                    <div key={dir} className="space-y-1">
                      <div className="flex items-center gap-1.5 px-1 text-[11px] font-mono text-zinc-400 truncate">
                        <Folder className="w-3 h-3 text-zinc-500 shrink-0" />
                        <span className="truncate">{dir}</span>
                      </div>
                      {sessions.map((sess) => {
                        const isActive =
                          selected?.serverId === selectedServerId &&
                          selected?.sessionId === sess.id;
                        const srv = inbox?.servers.find(
                          (x) => x.id === selectedServerId,
                        );
                        const isBusy = srv?.activeSessionIds.includes(sess.id);

                        return (
                          <button
                            key={sess.id}
                            type="button"
                            onClick={() => {
                              setSelected({
                                serverId: selectedServerId,
                                serverName: srv?.name || selectedServerId,
                                sessionId: sess.id,
                              });
                              setDrawerOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors ${
                              isActive
                                ? "bg-emerald-500/15 border-emerald-500/40"
                                : "bg-zinc-900/40 border-zinc-800/60 hover:bg-zinc-900"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-medium text-zinc-100 truncate">
                                {sess.title || sess.id}
                              </span>
                              <span className="text-[10px] text-zinc-500 shrink-0">
                                {relativeTime(sess.time?.updated)}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 mt-1">
                              {sess.agent && (
                                <span className="px-1.5 py-0.2 rounded bg-zinc-800 text-emerald-400 text-[10px] font-mono">
                                  {sess.agent}
                                </span>
                              )}
                              {isBusy && (
                                <span className="text-[10px] text-sky-400 flex items-center gap-1">
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                  trabajando
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  return (
    <div className="h-full flex bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* Desktop sidebar */}
      <aside className="hidden md:block w-80 shrink-0 h-full">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div className="w-[86%] max-w-xs h-full shadow-2xl">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Cerrar menú"
            className="flex-1 bg-black/60 backdrop-blur-xs"
            onClick={() => setDrawerOpen(false)}
          />
        </div>
      )}

      {/* Main area */}
      <main className="flex-1 flex flex-col min-w-0 h-full">
        {/* Top bar */}
        <header className="h-13 px-3 py-2 border-b border-zinc-800/80 bg-zinc-950/90 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="md:hidden p-2 rounded-lg text-zinc-300 hover:bg-zinc-800"
          >
            <Menu className="w-5 h-5" />
          </button>

          {selected ? (
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-sm font-semibold truncate">
                <span className="text-emerald-400 shrink-0">{selected.serverName}</span>
                <ChevronRight className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
                <span className="truncate">
                  {currentSessionMeta?.title || selected.sessionId}
                </span>
              </div>
              <div className="text-[11px] text-zinc-500 font-mono truncate">
                {currentSessionMeta?.location?.directory || ""}
              </div>
            </div>
          ) : (
            <div className="flex-1 font-semibold text-sm">
              Bandeja de Flota · OpenCode
            </div>
          )}

          {selected && (
            <div className="flex items-center gap-1.5 shrink-0">
              {serverAgents[selected.serverId]?.length > 0 && (
                <select
                  value={currentSessionMeta?.agent || ""}
                  onChange={async (e) => {
                    await api.setAgent(selected.serverId, selected.sessionId, e.target.value);
                    void loadServerData(selected.serverId);
                  }}
                  className="hidden sm:block bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-emerald-400 font-mono"
                >
                  {serverAgents[selected.serverId]
                    .filter((a) => !a.hidden && a.mode !== "subagent")
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.id}
                      </option>
                    ))}
                </select>
              )}
              <button
                type="button"
                title="Ver Diff"
                onClick={handleShowDiff}
                className="p-2 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-emerald-400"
              >
                <FileDiff className="w-4 h-4" />
              </button>
              <button
                type="button"
                title="Recargar mensajes"
                onClick={() => loadMessages(selected.serverId, selected.sessionId)}
                className="p-2 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-zinc-100"
              >
                <RefreshCw className={`w-4 h-4 ${loadingMsgs ? "animate-spin" : ""}`} />
              </button>
            </div>
          )}
        </header>

        {/* Body: Inbox OR Chat */}
        {!selected ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-5 max-w-4xl w-full mx-auto">
            {/* Pending permissions */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-400 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4" />
                Permisos pendientes ({inbox?.permissions.length || 0})
              </h2>
              {(inbox?.permissions.length || 0) === 0 ? (
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4 text-xs text-zinc-500">
                  Ningún agente está esperando aprobación en este momento.
                </div>
              ) : (
                inbox!.permissions.map((perm) => (
                  <div
                    key={`${perm.serverId}:${perm.id}`}
                    className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-amber-300">
                        {perm.serverName} · {perm.permission || perm.action || "Permiso"}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelected({
                            serverId: perm.serverId,
                            serverName: perm.serverName,
                            sessionId: perm.sessionID,
                          })
                        }
                        className="text-xs text-emerald-400 hover:underline"
                      >
                        Abrir sesión
                      </button>
                    </div>
                    <div className="text-xs font-mono text-zinc-200 break-all bg-zinc-950/70 p-2 rounded-lg">
                      {perm.resource ||
                        perm.title ||
                        perm.description ||
                        JSON.stringify(perm.patterns || perm.metadata || perm)}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handlePermission(perm.serverId, perm.sessionID, perm.id, "once")
                        }
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" /> Permitir una vez
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handlePermission(perm.serverId, perm.sessionID, perm.id, "always")
                        }
                        className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium"
                      >
                        Permitir siempre
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handlePermission(perm.serverId, perm.sessionID, perm.id, "reject")
                        }
                        className="px-3 py-1.5 rounded-lg bg-red-950/70 border border-red-800 text-red-300 hover:bg-red-900/60 text-xs font-medium"
                      >
                        Rechazar
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>

            {/* Active sessions */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-sky-400 flex items-center gap-2">
                <Activity className="w-4 h-4" />
                Agentes trabajando ahora ({inbox?.activeSessions.length || 0})
              </h2>
              {(inbox?.activeSessions.length || 0) === 0 ? (
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4 text-xs text-zinc-500">
                  No hay agentes ejecutando turnos activos en este instante.
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 gap-2.5">
                  {inbox!.activeSessions.map((sess) => (
                    <button
                      key={`${sess.serverId}:${sess.id}`}
                      type="button"
                      onClick={() =>
                        setSelected({
                          serverId: sess.serverId,
                          serverName: sess.serverName,
                          sessionId: sess.id,
                        })
                      }
                      className="text-left rounded-xl border border-sky-500/30 bg-sky-950/15 p-3 hover:bg-sky-950/25"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-sky-300">
                          {sess.serverName}
                        </span>
                        <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" />
                      </div>
                      <div className="text-sm font-medium text-zinc-100 truncate mt-1">
                        {sess.title || sess.id}
                      </div>
                      <div className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
                        {sess.agent} · {sess.location?.directory}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Fleet overview cards */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-2">
                  <Server className="w-4 h-4" />
                  Flota de Servidores ({inbox?.servers.length || 0})
                </h2>
                {isAdminUser && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowUsers(true)}
                      className="px-2.5 py-1 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-medium"
                    >
                      Perfiles
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddServer(true)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 text-xs font-medium"
                    >
                      + Agregar servidor SSH
                    </button>
                  </div>
                )}
              </div>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {(inbox?.servers || []).map((srv) => (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => {
                      setSelectedServerId(srv.id);
                      setDrawerOpen(true);
                    }}
                    className="text-left rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5 hover:border-zinc-700"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                            srv.online ? "bg-emerald-400" : "bg-red-500"
                          }`}
                        />
                        <span className="font-medium text-sm truncate">{srv.name}</span>
                      </div>
                      <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                        {srv.mode}
                      </span>
                    </div>
                    <div className="mt-2 text-xs text-zinc-400 flex items-center gap-3">
                      {srv.online ? (
                        <>
                          <span>v{srv.info?.version || "?"}</span>
                          <span>{srv.projectCount} proyectos</span>
                          <span>{srv.sessionCount} sesiones</span>
                        </>
                      ) : (
                        <span className="text-red-400 flex items-center gap-1 truncate">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          {srv.error || "Sin conexión"}
                        </span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          </div>
        ) : (
          <>
            {/* Permission banner inside active chat */}
            {selectedPermissions.length > 0 && (
              <div className="px-3 py-2 bg-amber-950/40 border-b border-amber-500/40 space-y-2">
                {selectedPermissions.map((perm) => (
                  <div
                    key={perm.id}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-amber-300">
                        Permiso requerido:{" "}
                      </span>
                      <span className="font-mono text-zinc-200 break-all">
                        {perm.resource || perm.permission || perm.action}
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          handlePermission(perm.serverId, perm.sessionID, perm.id, "once")
                        }
                        className="px-2.5 py-1 rounded bg-emerald-600 text-white font-medium"
                      >
                        Permitir
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handlePermission(perm.serverId, perm.sessionID, perm.id, "reject")
                        }
                        className="px-2.5 py-1 rounded bg-red-900/70 text-red-200 font-medium"
                      >
                        Rechazar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Chat messages */}
            <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 space-y-3">
              {loadingMsgs && messages.length === 0 ? (
                <div className="flex items-center justify-center py-12 text-zinc-500 text-sm gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Cargando sesión...
                </div>
              ) : messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-zinc-500 text-sm gap-2">
                  <MessageSquare className="w-6 h-6 opacity-50" />
                  <span>Sesión vacía. Envía una instrucción abajo.</span>
                </div>
              ) : (
                messages.map((m) => <MessageView key={m.id} msg={m} />)
              )}
              <div ref={bottomRef} />
            </div>

            {/* Composer */}
            {getRuleForServer(selected.serverId)?.canSendPrompt ? (
              <form
                onSubmit={handleSend}
                className="p-2.5 sm:p-3 border-t border-zinc-800/80 bg-zinc-950 flex items-end gap-2 shrink-0"
              >
                <textarea
                  rows={1}
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend(e);
                    }
                  }}
                  placeholder={`Instrucción para ${currentSessionMeta?.agent || "agente"} en ${selected.serverName}...`}
                  className="flex-1 bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm resize-none max-h-36 focus:outline-none focus:border-emerald-500"
                />
                {isSelectedBusy && (
                  <button
                    type="button"
                    title="Interrumpir agente"
                    onClick={() =>
                      api.interruptSession(selected.serverId, selected.sessionId)
                    }
                    className="p-2.5 rounded-xl bg-red-600/20 border border-red-500/40 text-red-300 hover:bg-red-600/30 shrink-0"
                  >
                    <Square className="w-4 h-4 fill-current" />
                  </button>
                )}
                <button
                  type="submit"
                  disabled={sending || !composer.trim()}
                  className="p-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white shrink-0"
                >
                  {sending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </button>
              </form>
            ) : (
              <div className="p-3 border-t border-zinc-800/80 bg-zinc-950 text-center text-xs text-zinc-500 shrink-0">
                Tu perfil tiene acceso de solo lectura en este servidor.
              </div>
            )}
          </>
        )}
      </main>

      {/* Modals */}
      {showAddServer && isAdminUser && (
        <AddServerModal
          onClose={() => setShowAddServer(false)}
          onSaved={(newServerId) => {
            void loadInbox(true);
            if (newServerId) {
              setSelectedServerId(newServerId);
              void loadServerData(newServerId);
            }
          }}
        />
      )}

      {showUsers && isAdminUser && inbox && (
        <UsersModal
          servers={inbox.servers}
          onClose={() => setShowUsers(false)}
        />
      )}

      {showNewSession && inbox && (
        <NewSessionModal
          servers={inbox.servers}
          initialServerId={selectedServerId || undefined}
          onClose={() => setShowNewSession(false)}
          onCreated={(srvId, sessId) => {
            const srv = inbox.servers.find((s) => s.id === srvId);
            setSelected({
              serverId: srvId,
              serverName: srv?.name || srvId,
              sessionId: sessId,
            });
            void loadServerData(srvId);
          }}
        />
      )}

      {diffText !== null && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3">
          <div className="w-full max-w-3xl max-h-[85vh] bg-zinc-900 border border-zinc-800 rounded-2xl flex flex-col">
            <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
              <span className="text-sm font-semibold">Diff del último turno</span>
              <button
                type="button"
                onClick={() => setDiffText(null)}
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="p-4 text-xs font-mono overflow-auto whitespace-pre-wrap break-words text-zinc-200">
              {diffText || "(Sin cambios en el último turno)"}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
