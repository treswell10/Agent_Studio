import {
  useState,
  type DragEvent as ReactDragEvent,
  type FormEvent,
} from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { MIME_ATTACH, oneLine, type AttachPayload } from "../lib/dnd";
import { DEFAULT_REMOTE_SERVERS } from "../lib/defaultTools";
import { normalizeUrlForCompare } from "../lib/serverUrl";
import { cn } from "../lib/cn";
import { stdioCommandLine, type JsonSchema, type McpServer, type McpTool } from "../lib/types";
import { Badge, Button, IconButton, Spinner, inputClass, type BadgeTone } from "./ui";

type PaletteRailProps = {
  className?: string;
  servers: McpServer[];
  tools: McpTool[];
  attachedToolIds: string[];
  attachedServerIds: string[];
  hasAgent: boolean;
  discovering: Record<string, boolean>;
  onAddServer: () => void;
  onClose: () => void;
  onEditServer: (server: McpServer) => void;
  onRefreshDiscovery: (serverId: string) => void;
  onDeleteServer: (server: McpServer) => void;
  onStoreToken: (
    serverId: string,
    token: string | null,
  ) => Promise<{ ok: boolean; message?: string }>;
  onToggleTool: (toolId: string) => void;
  onToggleServer: (serverId: string) => void;
  onAttachManyTools: (toolIds: string[]) => void;
  onDetachManyTools: (toolIds: string[]) => void;
  onLoadDefaults: () => void;
  seedingDefaults: boolean;
};

function statusOf(
  server: McpServer,
  toolCount: number,
  pending: boolean,
): { tone: BadgeTone; label: string; spinner?: boolean } {
  if (pending) return { tone: "info", label: "Discovering…", spinner: true };
  if (server.transport === "stdio") return { tone: "neutral", label: "Config-only" };
  if (server.discovery_status === "ok") {
    return { tone: "ok", label: `Ready · ${toolCount} tool${toolCount === 1 ? "" : "s"}` };
  }
  if (server.discovery_status === "error") return { tone: "error", label: "Discovery failed" };
  return { tone: "neutral", label: "Not discovered yet" };
}

