import { Cpu, Loader2, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { OpenCodeModel, OpenCodeModelRef } from "../../../shared/types";
import { api } from "../api";

interface Props {
  serverId: string;
  serverName: string;
  sessionId: string;
  sessionTitle?: string;
  currentModel?: OpenCodeModelRef | null;
  onClose: () => void;
  onUpdated: (model: OpenCodeModelRef) => void;
}

function modelKey(m: Pick<OpenCodeModel, "providerID" | "id">): string {
  return `${m.providerID}::${m.id}`;
}

export function ChangeModelModal({
  serverId,
  serverName,
  sessionId,
  sessionTitle,
  currentModel,
  onClose,
  onUpdated,
}: Props) {
  const [models, setModels] = useState<OpenCodeModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(true);
  const [modelFilter, setModelFilter] = useState("");
  const [selectedModelKey, setSelectedModelKey] = useState(
    currentModel ? modelKey(currentModel) : "",
  );
  const [variant, setVariant] = useState(currentModel?.variant || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingModels(true);
    api
      .getModels(serverId)
      .then((res) => {
        if (!active) return;
        setModels(res.data || []);
        if (!selectedModelKey && res.defaultModel) {
          setSelectedModelKey(modelKey(res.defaultModel));
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoadingModels(false);
      });
    return () => {
      active = false;
    };
  }, [serverId]);

  const selectedModel = useMemo(() => {
    if (!selectedModelKey) return null;
    return models.find((m) => modelKey(m) === selectedModelKey) || null;
  }, [models, selectedModelKey]);

  const availableVariants = useMemo(() => {
    if (!selectedModel?.variants) return [];
    return selectedModel.variants
      .map((v) => (typeof v === "string" ? v : v.id))
      .filter(Boolean);
  }, [selectedModel]);

  const groupedModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    const filtered = q
      ? models.filter((m) =>
          `${m.providerID} ${m.id} ${m.name || ""}`.toLowerCase().includes(q),
        )
      : models;

    const list =
      selectedModel && !filtered.some((m) => modelKey(m) === selectedModelKey)
        ? [selectedModel, ...filtered]
        : filtered;

    const groups = new Map<string, OpenCodeModel[]>();
    for (const m of list) {
      const key = m.providerID || "other";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(m);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [models, modelFilter, selectedModel, selectedModelKey]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedModel) return;
    setSaving(true);
    setError(null);
    const nextModel: OpenCodeModelRef = {
      id: selectedModel.id,
      providerID: selectedModel.providerID,
      ...(variant ? { variant } : {}),
    };
    try {
      await api.setModel(serverId, sessionId, nextModel);
      onUpdated(nextModel);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-zinc-900 border border-zinc-800 rounded-t-2xl sm:rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-semibold text-zinc-100 text-sm">
              <Cpu className="w-4 h-4 text-emerald-400 shrink-0" />
              Cambiar modelo (LLM)
            </div>
            <div className="text-[11px] text-zinc-500 truncate mt-0.5">
              {serverName} · {sessionTitle || sessionId}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {currentModel && (
          <div className="text-xs bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-400">
            Actual:{" "}
            <span className="font-mono text-zinc-200">
              {currentModel.providerID}/{currentModel.id}
              {currentModel.variant ? ` (${currentModel.variant})` : ""}
            </span>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-3 text-sm">
          {loadingModels ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-zinc-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Cargando modelos...
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
                <input
                  value={modelFilter}
                  onChange={(e) => setModelFilter(e.target.value)}
                  placeholder="Filtrar LLM (ej: claude, gemini, gpt, deepseek)..."
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg pl-8 pr-3 py-2 text-xs focus:outline-none focus:border-emerald-500"
                  autoFocus
                />
              </div>

              <select
                value={selectedModelKey}
                onChange={(e) => {
                  setSelectedModelKey(e.target.value);
                  setVariant("");
                }}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
                required
              >
                <option value="" disabled>
                  Selecciona un modelo ({models.length} disponibles)
                </option>
                {groupedModels.map(([providerID, list]) => (
                  <optgroup key={providerID} label={providerID}>
                    {list.map((m) => (
                      <option key={modelKey(m)} value={modelKey(m)}>
                        {m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>

              {availableVariants.length > 0 && (
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">
                    Esfuerzo / Variante
                  </label>
                  <select
                    value={variant}
                    onChange={(e) => setVariant(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="">Por defecto</option>
                    {availableVariants.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}

          {error && (
            <div className="text-xs text-red-300 bg-red-950/40 border border-red-800/60 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-zinc-400 hover:bg-zinc-800 text-xs font-medium"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || loadingModels || !selectedModel}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Guardar modelo
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
