import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Bot,
  CircleAlert,
  Play,
  RotateCcw,
  Send,
  User,
  Wrench,
} from "lucide-react";
import { cn } from "../lib/cn";
import {
  DEFAULT_AGENT_MODEL,
  DEFAULT_MAX_TOKENS,
  DEFAULT_TEMPERATURE,
} from "../lib/defaults";
import {
  parseAgentModel,
  type ModelProvider,
  type ProviderRuntimeDefaults,
  type ProviderSettingsByModel,
} from "../lib/modelProviders";
import type { AgentDraft, McpServer, McpTool } from "../lib/types";
import RichText from "./RichText";
import { Badge, Button, Spinner } from "./ui";

type ToolCallTrace = {
  serverName: string;
  toolName: string;
  args: Record<string, unknown>;
  resultPreview: string;
  error?: string;
};

type TokenUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

type ChatEntry = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  latencyMs?: number;
  usage?: TokenUsage | null;
  toolCalls?: ToolCallTrace[];
};

type RuntimeStatus = {
  configured: boolean;
  provider: string;
  endpoint: string;
  model: string;
  agentModel: string;
  temperature: number;
  maxTokens: number;
  providerDefaults?: ProviderRuntimeDefaults;
};

type AgentRunnerProps = {
  draft: AgentDraft;
  servers: McpServer[];
  tools: McpTool[];
  providerSettings: ProviderSettingsByModel;
  onProviderDefaults: (defaults: ProviderRuntimeDefaults) => void;
};

const QUICK_PROMPTS = [
  "What tools do you have and how can you help me?",
  "Look up the latest docs for Pydantic AI agents using your tools.",
  "Give me a quick 3-bullet summary of how Groq works with OpenAI-compatible APIs.",
];

const MODEL_PROVIDER_LABELS: Record<ModelProvider, string> = {
  groq: "Groq",
  "openai-compatible": "OpenAI-compatible",
  "azure-openai": "Azure OpenAI",
};