export default function PaletteRail({
  className,
  servers,
  tools,
  attachedToolIds,
  attachedServerIds,
  hasAgent,
  discovering,
  onAddServer,
  onClose,
  onEditServer,
  onRefreshDiscovery,
  onDeleteServer,
  onStoreToken,
  onToggleTool,
  onToggleServer,
  onAttachManyTools,
  onDetachManyTools,
  onLoadDefaults,
  seedingDefaults,
}: PaletteRailProps) {
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "attached" | "unattached">("all");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [tokenEditorFor, setTokenEditorFor] = useState<string | null>(null);
  const [tokenValue, setTokenValue] = useState("");
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const needle = query.trim().toLowerCase();
  const toolCountByServer = new Map<string, number>();
  tools.forEach((tool) => {
    toolCountByServer.set(tool.server_id, (toolCountByServer.get(tool.server_id) ?? 0) + 1);
  });

  const remoteReady = servers.filter(
    (server) => server.transport === "http" && server.discovery_status === "ok",
  );
  const stdioServers = servers.filter((server) => server.transport === "stdio");
  const matchesFilterMode = (attached: boolean) =>
    filterMode === "all" || (filterMode === "attached" ? attached : !attached);
  const matchingStdio = stdioServers.filter((server) => {
    if (!matchesFilterMode(attachedServerIds.includes(server.id))) return false;
    if (needle === "") return true;
    return (
      server.name.toLowerCase().includes(needle) ||
      stdioCommandLine(server).toLowerCase().includes(needle)
    );
  });
  const hasMatchingRemoteTools = remoteReady.some((server) =>
    tools.some(
      (tool) =>
        tool.server_id === server.id &&
        matchesFilterMode(attachedToolIds.includes(tool.id)) &&
        (needle === "" ||
          tool.name.toLowerCase().includes(needle) ||
          (tool.description ?? "").toLowerCase().includes(needle)),
    ),
  );
  const hasPaletteItems = remoteReady.length > 0 || stdioServers.length > 0;
  const registeredUrls = new Set(
    servers
      .filter((s) => s.transport === "http" && s.url)
      .map((s) => normalizeUrlForCompare(s.url as string)),
  );
  const hasMissingDefaults = DEFAULT_REMOTE_SERVERS.some(
    (spec) => !registeredUrls.has(normalizeUrlForCompare(spec.url)),
  );

  function openTokenEditor(serverId: string) {
    setTokenEditorFor(serverId);
    setTokenValue("");
    setTokenError(null);
  }

  function closeTokenEditor() {
    setTokenEditorFor(null);
    setTokenValue("");
    setTokenError(null);
  }

  async function submitToken(event: FormEvent<HTMLFormElement>, serverId: string) {
    event.preventDefault();
    const token = tokenValue.trim();
    if (token === "") {
      setTokenError("Paste the bearer token — it goes straight to the server and is never shown again.");
      return;
    }
    setTokenBusy(true);
    setTokenError(null);
    const result = await onStoreToken(serverId, token);
    setTokenBusy(false);
    if (result.ok) {
      // Clear the field immediately: the token must not linger anywhere.
      closeTokenEditor();
    } else {
      setTokenError(result.message ?? "We couldn't save that token — try again.");
    }
  }

  async function clearToken(serverId: string) {
    setTokenBusy(true);
    setTokenError(null);
    const result = await onStoreToken(serverId, null);
    setTokenBusy(false);
    if (result.ok) {
      closeTokenEditor();
    } else {
      setTokenError(result.message ?? "We couldn't clear that token — try again.");
    }
  }

  function startDrag(event: ReactDragEvent<HTMLElement>, payload: AttachPayload) {
    event.dataTransfer.setData(MIME_ATTACH, JSON.stringify(payload));
    event.dataTransfer.setData("text/plain", payload.kind === "tool" ? "MCP tool" : "MCP server");
    event.dataTransfer.effectAllowed = "copy";
  }

  return (
    <div className={cn("min-h-0 min-w-0 flex-1 overflow-y-auto bg-panel", className)}>
      {/* ------------------------------ Server registry ------------------------------ */}
      <section aria-labelledby="connections-heading">
        <header className="flex items-center justify-between gap-2 px-3 pb-2 pt-3">
          <div className="flex min-w-0 items-center gap-2">
            <h2
              id="connections-heading"
              className="font-heading text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground"
            >
              Connections
            </h2>
            <span className="rounded-full border border-border/80 bg-background/70 px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
              {servers.length}
            </span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            aria-label="Add connection"
            title="Add connection"
            onClick={onAddServer}
          >
            <Plus className="size-3.5" aria-hidden />
            Add
          </Button>
          <IconButton
            label="Collapse connections panel"
            className="hidden lg:inline-flex"
            onClick={onClose}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </IconButton>
        </header>

        {servers.length === 0 ? (
          <div className="mx-3 mb-3 rounded-xl border border-dashed border-border/80 bg-background/45 px-3 py-4 text-center">
            <Server className="mx-auto mb-1.5 size-4 text-muted-foreground" aria-hidden />
            <p className="text-xs font-medium text-foreground">No connections yet</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              Connect a tool source to discover its capabilities, or start with a curated set of
              public connections.
            </p>
            <Button
              size="sm"
              variant="secondary"
              className="mt-3"
              disabled={seedingDefaults}
              onClick={onLoadDefaults}
            >
              {seedingDefaults ? <Spinner /> : <Sparkles className="size-3.5" aria-hidden />}
              {seedingDefaults ? "Preparing connections…" : "Add starter connections"}
            </Button>
          </div>
        ) : (
          <ul className="space-y-2 px-3 pb-3">
            {servers.map((server) => {
              const pending = Boolean(discovering[server.id]);
              const toolCount = toolCountByServer.get(server.id) ?? 0;
              const status = statusOf(server, toolCount, pending);
              const tokenOpen = tokenEditorFor === server.id;
              return (
                <li
                  key={server.id}
                  data-server-row={server.id}
                  tabIndex={-1}
                  className="rounded-lg border border-border/80 bg-panel-raised p-2.5 outline-none transition-colors duration-150 ease-out hover:border-primary/45 focus-visible:border-primary"
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-foreground">{server.name}</p>
                      <p
                        className="mt-0.5 truncate font-mono text-[11px] leading-snug text-muted-foreground"
                        title={server.transport === "http" ? server.url ?? "" : stdioCommandLine(server)}
                      >
                        {server.transport === "http" ? server.url : stdioCommandLine(server)}
                      </p>
                    </div>
                    <div className="-mr-1 -mt-1 flex shrink-0 items-center">
                      {server.transport === "http" && (
                        <IconButton
                          label={
                            pending
                              ? `Discovering ${server.name}`
                              : `Refresh discovery for ${server.name}`
                          }
                          disabled={pending}
                          onClick={() => onRefreshDiscovery(server.id)}
                        >
                          {pending ? (
                            <Spinner />
                          ) : (
                            <RefreshCw className="size-3.5" aria-hidden />
                          )}
                        </IconButton>
                      )}
                      {server.transport === "http" && (
                        <IconButton
                          label={
                            server.auth_type === "bearer"
                              ? `Rotate or clear the bearer token for ${server.name}`
                              : `Add a bearer token for ${server.name}`
                          }
                          aria-expanded={tokenOpen}
                          onClick={() => (tokenOpen ? closeTokenEditor() : openTokenEditor(server.id))}
                        >
                          <KeyRound className="size-3.5" aria-hidden />
                        </IconButton>
                      )}
                      <IconButton
                        label={`Edit ${server.name}`}
                        disabled={pending}
                        onClick={() => onEditServer(server)}
                      >
                        <Pencil className="size-3.5" aria-hidden />
                      </IconButton>
                      <IconButton
                        label={`Delete ${server.name}`}
                        className="hover:bg-destructive/15 hover:text-destructive"
                        onClick={() => onDeleteServer(server)}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </IconButton>
                    </div>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Badge tone="neutral">
                      {server.transport === "http" ? "remote" : "local stdio"}
                    </Badge>
                    <Badge tone={status.tone}>
                      {status.spinner && <Spinner className="size-2.5" />}
                      {status.label}
                    </Badge>
                    {server.auth_type === "bearer" && <Badge tone="info">Bearer ••••</Badge>}
                  </div>

                  {server.discovery_status === "error" && server.discovery_error && !pending && (
                    <p className="mt-1.5 flex items-start gap-1 text-[11px] leading-snug text-destructive">
                      <CircleAlert className="mt-px size-3 shrink-0" aria-hidden />
                      <span className="break-words">{server.discovery_error}</span>
                    </p>
                  )}

                  {tokenOpen && (
                    <form
                      onSubmit={(event) => void submitToken(event, server.id)}
                      className="mt-2 rounded-md border border-border bg-background p-2"
                    >
                      <label
                        htmlFor={`token-${server.id}`}
                        className="block text-[11px] font-medium text-muted-foreground"
                      >
                        Bearer token for {server.name}
                      </label>
                      <input
                        id={`token-${server.id}`}
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={tokenValue}
                        onChange={(event) => setTokenValue(event.target.value)}
                        placeholder="Paste the token"
                        className={cn(inputClass, "mt-1 font-mono")}
                      />
                      <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
                        Sent straight to the server-side secret store. It is never shown again and
                        never saved in this browser.
                      </p>
                      {tokenError && (
                        <p role="alert" className="mt-1 text-[11px] leading-snug text-destructive">
                          {tokenError}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Button type="submit" size="sm" variant="primary" disabled={tokenBusy}>
                          {tokenBusy && <Spinner />}
                          Save token
                        </Button>
                        {server.auth_type === "bearer" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={tokenBusy}
                            onClick={() => void clearToken(server.id)}
                          >
                            Clear token
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={closeTokenEditor}>
                          Cancel
                        </Button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* --------------------------------- Tool palette --------------------------------- */}
      <section aria-labelledby="palette-heading" className="border-t border-primary/15">
        <header className="flex items-center justify-between gap-2 px-3 pb-1.5 pt-3">
          <h2
            id="palette-heading"
            className="font-heading text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground"
          >
            Tool library
          </h2>
          <div className="flex items-center gap-2">
            {hasMissingDefaults && (
              <button
                type="button"
                disabled={seedingDefaults}
                onClick={onLoadDefaults}
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-primary transition-colors hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {seedingDefaults ? <Spinner className="size-2.5" /> : <Sparkles className="size-2.5" aria-hidden />}
                Add defaults
              </button>
            )}
            <span className="font-mono text-[10px] text-muted-foreground">
              {tools.length} tool{tools.length === 1 ? "" : "s"}
            </span>
          </div>
        </header>

        <div className="space-y-1.5 px-3 pb-2">
          <label htmlFor="tool-search" className="sr-only">
            Filter tools by name or description
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              id="tool-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search tools… (press /)"
              className={cn(inputClass, "pl-7 pr-7")}
              autoComplete="off"
            />
            {query !== "" && (
              <button
                type="button"
                aria-label="Clear tool filter"
                onClick={() => setQuery("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground transition-colors duration-150 hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </div>
          {hasPaletteItems && (
            <div className="flex items-center gap-1" role="group" aria-label="Filter by attachment">
              {(["all", "attached", "unattached"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={filterMode === mode}
                  onClick={() => setFilterMode(mode)}
                  className={cn(
                    "cursor-pointer rounded px-2 py-0.5 text-[10px] font-medium capitalize transition-colors",
                    filterMode === mode
                      ? "bg-panel-raised text-foreground ring-1 ring-border"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {mode}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="px-3 pb-4">
          {!hasPaletteItems ? (
            <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-[11px] leading-relaxed text-muted-foreground">
              {servers.length === 0
                ? "Connect a source to discover tools, then add the ones your agent needs."
                : "No tools discovered yet. Refresh a connection or add a local source."}
            </p>
          ) : (
            <div className="space-y-3">
              {remoteReady.map((server) => {
                const allServerTools = tools.filter((tool) => tool.server_id === server.id);
                const serverTools = allServerTools
                  .filter((tool) => matchesFilterMode(attachedToolIds.includes(tool.id)))
                  .filter((tool) => {
                    if (needle === "") return true;
                    return (
                      tool.name.toLowerCase().includes(needle) ||
                      (tool.description ?? "").toLowerCase().includes(needle)
                    );
                  });
                if ((needle !== "" || filterMode !== "all") && serverTools.length === 0) return null;

                const isCollapsed = needle === "" && filterMode === "all" && Boolean(collapsed[server.id]);
                const allCount = toolCountByServer.get(server.id) ?? 0;
                const serverToolIds = allServerTools.map((t) => t.id);
                const allAttached =
                  serverToolIds.length > 0 &&
                  serverToolIds.every((id) => attachedToolIds.includes(id));

                return (
                  <div key={server.id} data-server-row={server.id}>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        onClick={() =>
                          setCollapsed((prev) => ({ ...prev, [server.id]: !prev[server.id] }))
                        }
                        className="-ml-1 flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-left transition-colors duration-150 ease-out hover:bg-muted"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        ) : (
                          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        )}
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                          {server.name}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {serverTools.length !== allCount
                            ? `${serverTools.length} of ${allCount}`
                            : allCount}
                        </span>
                      </button>
                      {hasAgent && serverToolIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            allAttached
                              ? onDetachManyTools(serverToolIds)
                              : onAttachManyTools(serverToolIds)
                          }
                          className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          {allAttached ? "Clear" : "Add all"}
                        </button>
                      )}
                    </div>

                    {!isCollapsed && (
                      <ul className="mt-1 space-y-1.5">
                        {serverTools.length === 0 ? (
                          <li className="rounded-md border border-dashed border-border px-2.5 py-2 text-[11px] text-muted-foreground">
                            No tools on this server matched your filter.
                          </li>
                        ) : (
                          serverTools.map((tool) => (
                            <ToolCard
                              key={tool.id}
                              tool={tool}
                              attached={attachedToolIds.includes(tool.id)}
                              hasAgent={hasAgent}
                              onToggle={() => onToggleTool(tool.id)}
                              onDragStart={(event) => startDrag(event, { kind: "tool", toolId: tool.id })}
                            />
                          ))
                        )}
                      </ul>
                    )}
                  </div>
                );
              })}

              {matchingStdio.length > 0 && (
                <div>
                  <p className="px-1 py-1 text-xs font-medium text-foreground">Local servers</p>
                  <ul className="mt-1 space-y-1.5">
                    {matchingStdio.map((server) => {
                      const attached = attachedServerIds.includes(server.id);
                      return (
                        <li key={server.id} data-server-row={server.id}>
                          <div
                            draggable={hasAgent}
                            onDragStart={(event) => {
                              if (!hasAgent) {
                                event.preventDefault();
                                return;
                              }
                              startDrag(event, { kind: "server", serverId: server.id });
                            }}
                            className={cn(
                              "rounded-md border bg-panel-raised p-2.5 transition-colors duration-150 ease-out",
                              attached
                                ? "border-accent/50"
                                : "border-border/80 hover:border-primary/45",
                              hasAgent && "cursor-grab active:cursor-grabbing",
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="min-w-0 truncate text-xs font-medium text-foreground">
                                {server.name}
                              </p>
                              <AttachToggle
                                attached={attached}
                                hasAgent={hasAgent}
                                label={server.name}
                                onToggle={() => onToggleServer(server.id)}
                              />
                            </div>
                            <p className="mt-0.5 line-clamp-2 break-words font-mono text-[11px] leading-snug text-muted-foreground">
                              {stdioCommandLine(server)}
                            </p>
                            <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
                              Config-only, no tools discovered. Exported as a stdio server entry.
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {(needle !== "" || filterMode !== "all") &&
                !hasMatchingRemoteTools &&
                matchingStdio.length === 0 && (
                  <p className="rounded-lg border border-dashed border-border px-3 py-3 text-center text-[11px] text-muted-foreground">
                    No tools or local servers match the current filter.
                  </p>
                )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function AttachToggle({
  attached,
  hasAgent,
  label,
  onToggle,
}: {
  attached: boolean;
  hasAgent: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={attached}
      aria-label={attached ? `Detach ${label} from the agent` : `Attach ${label} to the agent`}
      title={
        !hasAgent
          ? "Create or select an agent first"
          : attached
            ? "Detach from agent"
            : "Attach to agent"
      }
      disabled={!hasAgent}
      onClick={onToggle}
      className={cn(
        "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border transition-all duration-150 ease-out active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100",
        attached
          ? "border-accent/50 bg-accent/15 text-accent hover:bg-accent/25"
          : "border-border text-muted-foreground hover:border-primary hover:text-foreground",
      )}
    >
      {attached ? <Check className="size-3.5" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
    </button>
  );
}

function schemaDetails(schema: JsonSchema | null): {
  params: string[];
  required: string[];
  text: string;
} {
  const props =
    schema && typeof schema.properties === "object" && schema.properties !== null
      ? Object.keys(schema.properties)
      : [];
  const required =
    schema && Array.isArray(schema.required)
      ? schema.required.filter((value): value is string => typeof value === "string")
      : [];
  const text =
    props.length === 0
      ? "no params"
      : `${props.length} param${props.length === 1 ? "" : "s"} · ${required.length} required`;
  return { params: props, required, text };
}

function propertyType(schema: JsonSchema | null, name: string): string {
  const property = schema?.properties?.[name];
  if (!property || typeof property !== "object") return "any";
  if (typeof property.type === "string") return property.type;
  if (Array.isArray(property.type)) return property.type.join(" | ");
  return "any";
}

function annotationHints(annotations: unknown): string[] {
  if (!annotations || typeof annotations !== "object") return [];
  const a = annotations as Record<string, unknown>;
  const tags: string[] = [];
  if (a.readOnlyHint === true) tags.push("read-only");
  if (a.destructiveHint === true) tags.push("destructive");
  if (a.idempotentHint === true) tags.push("idempotent");
  return tags;
}

function ToolCard({
  tool,
  attached,
  hasAgent,
  onToggle,
  onDragStart,
}: {
  tool: McpTool;
  attached: boolean;
  hasAgent: boolean;
  onToggle: () => void;
  onDragStart: (event: ReactDragEvent<HTMLDivElement>) => void;
}) {
  const [showSchema, setShowSchema] = useState(false);
  const details = schemaDetails(tool.input_schema);
  const hints = annotationHints(tool.annotations);
  const description = oneLine(tool.description);
  const schemaJson = JSON.stringify(tool.input_schema ?? {}, null, 2);

  return (
    <li data-tool-card={tool.id} tabIndex={-1} className="rounded-md outline-none focus-visible:border-primary">
      <div
        draggable={hasAgent}
        onDragStart={(event) => {
          if (!hasAgent) {
            event.preventDefault();
            return;
          }
          onDragStart(event);
        }}
        className={cn(
          "rounded-md border bg-panel-raised p-2.5 transition-colors duration-150 ease-out",
          attached
            ? "border-accent/50"
            : "border-border/80 hover:border-primary/45",
          hasAgent && "cursor-grab active:cursor-grabbing",
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate font-mono text-xs font-medium text-foreground">{tool.name}</p>
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
              {description || "No description provided."}
            </p>
          </div>
          <AttachToggle
            attached={attached}
            hasAgent={hasAgent}
            label={tool.name}
            onToggle={onToggle}
          />
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <span className="truncate rounded bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {details.text}
            </span>
            {hints.map((hint) => (
              <span
                key={hint}
                className={cn(
                  "rounded px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide",
                  hint === "destructive"
                    ? "bg-destructive/15 text-destructive"
                    : "bg-primary/15 text-foreground",
                )}
              >
                {hint}
              </span>
            ))}
          </div>
          <button
            type="button"
            aria-expanded={showSchema}
            aria-label={`${showSchema ? "Hide" : "Show"} input schema for ${tool.name}`}
            onClick={() => setShowSchema((value) => !value)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground"
          >
            Schema
            {showSchema ? (
              <ChevronDown className="size-3" aria-hidden />
            ) : (
              <ChevronRight className="size-3" aria-hidden />
            )}
          </button>
        </div>

        {showSchema && (
          <div className="mt-1.5 space-y-1.5">
            {details.params.length > 0 && (
              <ul className="space-y-0.5 rounded-md border border-border bg-background px-2 py-1.5">
                {details.params.map((name) => (
                  <li key={name} className="flex items-center gap-1.5 font-mono text-[10px]">
                    <span className="text-foreground">{name}</span>
                    <span className="text-muted-foreground">{propertyType(tool.input_schema, name)}</span>
                    {details.required.includes(name) && (
                      <span className="ml-auto text-[9px] uppercase tracking-wide text-amber-300">
                        required
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <pre className="max-h-44 overflow-auto rounded-md border border-border bg-background p-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
              {schemaJson.length > 4000 ? `${schemaJson.slice(0, 4000)}\n… truncated` : schemaJson}
            </pre>
          </div>
        )}
      </div>
    </li>
  );
}
