import { useState, type DragEvent as ReactDragEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Blocks,
  GitFork,
  List,
  Play,
  Plus,
  Server,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { cn } from "../lib/cn";
import {
  MIME_ATTACH,
  MIME_DETACH,
  oneLine,
  parseAttachPayload,
  parseDetachPayload,
  type AttachPayload,
  type DetachPayload,
} from "../lib/dnd";
import {
  stdioCommandLine,
  type Agent,
  type AgentDraft,
  type McpServer,
  type McpTool,
} from "../lib/types";
import type {
  ProviderRuntimeDefaults,
  ProviderSettingsByModel,
} from "../lib/modelProviders";
import type { Finding } from "../lib/validate";
import AgentRunner from "./AgentRunner";
import AgentTopologyGraph from "./AgentTopologyGraph";
import { Badge, Button, IconButton, Segmented } from "./ui";

type CanvasView = "list" | "graph" | "run";

type CanvasEntry =
  | { kind: "tool"; position: number; tool: McpTool }
  | { kind: "server"; position: number; server: McpServer };

type CanvasGroup = {
  server: McpServer;
  position: number;
  entries: CanvasEntry[];
};

type AgentCanvasProps = {
  className?: string;
  agent: Agent | null;
  draft: AgentDraft;
  servers: McpServer[];
  tools: McpTool[];
  providerSettings: ProviderSettingsByModel;
  onProviderDefaults: (defaults: ProviderRuntimeDefaults) => void;
  findings: Finding[];
  dirty: boolean;
  onNewAgent: () => void;
  onAttach: (payload: AttachPayload) => void;
  onDetach: (payload: DetachPayload) => void;
  onMoveTool: (toolId: string, direction: "up" | "down") => void;
  onClearServer: (serverId: string) => void;
  onClearAll: () => void;
};

function buildGroups(
  draft: AgentDraft,
  servers: McpServer[],
  tools: McpTool[],
): CanvasGroup[] {
  const serverById = new Map(servers.map((server) => [server.id, server]));
  const toolById = new Map(tools.map((tool) => [tool.id, tool]));
  const groups = new Map<string, CanvasGroup>();

  function addEntry(server: McpServer, entry: CanvasEntry) {
    const existing = groups.get(server.id);
    if (existing) {
      existing.entries.push(entry);
      existing.position = Math.min(existing.position, entry.position);
    } else {
      groups.set(server.id, { server, position: entry.position, entries: [entry] });
    }
  }

  draft.toolIds.forEach((toolId, index) => {
    const tool = toolById.get(toolId);
    const server = tool ? serverById.get(tool.server_id) : undefined;
    if (!tool || !server || server.transport !== "http") return;
    addEntry(server, { kind: "tool", position: index, tool });
  });

  draft.serverIds.forEach((serverId, index) => {
    const server = serverById.get(serverId);
    if (!server || server.transport !== "stdio") return;
    addEntry(server, { kind: "server", position: 10_000 + index, server });
  });

  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      entries: [...group.entries].sort((a, b) => a.position - b.position),
    }))
    .sort((a, b) => a.position - b.position);
}

