import { useMemo, useState } from "react";
import {
  Blocks,
  KeyRound,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  Server,
  ShieldAlert,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { cn } from "../lib/cn";
import type { DetachPayload } from "../lib/dnd";
import {
  stdioCommandLine,
  type AgentDraft,
  type McpServer,
  type McpTool,
} from "../lib/types";
import type { Finding } from "../lib/validate";
import { Badge, IconButton } from "./ui";

export type TopologyGroup = {
  server: McpServer;
  entries: Array<
    | { kind: "tool"; position: number; tool: McpTool }
    | { kind: "server"; position: number; server: McpServer }
  >;
};

type AgentTopologyGraphProps = {
  draft: AgentDraft;
  groups: TopologyGroup[];
  findings: Finding[];
  attachOver: boolean;
  onDetach: (payload: DetachPayload) => void;
};

type NodePos = { x: number; y: number };

const EDGE_REMOTE_COLOR = "oklch(0.64 0.175 256)";
const EDGE_STDIO_COLOR = "oklch(0.74 0.18 156)";
const EDGE_ERROR_COLOR = "oklch(0.65 0.21 24)";

export default function AgentTopologyGraph({
  draft,
  groups,
  findings,
  attachOver,
  onDetach,
}: AgentTopologyGraphProps) {
  const [selectedTool, setSelectedTool] = useState<McpTool | null>(null);
  const [zoom, setZoom] = useState<number>(1);

  const errorCount = findings.filter((f) => f.severity === "error").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;

  const layout = useMemo(() => {
    const serverRowHeights = groups.map((group) => {
      const count = Math.max(1, group.entries.length);
      return count * 68 + 26;
    });
    const totalHeight = Math.max(
      360,
      serverRowHeights.reduce((sum, h) => sum + h, 0) + Math.max(0, groups.length - 1) * 22 + 52,
    );

    const width = 900;
    const agentPos: NodePos = { x: 120, y: totalHeight / 2 };

    const serverNodes: Array<{
      group: TopologyGroup;
      pos: NodePos;
      tools: Array<{ tool: McpTool; pos: NodePos }>;
    }> = [];

    let cursorY = 30;
    groups.forEach((group, idx) => {
      const blockHeight = serverRowHeights[idx];
      const serverY = cursorY + blockHeight / 2;
      const serverPos: NodePos = { x: 420, y: serverY };

      const toolNodes: Array<{ tool: McpTool; pos: NodePos }> = [];
      const toolEntries = group.entries.filter(
        (e): e is { kind: "tool"; position: number; tool: McpTool } => e.kind === "tool",
      );
      toolEntries.forEach((entry, toolIdx) => {
        const toolY = cursorY + 38 + toolIdx * 68;
        toolNodes.push({ tool: entry.tool, pos: { x: 748, y: toolY } });
      });

      serverNodes.push({ group, pos: serverPos, tools: toolNodes });
      cursorY += blockHeight + 22;
    });

    return { width, totalHeight, agentPos, serverNodes };
  }, [groups]);

  function bezierPath(a: NodePos, b: NodePos): string {
    const dx = Math.abs(b.x - a.x) * 0.5;
    return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
  }

  const ringClass =
    errorCount > 0
      ? "border-destructive/75 shadow-[0_0_32px_-8px_oklch(0.65_0.21_24/0.55),0_8px_24px_-8px_rgba(0,0,0,0.6)]"
      : warningCount > 0
        ? "border-amber-400/65 shadow-[0_0_32px_-8px_oklch(0.8_0.15_80/0.45),0_8px_24px_-8px_rgba(0,0,0,0.6)]"
        : "border-primary/70 shadow-[0_0_36px_-8px_oklch(0.64_0.175_256/0.5),0_8px_24px_-8px_rgba(0,0,0,0.6)]";

  const selectedParams = useMemo(() => {
    const schema = selectedTool?.input_schema;
    if (!schema || typeof schema !== "object") return [];
    const props = schema.properties ?? {};
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    return Object.entries(props).map(([name, spec]) => ({
      name,
      type: Array.isArray(spec?.type) ? spec.type.join(" | ") : String(spec?.type ?? "any"),
      description: typeof spec?.description === "string" ? spec.description : "",
      required: required.has(name),
    }));
  }, [selectedTool]);

  return (
    <div
      className={cn(
        "studio-dot-grid relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border transition-colors duration-150",
        attachOver ? "border-primary ring-2 ring-primary/25" : "border-border/80",
      )}
    >
      {/* Top toolbar */}
      <div className="z-10 flex flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-panel/75 px-3.5 py-2 backdrop-blur-md">
        <p className="min-w-0 flex-1 text-[11px] leading-snug text-muted-foreground">
          Live architecture graph — click any tool node to inspect its input schema.
        </p>
        <div className="flex shrink-0 flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5 text-[10px] font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2 rounded-full bg-primary shadow-[0_0_8px_oklch(0.64_0.175_256)]"
                aria-hidden
              />
              Remote MCP
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2 rounded-full bg-accent shadow-[0_0_8px_oklch(0.74_0.18_156)]"
                aria-hidden
              />
              Local stdio
            </span>
          </div>
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-border/80 bg-background/85 p-0.5">
            <IconButton
              label="Zoom out"
              className="size-6"
              disabled={zoom <= 0.7}
              onClick={() => setZoom((z) => Math.max(0.7, Math.round((z - 0.1) * 10) / 10))}
            >
              <Minus className="size-3" aria-hidden />
            </IconButton>
            <span className="w-10 text-center font-mono text-[10px] text-muted-foreground">
              {Math.round(zoom * 100)}%
            </span>
            <IconButton
              label="Zoom in"
              className="size-6"
              disabled={zoom >= 1.3}
              onClick={() => setZoom((z) => Math.min(1.3, Math.round((z + 0.1) * 10) / 10))}
            >
              <Plus className="size-3" aria-hidden />
            </IconButton>
            {zoom !== 1 && (
              <IconButton label="Reset zoom" className="size-6" onClick={() => setZoom(1)}>
                <RotateCcw className="size-2.5" aria-hidden />
              </IconButton>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable graph viewport */}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <div
          className="relative mx-auto origin-top transition-transform duration-150"
          style={{
            width: layout.width,
            height: layout.totalHeight,
            transform: `scale(${zoom})`,
          }}
        >
          <svg
            viewBox={`0 0 ${layout.width} ${layout.totalHeight}`}
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden
          >
            <defs>
              <radialGradient id="agent-ambient-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor={EDGE_REMOTE_COLOR} stopOpacity="0.22" />
                <stop offset="100%" stopColor={EDGE_REMOTE_COLOR} stopOpacity="0" />
              </radialGradient>
              <linearGradient id="edge-remote-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={EDGE_REMOTE_COLOR} stopOpacity="0.95" />
                <stop offset="100%" stopColor={EDGE_REMOTE_COLOR} stopOpacity="0.55" />
              </linearGradient>
              <linearGradient id="edge-stdio-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={EDGE_STDIO_COLOR} stopOpacity="0.95" />
                <stop offset="100%" stopColor={EDGE_STDIO_COLOR} stopOpacity="0.55" />
              </linearGradient>
              <filter id="edge-glow" x="-10%" y="-20%" width="120%" height="140%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Ambient glow behind root agent */}
            <circle
              cx={layout.agentPos.x}
              cy={layout.agentPos.y}
              r={165}
              fill="url(#agent-ambient-glow)"
            />

            {layout.serverNodes.map(({ group, pos, tools }) => {
              const isStdio = group.server.transport === "stdio";
              const isErr = group.server.discovery_status === "error";
              const agentRight = { x: layout.agentPos.x + 100, y: layout.agentPos.y };
              const serverLeft = { x: pos.x - 108, y: pos.y };
              const serverRight = { x: pos.x + 108, y: pos.y };
              const edgeColor = isErr
                ? EDGE_ERROR_COLOR
                : isStdio
                  ? EDGE_STDIO_COLOR
                  : EDGE_REMOTE_COLOR;
              const pathD = bezierPath(agentRight, serverLeft);

              return (
                <g key={group.server.id}>
                  {/* Soft base edge */}
                  <path
                    d={pathD}
                    fill="none"
                    stroke={
                      isErr
                        ? EDGE_ERROR_COLOR
                        : isStdio
                          ? "url(#edge-stdio-grad)"
                          : "url(#edge-remote-grad)"
                    }
                    strokeWidth={2}
                    strokeOpacity={isErr ? 0.85 : 0.45}
                    strokeDasharray={isStdio ? "5 5" : undefined}
                    filter={isErr ? undefined : "url(#edge-glow)"}
                  />
                  {/* Animated flow pulse along remote edges */}
                  {!isErr && !isStdio && (
                    <path
                      d={pathD}
                      fill="none"
                      stroke={EDGE_REMOTE_COLOR}
                      strokeWidth={2}
                      strokeDasharray="6 18"
                      strokeLinecap="round"
                      className="animate-flow-dash"
                      opacity={0.9}
                    />
                  )}
                  {/* Port dots */}
                  <circle cx={agentRight.x} cy={agentRight.y} r={3.5} fill={edgeColor} />
                  <circle cx={serverLeft.x} cy={serverLeft.y} r={3.5} fill={edgeColor} />

                  {/* Server -> tool edges */}
                  {tools.map(({ tool, pos: toolPos }) => {
                    const toolLeft = { x: toolPos.x - 114, y: toolPos.y };
                    const td = bezierPath(serverRight, toolLeft);
                    return (
                      <g key={tool.id}>
                        <path
                          d={td}
                          fill="none"
                          stroke={EDGE_REMOTE_COLOR}
                          strokeWidth={1.75}
                          strokeOpacity={0.42}
                        />
                        <circle
                          cx={serverRight.x}
                          cy={serverRight.y}
                          r={3}
                          fill={EDGE_REMOTE_COLOR}
                          opacity={0.8}
                        />
                        <circle
                          cx={toolLeft.x}
                          cy={toolLeft.y}
                          r={3}
                          fill={EDGE_REMOTE_COLOR}
                        />
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>

          {/* Agent Root Node */}
          <div
            style={{
              left: layout.agentPos.x - 100,
              top: layout.agentPos.y - 56,
              width: 200,
            }}
            className={cn(
              "animate-fade-up absolute overflow-hidden rounded-2xl border bg-panel/95 p-3.5 backdrop-blur-md transition-shadow duration-200",
              ringClass,
            )}
          >
            <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-primary via-blue-400 to-accent" />
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-primary/35 bg-primary/15 text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]">
                <Blocks className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-foreground">
                  {draft.name.trim() || "Untitled agent"}
                </p>
                <p className="truncate font-mono text-[10px] text-muted-foreground">
                  {draft.model.trim() || "no model set"}
                </p>
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {errorCount > 0 ? (
                <Badge tone="error" dot>
                  <ShieldAlert className="size-2.5" aria-hidden />
                  {errorCount} error{errorCount === 1 ? "" : "s"}
                </Badge>
              ) : warningCount > 0 ? (
                <Badge tone="warning" dot>
                  {warningCount} warning{warningCount === 1 ? "" : "s"}
                </Badge>
              ) : (
                <Badge tone="ok" dot>
                  Ready
                </Badge>
              )}
              <Badge tone="neutral">{draft.toolIds.length} tools</Badge>
            </div>
          </div>

          {/* Server & Tool Nodes */}
          {layout.serverNodes.map(({ group, pos, tools }) => {
            const isStdio = group.server.transport === "stdio";
            const isErr = group.server.discovery_status === "error";
            return (
              <div key={group.server.id}>
                <div
                  style={{
                    left: pos.x - 108,
                    top: pos.y - 38,
                    width: 216,
                  }}
                  className={cn(
                    "animate-fade-up absolute overflow-hidden rounded-xl border bg-panel-raised/95 px-3 py-2.5 shadow-[0_8px_22px_-8px_rgba(0,0,0,0.55)] backdrop-blur-md",
                    isErr
                      ? "border-destructive/65"
                      : isStdio
                        ? "border-accent/45"
                        : "border-primary/40",
                  )}
                >
                  <div
                    className={cn(
                      "pointer-events-none absolute inset-x-0 top-0 h-[2px]",
                      isErr ? "bg-destructive" : isStdio ? "bg-accent" : "bg-primary",
                    )}
                  />
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {isStdio ? (
                        <Terminal className="size-3.5 shrink-0 text-accent" aria-hidden />
                      ) : (
                        <Server className="size-3.5 shrink-0 text-primary" aria-hidden />
                      )}
                      <p className="truncate text-xs font-semibold text-foreground">
                        {group.server.name}
                      </p>
                    </div>
                    {isStdio && (
                      <IconButton
                        label={`Remove ${group.server.name} from the agent`}
                        className="-mr-1 -mt-1 size-5 hover:bg-destructive/15 hover:text-destructive"
                        onClick={() => onDetach({ kind: "server", serverId: group.server.id })}
                      >
                        <X className="size-3" aria-hidden />
                      </IconButton>
                    )}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                    {isStdio ? stdioCommandLine(group.server) : group.server.url}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    <Badge tone={isErr ? "error" : isStdio ? "ok" : "info"}>
                      {isStdio ? "stdio config" : isErr ? "error" : "HTTPS"}
                    </Badge>
                    {group.server.auth_type === "bearer" && (
                      <Badge tone="info">
                        <KeyRound className="size-2.5" aria-hidden />
                        Bearer
                      </Badge>
                    )}
                    {isStdio && group.server.env_var_names.length > 0 && (
                      <Badge tone="neutral">
                        <Lock className="size-2.5" aria-hidden />
                        {group.server.env_var_names.length} env
                      </Badge>
                    )}
                  </div>
                </div>

                {tools.map(({ tool, pos: toolPos }) => {
                  const active = selectedTool?.id === tool.id;
                  return (
                    <div
                      key={tool.id}
                      style={{
                        left: toolPos.x - 114,
                        top: toolPos.y - 26,
                        width: 228,
                      }}
                      className={cn(
                        "animate-fade-up absolute flex items-center justify-between gap-1.5 rounded-xl border bg-panel/95 px-3 py-2 shadow-[0_6px_18px_-8px_rgba(0,0,0,0.5)] backdrop-blur-md transition-all duration-150",
                        active
                          ? "border-primary bg-primary/12 shadow-[0_0_20px_-6px_oklch(0.64_0.175_256/0.55)]"
                          : "border-border/80 hover:border-primary/50 hover:bg-panel-raised",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedTool(active ? null : tool)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                      >
                        <span
                          className={cn(
                            "flex size-6 shrink-0 items-center justify-center rounded-md border",
                            active
                              ? "border-primary/50 bg-primary/20 text-primary"
                              : "border-border/80 bg-background/80 text-primary",
                          )}
                        >
                          <Wrench className="size-3" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-[11px] font-medium text-foreground">
                            {tool.name}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {tool.description?.trim() || "Click to inspect schema"}
                          </span>
                        </span>
                      </button>
                      <IconButton
                        label={`Remove ${tool.name}`}
                        className="size-5 shrink-0 hover:bg-destructive/15 hover:text-destructive"
                        onClick={() => {
                          if (active) setSelectedTool(null);
                          onDetach({ kind: "tool", toolId: tool.id });
                        }}
                      >
                        <X className="size-3" aria-hidden />
                      </IconButton>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected tool schema drawer */}
      {selectedTool && (
        <div className="animate-fade-up border-t border-border/80 bg-panel/95 p-3.5 backdrop-blur-md">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Wrench className="size-3.5 text-primary" aria-hidden />
                <p className="truncate font-mono text-xs font-semibold text-foreground">
                  {selectedTool.name}
                </p>
                <Badge tone="neutral">{selectedParams.length} params</Badge>
              </div>
              {selectedTool.description && (
                <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                  {selectedTool.description}
                </p>
              )}
            </div>
            <IconButton label="Close schema preview" onClick={() => setSelectedTool(null)}>
              <X className="size-3.5" aria-hidden />
            </IconButton>
          </div>

          {selectedParams.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {selectedParams.map((p) => (
                <div
                  key={p.name}
                  className="rounded-lg border border-border/80 bg-background/85 px-2 py-1 text-[10px]"
                  title={p.description}
                >
                  <span className="font-mono font-medium text-foreground">{p.name}</span>
                  <span className="ml-1 font-mono text-muted-foreground">: {p.type}</span>
                  {p.required && <span className="ml-1 font-semibold text-amber-300">*</span>}
                </div>
              ))}
            </div>
          )}

          <pre className="mt-2.5 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border/80 bg-background/95 p-2.5 font-mono text-[10px] leading-relaxed text-muted-foreground">
            {JSON.stringify(selectedTool.input_schema ?? {}, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
