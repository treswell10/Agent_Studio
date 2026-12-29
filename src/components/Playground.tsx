import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  Activity,
  Bot,
  Check,
  CircleAlert,
  Copy,
  Download,
  FlaskConical,
  RotateCcw,
  Send,
  SlidersHorizontal,
  User,
  Wrench,
} from "lucide-react";
import { cn } from "../lib/cn";
import {
  DEFAULT_AGENT_MODEL,
  DEFAULT_GROQ_ENDPOINT,
  DEFAULT_MAX_TOKENS,
  DEFAULT_TEMPERATURE,
} from "../lib/defaults";
import { downloadText } from "../lib/download";
import { slugify } from "../lib/slug";
import type {
  Agent,
  AgentDraft,
  AgentServerLink,
  AgentToolLink,
  McpServer,
  McpTool,
} from "../lib/types";
import RichText from "./RichText";
import PanelResizeHandle from "./PanelResizeHandle";
import { Badge, Button, Spinner, inputClass, labelClass } from "./ui";

type ToolCallTrace = {
  id: string;
  turnIndex: number;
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

type PlaygroundMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  latencyMs?: number;
  usage?: TokenUsage | null;
  toolCalls?: Omit<ToolCallTrace, "id" | "turnIndex">[];
};

type RuntimeStatus = {
  configured: boolean;
  provider: string;
  endpoint: string;
  model: string;
  agentModel: string;
  temperature: number;
  maxTokens: number;
  providerDefaults?: {
    groq: { endpoint: string };
    openaiCompatible: { endpoint: string; configured: boolean };
    azureOpenAI: {
      endpoint: string;
      deploymentName: string;
      apiVersion: string;
      configured: boolean;
    };
  };
};

type ModelProvider = "groq" | "openai-compatible" | "azure-openai";
type ProviderSettings = {
  endpoint: string;
  apiKey: string;
  apiVersion: string;
};

type PlaygroundProps = {
  agents: Agent[];
  selectedAgentId: string | null;
  currentDraft: AgentDraft;
  servers: McpServer[];
  tools: McpTool[];
  agentTools: AgentToolLink[];
  agentServers: AgentServerLink[];
};

type PlaygroundPanelSide = "config" | "trace";

const PLAYGROUND_PANEL_DIVIDER_WIDTH = 8;
const PLAYGROUND_CHAT_MIN_WIDTH = 360;
const PLAYGROUND_PANEL_WIDTHS = {
  config: { min: 260, max: 560 },
  trace: { min: 260, max: 480 },
};

const DEFAULT_PROVIDER_SETTINGS: Record<ModelProvider, ProviderSettings> = {
  groq: { endpoint: DEFAULT_GROQ_ENDPOINT, apiKey: "", apiVersion: "" },
  "openai-compatible": { endpoint: "https://api.openai.com/v1", apiKey: "", apiVersion: "" },
  "azure-openai": { endpoint: "", apiKey: "", apiVersion: "2024-10-21" },
};

const MODEL_PROVIDER_LABELS: Record<ModelProvider, string> = {
  groq: "Groq",
  "openai-compatible": "OpenAI-compatible",
  "azure-openai": "Azure OpenAI",
};

const MODEL_PRESETS: Record<ModelProvider, string[]> = {
  groq: ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
  "openai-compatible": ["gpt-4.1", "gpt-4.1-mini"],
  "azure-openai": [],
};

function parseAgentModel(raw: string): {
  provider: ModelProvider;
  modelId: string;
  deploymentName: string;
} {
  const model = raw.trim();
  const separator = model.indexOf(":");
  if (separator <= 0) {
    return { provider: "openai-compatible", modelId: model, deploymentName: "" };
  }

  const modelProvider = model.slice(0, separator).toLowerCase();
  const modelId = model.slice(separator + 1).trim();
  if (modelProvider === "groq") {
    return { provider: "groq", modelId, deploymentName: "" };
  }
  if (modelProvider === "azure" || modelProvider === "azure-openai") {
    return { provider: "azure-openai", modelId: "", deploymentName: modelId };
  }
  return { provider: "openai-compatible", modelId, deploymentName: "" };
}

const STARTER_PROMPTS = [
  "What tools do you have access to, and how should I use you?",
  "Look up the latest Pydantic AI docs for creating an Agent with MCP tools.",
  "Summarize the difference between temperature 0.2 and 0.9 in 3 concise bullets.",
  "Explain how to call an OpenAI-compatible model endpoint with fetch.",
];

