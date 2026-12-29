import { Check, ExternalLink, HelpCircle, Loader2, Send, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { FormField, OpenCodeFormRequest } from "../../../shared/types";

interface Props {
  form: OpenCodeFormRequest;
  serverName?: string;
  canInteract: boolean;
  onOpenSession?: () => void;
  onSubmit: (
    answer: Record<string, string | number | boolean | string[]>,
  ) => Promise<void>;
  onCancel: () => Promise<void>;
}

type FieldValue = string | number | boolean | string[] | undefined;

function buildInitialValues(fields: FormField[]): Record<string, FieldValue> {
  const init: Record<string, FieldValue> = {};
  for (const f of fields) {
    if (f.default !== undefined) {
      init[f.key] = f.default;
    } else if (f.type === "multiselect") {
      init[f.key] = [];
    } else if (f.type === "boolean") {
      init[f.key] = undefined;
    } else {
      init[f.key] = "";
    }
  }
  return init;
}

function isFieldVisible(
  field: FormField,
  values: Record<string, FieldValue>,
): boolean {
  if (field.hidden) return false;
  if (!field.when || field.when.length === 0) return true;
  return field.when.every((cond) => {
    const current = values[cond.key];
    if (cond.op === "eq") return current === cond.value;
    if (cond.op === "neq") return current !== cond.value;
    return true;
  });
}

export function FormCard({
  form,
  serverName,
  canInteract,
  onOpenSession,
  onSubmit,
  onCancel,
}: Props) {
  const fields = useMemo<FormField[]>(() => {
    if (Array.isArray(form.fields) && form.fields.length > 0) {
      return form.fields;
    }
    // Fallback if an older payload uses `questions`
    if (Array.isArray(form.questions) && form.questions.length > 0) {
      return form.questions.map((q, idx) => ({
        key: q.id || `q${idx}`,
        type: q.multiple ? "multiselect" : "string",
        title: q.question,
        description: q.header,
        required: true,
        custom: true,
        options: (q.options || []).map((o) => ({
          value: o.label,
          label: o.label,
          description: o.description,
        })),
      }));
    }
    return [];
  }, [form]);

  const [values, setValues] = useState<Record<string, FieldValue>>(() =>
    buildInitialValues(fields),
  );
  const [customTexts, setCustomTexts] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visibleFields = useMemo(
    () => fields.filter((f) => isFieldVisible(f, values)),
    [fields, values],
  );

  const setFieldValue = (key: string, val: FieldValue) => {
    setValues((prev) => ({ ...prev, [key]: val }));
    setError(null);
  };

  const toggleMultiOption = (key: string, optionValue: string) => {
    const current = Array.isArray(values[key]) ? (values[key] as string[]) : [];
    const next = current.includes(optionValue)
      ? current.filter((v) => v !== optionValue)
      : [...current, optionValue];
    setFieldValue(key, next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canInteract) return;
    setError(null);

    const answer: Record<string, string | number | boolean | string[]> = {};
    for (const f of visibleFields) {
      if (f.type === "external") continue;

      if (f.type === "multiselect") {
        const selected = Array.isArray(values[f.key])
          ? [...(values[f.key] as string[])]
          : [];
        const custom = (customTexts[f.key] || "").trim();
        if (custom && !selected.includes(custom)) selected.push(custom);

        if (f.required && selected.length === 0) {
          setError(`Selecciona al menos una opción en "${f.title || f.key}".`);
          return;
        }
        if (f.minItems !== undefined && selected.length < f.minItems) {
          setError(`Selecciona al menos ${f.minItems} opción(es) en "${f.title || f.key}".`);
          return;
        }
        if (f.maxItems !== undefined && selected.length > f.maxItems) {
          setError(`Selecciona máximo ${f.maxItems} opción(es) en "${f.title || f.key}".`);
          return;
        }
        answer[f.key] = selected;
        continue;
      }

      if (f.type === "boolean") {
        if (values[f.key] === undefined) {
          if (f.required) {
            setError(`Responde "${f.title || f.key}".`);
            return;
          }
          continue;
        }
        answer[f.key] = Boolean(values[f.key]);
        continue;
      }

      if (f.type === "number" || f.type === "integer") {
        const raw = String(values[f.key] ?? "").trim();
        if (!raw) {
          if (f.required) {
            setError(`Ingresa un número en "${f.title || f.key}".`);
            return;
          }
          continue;
        }
        const num = f.type === "integer" ? parseInt(raw, 10) : parseFloat(raw);
        if (Number.isNaN(num)) {
          setError(`Valor numérico inválido en "${f.title || f.key}".`);
          return;
        }
        answer[f.key] = num;
        continue;
      }

      // string (with or without options)
      const custom = (customTexts[f.key] || "").trim();
      const chosen = custom || String(values[f.key] ?? "").trim();
      if (!chosen) {
        if (f.required) {
          setError(`Responde "${f.title || f.key}".`);
          return;
        }
        continue;
      }
      answer[f.key] = chosen;
    }

    setSubmitting(true);
    try {
      await onSubmit(answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setCancelling(true);
    setError(null);
    try {
      await onCancel();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl border border-sky-500/40 bg-sky-950/20 p-3.5 space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-sky-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-sky-200 truncate">
              {serverName ? `${serverName} · ` : ""}
              {form.title || "Decisión requerida"}
            </div>
          </div>
        </div>
        {onOpenSession && (
          <button
            type="button"
            onClick={onOpenSession}
            className="text-xs text-emerald-400 hover:underline shrink-0"
          >
            Abrir sesión
          </button>
        )}
      </div>

      <div className="space-y-3">
        {visibleFields.map((field) => (
          <div key={field.key} className="space-y-1.5">
            {(field.title || field.description) && (
              <div>
                {field.title && (
                  <div className="text-xs font-medium text-zinc-100">
                    {field.title}
                    {field.required && <span className="text-sky-400 ml-1">*</span>}
                  </div>
                )}
                {field.description && (
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    {field.description}
                  </div>
                )}
              </div>
            )}

            {/* External link field */}
            {field.type === "external" && field.url && (
              <a
                href={field.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-sky-300 hover:bg-zinc-800"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {field.title || field.url}
              </a>
            )}

            {/* Boolean toggle */}
            {field.type === "boolean" && (
              <div className="flex gap-2">
                {[
                  { label: "Sí", val: true },
                  { label: "No", val: false },
                ].map((opt) => {
                  const active = values[field.key] === opt.val;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={!canInteract}
                      onClick={() => setFieldValue(field.key, opt.val)}
                      className={`px-4 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                        active
                          ? "bg-emerald-600/25 border-emerald-500 text-emerald-200"
                          : "bg-zinc-950/70 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                      } disabled:opacity-60`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Single-select options (string with options) */}
            {field.type === "string" &&
              Array.isArray(field.options) &&
              field.options.length > 0 && (
                <div className="space-y-1.5">
                  {field.options.map((opt) => {
                    const active =
                      !customTexts[field.key]?.trim() &&
                      values[field.key] === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={!canInteract}
                        onClick={() => {
                          setCustomTexts((prev) => ({ ...prev, [field.key]: "" }));
                          setFieldValue(field.key, opt.value);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-lg border transition-colors flex items-start gap-2.5 ${
                          active
                            ? "bg-emerald-600/20 border-emerald-500 text-zinc-100"
                            : "bg-zinc-950/70 border-zinc-800 text-zinc-200 hover:border-zinc-600"
                        } disabled:opacity-60`}
                      >
                        <span
                          className={`mt-0.5 w-4 h-4 rounded-full border shrink-0 flex items-center justify-center ${
                            active
                              ? "border-emerald-400 bg-emerald-500 text-zinc-950"
                              : "border-zinc-600"
                          }`}
                        >
                          {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-medium">
                            {opt.label}
                          </span>
                          {opt.description && (
                            <span className="block text-[11px] text-zinc-400 mt-0.5">
                              {opt.description}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}

                  {field.custom && canInteract && (
                    <input
                      value={customTexts[field.key] || ""}
                      onChange={(e) => {
                        setCustomTexts((prev) => ({
                          ...prev,
                          [field.key]: e.target.value,
                        }));
                        setError(null);
                      }}
                      placeholder={
                        field.placeholder || "O escribe tu propia respuesta..."
                      }
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-500"
                    />
                  )}
                </div>
              )}

            {/* Plain string input (no options) */}
            {field.type === "string" &&
              (!Array.isArray(field.options) || field.options.length === 0) && (
                <input
                  type={
                    field.format === "email"
                      ? "email"
                      : field.format === "uri"
                        ? "url"
                        : field.format === "date"
                          ? "date"
                          : "text"
                  }
                  disabled={!canInteract}
                  value={String(values[field.key] ?? "")}
                  onChange={(e) => setFieldValue(field.key, e.target.value)}
                  placeholder={field.placeholder || "Escribe tu respuesta..."}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                />
              )}

            {/* Multi-select checkboxes */}
            {field.type === "multiselect" && (
              <div className="space-y-1.5">
                {(field.options || []).map((opt) => {
                  const selected =
                    Array.isArray(values[field.key]) &&
                    (values[field.key] as string[]).includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={!canInteract}
                      onClick={() => toggleMultiOption(field.key, opt.value)}
                      className={`w-full text-left px-3 py-2 rounded-lg border transition-colors flex items-start gap-2.5 ${
                        selected
                          ? "bg-emerald-600/20 border-emerald-500 text-zinc-100"
                          : "bg-zinc-950/70 border-zinc-800 text-zinc-200 hover:border-zinc-600"
                      } disabled:opacity-60`}
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded border shrink-0 flex items-center justify-center ${
                          selected
                            ? "border-emerald-400 bg-emerald-500 text-zinc-950"
                            : "border-zinc-600"
                        }`}
                      >
                        {selected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-medium">
                          {opt.label}
                        </span>
                        {opt.description && (
                          <span className="block text-[11px] text-zinc-400 mt-0.5">
                            {opt.description}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}

                {field.custom && canInteract && (
                  <input
                    value={customTexts[field.key] || ""}
                    onChange={(e) => {
                      setCustomTexts((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }));
                      setError(null);
                    }}
                    placeholder="Agregar otra opción personalizada..."
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-500"
                  />
                )}
              </div>
            )}

            {/* Number / Integer input */}
            {(field.type === "number" || field.type === "integer") && (
              <input
                type="number"
                step={field.type === "integer" ? 1 : "any"}
                min={field.minimum}
                max={field.maximum}
                disabled={!canInteract}
                value={String(values[field.key] ?? "")}
                onChange={(e) => setFieldValue(field.key, e.target.value)}
                placeholder={field.placeholder || "Ingresa un número..."}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-500 disabled:opacity-60"
              />
            )}
          </div>
        ))}
      </div>

      {error && (
        <div className="text-xs text-red-300 bg-red-950/40 border border-red-800/60 rounded-lg px-2.5 py-1.5">
          {error}
        </div>
      )}

      {canInteract ? (
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="submit"
            disabled={submitting || cancelling}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5"
          >
            {submitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            Enviar respuesta
          </button>
          <button
            type="button"
            disabled={submitting || cancelling}
            onClick={() => void handleCancel()}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-200 text-xs font-medium flex items-center gap-1"
          >
            {cancelling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <X className="w-3.5 h-3.5" />
            )}
            Cancelar
          </button>
        </div>
      ) : (
        <div className="text-[11px] text-zinc-500">
          Tu perfil es solo lectura en este servidor.
        </div>
      )}
    </form>
  );
}
