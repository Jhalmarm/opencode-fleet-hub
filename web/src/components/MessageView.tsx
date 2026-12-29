import { marked } from "marked";
import { Brain, CheckCircle2, ChevronDown, ChevronRight, HelpCircle, Terminal, Wrench } from "lucide-react";
import { useState } from "react";
import type { OpenCodeMessage, OpenCodeMessagePart } from "../../../shared/types";

marked.setOptions({ breaks: true, gfm: true });

function renderMarkdown(text: string): string {
  return marked.parse(text, { async: false }) as string;
}

interface QuestionItem {
  header?: string;
  question?: string;
  options?: Array<{ label?: string; description?: string }>;
}

function QuestionToolPart({ part }: { part: OpenCodeMessagePart }) {
  const input = (part.state?.input ?? part.input) as
    | { questions?: QuestionItem[] }
    | undefined;
  const output = part.state?.output ?? part.output;
  const status = part.state?.status || (part.error ? "error" : "done");
  const questions = Array.isArray(input?.questions) ? input!.questions : [];

  if (questions.length === 0) {
    return <ToolPart part={part} />;
  }

  return (
    <div className="rounded-xl border border-sky-500/30 bg-sky-950/15 p-3 my-1.5 space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2 text-sky-300">
        <span className="flex items-center gap-1.5 font-medium">
          <HelpCircle className="w-3.5 h-3.5 shrink-0" />
          Menú de decisión
        </span>
        <span className="text-[10px] uppercase tracking-wider opacity-75">
          {status}
        </span>
      </div>

      {questions.map((q, idx) => (
        <div key={idx} className="space-y-1.5">
          {q.header && (
            <div className="text-[10px] uppercase tracking-wider text-zinc-400">
              {q.header}
            </div>
          )}
          {q.question && (
            <div className="text-zinc-100 font-medium leading-snug">
              {q.question}
            </div>
          )}
          {Array.isArray(q.options) && q.options.length > 0 && (
            <div className="space-y-1">
              {q.options.map((opt, oIdx) => (
                <div
                  key={oIdx}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-1.5"
                >
                  <div className="text-zinc-200 font-medium">
                    {opt.label || "Opción"}
                  </div>
                  {opt.description && (
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      {opt.description}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}

      {output !== undefined && status === "completed" && (
        <div className="flex items-start gap-1.5 text-[11px] text-emerald-300 bg-emerald-950/30 border border-emerald-800/50 rounded-lg px-2.5 py-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="break-words">
            {typeof output === "string" ? output : JSON.stringify(output)}
          </span>
        </div>
      )}

      {(status === "pending" || status === "running") && (
        <div className="text-[11px] text-sky-300/80">
          Esperando tu selección en el panel de decisión de abajo…
        </div>
      )}
    </div>
  );
}

function ToolPart({ part }: { part: OpenCodeMessagePart }) {
  const [open, setOpen] = useState(false);
  const name = part.tool || part.name || "tool";
  const status = part.state?.status || (part.error ? "error" : "done");
  const input = part.state?.input ?? part.input;
  const output = part.state?.output ?? part.output ?? part.state?.error ?? part.error;

  const statusColor =
    status === "error" || status === "failed"
      ? "text-red-400 border-red-900/60 bg-red-950/30"
      : status === "running" || status === "pending"
        ? "text-amber-300 border-amber-800/60 bg-amber-950/20"
        : "text-zinc-300 border-zinc-800 bg-zinc-900/60";

  return (
    <div className={`rounded-lg border text-xs my-1.5 ${statusColor}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left"
      >
        {open ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
        <Wrench className="w-3.5 h-3.5 shrink-0 opacity-75" />
        <span className="font-mono font-medium truncate">{name}</span>
        {part.state?.title && (
          <span className="text-zinc-400 truncate">— {part.state.title}</span>
        )}
        <span className="ml-auto text-[10px] uppercase tracking-wider opacity-70">
          {status}
        </span>
      </button>
      {open && (
        <div className="px-2.5 pb-2.5 pt-1 border-t border-zinc-800/70 space-y-2">
          {input !== undefined && (
            <div>
              <div className="text-[10px] uppercase text-zinc-500 mb-0.5">Input</div>
              <pre className="bg-zinc-950 p-2 rounded overflow-x-auto text-[11px] max-h-48">
                {typeof input === "string" ? input : JSON.stringify(input, null, 2)}
              </pre>
            </div>
          )}
          {output !== undefined && (
            <div>
              <div className="text-[10px] uppercase text-zinc-500 mb-0.5">Output</div>
              <pre className="bg-zinc-950 p-2 rounded overflow-x-auto text-[11px] max-h-60 whitespace-pre-wrap break-words">
                {typeof output === "string"
                  ? output.slice(0, 4000)
                  : JSON.stringify(output, null, 2).slice(0, 4000)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ReasoningPart({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/40 text-xs my-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-zinc-400 hover:text-zinc-200"
      >
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        <Brain className="w-3.5 h-3.5 text-purple-400" />
        <span>Razonamiento ({text.length} chars)</span>
      </button>
      {open && (
        <div className="px-3 pb-2.5 text-zinc-400 whitespace-pre-wrap border-t border-zinc-800/60 pt-2 max-h-64 overflow-y-auto">
          {text}
        </div>
      )}
    </div>
  );
}

export function MessageView({ msg }: { msg: OpenCodeMessage }) {
  if (msg.type === "idle") {
    return null;
  }

  if (msg.type === "user") {
    const text =
      typeof msg.text === "string"
        ? msg.text
        : typeof msg.content === "string"
          ? msg.content
          : Array.isArray(msg.content)
            ? msg.content
                .filter((p) => p.type === "text" && p.text)
                .map((p) => p.text)
                .join("\n")
            : "";

    if (!text.trim()) return null;

    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] sm:max-w-[78%] rounded-2xl rounded-br-sm bg-emerald-600/20 border border-emerald-500/30 px-3.5 py-2.5 text-sm text-zinc-100 whitespace-pre-wrap break-words">
          {text}
        </div>
      </div>
    );
  }

  if (msg.type === "shell") {
    const text = typeof msg.text === "string" ? msg.text : JSON.stringify(msg.content || "");
    return (
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 text-xs font-mono text-zinc-300">
        <div className="flex items-center gap-1.5 text-zinc-400 mb-1">
          <Terminal className="w-3.5 h-3.5" /> Shell
        </div>
        <pre className="whitespace-pre-wrap break-words">{text}</pre>
      </div>
    );
  }

  if (msg.type === "assistant") {
    const parts: OpenCodeMessagePart[] = Array.isArray(msg.content)
      ? msg.content
      : typeof msg.text === "string"
        ? [{ type: "text", text: msg.text }]
        : [];

    if (parts.length === 0) return null;

    return (
      <div className="flex justify-start">
        <div className="w-full max-w-[96%] sm:max-w-[86%] rounded-2xl rounded-bl-sm bg-zinc-900 border border-zinc-800 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-[11px] text-zinc-500 mb-1.5">
            {msg.agent && (
              <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-emerald-400 font-mono">
                {msg.agent}
              </span>
            )}
            {msg.model?.id && <span className="truncate">{msg.model.id}</span>}
          </div>
          <div className="space-y-1.5">
            {parts.map((part, idx) => {
              if (part.type === "reasoning" && part.text) {
                return <ReasoningPart key={idx} text={part.text} />;
              }
              if (part.type === "text" && part.text) {
                return (
                  <div
                    key={idx}
                    className="md-body text-sm text-zinc-100 leading-relaxed break-words"
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(part.text) }}
                  />
                );
              }
              if (part.type === "tool" || part.type === "tool-call" || part.tool || part.name) {
                const toolName = part.tool || part.name || "";
                if (toolName === "question") {
                  return <QuestionToolPart key={idx} part={part} />;
                }
                return <ToolPart key={idx} part={part} />;
              }
              return null;
            })}
          </div>
        </div>
      </div>
    );
  }

  // Fallback for system/switch/compaction events
  return (
    <div className="text-center text-[11px] text-zinc-500 py-1">
      — {msg.type} —
    </div>
  );
}
