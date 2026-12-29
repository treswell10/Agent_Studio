import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  Blocks,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  FlaskConical,
  LogOut,
  Plus,
  RefreshCw,
  Upload,
} from "lucide-react";
import {
  deleteAgentRow,
  deleteServerRow,
  discoverServer,
  insertAgent,
  loadAgents,
  loadServersAndTools,
  loadStudio,
  persistAgentDraft,
  saveBearerToken,
  seedDefaultTools,
  type StudioSnapshot,
} from "../lib/api";
import { importAgentDefinition } from "../lib/codegen/jsonDefinition";
import { cn } from "../lib/cn";
import type { AttachPayload, DetachPayload } from "../lib/dnd";
import {
  EMPTY_DRAFT,
  draftEquals,
  type Agent,
  type AgentDraft,
  type AgentServerLink,
  type AgentToolLink,
  type McpServer,
  type McpTool,
} from "../lib/types";
import { validateDraft, type Finding, type FindingTarget } from "../lib/validate";
import AddServerDialog from "./AddServerDialog";
import AgentCanvas from "./AgentCanvas";
import AgentSwitcher from "./AgentSwitcher";
import ExportDialog, { type ExportKind } from "./ExportDialog";
import Inspector from "./Inspector";
import PaletteRail from "./PaletteRail";
import Playground from "./Playground";
import ThemeSelect, { type ThemeMode } from "./ThemeSelect";
import { Button, ConfirmDialog, IconButton, Segmented, Spinner } from "./ui";

const SELECTED_KEY = "mcp-agent-studio:selected-agent";

type MobilePane = "palette" | "canvas" | "inspector";
type AppMode = "studio" | "playground";
type PanelSide = "connections" | "inspector";

const PANEL_DIVIDER_WIDTH = 8;
const COLLAPSED_PANEL_WIDTH = 40;
const CANVAS_MIN_WIDTH = 320;
const PANEL_WIDTHS = {
  connections: { min: 260, max: 520 },
  inspector: { min: 280, max: 560 },
};

type ConfirmState = {
  title: string;
  message: string;
  confirmLabel: string;
  tone?: "danger" | "default";
  action: () => void | Promise<void>;
};

type StudioProps = {
  userId: string;
  email: string;
  onSignOut: () => Promise<void>;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
};

function readStoredSelection(): string | null {
  try {
    return window.localStorage.getItem(SELECTED_KEY);
  } catch {
    return null;
  }
}

function writeStoredSelection(agentId: string | null) {
  try {
    if (agentId) window.localStorage.setItem(SELECTED_KEY, agentId);
    else window.localStorage.removeItem(SELECTED_KEY);
  } catch {
    /* storage can be unavailable (private mode) — selection is just a convenience */
  }
}

function persistedDraft(
  agent: Agent | undefined,
  agentTools: AgentToolLink[],
  agentServers: AgentServerLink[],
): AgentDraft {
  if (!agent) return EMPTY_DRAFT;
  return {
    name: agent.name,
    model: agent.model,
    instructions: agent.instructions,
    toolIds: agentTools
      .filter((link) => link.agent_id === agent.id)
      .sort((a, b) => a.position - b.position)
      .map((link) => link.tool_id),
    serverIds: agentServers
      .filter((link) => link.agent_id === agent.id)
      .sort((a, b) => a.position - b.position)
      .map((link) => link.server_id),
  };
}

function reconcileLinks(
  tools: McpTool[],
  servers: McpServer[],
  agentTools: AgentToolLink[],
  agentServers: AgentServerLink[],
): { agentTools: AgentToolLink[]; agentServers: AgentServerLink[] } {
  const toolIds = new Set(tools.map((tool) => tool.id));
  const serverIds = new Set(servers.map((server) => server.id));
  return {
    agentTools: agentTools.filter((link) => toolIds.has(link.tool_id)),
    agentServers: agentServers.filter((link) => serverIds.has(link.server_id)),
  };
}

function PanelResizeHandle({
  side,
  width,
  minWidth,
  maxWidth,
  onResize,
}: {
  side: PanelSide;
  width: number;
  minWidth: number;
  maxWidth: number;
  onResize: (side: PanelSide, width: number) => void;
}) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const label = side === "connections" ? "connections panel" : "inspector panel";

  return (
    <div
      role="separator"
      aria-label={`Resize ${label}`}
      aria-orientation="vertical"
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        start.current = { x: event.clientX, width };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!start.current) return;
        const pointerDelta = event.clientX - start.current.x;
        onResize(side, start.current.width + (side === "connections" ? pointerDelta : -pointerDelta));
      }}
      onPointerUp={() => {
        start.current = null;
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 64 : 16;
        if (event.key === "Home") {
          event.preventDefault();
          onResize(side, minWidth);
        } else if (event.key === "End") {
          event.preventDefault();
          onResize(side, maxWidth);
        } else if (
          (side === "connections" && event.key === "ArrowRight") ||
          (side === "inspector" && event.key === "ArrowLeft")
        ) {
          event.preventDefault();
          onResize(side, width + step);
        } else if (
          (side === "connections" && event.key === "ArrowLeft") ||
          (side === "inspector" && event.key === "ArrowRight")
        ) {
          event.preventDefault();
          onResize(side, width - step);
        }
      }}
      className="group relative hidden w-2 touch-none cursor-col-resize items-center justify-center outline-none lg:flex focus-visible:bg-primary/10"
    >
      <span
        aria-hidden
        className="absolute inset-y-0 w-px bg-border/80 transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary"
      />
      <span
        aria-hidden
        className="relative h-8 w-1 rounded-full bg-transparent transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary"
      />
    </div>
  );
}

