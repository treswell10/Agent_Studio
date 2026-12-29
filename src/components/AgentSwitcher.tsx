import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Blocks, Check, ChevronDown, Trash2 } from "lucide-react";
import { cn } from "../lib/cn";
import type { Agent } from "../lib/types";
import { IconButton } from "./ui";

type AgentSwitcherProps = {
  agents: Agent[];
  selectedId: string | null;
  dirty: boolean;
  onSelect: (agentId: string) => void;
  onDelete: (agent: Agent) => void;
};

export default function AgentSwitcher({
  agents,
  selectedId,
  dirty,
  onSelect,
  onDelete,
}: AgentSwitcherProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listId = useId();

  const selected = agents.find((agent) => agent.id === selectedId) ?? null;
  const selectedLabel = selected ? selected.name.trim() || "Untitled agent" : "No agents yet";

  const items = () =>
    itemRefs.current.filter((el): el is HTMLButtonElement => el !== null && el.isConnected);

  useEffect(() => {
    if (!open) return;
    const selectedIndex = agents.findIndex((agent) => agent.id === selectedId);
    const preferred = selectedIndex >= 0 ? itemRefs.current[selectedIndex * 2] : null;
    const target = preferred ?? items()[0] ?? triggerRef.current;
    target?.focus({ preventScroll: true });
    // Only re-run when the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  function closeAndRestoreFocus() {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const menuItems = items();
    if (event.key === "Escape") {
      event.preventDefault();
      closeAndRestoreFocus();
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    if (menuItems.length === 0) return;

    const current = menuItems.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      menuItems[(current + 1 + menuItems.length) % menuItems.length].focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      menuItems[(current - 1 + menuItems.length) % menuItems.length].focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      menuItems[0].focus();
    } else if (event.key === "End") {
      event.preventDefault();
      menuItems[menuItems.length - 1].focus();
    }
  }

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={agents.length === 0}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className="flex h-8 max-w-[200px] cursor-pointer items-center gap-1.5 rounded-md border border-border bg-panel-raised px-2.5 text-xs font-medium text-foreground transition-colors duration-150 ease-out hover:border-muted-foreground active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:max-w-[260px]"
      >
        <Blocks className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{selectedLabel}</span>
        {dirty && <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />}
        {dirty && <span className="sr-only">(unsaved changes)</span>}
        <ChevronDown
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 max-h-80 w-72 overflow-y-auto rounded-lg border border-border bg-panel p-1 shadow-xl">
          <div
            id={listId}
            role="menu"
            aria-label="Saved agents"
            onKeyDown={handleMenuKeyDown}
          >
            {agents.map((agent, index) => {
              const active = agent.id === selectedId;
              const label = agent.name.trim() || "Untitled agent";
              return (
                <div
                  key={agent.id}
                  role="none"
                  className={cn(
                    "group flex items-center gap-0.5 rounded-md transition-colors duration-150",
                    active && "bg-muted",
                  )}
                >
                  <button
                    ref={(el) => {
                      itemRefs.current[index * 2] = el;
                    }}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      setOpen(false);
                      onSelect(agent.id);
                    }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground transition-colors duration-150 ease-out hover:bg-muted"
                  >
                    <Check
                      className={cn(
                        "size-3.5 shrink-0 text-accent",
                        !active && "opacity-0",
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{label}</span>
                      <span className="block truncate font-mono text-[10px] text-muted-foreground">
                        {agent.model.trim() || "no model set"}
                      </span>
                    </span>
                  </button>
                  <IconButton
                    ref={(el) => {
                      itemRefs.current[index * 2 + 1] = el;
                    }}
                    role="menuitem"
                    label={`Delete agent ${label}`}
                    className="mr-0.5 size-6 opacity-60 hover:bg-destructive/15 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpen(false);
                      onDelete(agent);
                    }}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </IconButton>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