export default function Playground({
  agents,
  selectedAgentId,
  currentDraft,
  servers,
  tools,
  agentTools,
  agentServers,
}: PlaygroundProps) {
  const [sourceAgentId, setSourceAgentId] = useState<string>(selectedAgentId ?? "custom");
  const initialModel = parseAgentModel(currentDraft.model || DEFAULT_AGENT_MODEL);
  const [provider, setProvider] = useState<ModelProvider>(initialModel.provider);
  const [modelIds, setModelIds] = useState<Record<ModelProvider, string>>(() => ({
    groq:
      initialModel.provider === "groq"
        ? initialModel.modelId
        : MODEL_PRESETS.groq[0],
    "openai-compatible":
      initialModel.provider === "openai-compatible"
        ? initialModel.modelId
        : MODEL_PRESETS["openai-compatible"][0],
    "azure-openai": "",
  }));
  const model = modelIds[provider];
  const [deploymentName, setDeploymentName] = useState<string>(initialModel.deploymentName);
  const [providerSettings, setProviderSettings] =
    useState<Record<ModelProvider, ProviderSettings>>(DEFAULT_PROVIDER_SETTINGS);
  const [instructions, setInstructions] = useState<string>(currentDraft.instructions);
  const [temperature, setTemperature] = useState<number>(DEFAULT_TEMPERATURE);
  const [maxTokens, setMaxTokens] = useState<number>(DEFAULT_MAX_TOKENS);
  const [enabledToolIds, setEnabledToolIds] = useState<string[]>(currentDraft.toolIds);

  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusTick, setStatusTick] = useState(0);
  const [messages, setMessages] = useState<PlaygroundMessage[]>([]);
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [mobilePanel, setMobilePanel] = useState<"chat" | "config" | "trace">("chat");
  const [configWidth, setConfigWidth] = useState(360);
  const [traceWidth, setTraceWidth] = useState(360);
  const [workspaceWidth, setWorkspaceWidth] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);

  function resizePanel(side: PlaygroundPanelSide, requestedWidth: number) {
    const bounds = PLAYGROUND_PANEL_WIDTHS[side];
    const gridWidth = workspaceRef.current?.getBoundingClientRect().width ?? window.innerWidth;
    const availableWidth =
      gridWidth -
      PLAYGROUND_CHAT_MIN_WIDTH -
      PLAYGROUND_PANEL_DIVIDER_WIDTH * 2;
    const otherWidth = side === "config" ? traceWidth : configWidth;
    const maxWidth = Math.max(bounds.min, Math.min(bounds.max, availableWidth - otherWidth));
    const nextWidth = Math.max(bounds.min, Math.min(maxWidth, requestedWidth));

    if (side === "config") setConfigWidth(nextWidth);
    else setTraceWidth(nextWidth);
  }

  function updateCurrentProviderSettings(patch: Partial<ProviderSettings>) {
    setProviderSettings((previous) => ({
      ...previous,
      [provider]: { ...previous[provider], ...patch },
    }));
  }

  function updateCurrentModel(value: string) {
    setModelIds((previous) => ({ ...previous, [provider]: value }));
  }

  function selectProvider(value: string) {
    if (value === "groq" || value === "openai-compatible" || value === "azure-openai") {
      setProvider(value);
    }
  }

  const serverById = useMemo(() => new Map(servers.map((s) => [s.id, s])), [servers]);
  const remoteTools = useMemo(
    () =>
      tools.filter((tool) => {
        const server = serverById.get(tool.server_id);
        return Boolean(server && server.transport === "http" && server.url);
      }),
    [tools, serverById],
  );

  // Check local runtime status on mount.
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
          const providerDefaults = data.providerDefaults;
          if (providerDefaults) {
            setProviderSettings((previous) => ({
              ...previous,
              groq: {
                ...previous.groq,
                endpoint:
                  previous.groq.endpoint === DEFAULT_GROQ_ENDPOINT
                    ? providerDefaults.groq.endpoint
                    : previous.groq.endpoint,
              },
              "openai-compatible": {
                ...previous["openai-compatible"],
                endpoint:
                  previous["openai-compatible"].endpoint === "https://api.openai.com/v1"
                    ? providerDefaults.openaiCompatible.endpoint
                    : previous["openai-compatible"].endpoint,
              },
              "azure-openai": {
                ...previous["azure-openai"],
                endpoint:
                  previous["azure-openai"].endpoint ||
                  providerDefaults.azureOpenAI.endpoint,
                apiVersion:
                  previous["azure-openai"].apiVersion === "2024-10-21"
                    ? providerDefaults.azureOpenAI.apiVersion
                    : previous["azure-openai"].apiVersion,
              },
            }));
            setDeploymentName(
              (previous) => previous || providerDefaults.azureOpenAI.deploymentName,
            );
          } else {
            setProviderSettings((previous) => ({
              ...previous,
              groq: {
                ...previous.groq,
                endpoint:
                  previous.groq.endpoint === DEFAULT_GROQ_ENDPOINT
                    ? data.endpoint
                    : previous.groq.endpoint,
              },
            }));
          }
          setTemperature(data.temperature);
          setMaxTokens(data.maxTokens);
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
  }, [statusTick]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    function fitPanelsToViewport() {
      if (window.innerWidth < 1024) return;
      const gridWidth = workspaceRef.current?.getBoundingClientRect().width;
      if (!gridWidth) return;
      setWorkspaceWidth((current) => (current === gridWidth ? current : gridWidth));

      let overflow =
        configWidth +
        traceWidth -
        (gridWidth - PLAYGROUND_CHAT_MIN_WIDTH - PLAYGROUND_PANEL_DIVIDER_WIDTH * 2);
      if (overflow <= 0) return;

      const nextTraceWidth = Math.max(
        PLAYGROUND_PANEL_WIDTHS.trace.min,
        traceWidth - overflow,
      );
      overflow -= traceWidth - nextTraceWidth;
      const nextConfigWidth = Math.max(
        PLAYGROUND_PANEL_WIDTHS.config.min,
        configWidth - overflow,
      );

      if (nextTraceWidth !== traceWidth) setTraceWidth(nextTraceWidth);
      if (nextConfigWidth !== configWidth) setConfigWidth(nextConfigWidth);
    }

    fitPanelsToViewport();
    window.addEventListener("resize", fitPanelsToViewport);
    return () => window.removeEventListener("resize", fitPanelsToViewport);
  }, [configWidth, traceWidth]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, running]);

  function loadAgentConfig(agentId: string) {
    setSourceAgentId(agentId);
    setError(null);
    if (agentId === "custom") return;

    if (agentId === selectedAgentId) {
      loadModelConfig(currentDraft.model.trim() || DEFAULT_AGENT_MODEL);
      setInstructions(currentDraft.instructions);
      setEnabledToolIds([...currentDraft.toolIds]);
      return;
    }

    const found = agents.find((a) => a.id === agentId);
    if (!found) return;
    loadModelConfig(found.model.trim() || DEFAULT_AGENT_MODEL);
    setInstructions(found.instructions);
    const linkedIds = agentTools
      .filter((link) => link.agent_id === found.id)
      .sort((a, b) => a.position - b.position)
      .map((link) => link.tool_id);
    setEnabledToolIds(linkedIds);
  }

  function resetToDefaults() {
    loadAgentConfig(sourceAgentId);
    setTemperature(status?.temperature ?? DEFAULT_TEMPERATURE);
    setMaxTokens(status?.maxTokens ?? DEFAULT_MAX_TOKENS);
  }

  function loadModelConfig(rawModel: string) {
    const parsed = parseAgentModel(rawModel || DEFAULT_AGENT_MODEL);
    setProvider(parsed.provider);
    setModelIds((previous) => ({
      ...previous,
      [parsed.provider]:
        parsed.modelId || previous[parsed.provider] || MODEL_PRESETS[parsed.provider][0] || "",
    }));
    setDeploymentName(parsed.deploymentName);
  }

  function toggleTool(toolId: string) {
    setEnabledToolIds((prev) =>
      prev.includes(toolId) ? prev.filter((id) => id !== toolId) : [...prev, toolId],
    );
  }

  const activeAgentName = useMemo(() => {
    if (sourceAgentId === selectedAgentId) return currentDraft.name.trim() || "Untitled agent";
    const found = agents.find((a) => a.id === sourceAgentId);
    return found?.name.trim() || "Custom playground";
  }, [agents, currentDraft.name, selectedAgentId, sourceAgentId]);

  const attachedStdioCount = useMemo(() => {
    if (sourceAgentId === selectedAgentId) return currentDraft.serverIds.length;
    return agentServers.filter((link) => link.agent_id === sourceAgentId).length;
  }, [agentServers, currentDraft.serverIds.length, selectedAgentId, sourceAgentId]);

  const selectedToolSpecs = useMemo(
    () =>
      remoteTools
        .filter((tool) => enabledToolIds.includes(tool.id))
        .map((tool) => {
          const server = serverById.get(tool.server_id)!;
          return {
            serverUrl: server.url!,
            serverName: server.name,
            name: tool.name,
            description: tool.description,
            inputSchema: tool.input_schema,
          };
        }),
    [enabledToolIds, remoteTools, serverById],
  );

  const allTraces = useMemo<ToolCallTrace[]>(() => {
    const rows: ToolCallTrace[] = [];
    messages.forEach((msg, msgIdx) => {
      (msg.toolCalls ?? []).forEach((tc, tcIdx) => {
        rows.push({
          ...tc,
          id: `${msg.id}-${tcIdx}`,
          turnIndex: msgIdx + 1,
        });
      });
    });
    return rows;
  }, [messages]);

  const sessionTotals = useMemo(() => {
    let totalTokens = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let lastLatencyMs: number | null = null;
    for (const msg of messages) {
      if (msg.role !== "assistant") continue;
      if (typeof msg.latencyMs === "number") lastLatencyMs = msg.latencyMs;
      if (msg.usage) {
        promptTokens += msg.usage.prompt_tokens ?? 0;
        completionTokens += msg.usage.completion_tokens ?? 0;
        totalTokens += msg.usage.total_tokens ?? 0;
      }
    }
    return { totalTokens, promptTokens, completionTokens, lastLatencyMs };
  }, [messages]);

  async function sendPrompt(text: string) {
    const trimmed = text.trim();
    if (!trimmed || running) return;
    setError(null);

    const userMsg: PlaygroundMessage = {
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
          endpoint,
          apiKey: providerSettings[provider].apiKey,
          model: provider === "azure-openai" ? deploymentName.trim() : model.trim(),
          deploymentName: provider === "azure-openai" ? deploymentName.trim() : undefined,
          apiVersion:
            provider === "azure-openai" ? providerSettings[provider].apiVersion : undefined,
          instructions,
          temperature,
          maxTokens,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
          tools: selectedToolSpecs,
        }),
      });
      const elapsed = Math.round(performance.now() - started);
      const payload = (await res.json().catch(() => null)) as {
        reply?: string;
        model?: string;
        usage?: TokenUsage | null;
        toolCalls?: Omit<ToolCallTrace, "id" | "turnIndex">[];
        error?: string;
      } | null;

      if (!res.ok) {
        throw new Error(payload?.error ?? `Playground request failed (HTTP ${res.status}).`);
      }

      const assistantMsg: PlaygroundMessage = {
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
      setError(err instanceof Error ? err.message : "Failed to run playground prompt.");
    } finally {
      setRunning(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void sendPrompt(input);
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendPrompt(input);
    }
  }

  async function copyMessage(id: string, content: string) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      /* ignore clipboard error */
    }
  }

  function exportTranscript() {
    const payload = {
      exportedAt: new Date().toISOString(),
      agent: activeAgentName,
      provider,
      endpoint,
      model: provider === "azure-openai" ? deploymentName.trim() : model.trim(),
      apiVersion:
        provider === "azure-openai" ? providerSettings[provider].apiVersion : undefined,
      temperature,
      maxTokens,
      instructions,
      enabledTools: selectedToolSpecs.map((t) => ({ server: t.serverName, name: t.name })),
      messages,
    };
    downloadText(
      `${slugify(activeAgentName, "playground")}.transcript.json`,
      JSON.stringify(payload, null, 2),
      "application/json",
    );
  }

  const activeProviderSettings = providerSettings[provider];
  const endpoint =
    activeProviderSettings.endpoint.trim() ||
    (provider === "groq" ? status?.endpoint ?? DEFAULT_GROQ_ENDPOINT : "");
  const activeModel = provider === "azure-openai" ? deploymentName.trim() : model.trim();
  const providerConfigured =
    provider === "groq"
      ? Boolean(status?.configured || activeProviderSettings.apiKey.trim())
      : provider === "azure-openai"
        ? Boolean(
            endpoint &&
              deploymentName.trim() &&
            (activeProviderSettings.apiKey.trim() ||
              status?.providerDefaults?.azureOpenAI.configured) &&
              activeProviderSettings.apiVersion.trim(),
          )
        : Boolean(endpoint);
  const providerStatusLabel = statusError
    ? "Runner offline"
    : provider === "groq" && !status
      ? "Checking…"
      : providerConfigured
        ? provider === "groq"
          ? "Groq ready"
          : `${MODEL_PROVIDER_LABELS[provider]} set`
        : provider === "groq"
          ? "Add Groq API key"
          : provider === "azure-openai"
            ? "Configure Azure"
            : "Set API URL";
  const gridWidth =
    workspaceWidth || workspaceRef.current?.getBoundingClientRect().width || window.innerWidth;
  const availablePanelWidth =
    gridWidth - PLAYGROUND_CHAT_MIN_WIDTH - PLAYGROUND_PANEL_DIVIDER_WIDTH * 2;
  const configMaxWidth = Math.max(
    PLAYGROUND_PANEL_WIDTHS.config.min,
    Math.min(
      PLAYGROUND_PANEL_WIDTHS.config.max,
      availablePanelWidth - traceWidth,
    ),
  );
  const traceMaxWidth = Math.max(
    PLAYGROUND_PANEL_WIDTHS.trace.min,
    Math.min(
      PLAYGROUND_PANEL_WIDTHS.trace.max,
      availablePanelWidth - configWidth,
    ),
  );
  const gridTemplateColumns = [
    `${configWidth}px`,
    `${PLAYGROUND_PANEL_DIVIDER_WIDTH}px`,
    `minmax(${PLAYGROUND_CHAT_MIN_WIDTH}px, 1fr)`,
    `${PLAYGROUND_PANEL_DIVIDER_WIDTH}px`,
    `${traceWidth}px`,
  ].join(" ");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Mobile pane switch */}
      <div className="flex shrink-0 items-center justify-center gap-1 border-b border-border bg-panel px-3 py-1.5 lg:hidden">
        {(["config", "chat", "trace"] as const).map((pane) => (
          <button
            key={pane}
            type="button"
            onClick={() => setMobilePanel(pane)}
            className={cn(
              "cursor-pointer rounded-md px-3 py-1 text-[11px] font-medium capitalize transition-colors",
              mobilePanel === pane
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {pane === "trace" ? `Trace (${allTraces.length})` : pane}
          </button>
        ))}
      </div>

      <div
        ref={workspaceRef}
        className="flex min-h-0 flex-1 flex-col lg:grid"
        style={{ gridTemplateColumns }}
      >
        {/* ----------------------- Left: Playground config ----------------------- */}
        <aside
          aria-label="Playground configuration"
          className={cn(
            "min-h-0 flex-1 overflow-y-auto border-b border-border bg-panel lg:block lg:border-b-0 lg:border-r",
            mobilePanel === "config" ? "block" : "hidden lg:block",
          )}
        >
          <header className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-panel px-4 py-2.5">
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="size-3.5 text-primary" aria-hidden />
              <h2 className="font-heading text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Parameters
              </h2>
            </div>
            <Button size="sm" variant="ghost" onClick={resetToDefaults} title="Reset to agent defaults">
              <RotateCcw className="size-3" aria-hidden />
              Reset
            </Button>
          </header>

          <div className="space-y-4 p-4">
            <div>
              <label htmlFor="pg-agent" className={labelClass}>
                Agent preset
              </label>
              <select
                id="pg-agent"
                value={sourceAgentId}
                onChange={(e) => loadAgentConfig(e.target.value)}
                className={cn(inputClass, "mt-1 cursor-pointer")}
              >
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name.trim() || "Untitled agent"}
                    {agent.id === selectedAgentId ? " (active)" : ""}
                  </option>
                ))}
                <option value="custom">Custom session</option>
              </select>
              {attachedStdioCount > 0 && (
                <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
                  {attachedStdioCount} local stdio server{attachedStdioCount === 1 ? "" : "s"}{" "}
                  attached (config-only; remote HTTPS tools execute live here).
                </p>
              )}
            </div>

            <section className="space-y-3 rounded-xl border border-border bg-background/65 p-3">
              <div>
                <label htmlFor="pg-provider" className={labelClass}>
                  Model provider
                </label>
                <select
                  id="pg-provider"
                  value={provider}
                  onChange={(event) => selectProvider(event.target.value)}
                  className={cn(inputClass, "mt-1 cursor-pointer")}
                >
                  <option value="groq">Groq</option>
                  <option value="openai-compatible">OpenAI-compatible API</option>
                  <option value="azure-openai">Azure OpenAI</option>
                </select>
                <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                  OpenAI-compatible supports OpenAI, OpenRouter, Ollama, LM Studio, vLLM, and
                  compatible gateways. Native Anthropic/Gemini APIs need a compatible gateway.
                </p>
              </div>

              <div>
                <label htmlFor="pg-endpoint" className={labelClass}>
                  {provider === "azure-openai" ? "Resource endpoint" : "API base URL"}
                </label>
                <input
                  id="pg-endpoint"
                  type="url"
                  value={activeProviderSettings.endpoint}
                  onChange={(event) => updateCurrentProviderSettings({ endpoint: event.target.value })}
                  placeholder={
                    provider === "groq"
                      ? DEFAULT_GROQ_ENDPOINT
                      : provider === "azure-openai"
                        ? "https://your-resource.openai.azure.com"
                        : "https://api.openai.com/v1"
                  }
                  className={cn(inputClass, "mt-1 font-mono")}
                  spellCheck={false}
                />
              </div>

              <div>
                <label htmlFor="pg-api-key" className={labelClass}>
                  API key
                </label>
                <input
                  id="pg-api-key"
                  type="password"
                  autoComplete="new-password"
                  value={activeProviderSettings.apiKey}
                  onChange={(event) => updateCurrentProviderSettings({ apiKey: event.target.value })}
                  placeholder={
                    provider === "groq"
                      ? "Optional — uses .env.local when blank"
                      : provider === "azure-openai"
                        ? "Optional — uses AZURE_OPENAI_API_KEY when set"
                        : "Optional — uses OPENAI_API_KEY when set"
                  }
                  className={cn(inputClass, "mt-1 font-mono")}
                  spellCheck={false}
                />
                <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                  A key entered here stays in page memory and is sent only to your local runner. It
                  is never saved to your account.
                </p>
              </div>

              {provider === "azure-openai" && (
                <>
                  <div>
                    <label htmlFor="pg-deployment" className={labelClass}>
                      Deployment name
                    </label>
                    <input
                      id="pg-deployment"
                      value={deploymentName}
                      onChange={(event) => setDeploymentName(event.target.value)}
                      placeholder="your Azure deployment"
                      className={cn(inputClass, "mt-1 font-mono")}
                      spellCheck={false}
                    />
                  </div>
                  <div>
                    <label htmlFor="pg-api-version" className={labelClass}>
                      API version
                    </label>
                    <input
                      id="pg-api-version"
                      value={activeProviderSettings.apiVersion}
                      onChange={(event) =>
                        updateCurrentProviderSettings({ apiVersion: event.target.value })
                      }
                      placeholder="2024-10-21"
                      className={cn(inputClass, "mt-1 font-mono")}
                      spellCheck={false}
                    />
                  </div>
                </>
              )}
            </section>

            {provider !== "azure-openai" && (
              <div>
                <label htmlFor="pg-model" className={labelClass}>
                  Model ID
                </label>
                <input
                  id="pg-model"
                  value={model}
                  onChange={(event) => updateCurrentModel(event.target.value)}
                  placeholder={provider === "groq" ? "openai/gpt-oss-120b" : "gpt-4.1"}
                  className={cn(inputClass, "mt-1 font-mono")}
                  spellCheck={false}
                />
                {MODEL_PRESETS[provider].length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {MODEL_PRESETS[provider].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => updateCurrentModel(preset)}
                        className={cn(
                          "cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors",
                          model.trim() === preset
                            ? "border-primary bg-primary/15 text-foreground"
                            : "border-border bg-background text-muted-foreground hover:border-muted-foreground hover:text-foreground",
                        )}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="pg-temp" className={labelClass}>
                  Temperature
                </label>
                <span className="font-mono text-[11px] text-foreground">
                  {temperature.toFixed(1)}
                </span>
              </div>
              <input
                id="pg-temp"
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={temperature}
                onChange={(e) => setTemperature(Number(e.target.value))}
                className="studio-slider mt-2 w-full"
              />
              <div className="mt-0.5 flex justify-between text-[10px] text-muted-foreground">
                <span>Precise</span>
                <span>Balanced</span>
                <span>Creative</span>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="pg-max-tokens" className={labelClass}>
                  Max tokens
                </label>
                <span className="font-mono text-[11px] text-foreground">{maxTokens}</span>
              </div>
              <input
                id="pg-max-tokens"
                type="range"
                min={100}
                max={4000}
                step={50}
                value={maxTokens}
                onChange={(e) => setMaxTokens(Number(e.target.value))}
                className="studio-slider mt-2 w-full"
              />
            </div>

            <div>
              <label htmlFor="pg-instructions" className={labelClass}>
                System prompt
              </label>
              <textarea
                id="pg-instructions"
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                rows={5}
                placeholder="You are a helpful assistant…"
                className={cn(inputClass, "mt-1 h-auto min-h-[110px] resize-y py-2 leading-relaxed")}
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <span className={labelClass}>
                  Live MCP tools ({selectedToolSpecs.length}/{remoteTools.length})
                </span>
                <div className="flex items-center gap-1.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setEnabledToolIds(remoteTools.map((t) => t.id))}
                    className="cursor-pointer text-muted-foreground hover:text-foreground"
                  >
                    All
                  </button>
                  <span className="text-border">·</span>
                  <button
                    type="button"
                    onClick={() => setEnabledToolIds([])}
                    className="cursor-pointer text-muted-foreground hover:text-foreground"
                  >
                    None
                  </button>
                </div>
              </div>
              {remoteTools.length === 0 ? (
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  No remote HTTPS MCP tools discovered yet.
                </p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {remoteTools.map((tool) => {
                    const server = serverById.get(tool.server_id);
                    const checked = enabledToolIds.includes(tool.id);
                    return (
                      <li key={tool.id}>
                        <label
                          className={cn(
                            "flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 transition-colors",
                            checked
                              ? "border-primary/50 bg-primary/10"
                              : "border-border bg-background hover:border-muted-foreground",
                          )}
                        >
                          <input
                            id={`pg-tool-${tool.id}`}
                            name={`pg-tool-${tool.name}`}
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleTool(tool.id)}
                            className="mt-0.5 accent-primary"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-mono text-[11px] text-foreground">
                              {tool.name}
                            </p>
                            <p className="truncate text-[10px] text-muted-foreground">
                              {server?.name ?? "Remote server"}
                            </p>
                          </div>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </aside>
        <PanelResizeHandle
          label="Playground parameters"
          side="left"
          width={configWidth}
          minWidth={PLAYGROUND_PANEL_WIDTHS.config.min}
          maxWidth={configMaxWidth}
          onResize={(width) => resizePanel("config", width)}
        />

        {/* ------------------------- Center: Chat arena ------------------------- */}
        <section
          aria-label="Playground chat"
          className={cn(
            "min-h-0 flex-1 flex-col bg-background lg:flex",
            mobilePanel === "chat" ? "flex" : "hidden lg:flex",
          )}
        >
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <FlaskConical className="size-4 shrink-0 text-primary" aria-hidden />
              <h1 className="truncate font-heading text-sm font-semibold text-foreground">
                Playground
              </h1>
              <Badge tone={statusError ? "error" : providerConfigured ? "ok" : "neutral"} dot>
                {providerStatusLabel}
              </Badge>
              <code className="hidden truncate font-mono text-[10px] text-muted-foreground sm:inline">
                {activeModel || "Choose a model"}
              </code>
            </div>
            <div className="flex items-center gap-1.5">
              {messages.length > 0 && (
                <>
                  <Button size="sm" variant="secondary" onClick={exportTranscript}>
                    <Download className="size-3.5" aria-hidden />
                    Export
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={running}
                    onClick={() => {
                      setMessages([]);
                      setError(null);
                    }}
                  >
                    Clear
                  </Button>
                </>
              )}
            </div>
          </header>

          {statusError && (
            <div
              role="alert"
              className="m-4 flex items-start justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <div className="flex items-start gap-2">
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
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

          <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
            {messages.length === 0 ? (
              <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-4 text-center">
                <span className="flex size-13 items-center justify-center rounded-2xl border border-primary/35 bg-gradient-to-br from-primary/20 to-accent/10 shadow-[0_0_32px_-8px_oklch(0.64_0.175_256/0.5)]">
                  <Bot className="size-6 text-primary" aria-hidden />
                </span>
                <div>
                  <h2 className="font-heading text-base font-semibold tracking-tight text-foreground">
                    Test {activeAgentName}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Experiment with model, temperature, max tokens, system prompt, and live MCP
                    tools without changing your saved agent definition.
                  </p>
                </div>
                <div className="grid w-full gap-2 sm:grid-cols-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={running || Boolean(statusError)}
                      onClick={() => void sendPrompt(prompt)}
                      className="cursor-pointer rounded-xl border border-border/80 bg-panel/90 p-3 text-left text-[11px] leading-relaxed text-muted-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] transition-all duration-150 hover:border-primary/60 hover:bg-panel-raised hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-4">
                {messages.map((msg) => (
                  <article
                    key={msg.id}
                    className={cn(
                      "animate-fade-up flex gap-3",
                      msg.role === "user" ? "justify-end" : "justify-start",
                    )}
                  >
                    {msg.role === "assistant" && (
                      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-primary/10">
                        <Bot className="size-3.5 text-primary" aria-hidden />
                      </span>
                    )}
                    <div
                      className={cn(
                        "max-w-[85%] rounded-2xl border px-3.5 py-2.5 text-xs leading-relaxed shadow-sm",
                        msg.role === "user"
                          ? "border-primary/40 bg-primary/15 text-foreground"
                          : "border-border/85 bg-panel/95 text-foreground",
                      )}
                    >
                      {msg.role === "assistant" ? (
                        <RichText content={msg.content} />
                      ) : (
                        <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                      )}
                      {msg.role === "assistant" && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border/70 pt-1.5 text-[10px] text-muted-foreground">
                          {typeof msg.latencyMs === "number" && (
                            <span className="font-mono">{msg.latencyMs} ms</span>
                          )}
                          {msg.usage?.total_tokens !== undefined && (
                            <span className="font-mono">{msg.usage.total_tokens} tok</span>
                          )}
                          {msg.toolCalls && msg.toolCalls.length > 0 && (
                            <span className="inline-flex items-center gap-1 font-mono text-accent">
                              <Wrench className="size-2.5" aria-hidden />
                              {msg.toolCalls.length} tool call
                              {msg.toolCalls.length === 1 ? "" : "s"}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => void copyMessage(msg.id, msg.content)}
                            className="ml-auto inline-flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="size-3 text-accent" aria-hidden />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="size-3" aria-hidden />
                                Copy
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                    {msg.role === "user" && (
                      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-border bg-panel-raised">
                        <User className="size-3.5 text-muted-foreground" aria-hidden />
                      </span>
                    )}
                  </article>
                ))}

                {running && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Spinner className="size-3.5" />
                    <span>Running {activeModel || "model"}…</span>
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                  >
                    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>{error}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          <form
            onSubmit={handleSubmit}
            className="shrink-0 border-t border-border bg-panel p-3 sm:px-6"
          >
            <div className="mx-auto flex max-w-3xl items-end gap-2">
              <textarea
                id="pg-prompt"
                name="prompt"
                aria-label="Playground prompt"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                rows={2}
                placeholder="Type a prompt… (Enter to send, Shift+Enter for newline)"
                disabled={running || Boolean(statusError)}
                className="min-h-[44px] max-h-36 min-w-0 flex-1 resize-none rounded-xl border border-border/90 bg-background/90 px-3 py-2 text-xs leading-relaxed text-foreground shadow-[inset_0_1px_2px_rgba(0,0,0,0.22)] placeholder:text-muted-foreground/60 focus:border-primary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:opacity-50"
              />
              <Button
                type="submit"
                variant="primary"
                disabled={running || !input.trim() || Boolean(statusError)}
                className="h-11 shrink-0 px-4"
              >
                {running ? <Spinner /> : <Send className="size-3.5" aria-hidden />}
                Send
              </Button>
            </div>
          </form>
        </section>
        <PanelResizeHandle
          label="Playground trace and metrics"
          side="right"
          width={traceWidth}
          minWidth={PLAYGROUND_PANEL_WIDTHS.trace.min}
          maxWidth={traceMaxWidth}
          onResize={(width) => resizePanel("trace", width)}
        />

        {/* ---------------------- Right: Telemetry & trace ---------------------- */}
        <aside
          aria-label="Run metrics and tool trace"
          className={cn(
            "min-h-0 flex-1 overflow-y-auto border-l border-border bg-panel lg:block",
            mobilePanel === "trace" ? "block" : "hidden lg:block",
          )}
        >
          <header className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-panel px-4 py-2.5">
            <div className="flex items-center gap-1.5">
              <Activity className="size-3.5 text-accent" aria-hidden />
              <h2 className="font-heading text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Trace &amp; Metrics
              </h2>
            </div>
            <span className="font-mono text-[10px] text-muted-foreground">
              {allTraces.length} call{allTraces.length === 1 ? "" : "s"}
            </span>
          </header>

          <div className="space-y-4 p-4">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-border bg-background p-2.5">
                <p className="text-[10px] text-muted-foreground">Last latency</p>
                <p className="mt-0.5 font-mono text-sm font-medium text-foreground">
                  {sessionTotals.lastLatencyMs !== null ? `${sessionTotals.lastLatencyMs} ms` : "—"}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-background p-2.5">
                <p className="text-[10px] text-muted-foreground">Total tokens</p>
                <p className="mt-0.5 font-mono text-sm font-medium text-foreground">
                  {sessionTotals.totalTokens > 0 ? sessionTotals.totalTokens : "—"}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-background p-2.5">
                <p className="text-[10px] text-muted-foreground">Prompt tok</p>
                <p className="mt-0.5 font-mono text-xs text-foreground">
                  {sessionTotals.promptTokens > 0 ? sessionTotals.promptTokens : "—"}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-background p-2.5">
                <p className="text-[10px] text-muted-foreground">Completion tok</p>
                <p className="mt-0.5 font-mono text-xs text-foreground">
                  {sessionTotals.completionTokens > 0 ? sessionTotals.completionTokens : "—"}
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-border bg-panel-raised p-2.5 text-[10px] leading-relaxed text-muted-foreground">
              <p className="font-medium text-foreground">Active endpoint</p>
              <p className="mt-0.5 break-all font-mono">{endpoint}</p>
              <p className="mt-1 font-mono">
                temp {temperature.toFixed(1)} · max {maxTokens} tok
              </p>
            </div>

            <div>
              <h3 className={labelClass}>MCP Tool Calls</h3>
              {allTraces.length === 0 ? (
                <p className="mt-1.5 rounded-lg border border-dashed border-border px-3 py-5 text-center text-[11px] text-muted-foreground">
                  Tool calls and outputs will appear here when the agent invokes an MCP tool.
                </p>
              ) : (
                <ol className="mt-2 space-y-2">
                  {allTraces.map((trace) => (
                    <li
                      key={trace.id}
                      className={cn(
                        "rounded-lg border bg-background p-2.5 text-[11px]",
                        trace.error ? "border-destructive/40" : "border-border",
                      )}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="inline-flex min-w-0 items-center gap-1 font-mono font-medium text-foreground">
                          <Wrench
                            className={cn(
                              "size-3 shrink-0",
                              trace.error ? "text-destructive" : "text-accent",
                            )}
                            aria-hidden
                          />
                          <span className="truncate">{trace.toolName}</span>
                        </span>
                        <Badge tone={trace.error ? "error" : "neutral"}>
                          {trace.serverName}
                        </Badge>
                      </div>
                      <p className="mt-1.5 text-[10px] font-medium text-muted-foreground">
                        Arguments
                      </p>
                      <pre className="mt-0.5 max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/80 bg-panel p-1.5 font-mono text-[10px] leading-relaxed text-foreground">
                        {JSON.stringify(trace.args, null, 2)}
                      </pre>
                      <p className="mt-1.5 text-[10px] font-medium text-muted-foreground">
                        {trace.error ? "Error" : "Result preview"}
                      </p>
                      <pre className="mt-0.5 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/80 bg-panel p-1.5 font-mono text-[10px] leading-relaxed text-muted-foreground">
                        {trace.resultPreview}
                      </pre>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

