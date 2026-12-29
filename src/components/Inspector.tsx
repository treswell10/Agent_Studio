import { useEffect, useRef } from "react";
import {
  Braces,
  ChevronRight,
  CopyPlus,
  FileCode,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";
import { cn } from "../lib/cn";
import { DEFAULT_AGENT_MODEL, DEFAULT_MODEL_ID } from "../lib/defaults";
import {
  formatAgentModel,
  parseAgentModel,
  type ModelProvider,
  type ProviderSettings,
  type ProviderSettingsByModel,
} from "../lib/modelProviders";
import type { Agent, AgentDraft } from "../lib/types";
import type { Finding, FindingSeverity, FindingTarget } from "../lib/validate";
import {
  Badge,
  Button,
  IconButton,
  Spinner,
  inputClass,
  labelClass,
  type BadgeTone,
} from "./ui";

const MODEL_PRESETS = [
  DEFAULT_AGENT_MODEL,
  "openai:gpt-4.1",
  "anthropic:claude-sonnet-4-5",
  "google-gla:gemini-2.5-pro",
  "groq:llama-3.3-70b-versatile",
];

const INSTRUCTION_TEMPLATES: Array<{ label: string; text: string }> = [
  {
    label: "Researcher",
    text: "You are a thorough research assistant. Use the attached MCP tools to verify facts before answering, cite exact tool outputs, and state clearly if any source is unavailable.",
  },
  {
    label: "Code reviewer",
    text: "You are a senior software engineer reviewing code and architecture. Inspect files and history with your tools before commenting, prioritize correctness and security, and keep feedback concrete.",
  },
  {
    label: "Tool-strict",
    text: "Answer only using data retrieved from your attached MCP tools. Never invent parameters or fabricate results; if a tool fails or lacks data, explain the gap.",
  },
];

const SEVERITY_TONE: Record<FindingSeverity, BadgeTone> = {
  error: "error",
  warning: "warning",
  info: "info",
};

const SEVERITY_LABEL: Record<FindingSeverity, string> = {
  error: "Error",
  warning: "Warning",
  info: "Info",
};

type InspectorProps = {
  className?: string;
  agent: Agent | null;
  draft: AgentDraft;
  dirty: boolean;
  saving: boolean;
  findings: Finding[];
  findingsOpen: boolean;
  providerSettings: ProviderSettingsByModel;
  onPatch: (patch: Partial<Pick<AgentDraft, "name" | "model" | "instructions">>) => void;
  onProviderSettingsChange: (provider: ModelProvider, patch: Partial<ProviderSettings>) => void;
  onSave: () => void;
  onClose: () => void;
  onValidate: () => void;
  onFocusTarget: (target: FindingTarget) => void;
  onExport: (kind: "json" | "python" | "env") => void;
  onDuplicateAgent: () => void;
  onDeleteAgent: () => void;
};

export default function Inspector({
  className,
  agent,
  draft,
  dirty,
  saving,
  findings,
  findingsOpen,
  providerSettings,
  onPatch,
  onProviderSettingsChange,
  onSave,
  onClose,
  onValidate,
  onFocusTarget,
  onExport,
  onDuplicateAgent,
  onDeleteAgent,
}: InspectorProps) {
  const instructionsRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = instructionsRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.max(element.scrollHeight, 160)}px`;
  }, [draft.instructions, agent?.id]);

  const errorCount = findings.filter((finding) => finding.severity === "error").length;
  const approxTokens = Math.max(0, Math.ceil(draft.instructions.trim().length / 4));
  const parsedModel = parseAgentModel(draft.model || DEFAULT_AGENT_MODEL);
  const activeProviderSettings = providerSettings[parsedModel.provider];

  function changeModelProvider(provider: ModelProvider) {
    const modelId =
      provider === "groq"
        ? parsedModel.provider === "groq"
          ? parsedModel.modelId
          : DEFAULT_MODEL_ID
        : provider === "azure-openai"
          ? providerSettings["azure-openai"].deploymentName
          : parsedModel.provider === "openai-compatible"
            ? parsedModel.modelId
            : "gpt-4.1";
    onPatch({ model: formatAgentModel(provider, modelId) });
  }

  function changeModelId(modelId: string) {
    onPatch({ model: formatAgentModel(parsedModel.provider, modelId) });
    if (parsedModel.provider === "azure-openai") {
      onProviderSettingsChange("azure-openai", { deploymentName: modelId });
    }
  }

  return (
    <aside
      aria-label="Agent inspector"
      className={cn("min-h-0 min-w-0 flex-1 overflow-y-auto bg-panel", className)}
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-panel px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <h2 className="font-heading text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Inspector
          </h2>
          {agent && dirty && (
            <>
              <span className="size-1.5 rounded-full bg-accent" aria-hidden />
              <span className="sr-only">Unsaved changes</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="primary"
            onClick={onSave}
            disabled={!agent || !dirty || saving}
            title="Save agent (Ctrl+S / Cmd+S)"
          >
            {saving ? <Spinner /> : <Save className="size-3.5" aria-hidden />}
            {saving ? "Saving…" : "Save"}
          </Button>
          <IconButton
            label="Collapse inspector panel"
            className="hidden lg:inline-flex"
            onClick={onClose}
          >
            <ChevronRight className="size-4" aria-hidden />
          </IconButton>
        </div>
      </header>

      {!agent ? (
        <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-panel-raised">
            <UserRound className="size-4 text-muted-foreground" aria-hidden />
          </span>
          <p className="text-xs font-medium text-foreground">No agent selected</p>
          <p className="max-w-[220px] text-[11px] leading-relaxed text-muted-foreground">
            Create an agent from the top bar and its name, model and instructions show up here.
          </p>
        </div>
      ) : (
        <div className="space-y-4 p-4">
          <div>
            <label htmlFor="agent-name" className={labelClass}>
              Name
            </label>
            <input
              id="agent-name"
              value={draft.name}
              onChange={(event) => onPatch({ name: event.target.value })}
              className={cn(
                inputClass,
                "mt-1",
                findings.some((finding) => finding.id === "name-empty") && "border-destructive",
              )}
              placeholder="Research assistant"
              autoComplete="off"
            />
          </div>

          <div>
            <label htmlFor="agent-model-provider" className={labelClass}>
              Model provider
            </label>
            <select
              id="agent-model-provider"
              value={parsedModel.provider}
              onChange={(event) => {
                const provider = event.target.value;
                if (
                  provider === "groq" ||
                  provider === "openai-compatible" ||
                  provider === "azure-openai"
                ) {
                  changeModelProvider(provider);
                }
              }}
              className={cn(inputClass, "mt-1 cursor-pointer")}
            >
              <option value="groq">Groq</option>
              <option value="openai-compatible">OpenAI-compatible</option>
              <option value="azure-openai">Azure OpenAI</option>
            </select>

            <label htmlFor="agent-model" className={`${labelClass} mt-3`}>
              {parsedModel.provider === "azure-openai" ? "Deployment name" : "Model ID"}
            </label>
            <input
              id="agent-model"
              value={
                parsedModel.modelId ||
                (parsedModel.provider === "azure-openai"
                  ? activeProviderSettings.deploymentName
                  : "")
              }
              onChange={(event) => changeModelId(event.target.value)}
              className={cn(
                inputClass,
                "mt-1 font-mono",
                findings.some(
                  (finding) => finding.id === "model-empty" || finding.id === "model-format",
                ) && "border-destructive",
              )}
              placeholder={
                parsedModel.provider === "groq"
                  ? "openai/gpt-oss-120b"
                  : parsedModel.provider === "azure-openai"
                    ? "your Azure deployment"
                    : "gpt-4.1"
              }
              spellCheck={false}
              autoComplete="off"
            />
            <div className="mt-1.5 flex flex-wrap gap-1">
              {MODEL_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onPatch({ model: preset })}
                  className={cn(
                    "cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors",
                    draft.model.trim() === preset
                      ? "border-primary bg-primary/15 text-foreground"
                      : "border-border bg-background text-muted-foreground hover:border-muted-foreground hover:text-foreground",
                  )}
                >
                  {preset}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              Provider and model are saved with the agent. Configure its connection details below.
            </p>
            <details className="mt-3 rounded-lg border border-border bg-panel-raised/50">
              <summary className="cursor-pointer list-none px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted/40">
                Connection settings
                <span className="ml-2 truncate font-mono text-[10px] font-normal text-muted-foreground">
                  {activeProviderSettings.endpoint || "endpoint and credentials"}
                </span>
              </summary>
              <div className="space-y-3 border-t border-border p-3">
                <div>
                  <label htmlFor="agent-provider-endpoint" className={labelClass}>
                    {parsedModel.provider === "azure-openai"
                      ? "Azure resource endpoint"
                      : "API base URL"}
                  </label>
                  <input
                    id="agent-provider-endpoint"
                    type="url"
                    value={activeProviderSettings.endpoint}
                    onChange={(event) =>
                      onProviderSettingsChange(parsedModel.provider, {
                        endpoint: event.target.value,
                      })
                    }
                    placeholder={
                      parsedModel.provider === "groq"
                        ? "https://api.groq.com/openai/v1"
                        : parsedModel.provider === "azure-openai"
                          ? "https://your-resource.openai.azure.com"
                          : "https://api.openai.com/v1"
                    }
                    className={cn(inputClass, "mt-1 font-mono")}
                    spellCheck={false}
                  />
                </div>
                <div>
                  <label htmlFor="agent-provider-key" className={labelClass}>
                    API key
                  </label>
                  <input
                    id="agent-provider-key"
                    type="password"
                    autoComplete="new-password"
                    value={activeProviderSettings.apiKey}
                    onChange={(event) =>
                      onProviderSettingsChange(parsedModel.provider, {
                        apiKey: event.target.value,
                      })
                    }
                    placeholder="Optional — uses the matching .env.local key when blank"
                    className={cn(inputClass, "mt-1 font-mono")}
                    spellCheck={false}
                  />
                </div>
                {parsedModel.provider === "azure-openai" && (
                  <div>
                    <label htmlFor="agent-provider-version" className={labelClass}>
                      Azure API version
                    </label>
                    <input
                      id="agent-provider-version"
                      value={activeProviderSettings.apiVersion}
                      onChange={(event) =>
                        onProviderSettingsChange("azure-openai", {
                          apiVersion: event.target.value,
                        })
                      }
                      placeholder="2024-10-21"
                      className={cn(inputClass, "mt-1 font-mono")}
                      spellCheck={false}
                    />
                  </div>
                )}
                <p className="text-[10px] leading-relaxed text-muted-foreground">
                  API keys stay in page memory and are not saved with this agent. Set them in
                  <code className="mx-1 font-mono text-foreground">.env.local</code>
                  for persistent server-side configuration.
                </p>
              </div>
            </details>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="agent-instructions" className={labelClass}>
                Instructions / system prompt
              </label>
              <span className="font-mono text-[10px] text-muted-foreground">
                ~{approxTokens} tok
              </span>
            </div>
            <textarea
              id="agent-instructions"
              ref={instructionsRef}
              value={draft.instructions}
              onChange={(event) => onPatch({ instructions: event.target.value })}
              rows={8}
              className={cn(inputClass, "mt-1 h-auto min-h-[160px] resize-none py-2 leading-relaxed")}
              placeholder="You are a helpful assistant that…"
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                <Sparkles className="size-3" aria-hidden />
                Templates:
              </span>
              {INSTRUCTION_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => onPatch({ instructions: tpl.text })}
                  className="cursor-pointer rounded border border-border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          {/* ------------------------------ Validate ------------------------------ */}
          <section className="rounded-lg border border-border bg-panel-raised p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-xs font-medium text-foreground">Validate</h3>
                <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                  Advisory checks — never blocks saving or export.
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                aria-expanded={findingsOpen}
                onClick={onValidate}
              >
                <ShieldCheck className="size-3.5" aria-hidden />
                Validate
                {findings.length > 0 ? ` · ${findings.length} issue${findings.length === 1 ? "" : "s"}` : ""}
              </Button>
            </div>

            {findingsOpen && (
              <div className="mt-3">
                {findings.length === 0 ? (
                  <p className="rounded-md border border-accent/40 bg-accent/10 px-2.5 py-2 text-[11px] text-accent">
                    No issues — this agent is ready to export.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {findings.map((finding) => {
                      const content = (
                        <>
                          <Badge
                            tone={SEVERITY_TONE[finding.severity]}
                            className="mt-px shrink-0 uppercase tracking-wide"
                          >
                            {SEVERITY_LABEL[finding.severity]}
                          </Badge>
                          <span className="min-w-0 flex-1 break-words text-muted-foreground">
                            {finding.message}
                          </span>
                        </>
                      );
                      const target = finding.target;
                      return (
                        <li key={finding.id}>
                          {target ? (
                            <button
                              type="button"
                              onClick={() => onFocusTarget(target)}
                              title="Jump to the field or item this finding is about"
                              className="flex w-full cursor-pointer items-start gap-2 rounded-md border border-border bg-background px-2 py-1.5 text-left text-[11px] leading-snug transition-colors duration-150 ease-out hover:border-muted-foreground active:scale-[0.995]"
                            >
                              {content}
                            </button>
                          ) : (
                            <div className="flex w-full items-start gap-2 rounded-md border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] leading-snug">
                              {content}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </section>

          {/* ------------------------------- Export ------------------------------- */}
          <section className="rounded-lg border border-border bg-panel-raised p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-xs font-medium text-foreground">Export</h3>
                <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                  Reflects the on-screen state. No token, env value or key is ever included.
                </p>
              </div>
              <span
                className={cn(
                  "shrink-0 text-[11px] font-medium",
                  findings.length > 0 ? "text-amber-300" : "text-accent",
                )}
              >
                {findings.length > 0
                  ? `${findings.length} open issue${findings.length === 1 ? "" : "s"}`
                  : "No issues"}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => onExport("json")}>
                <Braces className="size-3.5" aria-hidden />
                Export JSON
              </Button>
              <Button variant="secondary" onClick={() => onExport("python")}>
                <FileCode className="size-3.5" aria-hidden />
                Export Python
              </Button>
            </div>
            {errorCount > 0 && (
              <p className="mt-2 text-[11px] leading-snug text-destructive">
                {errorCount} blocking error{errorCount === 1 ? "" : "s"} found — you can still
                export, but the definition may not run as-is.
              </p>
            )}
          </section>

          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={onDuplicateAgent}>
              <CopyPlus className="size-3.5" aria-hidden />
              Duplicate
            </Button>
            <Button variant="danger" onClick={onDeleteAgent}>
              <Trash2 className="size-3.5" aria-hidden />
              Delete agent
            </Button>
          </div>
        </div>
      )}
    </aside>
  );
}
