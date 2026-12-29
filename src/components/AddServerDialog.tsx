import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CircleAlert, Plus, Save } from "lucide-react";
import {
  insertRemoteServer,
  insertStdioServer,
  updateRemoteServer,
  updateStdioServer,
} from "../lib/api";
import { DEFAULT_REMOTE_SERVERS } from "../lib/defaultTools";
import { cn } from "../lib/cn";
import {
  invalidEnvVarNames,
  normalizeUrlForCompare,
  splitLines,
  validateRemoteServerUrl,
} from "../lib/serverUrl";
import type { McpServer } from "../lib/types";
import { Badge, Button, Modal, Segmented, Spinner, inputClass, labelClass } from "./ui";

type Tab = "http" | "stdio";

type AddServerDialogProps = {
  open: boolean;
  editingServer?: McpServer | null;
  onClose: () => void;
  userId: string;
  servers: McpServer[];
  onCreated: (server: McpServer) => void;
  onUpdated: (server: McpServer, options: { urlChanged: boolean }) => void;
  onRefreshDiscovery: (serverId: string) => void;
  onUseExisting: (server: McpServer) => void;
};

type FieldErrors = {
  name?: string;
  url?: string;
  command?: string;
  env?: string;
};

const STDIO_PRESETS: Array<{
  label: string;
  name: string;
  command: string;
  args: string[];
  envVarNames: string[];
}> = [
  {
    label: "Filesystem (npx)",
    name: "Local filesystem",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
    envVarNames: [],
  },
  {
    label: "Git (uvx)",
    name: "Local git",
    command: "uvx",
    args: ["mcp-server-git", "--repository", "."],
    envVarNames: [],
  },
  {
    label: "Fetch (uvx)",
    name: "Web fetch",
    command: "uvx",
    args: ["mcp-server-fetch"],
    envVarNames: [],
  },
  {
    label: "GitHub (npx)",
    name: "GitHub MCP",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
    envVarNames: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
  },
];

