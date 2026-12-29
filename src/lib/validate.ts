import type { AgentDraft, McpServer, McpTool } from "./types";

export type FindingSeverity = "error" | "warning" | "info";

export type FindingTarget =
  | { kind: "name" }
  | { kind: "model" }
  | { kind: "instructions" }
  | { kind: "server"; serverId: string }
  | { kind: "tool"; toolId: string };

export type Finding = {
  id: string;
  severity: FindingSeverity;
  message: string;
  target?: FindingTarget;
};

const SEVERITY_ORDER: Record<FindingSeverity, number> = { error: 0, warning: 1, info: 2 };

/**
 * Advisory checks over the on-screen agent. Pure function — recomputed live
 * from the draft so findings never go stale after an edit or attachment.
 */
export function validateDraft(args: {
  draft: AgentDraft;
  servers: McpServer[];
  tools: McpTool[];
}): Finding[] {
  const { draft, servers, tools } = args;
  const findings: Finding[] = [];

  const serverById = new Map(servers.map((server) => [server.id, server]));
  const toolById = new Map(tools.map((tool) => [tool.id, tool]));

  const attachedTools = draft.toolIds
    .map((id) => toolById.get(id))
    .filter((tool): tool is McpTool => Boolean(tool));

  const attachedStdio = draft.serverIds
    .map((id) => serverById.get(id))
    .filter((server): server is McpServer => Boolean(server) && server!.transport === "stdio");

  // Identity fields
  if (draft.name.trim() === "") {
    findings.push({
      id: "name-empty",
      severity: "error",
      message: "Agent needs a name.",
      target: { kind: "name" },
    });
  }

  const model = draft.model.trim();
  if (model === "") {
    findings.push({
      id: "model-empty",
      severity: "error",
      message: "Agent needs a model string, e.g. groq:openai/gpt-oss-120b.",
      target: { kind: "model" },
    });
  } else if (!model.includes(":")) {
    findings.push({
      id: "model-format",
      severity: "warning",
      message: `Model '${model}' does not look like provider:model.`,
      target: { kind: "model" },
    });
  }

  if (draft.instructions.trim() === "") {
    findings.push({
      id: "instructions-empty",
      severity: "info",
      message: "No system instructions set.",
      target: { kind: "instructions" },
    });
  }

  // Tool set
  if (attachedTools.length === 0 && attachedStdio.length === 0) {
    findings.push({
      id: "no-tools",
      severity: "warning",
      message: "This agent has no tools attached.",
    });
  }

  // Referenced servers that failed discovery
  const referencedServerIds = new Set<string>();
  attachedTools.forEach((tool) => referencedServerIds.add(tool.server_id));
  attachedStdio.forEach((server) => referencedServerIds.add(server.id));

  referencedServerIds.forEach((serverId) => {
    const server = serverById.get(serverId);
    if (server && server.discovery_status === "error") {
      findings.push({
        id: `server-error-${server.id}`,
        severity: "error",
        message: `Server ${server.name} failed discovery: ${server.discovery_error ?? "unknown error"}`,
        target: { kind: "server", serverId: server.id },
      });
    }
  });

  // Duplicate tool names across different servers
  const byName = new Map<string, McpTool[]>();
  attachedTools.forEach((tool) => {
    const group = byName.get(tool.name);
    if (group) group.push(tool);
    else byName.set(tool.name, [tool]);
  });

  byName.forEach((group, name) => {
    const serverIds = new Set(group.map((tool) => tool.server_id));
    if (serverIds.size < 2) return;
    const [firstId, secondId] = Array.from(serverIds);
    const first = serverById.get(firstId);
    const second = serverById.get(secondId);
    findings.push({
      id: `duplicate-${name}`,
      severity: "warning",
      message: `Tool name '${name}' is provided by both ${first?.name ?? "an unknown server"} and ${second?.name ?? "an unknown server"} — the exported Python will have a name collision.`,
      target: { kind: "tool", toolId: group[0].id },
    });
  });

  // stdio servers are exported as config only
  attachedStdio.forEach((server) => {
    findings.push({
      id: `stdio-${server.id}`,
      severity: "info",
      message: `Local server ${server.name} is exported as config; its command must exist in your runtime, and env vars are referenced by name only.`,
      target: { kind: "server", serverId: server.id },
    });
  });

  return findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

export function countFindings(findings: Finding[], severities?: FindingSeverity[]): number {
  if (!severities) return findings.length;
  return findings.filter((finding) => severities.includes(finding.severity)).length;
}