function CollapsedPanelRail({
  side,
  onOpen,
}: {
  side: PanelSide;
  onOpen: () => void;
}) {
  const isConnections = side === "connections";
  const label = isConnections ? "Connections" : "Inspector";

  return (
    <aside
      aria-label={`${label} panel collapsed`}
      className={cn(
        "hidden w-10 shrink-0 items-start justify-center bg-panel py-2 lg:flex",
        isConnections ? "border-r border-border" : "border-l border-border",
      )}
    >
      <IconButton label={`Expand ${label.toLowerCase()} panel`} onClick={onOpen}>
        {isConnections ? (
          <ChevronRight className="size-4" aria-hidden />
        ) : (
          <ChevronLeft className="size-4" aria-hidden />
        )}
      </IconButton>
    </aside>
  );
}

export default function Studio({
  userId,
  email,
  onSignOut,
  theme,
  onThemeChange,
}: StudioProps) {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [tools, setTools] = useState<McpTool[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentTools, setAgentTools] = useState<AgentToolLink[]>([]);
  const [agentServers, setAgentServers] = useState<AgentServerLink[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<AgentDraft>(EMPTY_DRAFT);

  const [saving, setSaving] = useState(false);
  const [seedingDefaults, setSeedingDefaults] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [discovering, setDiscovering] = useState<Record<string, boolean>>({});
  const [addServerOpen, setAddServerOpen] = useState(false);
  const [editingServer, setEditingServer] = useState<McpServer | null>(null);
  const [exportKind, setExportKind] = useState<ExportKind | null>(null);
  const [findingsOpen, setFindingsOpen] = useState(false);
  const [appMode, setAppMode] = useState<AppMode>("studio");
  const [mobilePane, setMobilePane] = useState<MobilePane>("canvas");
  const [connectionsOpen, setConnectionsOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [connectionsWidth, setConnectionsWidth] = useState(320);
  const [inspectorWidth, setInspectorWidth] = useState(360);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);

  const toastTimer = useRef<number | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const previousTitle = useRef<string>(typeof document === "undefined" ? "" : document.title);

  const resizePanel = useCallback(
    (side: PanelSide, requestedWidth: number) => {
      const bounds = PANEL_WIDTHS[side];
      const gridWidth = workspaceRef.current?.getBoundingClientRect().width ?? window.innerWidth;
      const availableWidth =
        gridWidth -
        CANVAS_MIN_WIDTH -
        (connectionsOpen ? PANEL_DIVIDER_WIDTH : COLLAPSED_PANEL_WIDTH) -
        (inspectorOpen ? PANEL_DIVIDER_WIDTH : COLLAPSED_PANEL_WIDTH);
      const otherWidth =
        side === "connections"
          ? inspectorOpen
            ? inspectorWidth
            : 0
          : connectionsOpen
            ? connectionsWidth
            : 0;
      const maxWidth = Math.max(bounds.min, Math.min(bounds.max, availableWidth - otherWidth));
      const nextWidth = Math.max(bounds.min, Math.min(maxWidth, requestedWidth));

      if (side === "connections") setConnectionsWidth(nextWidth);
      else setInspectorWidth(nextWidth);
    },
    [connectionsOpen, connectionsWidth, inspectorOpen, inspectorWidth],
  );

  useEffect(() => {
    function fitPanelsToViewport() {
      if (window.innerWidth < 1024) return;
      const gridWidth = workspaceRef.current?.getBoundingClientRect().width;
      if (!gridWidth) return;

      const availableWidth =
        gridWidth -
        CANVAS_MIN_WIDTH -
        (connectionsOpen ? PANEL_DIVIDER_WIDTH : COLLAPSED_PANEL_WIDTH) -
        (inspectorOpen ? PANEL_DIVIDER_WIDTH : COLLAPSED_PANEL_WIDTH);
      let overflow =
        (connectionsOpen ? connectionsWidth : 0) +
        (inspectorOpen ? inspectorWidth : 0) -
        availableWidth;
      if (overflow <= 0) return;

      let nextConnectionsWidth = connectionsWidth;
      let nextInspectorWidth = inspectorWidth;
      if (inspectorOpen) {
        const shrink = Math.min(
          overflow,
          nextInspectorWidth - PANEL_WIDTHS.inspector.min,
        );
        nextInspectorWidth -= shrink;
        overflow -= shrink;
      }
      if (connectionsOpen && overflow > 0) {
        nextConnectionsWidth = Math.max(
          PANEL_WIDTHS.connections.min,
          nextConnectionsWidth - overflow,
        );
      }

      if (nextConnectionsWidth !== connectionsWidth) setConnectionsWidth(nextConnectionsWidth);
      if (nextInspectorWidth !== inspectorWidth) setInspectorWidth(nextInspectorWidth);
    }

    fitPanelsToViewport();
    window.addEventListener("resize", fitPanelsToViewport);
    return () => window.removeEventListener("resize", fitPanelsToViewport);
  }, [connectionsOpen, connectionsWidth, inspectorOpen, inspectorWidth]);

  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  /* ------------------------------ Loading ------------------------------ */

  const applySelection = useCallback(
    (
      agentId: string | null,
      nextAgents: Agent[],
      nextAgentTools: AgentToolLink[],
      nextAgentServers: AgentServerLink[],
    ) => {
      const agent = nextAgents.find((candidate) => candidate.id === agentId) ?? null;
      setSelectedId(agent?.id ?? null);
      setDraft(persistedDraft(agent ?? undefined, nextAgentTools, nextAgentServers));
      setFindingsOpen(false);
      writeStoredSelection(agent?.id ?? null);
    },
    [],
  );

  const applySnapshot = useCallback(
    (snapshot: StudioSnapshot, preferAgentId?: string | null) => {
      const links = reconcileLinks(
        snapshot.tools,
        snapshot.servers,
        snapshot.agentTools,
        snapshot.agentServers,
      );
      setServers(snapshot.servers);
      setTools(snapshot.tools);
      setAgents(snapshot.agents);
      setAgentTools(links.agentTools);
      setAgentServers(links.agentServers);

      const stored = preferAgentId !== undefined ? preferAgentId : readStoredSelection();
      const exists = stored ? snapshot.agents.some((agent) => agent.id === stored) : false;
      const initial = (exists ? stored : snapshot.agents[0]?.id) ?? null;
      const agent = snapshot.agents.find((candidate) => candidate.id === initial) ?? null;
      setSelectedId(agent?.id ?? null);
      setDraft(persistedDraft(agent ?? undefined, links.agentTools, links.agentServers));
      setFindingsOpen(false);
      writeStoredSelection(agent?.id ?? null);
    },
    [],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const snapshot = await loadStudio();
      applySnapshot(snapshot);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "We couldn't load your studio — try again.",
      );
    } finally {
      setLoading(false);
    }
  }, [applySnapshot]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let snapshot = await loadStudio();
        if (cancelled) return;
        const seedFlag = `mcp-agent-studio:defaults-seeded:${userId}`;
        let alreadySeeded = false;
        try {
          alreadySeeded = window.localStorage.getItem(seedFlag) === "1";
        } catch {
          alreadySeeded = false;
        }
        if (snapshot.servers.length === 0 && !alreadySeeded) {
          try {
            const seeded = await seedDefaultTools(userId, snapshot.servers);
            if (!cancelled && seeded.addedServers > 0) {
              const fresh = await loadServersAndTools();
              snapshot = { ...snapshot, servers: fresh.servers, tools: fresh.tools };
              showToast(`Added ${seeded.addedTools} tools from ${seeded.addedServers} starter connections.`);
            }
            try {
              window.localStorage.setItem(seedFlag, "1");
            } catch {
              /* ignore storage errors */
            }
          } catch {
            /* keep empty studio if auto-seed fails; user can retry via button */
          }
        }
        if (cancelled) return;
        applySnapshot(snapshot);
      } catch (error) {
        if (cancelled) return;
        setLoadError(
          error instanceof Error ? error.message : "We couldn't load your studio — try again.",
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applySnapshot, showToast, userId]);

  /* ------------------------------ Derived ------------------------------ */

  const selectedAgent = useMemo(
    () => agents.find((agent) => agent.id === selectedId) ?? null,
    [agents, selectedId],
  );

  const persisted = useMemo(
    () => persistedDraft(selectedAgent ?? undefined, agentTools, agentServers),
    [selectedAgent, agentTools, agentServers],
  );

  const dirty = Boolean(selectedAgent) && !draftEquals(draft, persisted);

  const findings = useMemo<Finding[]>(
    () => (selectedAgent ? validateDraft({ draft, servers, tools }) : []),
    [selectedAgent, draft, servers, tools],
  );

  // Document title reflects the agent + unsaved state; restored on unmount.
  useEffect(() => {
    const previous = previousTitle.current;
    return () => {
      document.title = previous;
    };
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!selectedAgent) {
      document.title = "Natively Studio";
      return;
    }
    const label = draft.name.trim() || "Untitled agent";
    document.title = `${dirty ? "• " : ""}${label} — Natively Studio`;
  }, [dirty, draft.name, loading, selectedAgent]);

  // Warn before the tab closes / reloads while edits are unsaved.
  useEffect(() => {
    if (!dirty) return;
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirty]);

  const handleSaveRef = useRef<() => void>(() => {});
  handleSaveRef.current = () => {
    if (dirty && !saving) void handleSave();
  };

  // Global keyboard shortcuts: Ctrl/Cmd+S save, Ctrl/Cmd+E export, / palette search.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "s") {
        event.preventDefault();
        handleSaveRef.current();
        return;
      }
      if (mod && event.key.toLowerCase() === "e") {
        if (!selectedAgent) return;
        event.preventDefault();
        setExportKind("json");
        return;
      }
      if (event.key === "/" && !mod && !event.altKey) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target?.isContentEditable
        ) {
          return;
        }
        event.preventDefault();
        setMobilePane("palette");
        window.setTimeout(() => document.getElementById("tool-search")?.focus(), 0);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedAgent]);

  /* --------------------------- Draft mutation --------------------------- */

  function patchDraft(patch: Partial<Pick<AgentDraft, "name" | "model" | "instructions">>) {
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  function attachTool(toolId: string) {
    if (!selectedAgent) {
      showToast("Create an agent first, then attach tools to it.");
      return;
    }
    setDraft((prev) =>
      prev.toolIds.includes(toolId) ? prev : { ...prev, toolIds: [...prev.toolIds, toolId] },
    );
  }

  function attachStdioServer(serverId: string) {
    if (!selectedAgent) {
      showToast("Create an agent first, then attach a local server to it.");
      return;
    }
    setDraft((prev) =>
      prev.serverIds.includes(serverId)
        ? prev
        : { ...prev, serverIds: [...prev.serverIds, serverId] },
    );
  }

  function detachTool(toolId: string) {
    setDraft((prev) => ({ ...prev, toolIds: prev.toolIds.filter((id) => id !== toolId) }));
  }

  function detachStdioServer(serverId: string) {
    setDraft((prev) => ({ ...prev, serverIds: prev.serverIds.filter((id) => id !== serverId) }));
  }

  function toggleTool(toolId: string) {
    if (draft.toolIds.includes(toolId)) detachTool(toolId);
    else attachTool(toolId);
  }

  function toggleStdioServer(serverId: string) {
    if (draft.serverIds.includes(serverId)) detachStdioServer(serverId);
    else attachStdioServer(serverId);
  }

  function attachManyTools(toolIds: string[]) {
    if (!selectedAgent) {
      showToast("Create an agent first, then attach tools to it.");
      return;
    }
    setDraft((prev) => {
      const next = [...prev.toolIds];
      toolIds.forEach((id) => {
        if (!next.includes(id)) next.push(id);
      });
      return next.length === prev.toolIds.length ? prev : { ...prev, toolIds: next };
    });
  }

  function detachManyTools(toolIds: string[]) {
    const drop = new Set(toolIds);
    setDraft((prev) => ({ ...prev, toolIds: prev.toolIds.filter((id) => !drop.has(id)) }));
  }

  function moveTool(toolId: string, direction: "up" | "down") {
    setDraft((prev) => {
      const index = prev.toolIds.indexOf(toolId);
      if (index === -1) return prev;
      const target = direction === "up" ? index - 1 : index + 1;
      if (target < 0 || target >= prev.toolIds.length) return prev;
      const next = [...prev.toolIds];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, toolIds: next };
    });
  }

  function clearServerFromCanvas(serverId: string) {
    const server = servers.find((s) => s.id === serverId);
    if (!server) return;
    if (server.transport === "stdio") {
      detachStdioServer(serverId);
      return;
    }
    const drop = new Set(tools.filter((t) => t.server_id === serverId).map((t) => t.id));
    setDraft((prev) => ({ ...prev, toolIds: prev.toolIds.filter((id) => !drop.has(id)) }));
  }

  function clearAllCanvas() {
    setDraft((prev) => ({ ...prev, toolIds: [], serverIds: [] }));
  }

  function handleAttachPayload(payload: AttachPayload) {
    if (payload.kind === "tool") attachTool(payload.toolId);
    else attachStdioServer(payload.serverId);
  }

  function handleDetachPayload(payload: DetachPayload) {
    if (payload.kind === "tool") detachTool(payload.toolId);
    else detachStdioServer(payload.serverId);
  }

  /* ------------------------------ Agents ------------------------------- */

  function requestSelectAgent(agentId: string) {
    if (agentId === selectedId) return;
    const perform = () => {
      applySelection(agentId, agents, agentTools, agentServers);
      setMobilePane("canvas");
    };
    if (dirty) {
      setConfirm({
        title: "Discard unsaved changes?",
        message:
          "This agent has edits that haven't been saved yet. Switching agents will discard them.",
        confirmLabel: "Discard & switch",
        tone: "danger",
        action: perform,
      });
      return;
    }
    perform();
  }

  async function doNewAgent() {
    try {
      const agent = await insertAgent(userId);
      const nextAgents = [agent, ...agents];
      setAgents(nextAgents);
      applySelection(agent.id, nextAgents, agentTools, agentServers);
      setMobilePane("canvas");
      showToast("New agent created — Save when you're ready.");
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "We couldn't create an agent — try again.",
      );
    }
  }

  function requestNewAgent() {
    if (dirty) {
      setConfirm({
        title: "Discard unsaved changes?",
        message: "Creating a new agent will discard the unsaved edits on this one.",
        confirmLabel: "Discard & create",
        tone: "danger",
        action: () => doNewAgent(),
      });
      return;
    }
    void doNewAgent();
  }

  async function handleSave() {
    if (!selectedAgent || saving) return;
    const validToolIds = draft.toolIds.filter((id) => tools.some((tool) => tool.id === id));
    const validServerIds = draft.serverIds.filter((id) =>
      servers.some((server) => server.id === id && server.transport === "stdio"),
    );
    const toSave: AgentDraft = { ...draft, toolIds: validToolIds, serverIds: validServerIds };

    setSaving(true);
    try {
      await persistAgentDraft(selectedAgent.id, toSave);
      setAgentTools((prev) =>
        prev
          .filter((link) => link.agent_id !== selectedAgent.id)
          .concat(
            validToolIds.map((tool_id, position) => ({
              agent_id: selectedAgent.id,
              tool_id,
              position,
            })),
          ),
      );
      setAgentServers((prev) =>
        prev
          .filter((link) => link.agent_id !== selectedAgent.id)
          .concat(
            validServerIds.map((server_id, position) => ({
              agent_id: selectedAgent.id,
              server_id,
              position,
            })),
          ),
      );
      setDraft(toSave);
      try {
        setAgents(await loadAgents());
      } catch {
        /* the save itself succeeded; ordering catches up on the next load */
      }
      showToast("Agent saved.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "We couldn't save the agent — try again.");
    } finally {
      setSaving(false);
    }
  }

  async function doDeleteAgent(agentId: string) {
    try {
      await deleteAgentRow(agentId);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "We couldn't delete that agent — try again.",
      );
      return;
    }
    const nextAgents = agents.filter((agent) => agent.id !== agentId);
    const nextAgentTools = agentTools.filter((link) => link.agent_id !== agentId);
    const nextAgentServers = agentServers.filter((link) => link.agent_id !== agentId);
    setAgents(nextAgents);
    setAgentTools(nextAgentTools);
    setAgentServers(nextAgentServers);
    if (selectedId === agentId) {
      applySelection(nextAgents[0]?.id ?? null, nextAgents, nextAgentTools, nextAgentServers);
    }
    showToast("Agent deleted.");
  }

  function requestDeleteAgent(agent: Agent) {
    const label = agent.name.trim() || "Untitled agent";
    setConfirm({
      title: `Delete "${label}"?`,
      message: "The agent and its tool selection are removed for good. This can't be undone.",
      confirmLabel: "Delete agent",
      tone: "danger",
      action: () => doDeleteAgent(agent.id),
    });
  }

  async function doDuplicateAgent() {
    if (!selectedAgent) return;
    const baseName = draft.name.trim() || "Untitled agent";
    const clonedDraft: AgentDraft = {
      ...draft,
      name: `${baseName} (copy)`,
    };
    try {
      const created = await insertAgent(userId);
      await persistAgentDraft(created.id, clonedDraft);
      const nextAgentTools = agentTools.concat(
        clonedDraft.toolIds.map((tool_id, position) => ({
          agent_id: created.id,
          tool_id,
          position,
        })),
      );
      const nextAgentServers = agentServers.concat(
        clonedDraft.serverIds.map((server_id, position) => ({
          agent_id: created.id,
          server_id,
          position,
        })),
      );
      let refreshedAgents: Agent[];
      try {
        refreshedAgents = await loadAgents();
      } catch {
        refreshedAgents = [{ ...created, ...clonedDraft }, ...agents];
      }
      setAgents(refreshedAgents);
      setAgentTools(nextAgentTools);
      setAgentServers(nextAgentServers);
      applySelection(created.id, refreshedAgents, nextAgentTools, nextAgentServers);
      showToast(`Duplicated "${baseName}".`);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "We couldn't duplicate that agent — try again.",
      );
    }
  }

  function requestDuplicateAgent() {
    if (!selectedAgent) return;
    if (dirty) {
      setConfirm({
        title: "Duplicate current draft?",
        message: "This will create a new saved agent copy from your current on-screen edits.",
        confirmLabel: "Duplicate",
        action: () => doDuplicateAgent(),
      });
      return;
    }
    void doDuplicateAgent();
  }

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    let rawText = "";
    try {
      rawText = await file.text();
    } catch {
      showToast("Couldn't read that file.");
      return;
    }

    const result = importAgentDefinition(rawText, servers, tools);
    if (!result.ok) {
      showToast(result.error);
      return;
    }

    try {
      const created = await insertAgent(userId);
      await persistAgentDraft(created.id, result.draft);
      const nextAgentTools = agentTools.concat(
        result.draft.toolIds.map((tool_id, position) => ({
          agent_id: created.id,
          tool_id,
          position,
        })),
      );
      const nextAgentServers = agentServers.concat(
        result.draft.serverIds.map((server_id, position) => ({
          agent_id: created.id,
          server_id,
          position,
        })),
      );
      let refreshedAgents: Agent[];
      try {
        refreshedAgents = await loadAgents();
      } catch {
        refreshedAgents = [{ ...created, ...result.draft }, ...agents];
      }
      setAgents(refreshedAgents);
      setAgentTools(nextAgentTools);
      setAgentServers(nextAgentServers);
      applySelection(created.id, refreshedAgents, nextAgentTools, nextAgentServers);
      setMobilePane("canvas");

      const missed = result.unmatchedServers.length + result.unmatchedTools.length;
      if (missed > 0) {
        showToast(
          `Imported "${result.draft.name || "agent"}" — ${missed} referenced server/tool not registered in this workspace.`,
        );
      } else {
        showToast(`Imported "${result.draft.name || "agent"}" with all tools matched.`);
      }
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "We couldn't import that agent — try again.",
      );
    }
  }

  /* ------------------------------ Servers ------------------------------ */

  function applyServerRefresh(nextServers: McpServer[], nextTools: McpTool[]) {
    setServers(nextServers);
    setTools(nextTools);
    setAgentTools((prev) => reconcileLinks(nextTools, nextServers, prev, agentServers).agentTools);
    setAgentServers((prev) => reconcileLinks(nextTools, nextServers, agentTools, prev).agentServers);

    const keptToolIds = new Set(nextTools.map((tool) => tool.id));
    const keptServerIds = new Set(
      nextServers.filter((server) => server.transport === "stdio").map((server) => server.id),
    );
    setDraft((prev) => {
      const toolIds = prev.toolIds.filter((id) => keptToolIds.has(id));
      const serverIds = prev.serverIds.filter((id) => keptServerIds.has(id));
      if (toolIds.length === prev.toolIds.length && serverIds.length === prev.serverIds.length) {
        return prev;
      }
      return { ...prev, toolIds, serverIds };
    });
  }

  async function runDiscovery(serverId: string) {
    setDiscovering((prev) => ({ ...prev, [serverId]: true }));
    const outcome = await discoverServer(serverId);
    try {
      const fresh = await loadServersAndTools();
      applyServerRefresh(fresh.servers, fresh.tools);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "We couldn't refresh your tools — try again.",
      );
    } finally {
      setDiscovering((prev) => {
        const next = { ...prev };
        delete next[serverId];
        return next;
      });
    }
    if (outcome.ok) {
      const count = outcome.toolCount ?? 0;
      showToast(`Discovery finished — ${count} tool${count === 1 ? "" : "s"} ready.`);
    } else {
      showToast(outcome.message ?? "Discovery failed — see the server's error for details.");
    }
  }

  function handleServerCreated(server: McpServer) {
    setServers((prev) => [...prev.filter((item) => item.id !== server.id), server]);
    if (server.transport === "http") {
      showToast("Server saved — discovering its tools…");
      void runDiscovery(server.id);
    } else {
      showToast("Local server saved as config-only.");
    }
  }

  function handleServerUpdated(server: McpServer, options: { urlChanged: boolean }) {
    const nextServers = servers.map((item) => (item.id === server.id ? server : item));
    if (options.urlChanged) {
      const nextTools = tools.filter((tool) => tool.server_id !== server.id);
      applyServerRefresh(nextServers, nextTools);
    } else {
      setServers(nextServers);
    }
    if (server.transport === "http") {
      showToast("Server updated — discovering its tools…");
      void runDiscovery(server.id);
    } else {
      showToast("Local server updated.");
    }
  }

  async function handleStoreToken(serverId: string, token: string | null) {
    const result = await saveBearerToken(serverId, token);
    if (result.ok) {
      try {
        const fresh = await loadServersAndTools();
        applyServerRefresh(fresh.servers, fresh.tools);
      } catch {
        /* the token is stored — the row badge catches up on the next refresh */
      }
      showToast(
        token === null
          ? "Bearer token cleared."
          : "Bearer token saved — refresh discovery to use it.",
      );
    }
    return result;
  }

  async function doDeleteServer(serverId: string) {
    const removedToolIds = new Set(
      tools.filter((tool) => tool.server_id === serverId).map((tool) => tool.id),
    );
    try {
      await deleteServerRow(serverId);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "We couldn't delete that server — try again.",
      );
      return;
    }
    const nextServers = servers.filter((server) => server.id !== serverId);
    const nextTools = tools.filter((tool) => tool.server_id !== serverId);
    setServers(nextServers);
    setTools(nextTools);
    const links = reconcileLinks(nextTools, nextServers, agentTools, agentServers);
    setAgentTools(links.agentTools);
    setAgentServers(links.agentServers);
    setDraft((prev) => ({
      ...prev,
      toolIds: prev.toolIds.filter((id) => !removedToolIds.has(id)),
      serverIds: prev.serverIds.filter((id) => id !== serverId),
    }));
    showToast("Server deleted, along with its tools and agent attachments.");
  }

  function requestDeleteServer(server: McpServer) {
    setConfirm({
      title: `Delete "${server.name}"?`,
      message:
        "Its discovered tools and every agent attachment that uses it are removed for good. This can't be undone.",
      confirmLabel: "Delete server",
      tone: "danger",
      action: () => doDeleteServer(server.id),
    });
  }

  async function handleUseExisting(server: McpServer) {
    showToast(`Using your existing server "${server.name}".`);
  }

  async function handleLoadDefaults() {
    if (seedingDefaults) return;
    setSeedingDefaults(true);
    try {
      const res = await seedDefaultTools(userId, servers);
      try {
        window.localStorage.setItem(`mcp-agent-studio:defaults-seeded:${userId}`, "1");
      } catch {
        /* ignore */
      }
      if (res.addedServers === 0) {
        showToast("Your starter connections are already in the workspace.");
        return;
      }
      const fresh = await loadServersAndTools();
      applyServerRefresh(fresh.servers, fresh.tools);
      showToast(`Added ${res.addedServers} connections and ${res.addedTools} tools.`);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "We couldn't add the starter connections — try again.",
      );
    } finally {
      setSeedingDefaults(false);
    }
  }

  /* ----------------------------- Sign out ------------------------------ */

  async function performSignOut() {
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  }

  function requestSignOut() {
    if (dirty) {
      setConfirm({
        title: "Sign out with unsaved changes?",
        message: "Your unsaved edits to this agent will be lost.",
        confirmLabel: "Sign out",
        tone: "danger",
        action: () => performSignOut(),
      });
      return;
    }
    void performSignOut();
  }

  /* --------------------------- Confirm dialog --------------------------- */

  async function runConfirm() {
    const action = confirm?.action;
    if (!action) return;
    setConfirmBusy(true);
    try {
      await action();
    } finally {
      setConfirmBusy(false);
      setConfirm(null);
    }
  }

  /* ------------------------- Validate targeting ------------------------- */

  function focusTarget(target: FindingTarget) {
    if (target.kind === "name") {
      document.getElementById("agent-name")?.focus();
      return;
    }
    if (target.kind === "model") {
      document.getElementById("agent-model")?.focus();
      return;
    }
    if (target.kind === "instructions") {
      document.getElementById("agent-instructions")?.focus();
      return;
    }
    if (target.kind === "tool") {
      setMobilePane("canvas");
      window.setTimeout(() => {
        const hit =
          document.querySelector(`[data-canvas-tool="${target.toolId}"]`) ??
          document.querySelector(`[data-tool-card="${target.toolId}"]`);
        if (hit instanceof HTMLElement) {
          hit.scrollIntoView({ block: "center", behavior: "smooth" });
          hit.focus({ preventScroll: true });
        }
      }, 0);
      return;
    }
    const row = document.querySelector(`[data-server-row="${target.serverId}"]`);
    if (row instanceof HTMLElement) {
      row.scrollIntoView({ block: "center", behavior: "smooth" });
      row.focus({ preventScroll: true });
    }
  }

  /* ------------------------------- Render ------------------------------- */

  if (loading) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background">
        <Spinner className="size-5 text-muted-foreground" />
        <p role="status" className="text-sm text-muted-foreground">
          Loading your studio…
        </p>
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-6">
        <div
          role="alert"
          className="w-full max-w-md rounded-xl border border-destructive/40 bg-panel p-6 text-center"
        >
          <CircleAlert className="mx-auto mb-2 size-5 text-destructive" aria-hidden />
          <h1 className="font-heading text-sm font-semibold text-foreground">
            We couldn&rsquo;t load your studio
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{loadError}</p>
          <Button variant="primary" className="mt-4" onClick={() => void reload()}>
            <RefreshCw className="size-3.5" aria-hidden />
            Try again
          </Button>
        </div>
      </main>
    );
  }

  const paneClass = (pane: MobilePane, desktopOpen = true) => {
    if (mobilePane === pane) return desktopOpen ? "block" : "block lg:hidden";
    return desktopOpen ? "hidden lg:block" : "hidden";
  };
  // The canvas root is a flex column, so its visibility classes use flex.
  const canvasVisibility = mobilePane === "canvas" ? "flex" : "hidden lg:flex";
  const gridWidth = workspaceRef.current?.getBoundingClientRect().width ?? window.innerWidth;
  const availablePanelWidth =
    gridWidth -
    CANVAS_MIN_WIDTH -
    (connectionsOpen ? PANEL_DIVIDER_WIDTH : COLLAPSED_PANEL_WIDTH) -
    (inspectorOpen ? PANEL_DIVIDER_WIDTH : COLLAPSED_PANEL_WIDTH);
  const connectionsMaxWidth = Math.max(
    PANEL_WIDTHS.connections.min,
    Math.min(
      PANEL_WIDTHS.connections.max,
      availablePanelWidth - (inspectorOpen ? inspectorWidth : 0),
    ),
  );
  const inspectorMaxWidth = Math.max(
    PANEL_WIDTHS.inspector.min,
    Math.min(
      PANEL_WIDTHS.inspector.max,
      availablePanelWidth - (connectionsOpen ? connectionsWidth : 0),
    ),
  );
  const gridTemplateColumns = [
    connectionsOpen
      ? `${connectionsWidth}px ${PANEL_DIVIDER_WIDTH}px`
      : `${COLLAPSED_PANEL_WIDTH}px`,
    `minmax(${CANVAS_MIN_WIDTH}px, 1fr)`,
    inspectorOpen
      ? `${PANEL_DIVIDER_WIDTH}px ${inspectorWidth}px`
      : `${COLLAPSED_PANEL_WIDTH}px`,
  ].join(" ");

  return (
    <div className="studio-shell relative isolate flex h-[100dvh] flex-col overflow-hidden bg-background">
      <header className="relative flex h-13 shrink-0 items-center gap-2 border-b border-primary/20 bg-panel/75 px-3 shadow-[0_8px_32px_-24px_oklch(0.7_0.16_205/0.55)] backdrop-blur-xl sm:gap-3 sm:px-4">
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-primary/35 to-transparent" />
        <div className="flex shrink-0 items-center gap-2">
          <img
            src="/studio-icon.svg"
            alt=""
            className="size-6 rounded-md shadow-[0_0_18px_-3px_oklch(0.72_0.15_200/0.75)]"
            aria-hidden
          />
          <span className="hidden bg-gradient-to-r from-foreground via-foreground to-cyan-200 bg-clip-text font-heading text-sm font-semibold tracking-tight text-transparent sm:inline">
            Natively Studio
          </span>
          <span className="bg-gradient-to-r from-foreground to-cyan-200 bg-clip-text font-heading text-sm font-semibold tracking-tight text-transparent sm:hidden">
            Natively
          </span>
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          <Segmented<AppMode>
            label="Workspace mode"
            value={appMode}
            onChange={setAppMode}
            options={[
              {
                value: "studio",
                label: (
                  <>
                    <Blocks className="size-3" aria-hidden />
                    Studio
                  </>
                ),
              },
              {
                value: "playground",
                label: (
                  <>
                    <FlaskConical className="size-3" aria-hidden />
                    Playground
                  </>
                ),
              },
            ]}
          />
          {appMode === "studio" && (
            <>
              <AgentSwitcher
                agents={agents}
                selectedId={selectedId}
                dirty={dirty}
                onSelect={requestSelectAgent}
                onDelete={requestDeleteAgent}
              />
              <Button size="sm" variant="primary" onClick={requestNewAgent} aria-label="New agent">
                <Plus className="size-3.5" aria-hidden />
                <span className="hidden sm:inline">New agent</span>
              </Button>
              <input
                id="import-agent-file"
                name="agentFile"
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(event) => void handleImportFile(event)}
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={() => importInputRef.current?.click()}
                aria-label="Import agent JSON"
                title="Import a .agent.json definition"
              >
                <Upload className="size-3.5" aria-hidden />
                <span className="hidden md:inline">Import</span>
              </Button>
            </>
          )}
        </div>

        <ThemeSelect
          value={theme}
          onChange={onThemeChange}
          className="hidden lg:inline-flex"
        />
        <span
          className="hidden max-w-[200px] shrink-0 truncate border-l border-border/80 pl-3 text-xs text-muted-foreground md:inline"
          title={email}
        >
          {email}
        </span>
        <IconButton label="Sign out" onClick={requestSignOut} disabled={signingOut}>
          {signingOut ? <Spinner /> : <LogOut className="size-4" aria-hidden />}
        </IconButton>
      </header>

      {appMode === "playground" ? (
        <Playground
          agents={agents}
          selectedAgentId={selectedId}
          currentDraft={draft}
          servers={servers}
          tools={tools}
          agentTools={agentTools}
          agentServers={agentServers}
        />
      ) : (
        <>
          <div className="flex shrink-0 items-center justify-between border-b border-border/80 bg-panel/80 px-3 py-1.5 backdrop-blur-xl lg:hidden">
            <Segmented<MobilePane>
              label="Studio pane"
              value={mobilePane}
              onChange={setMobilePane}
              options={[
                { value: "palette", label: "Servers" },
                { value: "canvas", label: "Canvas" },
                { value: "inspector", label: "Inspector" },
              ]}
            />
            <ThemeSelect value={theme} onChange={onThemeChange} />
          </div>

          <div
            ref={workspaceRef}
            className="flex min-h-0 flex-1 flex-col lg:grid"
            style={{ gridTemplateColumns }}
          >
            <PaletteRail
              className={cn(
                "min-w-0 border-b border-primary/15 lg:border-b-0 lg:border-r",
                paneClass("palette", connectionsOpen),
              )}
              servers={servers}
              tools={tools}
              attachedToolIds={draft.toolIds}
              attachedServerIds={draft.serverIds}
              hasAgent={Boolean(selectedAgent)}
              discovering={discovering}
              onClose={() => setConnectionsOpen(false)}
              onAddServer={() => {
                setEditingServer(null);
                setAddServerOpen(true);
              }}
              onEditServer={(server) => {
                setEditingServer(server);
                setAddServerOpen(true);
              }}
              onRefreshDiscovery={(serverId) => void runDiscovery(serverId)}
              onDeleteServer={requestDeleteServer}
              onStoreToken={handleStoreToken}
              onToggleTool={toggleTool}
              onToggleServer={toggleStdioServer}
              onAttachManyTools={attachManyTools}
              onDetachManyTools={detachManyTools}
              onLoadDefaults={() => void handleLoadDefaults()}
              seedingDefaults={seedingDefaults}
            />
            {connectionsOpen ? (
              <PanelResizeHandle
                side="connections"
                width={connectionsWidth}
                minWidth={PANEL_WIDTHS.connections.min}
                maxWidth={connectionsMaxWidth}
                onResize={resizePanel}
              />
            ) : (
              <CollapsedPanelRail side="connections" onOpen={() => setConnectionsOpen(true)} />
            )}

            <AgentCanvas
              className={canvasVisibility}
              agent={selectedAgent}
              draft={draft}
              servers={servers}
              tools={tools}
              findings={findings}
              dirty={dirty}
              onNewAgent={requestNewAgent}
              onAttach={handleAttachPayload}
              onDetach={handleDetachPayload}
              onMoveTool={moveTool}
              onClearServer={clearServerFromCanvas}
              onClearAll={clearAllCanvas}
            />

            {inspectorOpen ? (
              <PanelResizeHandle
                side="inspector"
                width={inspectorWidth}
                minWidth={PANEL_WIDTHS.inspector.min}
                maxWidth={inspectorMaxWidth}
                onResize={resizePanel}
              />
            ) : (
              <CollapsedPanelRail side="inspector" onOpen={() => setInspectorOpen(true)} />
            )}
            <Inspector
              className={cn(
                "min-w-0 border-l border-primary/15",
                paneClass("inspector", inspectorOpen),
              )}
              agent={selectedAgent}
              draft={draft}
              dirty={dirty}
              saving={saving}
              findings={findings}
              findingsOpen={findingsOpen}
              onClose={() => setInspectorOpen(false)}
              onPatch={patchDraft}
              onSave={() => void handleSave()}
              onValidate={() => setFindingsOpen((value) => !value)}
              onFocusTarget={focusTarget}
              onExport={(kind) => setExportKind(kind)}
              onDuplicateAgent={requestDuplicateAgent}
              onDeleteAgent={() => {
                if (selectedAgent) requestDeleteAgent(selectedAgent);
              }}
            />
          </div>
        </>
      )}

      <AddServerDialog
        open={addServerOpen}
        editingServer={editingServer}
        onClose={() => {
          setAddServerOpen(false);
          setEditingServer(null);
        }}
        userId={userId}
        servers={servers}
        onCreated={handleServerCreated}
        onUpdated={handleServerUpdated}
        onRefreshDiscovery={(serverId) => {
          showToast("Re-discovering that server…");
          void runDiscovery(serverId);
        }}
        onUseExisting={(server) => void handleUseExisting(server)}
      />

      <ExportDialog
        open={exportKind !== null}
        kind={exportKind ?? "json"}
        onChangeKind={setExportKind}
        onClose={() => setExportKind(null)}
        draft={draft}
        servers={servers}
        tools={tools}
        dirty={dirty}
      />

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.title ?? ""}
        message={confirm?.message ?? ""}
        confirmLabel={confirm?.confirmLabel}
        tone={confirm?.tone}
        busy={confirmBusy}
        onConfirm={() => void runConfirm()}
        onClose={() => {
          if (!confirmBusy) setConfirm(null);
        }}
      />

      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 left-1/2 z-[60] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2"
      >
        {toast && (
          <div
            key={toast.id}
            className="animate-fade-up flex items-start gap-2 rounded-xl border border-border/90 bg-panel-raised/95 px-3.5 py-2.5 text-xs leading-snug text-foreground shadow-[0_14px_36px_-10px_rgba(0,0,0,0.65)] backdrop-blur-md"
          >
            <span className="mt-1 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
            <span className="break-words">{toast.message}</span>
          </div>
        )}
      </div>
    </div>
  );
}
