import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CircleAlert, Copy, Download, Terminal } from "lucide-react";
import { downloadText } from "../lib/download";
import {
  buildAgentDefinition,
  definitionFilename,
  validateAgentDefinition,
} from "../lib/codegen/jsonDefinition";
import { buildEnvTemplate, buildPythonModule } from "../lib/codegen/pydanticAi";
import type { AgentDraft, McpServer, McpTool } from "../lib/types";
import { Button, Modal, Segmented } from "./ui";

export type ExportKind = "json" | "python" | "env";

type ExportDialogProps = {
  open: boolean;
  kind: ExportKind;
  onChangeKind: (kind: ExportKind) => void;
  onClose: () => void;
  draft: AgentDraft;
  servers: McpServer[];
  tools: McpTool[];
  dirty: boolean;
};

export default function ExportDialog({
  open,
  kind,
  onChangeKind,
  onClose,
  draft,
  servers,
  tools,
  dirty,
}: ExportDialogProps) {
  const [copiedKind, setCopiedKind] = useState<ExportKind | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const timeoutRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    },
    [],
  );

  // Regenerated from on-screen state every time the dialog renders it open.
  const json = useMemo(() => {
    const definition = buildAgentDefinition({ draft, servers, tools });
    return {
      filename: definitionFilename(draft.name),
      text: JSON.stringify(definition, null, 2),
      problem: validateAgentDefinition(definition),
    };
  }, [draft, servers, tools]);

  const python = useMemo(
    () => buildPythonModule({ draft, servers, tools }),
    [draft, servers, tools],
  );

  const envTemplate = useMemo(
    () => buildEnvTemplate({ draft, servers }),
    [draft, servers],
  );

  async function copyToClipboard(text: string, target: ExportKind) {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKind(target);
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
      timeoutRef.current = window.setTimeout(() => setCopiedKind(null), 2000);
    } catch {
      setCopyError("Your browser blocked the clipboard — select the code and copy it manually.");
    }
  }

  function downloadJson() {
    if (json.problem) return;
    downloadText(json.filename, json.text, "application/json");
  }

  function downloadPython() {
    downloadText(python.filename, python.code, "text/x-python");
  }

  function downloadEnv() {
    downloadText(envTemplate.filename, envTemplate.content, "text/plain");
  }

  const isJson = kind === "json";
  const isPython = kind === "python";
  const uvCommand = `uv run --with "pydantic-ai,fastmcp" ${python.filename}`;
  const pipCommand = `pip install "pydantic-ai" fastmcp && python ${python.filename}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Export agent"
      description="Generates an agent definition you run in your own process — nothing executes here."
      widthClass="max-w-3xl"
    >
      <Segmented<ExportKind>
        label="Export format"
        value={kind}
        onChange={onChangeKind}
        options={[
          { value: "json", label: "JSON definition" },
          { value: "python", label: "Pydantic AI Python" },
          { value: "env", label: "Run & env" },
        ]}
      />

      {dirty && (
        <p
          role="status"
          className="mt-3 flex items-start gap-1.5 rounded-md border border-amber-400/40 bg-amber-400/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-200"
        >
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          Exporting unsaved changes — this reflects your on-screen edits, not the last saved
          version.
        </p>
      )}

      {isJson ? (
        <div className="mt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code className="truncate font-mono text-[11px] text-muted-foreground">
              {json.filename}
            </code>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void copyToClipboard(json.text, "json")}
                disabled={Boolean(json.problem)}
              >
                {copiedKind === "json" ? (
                  <Check className="size-3.5 text-accent" aria-hidden />
                ) : (
                  <Copy className="size-3.5" aria-hidden />
                )}
                {copiedKind === "json" ? "Copied" : "Copy"}
              </Button>
              <Button size="sm" variant="primary" disabled={Boolean(json.problem)} onClick={downloadJson}>
                <Download className="size-3.5" aria-hidden />
                Download JSON
              </Button>
            </div>
          </div>

          {json.problem && (
            <p
              role="alert"
              className="mt-2 flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] leading-relaxed text-destructive"
            >
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
              {json.problem}
            </p>
          )}

          <pre
            tabIndex={0}
            aria-label="Agent definition JSON preview"
            className="mt-2 max-h-[46vh] overflow-auto rounded-md border border-border bg-background p-3 font-mono text-[11px] leading-relaxed text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {json.text}
          </pre>

          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            Only servers this agent references are included. Tool entries carry their discovered
            input schemas; stdio servers carry command, args and env var <em>names</em> — never a
            token or env value.
          </p>
        </div>
      ) : isPython ? (
        <div className="mt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code className="truncate font-mono text-[11px] text-muted-foreground">
              {python.filename}
            </code>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void copyToClipboard(python.code, "python")}
              >
                {copiedKind === "python" ? (
                  <Check className="size-3.5 text-accent" aria-hidden />
                ) : (
                  <Copy className="size-3.5" aria-hidden />
                )}
                {copiedKind === "python" ? "Copied" : "Copy"}
              </Button>
              <Button size="sm" variant="primary" onClick={downloadPython}>
                <Download className="size-3.5" aria-hidden />
                Download .py
              </Button>
            </div>
          </div>

          <div className="sr-only" role="status" aria-live="polite">
            {copiedKind === "python"
              ? "Python module copied to the clipboard."
              : copiedKind === "json"
                ? "JSON definition copied to the clipboard."
                : ""}
          </div>

          <div className="mt-2 space-y-1.5 rounded-md border border-border bg-panel-raised p-2.5">
            <p className="text-[11px] font-medium text-muted-foreground">
              What each predicate and transport maps to on the canvas
            </p>

            {python.filteredToolsets.length === 0 && python.stdioToolsets.length === 0 && (
              <p className="text-[11px] text-muted-foreground">
                No toolsets yet — attach a tool or a local server to give the agent something to
                call.
              </p>
            )}

            {python.filteredToolsets.map((item) => (
              <div key={item.variableName} className="flex flex-wrap items-center gap-1">
                <code className="font-mono text-[11px] text-foreground">
                  {item.variableName}.filtered()
                </code>
                <span className="text-[11px] text-muted-foreground" aria-hidden>
                  →
                </span>
                <span className="sr-only">selects tools</span>
                {item.toolNames.map((name) => (
                  <span
                    key={name}
                    className="rounded bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                  >
                    {name}
                  </span>
                ))}
              </div>
            ))}

            {python.stdioToolsets.map((item) => (
              <div key={item.variableName} className="flex flex-wrap items-center gap-1">
                <code className="font-mono text-[11px] text-foreground">{item.variableName}</code>
                <span className="text-[11px] text-muted-foreground">→ local stdio server</span>
                {item.envVarNames.length > 0 && (
                  <span className="text-[10px] text-muted-foreground">
                    env names only: {item.envVarNames.join(", ")}
                  </span>
                )}
              </div>
            ))}
          </div>

          {copyError && (
            <p
              role="alert"
              className="mt-2 flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] leading-relaxed text-destructive"
            >
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
              {copyError}
            </p>
          )}

          <pre
            tabIndex={0}
            aria-label="Generated Pydantic AI Python module preview"
            className="mt-2 max-h-[46vh] overflow-auto rounded-md border border-border bg-background p-3 font-mono text-[11px] leading-relaxed text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {python.code}
          </pre>

          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            Targets Pydantic AI v2 (<code className="font-mono">MCPToolset</code>,{" "}
            <code className="font-mono">StdioTransport</code>,{" "}
            <code className="font-mono">.filtered(...)</code>,{" "}
            <code className="font-mono">async with agent:</code>). The model is referenced by
            string only — set your provider key in your own environment.
          </p>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="rounded-md border border-border bg-panel-raised p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Terminal className="size-3.5 text-primary" aria-hidden />
                Run locally with uv (recommended) or pip
              </p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void copyToClipboard(uvCommand, "env")}
              >
                {copiedKind === "env" ? (
                  <Check className="size-3.5 text-accent" aria-hidden />
                ) : (
                  <Copy className="size-3.5" aria-hidden />
                )}
                {copiedKind === "env" ? "Copied" : "Copy uv command"}
              </Button>
            </div>
            <pre className="mt-2 overflow-x-auto rounded border border-border bg-background px-2.5 py-2 font-mono text-[11px] text-foreground">
              {uvCommand}
            </pre>
            <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
              Or with pip: {pipCommand}
            </p>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <code className="truncate font-mono text-[11px] text-muted-foreground">
                {envTemplate.filename}
              </code>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void copyToClipboard(envTemplate.content, "env")}
                >
                  <Copy className="size-3.5" aria-hidden />
                  Copy template
                </Button>
                <Button size="sm" variant="primary" onClick={downloadEnv}>
                  <Download className="size-3.5" aria-hidden />
                  Download .env.example
                </Button>
              </div>
            </div>
            <pre
              tabIndex={0}
              aria-label="Runtime environment template"
              className="mt-2 max-h-[34vh] overflow-auto rounded-md border border-border bg-background p-3 font-mono text-[11px] leading-relaxed text-foreground"
            >
              {envTemplate.content}
            </pre>
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              Only variable names are generated here — never secret values or bearer tokens.
            </p>
          </div>
        </div>
      )}
    </Modal>
  );
}