export default function AddServerDialog({
  open,
  editingServer = null,
  onClose,
  userId,
  servers,
  onCreated,
  onUpdated,
  onRefreshDiscovery,
  onUseExisting,
}: AddServerDialogProps) {
  const [tab, setTab] = useState<Tab>("http");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [envText, setEnvText] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<McpServer | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const urlId = useId();
  const commandId = useId();
  const argsId = useId();
  const envId = useId();
  const errorId = useId();
  const isEditing = Boolean(editingServer);

  // Pre-fill when editing, or start fresh when adding.
  useEffect(() => {
    if (!open) return;
    if (editingServer) {
      setTab(editingServer.transport);
      setName(editingServer.name);
      setUrl(editingServer.url ?? "");
      setCommand(editingServer.command ?? "");
      setArgsText((editingServer.args ?? []).join("\n"));
      setEnvText((editingServer.env_var_names ?? []).join("\n"));
    } else {
      setTab("http");
      setName("");
      setUrl("");
      setCommand("");
      setArgsText("");
      setEnvText("");
    }
    setFieldErrors({});
    setFormError(null);
    setDuplicate(null);
    setSubmitting(false);
  }, [open, editingServer]);

  function switchTab(next: Tab) {
    if (isEditing) return;
    setTab(next);
    setFieldErrors({});
    setFormError(null);
    setDuplicate(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setFormError(null);

    const errors: FieldErrors = {};
    const trimmedName = name.trim();
    if (trimmedName === "") errors.name = "Give this server a display name so you can spot it later.";

    if (tab === "http") {
      const urlProblem = validateRemoteServerUrl(url);
      if (urlProblem) errors.url = urlProblem;
      setFieldErrors(errors);
      if (Object.keys(errors).length > 0) return;

      const existing = servers.find(
        (server) =>
          server.id !== editingServer?.id &&
          server.transport === "http" &&
          server.url !== null &&
          normalizeUrlForCompare(server.url) === normalizeUrlForCompare(url),
      );
      if (existing) {
        setDuplicate(existing);
        return;
      }

      setSubmitting(true);
      try {
        if (editingServer) {
          const trimmedUrl = url.trim();
          const urlChanged =
            normalizeUrlForCompare(editingServer.url ?? "") !== normalizeUrlForCompare(trimmedUrl);
          const updated = await updateRemoteServer(editingServer.id, {
            name: trimmedName,
            url: trimmedUrl,
            urlChanged,
          });
          onUpdated(updated, { urlChanged });
        } else {
          const server = await insertRemoteServer(userId, trimmedName, url.trim());
          onCreated(server);
        }
        onClose();
      } catch (error) {
        setFormError(
          error instanceof Error ? error.message : "We couldn't save that server — try again.",
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const trimmedCommand = command.trim();
    if (trimmedCommand === "") errors.command = "Enter the command that starts the server (e.g. python).";
    const envNames = splitLines(envText);
    const badNames = invalidEnvVarNames(envNames);
    if (badNames.length > 0) {
      errors.env = `Env var names must look like API_KEY (letters, digits, underscores): ${badNames.join(", ")}`;
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      const payload = {
        name: trimmedName,
        command: trimmedCommand,
        args: splitLines(argsText),
        envVarNames: envNames,
      };
      if (editingServer) {
        const updated = await updateStdioServer(editingServer.id, payload);
        onUpdated(updated, { urlChanged: false });
      } else {
        const server = await insertStdioServer(userId, payload);
        onCreated(server);
      }
      onClose();
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "We couldn't save that server — try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? "Edit MCP server" : "Add MCP server"}
      description={
        isEditing
          ? tab === "http"
            ? "Update this server and retry discovery."
            : "Update this local stdio server configuration."
          : "Remote servers are discovered live. Local stdio servers are config-only."
      }
      widthClass="max-w-lg"
      initialFocusRef={nameRef}
    >
      <div className="mb-4">
        {isEditing ? (
          <Badge tone="neutral">
            {tab === "http" ? "Remote (HTTPS)" : "Local (stdio)"}
          </Badge>
        ) : (
          <Segmented<Tab>
            label="Server transport"
            value={tab}
            onChange={switchTab}
            options={[
              { value: "http", label: "Remote (HTTPS)" },
              { value: "stdio", label: "Local (stdio)" },
            ]}
          />
        )}
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-3">
        <div>
          <label htmlFor={nameId} className={labelClass}>
            Display name
          </label>
          <input
            ref={nameRef}
            id={nameId}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={cn(inputClass, "mt-1")}
            placeholder={tab === "http" ? "Docs server" : "Local filesystem"}
            autoComplete="off"
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? `${nameId}-error` : undefined}
          />
          {fieldErrors.name && (
            <p id={`${nameId}-error`} role="alert" className="mt-1 text-[11px] text-destructive">
              {fieldErrors.name}
            </p>
          )}
        </div>

        {tab === "http" ? (
          <div className="space-y-3">
            {!isEditing && (
              <div>
                <p className={labelClass}>Public MCP presets</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {DEFAULT_REMOTE_SERVERS.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => {
                        setName(preset.name);
                        setUrl(preset.url);
                        setFieldErrors({});
                        setDuplicate(null);
                      }}
                      className="cursor-pointer rounded-md border border-border bg-panel-raised px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div>
              <label htmlFor={urlId} className={labelClass}>
                Server URL
              </label>
              <input
                id={urlId}
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                  if (duplicate) setDuplicate(null);
                }}
                className={cn(inputClass, "mt-1 font-mono", fieldErrors.url && "border-destructive")}
                placeholder="https://docs.example.com/mcp"
                inputMode="url"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={Boolean(fieldErrors.url)}
                aria-describedby={fieldErrors.url ? `${urlId}-error` : undefined}
              />
              {fieldErrors.url && (
                <p id={`${urlId}-error`} role="alert" className="mt-1 text-[11px] text-destructive">
                  {fieldErrors.url}
                </p>
              )}
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                Public <code className="font-mono">https://</code> only — the studio calls{" "}
                <code className="font-mono">tools/list</code> for you on the server side.
              </p>
            </div>
          </div>
        ) : (
          <>
            {!isEditing && (
              <div>
                <p className={labelClass}>Quick stdio presets</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {STDIO_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setName(preset.name);
                        setCommand(preset.command);
                        setArgsText(preset.args.join("\n"));
                        setEnvText(preset.envVarNames.join("\n"));
                        setFieldErrors({});
                      }}
                      className="cursor-pointer rounded-md border border-border bg-panel-raised px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div>
              <label htmlFor={commandId} className={labelClass}>
                Command
              </label>
              <input
                id={commandId}
                value={command}
                onChange={(event) => setCommand(event.target.value)}
                className={cn(inputClass, "mt-1 font-mono", fieldErrors.command && "border-destructive")}
                placeholder="python"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={Boolean(fieldErrors.command)}
                aria-describedby={fieldErrors.command ? `${commandId}-error` : undefined}
              />
              {fieldErrors.command && (
                <p id={`${commandId}-error`} role="alert" className="mt-1 text-[11px] text-destructive">
                  {fieldErrors.command}
                </p>
              )}
            </div>
            <div>
              <label htmlFor={argsId} className={labelClass}>
                Arguments <span className="font-normal text-muted-foreground/70">(one per line)</span>
              </label>
              <textarea
                id={argsId}
                value={argsText}
                onChange={(event) => setArgsText(event.target.value)}
                rows={3}
                className={cn(inputClass, "mt-1 h-auto resize-y py-1.5 font-mono")}
                placeholder={"server.py\n--verbose"}
                spellCheck={false}
              />
            </div>
            <div>
              <label htmlFor={envId} className={labelClass}>
                Env var names{" "}
                <span className="font-normal text-muted-foreground/70">(names only, one per line)</span>
              </label>
              <textarea
                id={envId}
                value={envText}
                onChange={(event) => setEnvText(event.target.value)}
                rows={2}
                className={cn(inputClass, "mt-1 h-auto resize-y py-1.5 font-mono", fieldErrors.env && "border-destructive")}
                placeholder={"API_KEY\nDATABASE_URL"}
                spellCheck={false}
                aria-invalid={Boolean(fieldErrors.env)}
                aria-describedby={fieldErrors.env ? `${envId}-error` : undefined}
              />
              {fieldErrors.env && (
                <p id={`${envId}-error`} role="alert" className="mt-1 text-[11px] text-destructive">
                  {fieldErrors.env}
                </p>
              )}
            </div>
            <p className="rounded-md border border-border bg-background px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
              Not discoverable here — exported as config only. Values for these env vars must be
              set in your own runtime.
            </p>
          </>
        )}

        {duplicate && (
          <div
            role="alert"
            className="rounded-md border border-amber-400/40 bg-amber-400/10 p-2.5 text-[11px] leading-relaxed text-amber-200"
          >
            <p>
              This server is already registered as{" "}
              <span className="font-medium text-amber-100">{duplicate.name}</span>.
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  onUseExisting(duplicate);
                  onClose();
                }}
              >
                Use existing
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  onRefreshDiscovery(duplicate.id);
                  onClose();
                }}
              >
                Refresh discovery
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDuplicate(null)}>
                Back
              </Button>
            </div>
          </div>
        )}

        {formError && (
          <p
            id={errorId}
            role="alert"
            className="flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] leading-relaxed text-destructive"
          >
            <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
            {formError}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={submitting || duplicate !== null}>
            {submitting ? (
              <Spinner />
            ) : isEditing ? (
              <Save className="size-3.5" aria-hidden />
            ) : (
              <Plus className="size-3.5" aria-hidden />
            )}
            {isEditing
              ? tab === "http"
                ? "Save & discover"
                : "Save changes"
              : tab === "http"
                ? "Save & discover"
                : "Save server"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