export default function AgentCanvas({
  className,
  agent,
  draft,
  servers,
  tools,
  providerSettings,
  onProviderDefaults,
  findings,
  dirty,
  onNewAgent,
  onAttach,
  onDetach,
  onMoveTool,
  onClearServer,
  onClearAll,
}: AgentCanvasProps) {
  const [view, setView] = useState<CanvasView>("list");
  const [attachOver, setAttachOver] = useState(false);
  const [removeOver, setRemoveOver] = useState(false);

  const groups = buildGroups(draft, servers, tools);
  const toolCount = groups.reduce(
    (total, group) => total + group.entries.filter((entry) => entry.kind === "tool").length,
    0,
  );
  const serverCount = groups.length;

  function dragTypes(event: ReactDragEvent<HTMLElement>): string[] {
    return Array.from(event.dataTransfer.types);
  }

  function handleDragOver(event: ReactDragEvent<HTMLDivElement>) {
    if (!agent) return;
    if (!dragTypes(event).includes(MIME_ATTACH)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!attachOver) setAttachOver(true);
  }

  function handleDragLeave(event: ReactDragEvent<HTMLDivElement>) {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setAttachOver(false);
  }

  function handleDrop(event: ReactDragEvent<HTMLDivElement>) {
    const raw = event.dataTransfer.getData(MIME_ATTACH);
    if (!raw) return;
    event.preventDefault();
    setAttachOver(false);
    const payload = parseAttachPayload(raw);
    if (payload) onAttach(payload);
  }

  function handleRemoveDragOver(event: ReactDragEvent<HTMLDivElement>) {
    if (!dragTypes(event).includes(MIME_DETACH)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    if (!removeOver) setRemoveOver(true);
  }

  function handleRemoveDragLeave(event: ReactDragEvent<HTMLDivElement>) {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setRemoveOver(false);
  }

  function handleRemoveDrop(event: ReactDragEvent<HTMLDivElement>) {
    const raw = event.dataTransfer.getData(MIME_DETACH);
    if (!raw) return;
    event.preventDefault();
    event.stopPropagation();
    setRemoveOver(false);
    const payload = parseDetachPayload(raw);
    if (payload) onDetach(payload);
  }

  if (!agent) {
    return (
      <section
        aria-label="Agent canvas"
        className={cn("studio-canvas flex min-h-0 min-w-0 flex-1 flex-col", className)}
      >
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
          <span className="flex size-11 items-center justify-center rounded-xl border border-border bg-panel">
            <Blocks className="size-5 text-muted-foreground" aria-hidden />
          </span>
          <h2 className="font-heading text-sm font-semibold text-foreground">No agent yet</h2>
          <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
            Create an agent, add the tools it needs, then test it or export a portable definition.
          </p>
          <Button variant="primary" onClick={onNewAgent}>
            <Plus className="size-3.5" aria-hidden />
            New agent
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Agent canvas"
      className={cn("studio-canvas flex min-h-0 min-w-0 flex-1 flex-col", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 bg-panel/90 px-5 py-3">
        <div className="min-w-0">
          <h2 className="truncate font-heading text-base font-semibold tracking-tight text-foreground">
            {draft.name.trim() || "Untitled agent"}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {toolCount} tool{toolCount === 1 ? "" : "s"} · {serverCount} connection
            {serverCount === 1 ? "" : "s"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<CanvasView>
            label="Canvas view"
            value={view}
            onChange={setView}
            options={[
              {
                value: "list",
                label: (
                  <>
                    <List className="size-3" aria-hidden />
                    List
                  </>
                ),
              },
              {
                value: "graph",
                label: (
                  <>
                    <GitFork className="size-3" aria-hidden />
                    Topology
                  </>
                ),
              },
              {
                value: "run",
                label: (
                  <>
                    <Play className="size-3" aria-hidden />
                    Run
                  </>
                ),
              },
            ]}
          />
          {groups.length > 0 && (
            <Button size="sm" variant="ghost" onClick={onClearAll} title="Remove all tools and servers from this agent">
              Clear
            </Button>
          )}
          {dirty ? (
            <Badge tone="warning" dot>Unsaved changes</Badge>
          ) : (
            <Badge tone="ok" dot>Saved</Badge>
          )}
        </div>
      </div>

      <div
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {view === "run" ? (
          <AgentRunner
            draft={draft}
            servers={servers}
            tools={tools}
            providerSettings={providerSettings}
            onProviderDefaults={onProviderDefaults}
          />
        ) : groups.length === 0 ? (
          <div
            className={cn(
              "studio-dot-grid flex min-h-[240px] flex-1 items-center justify-center rounded-2xl px-6 py-10 transition-all duration-150 ease-out",
              attachOver && "bg-primary/5 ring-1 ring-inset ring-primary/50",
            )}
          >
            <div className="flex w-full max-w-sm flex-col items-center rounded-2xl border border-border/80 bg-panel/90 px-8 py-7 text-center shadow-[0_8px_24px_-16px_rgba(0,0,0,0.45)] backdrop-blur-sm">
              <span className="flex size-12 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10">
                <Wrench
                  className={cn(
                    "size-5 transition-colors duration-150",
                    attachOver ? "text-primary" : "text-primary/80",
                  )}
                  aria-hidden
                />
              </span>
              <h3 className="mt-4 font-heading text-base font-semibold tracking-tight text-foreground">
                {attachOver ? "Release to add this tool" : "Add your first tool"}
              </h3>
              <p className="mt-2 max-w-xs text-xs leading-relaxed text-muted-foreground">
                Choose a tool from the Tool library. Select{" "}
                <span className="font-medium text-foreground">+</span> to attach it, or drag it onto
                this canvas.
              </p>
            </div>
          </div>
        ) : view === "graph" ? (
          <AgentTopologyGraph
            draft={draft}
            groups={groups}
            findings={findings}
            attachOver={attachOver}
            onDetach={onDetach}
          />
        ) : (
          <>
            {groups.map((group) => (
              <section
                key={group.server.id}
                data-canvas-server={group.server.id}
                aria-label={`${group.server.name} tools`}
                className="overflow-hidden rounded-xl border border-border/90 bg-panel shadow-[0_2px_10px_rgba(15,23,42,0.055)]"
              >
                <header className="flex items-center justify-between gap-2 border-b border-border/80 bg-panel-raised/60 px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-primary/15 bg-primary/10">
                      <Server className="size-3.5 text-primary" aria-hidden />
                    </span>
                    <h3 className="truncate text-[13px] font-semibold text-foreground">
                      {group.server.name}
                    </h3>
                    <Badge tone="neutral">
                      {group.server.transport === "http" ? "Remote" : "Local stdio"}
                    </Badge>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {group.entries.every((entry) => entry.kind === "server")
                        ? "config-only"
                        : `${group.entries.length} tool${group.entries.length === 1 ? "" : "s"}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => onClearServer(group.server.id)}
                      className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                    >
                      Remove all
                    </button>
                  </div>
                </header>

                <ul className="divide-y divide-border/80">
                  {group.entries.map((entry) =>
                    entry.kind === "tool" ? (
                      <li
                        key={entry.tool.id}
                        data-canvas-tool={entry.tool.id}
                        tabIndex={-1}
                        draggable
                        onDragStart={(event) => {
                          const payload: DetachPayload = { kind: "tool", toolId: entry.tool.id };
                          event.dataTransfer.setData(MIME_DETACH, JSON.stringify(payload));
                          event.dataTransfer.setData("text/plain", entry.tool.name);
                          event.dataTransfer.effectAllowed = "move";
                        }}
                        className="flex cursor-grab items-start justify-between gap-3 px-3.5 py-2.5 transition-colors duration-150 ease-out hover:bg-panel-raised active:cursor-grabbing"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-mono text-[12px] font-medium text-foreground">
                            {entry.tool.name}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {oneLine(entry.tool.description) || "No description provided."}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <IconButton
                            label={`Move ${entry.tool.name} up`}
                            className="size-6"
                            disabled={draft.toolIds.indexOf(entry.tool.id) <= 0}
                            onClick={() => onMoveTool(entry.tool.id, "up")}
                          >
                            <ArrowUp className="size-3" aria-hidden />
                          </IconButton>
                          <IconButton
                            label={`Move ${entry.tool.name} down`}
                            className="size-6"
                            disabled={
                              draft.toolIds.indexOf(entry.tool.id) === -1 ||
                              draft.toolIds.indexOf(entry.tool.id) >= draft.toolIds.length - 1
                            }
                            onClick={() => onMoveTool(entry.tool.id, "down")}
                          >
                            <ArrowDown className="size-3" aria-hidden />
                          </IconButton>
                          <IconButton
                            label={`Remove ${entry.tool.name} from ${group.server.name}`}
                            className="size-6 hover:bg-destructive/15 hover:text-destructive"
                            onClick={() => onDetach({ kind: "tool", toolId: entry.tool.id })}
                          >
                            <X className="size-3.5" aria-hidden />
                          </IconButton>
                        </div>
                      </li>
                    ) : (
                      <li
                        key={entry.server.id}
                        data-canvas-server-entry={entry.server.id}
                        tabIndex={-1}
                        draggable
                        onDragStart={(event) => {
                          const payload: DetachPayload = {
                            kind: "server",
                            serverId: entry.server.id,
                          };
                          event.dataTransfer.setData(MIME_DETACH, JSON.stringify(payload));
                          event.dataTransfer.setData("text/plain", entry.server.name);
                          event.dataTransfer.effectAllowed = "move";
                        }}
                        className="flex cursor-grab items-start justify-between gap-3 px-3.5 py-2.5 transition-colors duration-150 ease-out hover:bg-panel-raised active:cursor-grabbing"
                      >
                        <div className="min-w-0">
                          <p className="break-all font-mono text-xs text-foreground">
                            {stdioCommandLine(entry.server)}
                          </p>
                          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                            Config-only — exported as a stdio server entry.
                            {entry.server.env_var_names.length > 0
                              ? ` Env vars by name: ${entry.server.env_var_names.join(", ")}`
                              : ""}
                          </p>
                        </div>
                        <IconButton
                          label={`Remove ${entry.server.name} from the agent`}
                          className="size-6 hover:bg-destructive/15 hover:text-destructive"
                          onClick={() => onDetach({ kind: "server", serverId: entry.server.id })}
                        >
                          <X className="size-3.5" aria-hidden />
                        </IconButton>
                      </li>
                    ),
                  )}
                </ul>
              </section>
            ))}

            <div
              onDragOver={handleRemoveDragOver}
              onDragLeave={handleRemoveDragLeave}
              onDrop={handleRemoveDrop}
              className={cn(
                "sticky bottom-0 mt-auto flex w-fit max-w-full self-center items-center justify-center gap-1.5 rounded-full border border-dashed px-4 py-2 text-[11px] shadow-lg shadow-black/15 backdrop-blur-md transition-colors duration-150 ease-out",
                removeOver
                  ? "border-destructive bg-destructive/15 text-destructive"
                  : "border-border bg-panel/95 text-muted-foreground",
              )}
            >
              <Trash2 className="size-3.5" aria-hidden />
              {removeOver ? "Drop to remove from the agent" : "Drag a row here — or press its ✕ — to remove it"}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