export default function AgentRunner({
  draft,
  servers,
  tools,
  providerSettings,
  onProviderDefaults,
}: AgentRunnerProps) {
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusTick, setStatusTick] = useState(0);
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const parsedModel = parseAgentModel(draft.model || DEFAULT_AGENT_MODEL);
  const provider = parsedModel.provider;
  const modelId = parsedModel.modelId;
  const activeProviderSettings = providerSettings[provider];
  const deploymentName =
    provider === "azure-openai"
      ? modelId || activeProviderSettings.deploymentName
      : "";

  const attachedRemoteTools = useMemo(() => {
    const serverById = new Map(servers.map((s) => [s.id, s]));
    const toolById = new Map(tools.map((t) => [t.id, t]));
    return draft.toolIds
      .map((id) => toolById.get(id))
      .filter((t): t is McpTool => Boolean(t))
      .map((tool) => {
        const server = serverById.get(tool.server_id);
        if (!server || server.transport !== "http" || !server.url) return null;
        return {
          serverUrl: server.url,
          serverName: server.name,
          name: tool.name,
          description: tool.description,
          inputSchema: tool.input_schema,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [draft.toolIds, servers, tools]);

  useEffect(() => {
    let cancelled = false;
    setStatusError(null);
    fetch("/api/agent/status", { cache: "no-store" })
      .then(async (res) => {
        const contentType = res.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          throw new Error(
            "Restart `npm run dev` (or `npm run preview`) so Vite loads the new /api/agent/status middleware, then click Retry.",
          );
        }
        if (!res.ok) throw new Error(`Local runner returned HTTP ${res.status}.`);
        const data = (await res.json()) as RuntimeStatus;
        if (!cancelled) {
          setStatus(data);
          if (data.providerDefaults) onProviderDefaults(data.providerDefaults);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setStatusError(
            err instanceof Error && err.message
              ? err.message
              : "Local runner unavailable — start the app with `npm run dev` or `npm run preview`.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [onProviderDefaults, statusTick]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, running]);

  async function sendPrompt(text: string) {
    const trimmed = text.trim();
    if (!trimmed || running) return;
    setError(null);

    const userMsg: ChatEntry = {
      id: `${Date.now()}-u`,
      role: "user",
      content: trimmed,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput("");
    setRunning(true);

    const started = performance.now();
    try {
      const res = await fetch("/api/agent/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          endpoint: activeProviderSettings.endpoint,
          apiKey: activeProviderSettings.apiKey,
          model: provider === "azure-openai" ? deploymentName.trim() : modelId.trim(),
          deploymentName: provider === "azure-openai" ? deploymentName.trim() : undefined,
          apiVersion:
            provider === "azure-openai" ? activeProviderSettings.apiVersion : undefined,
          instructions: draft.instructions,
          temperature: status?.temperature ?? DEFAULT_TEMPERATURE,
          maxTokens: status?.maxTokens ?? DEFAULT_MAX_TOKENS,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
          tools: attachedRemoteTools,
        }),
      });
      const elapsed = Math.round(performance.now() - started);
      const payload = (await res.json().catch(() => null)) as {
        reply?: string;
        model?: string;
        usage?: TokenUsage | null;
        toolCalls?: ToolCallTrace[];
        error?: string;
      } | null;

      if (!res.ok) {
        throw new Error(payload?.error ?? `Agent run failed (HTTP ${res.status}).`);
      }

      const assistantMsg: ChatEntry = {
        id: `${Date.now()}-a`,
        role: "assistant",
        content: payload?.reply || "(empty response)",
        model: payload?.model,
        latencyMs: elapsed,
        usage: payload?.usage ?? null,
        toolCalls: payload?.toolCalls ?? [],
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run agent.");
    } finally {
      setRunning(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void sendPrompt(input);
  }

  const effectiveModel = provider === "azure-openai" ? deploymentName.trim() : modelId.trim();
  const effectiveEndpoint = activeProviderSettings.endpoint;
  const providerConfigured =
    provider === "groq"
      ? Boolean(status?.configured || activeProviderSettings.apiKey.trim())
      : provider === "azure-openai"
        ? Boolean(
            effectiveEndpoint &&
              deploymentName.trim() &&
              activeProviderSettings.apiVersion.trim() &&
              (activeProviderSettings.apiKey.trim() ||
                status?.providerDefaults?.azureOpenAI.configured),
          )
        : Boolean(
            effectiveEndpoint ||
              activeProviderSettings.apiKey.trim() ||
              status?.providerDefaults?.openaiCompatible.configured,
          );
  const effectiveTemp = status?.temperature ?? DEFAULT_TEMPERATURE;
  const effectiveMaxTokens = status?.maxTokens ?? DEFAULT_MAX_TOKENS;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={statusError ? "error" : providerConfigured ? "ok" : "neutral"} dot>
            {statusError
              ? "Runner offline"
              : providerConfigured
                ? `${MODEL_PROVIDER_LABELS[provider]} ready`
                : "Configure model"}
          </Badge>
          <code className="font-mono text-[10px] text-foreground">{effectiveModel}</code>
          <span className="font-mono text-[10px] text-muted-foreground">
            temp {effectiveTemp} · max {effectiveMaxTokens} tok · {attachedRemoteTools.length} MCP
            tool{attachedRemoteTools.length === 1 ? "" : "s"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden truncate font-mono text-[10px] text-muted-foreground xl:inline">
            {effectiveEndpoint}
          </span>
          {messages.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setMessages([]);
                setError(null);
              }}
              disabled={running}
            >
              <RotateCcw className="size-3" aria-hidden />
              Reset
            </Button>
          )}
        </div>
      </div>

      {statusError && (
        <div
          role="alert"
          className="m-3 flex items-start justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] leading-relaxed text-destructive"
        >
          <div className="flex items-start gap-2">
            <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>{statusError}</span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            className="shrink-0"
            onClick={() => setStatusTick((n) => n + 1)}
          >
            Retry
          </Button>
        </div>
      )}

      {!statusError && status && !providerConfigured && (
        <div
          role="alert"
          className="m-3 flex items-start gap-2 rounded-md border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200"
        >
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            No server-side provider key was detected. Configure a key in Inspector → Model →
            Connection settings or in <code>.env.local</code>.
          </span>
        </div>
      )}

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-3 text-center">
            <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-background">
              <Play className="size-4 text-primary" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-medium text-foreground">
                Run &ldquo;{draft.name.trim() || "Untitled agent"}&rdquo; live
              </p>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                Provider configuration is managed in the Inspector. Attached remote MCP tools are
                callable during the run.
              </p>
            </div>
            <div className="flex max-w-lg flex-wrap justify-center gap-1.5">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={running || Boolean(statusError)}
                  onClick={() => void sendPrompt(prompt)}
                  className="cursor-pointer rounded-md border border-border bg-background px-2.5 py-1.5 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={cn(
                "animate-fade-up flex gap-2.5",
                msg.role === "user" ? "justify-end" : "justify-start",
              )}
            >
              {msg.role === "assistant" && (
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10">
                  <Bot className="size-3.5 text-primary" aria-hidden />
                </span>
              )}
              <div
                className={cn(
                  "max-w-[85%] space-y-2 rounded-2xl border px-3.5 py-2.5 text-xs leading-relaxed shadow-sm",
                  msg.role === "user"
                    ? "border-primary/40 bg-primary/15 text-foreground"
                    : "border-border/85 bg-background/95 text-foreground",
                )}
              >
                {msg.toolCalls && msg.toolCalls.length > 0 && (
                  <div className="space-y-1 border-b border-border/80 pb-2">
                    {msg.toolCalls.map((call, idx) => (
                      <div
                        key={`${msg.id}-tc-${idx}`}
                        className="rounded-md border border-border/80 bg-panel px-2 py-1 text-[10px]"
                      >
                        <div className="flex items-center gap-1.5 font-mono text-muted-foreground">
                          <Wrench className="size-3 text-accent" aria-hidden />
                          <span className="text-foreground">{call.toolName}</span>
                          <span>({call.serverName})</span>
                          {call.error && <span className="text-destructive">· error</span>}
                        </div>
                        <p className="mt-0.5 break-all font-mono text-[10px] text-muted-foreground">
                          {JSON.stringify(call.args)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
                {msg.role === "assistant" ? (
                  <>
                    <RichText content={msg.content} />
                    {(typeof msg.latencyMs === "number" || msg.usage?.total_tokens !== undefined) && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-1.5 font-mono text-[10px] text-muted-foreground">
                        {typeof msg.latencyMs === "number" && <span>{msg.latencyMs} ms</span>}
                        {msg.usage?.total_tokens !== undefined && (
                          <span>{msg.usage.total_tokens} tok</span>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                )}
              </div>
              {msg.role === "user" && (
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-panel-raised">
                  <User className="size-3.5 text-muted-foreground" aria-hidden />
                </span>
              )}
            </div>
          ))
        )}

        {running && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="size-3.5" />
            <span>Running {effectiveModel}…</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] leading-relaxed text-destructive"
          >
            <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-border bg-panel-raised p-2.5"
      >
        <input
          id="runner-prompt"
          name="prompt"
          aria-label="Agent prompt"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask your agent something…"
          disabled={running || Boolean(statusError)}
          className="h-9 min-w-0 flex-1 rounded-lg border border-border/90 bg-background/90 px-3 text-xs text-foreground shadow-[inset_0_1px_2px_rgba(0,0,0,0.22)] placeholder:text-muted-foreground/60 focus:border-primary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:opacity-50"
        />
        <Button
          type="submit"
          size="sm"
          variant="primary"
          disabled={running || !input.trim() || Boolean(statusError)}
          className="h-9 px-3"
        >
          {running ? <Spinner /> : <Send className="size-3.5" aria-hidden />}
          Send
        </Button>
      </form>
    </div>
  );
}
