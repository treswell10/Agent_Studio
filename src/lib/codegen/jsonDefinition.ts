import { slugify } from "../slug";
import type { AgentDraft, McpServer, McpTool } from "../types";

export const DEFINITION_SCHEMA_VERSION = 1 as const;

export type DefinitionServerRemote = {
  name: string;
  transport: "http";
  url: string;
  auth: "none" | "bearer";
};

export type DefinitionServerStdio = {
  name: string;
  transport: "stdio";
  command: string;
  args: string[];
  envVarNames: string[];
};

export type DefinitionServer = DefinitionServerRemote | DefinitionServerStdio;

export type DefinitionTool = {
  server: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  position: number;
};

export type AgentDefinition = {
  schemaVersion: typeof DEFINITION_SCHEMA_VERSION;
  generatedAt: string;
  agent: { name: string; model: string; instructions: string };
  servers: DefinitionServer[];
  tools: DefinitionTool[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length && expected.every((key) => key in value);
}

/**
 * Builds the framework-agnostic agent definition from the on-screen state.
 * Only servers the agent actually references are included; secrets cannot
 * appear here by construction — there is no field for a token or env value.
 */
export function buildAgentDefinition(args: {
  draft: AgentDraft;
  servers: McpServer[];
  tools: McpTool[];
  generatedAt?: string;
}): AgentDefinition {
  const { draft, servers, tools } = args;
  const serverById = new Map(servers.map((server) => [server.id, server]));
  const toolById = new Map(tools.map((tool) => [tool.id, tool]));

  // Remote tools in attachment order
  const attached: Array<{ tool: McpTool; server: McpServer; position: number }> = [];
  draft.toolIds.forEach((toolId, position) => {
    const tool = toolById.get(toolId);
    const server = tool ? serverById.get(tool.server_id) : undefined;
    if (tool && server && server.transport === "http") attached.push({ tool, server, position });
  });

  const serversOut: DefinitionServer[] = [];
  const seen = new Set<string>();

  for (const entry of attached) {
    if (seen.has(entry.server.id)) continue;
    seen.add(entry.server.id);
    serversOut.push({
      name: entry.server.name,
      transport: "http",
      url: entry.server.url ?? "",
      auth: entry.server.auth_type === "bearer" ? "bearer" : "none",
    });
  }

  draft.serverIds.forEach((serverId) => {
    const server = serverById.get(serverId);
    if (!server || server.transport !== "stdio" || seen.has(server.id)) return;
    seen.add(server.id);
    serversOut.push({
      name: server.name,
      transport: "stdio",
      command: server.command ?? "",
      args: [...(server.args ?? [])],
      envVarNames: [...(server.env_var_names ?? [])],
    });
  });

  const toolsOut: DefinitionTool[] = attached.map((entry) => ({
    server: entry.server.name,
    name: entry.tool.name,
    description: entry.tool.description ?? "",
    inputSchema: isRecord(entry.tool.input_schema) ? entry.tool.input_schema : {},
    position: entry.position,
  }));

  return {
    schemaVersion: DEFINITION_SCHEMA_VERSION,
    generatedAt: args.generatedAt ?? new Date().toISOString(),
    agent: { name: draft.name, model: draft.model, instructions: draft.instructions },
    servers: serversOut,
    tools: toolsOut,
  };
}

/** Returns null when the definition fits the documented shape, or a clear error. */
export function validateAgentDefinition(input: unknown): string | null {
  if (!isRecord(input)) return "The exported definition isn't a JSON object.";
  if (!hasExactKeys(input, ["schemaVersion", "generatedAt", "agent", "servers", "tools"])) {
    return "The exported definition is missing required top-level fields (or carries unexpected ones).";
  }
  if (input.schemaVersion !== DEFINITION_SCHEMA_VERSION) {
    return `The exported definition's schemaVersion should be ${DEFINITION_SCHEMA_VERSION}.`;
  }
  if (typeof input.generatedAt !== "string" || input.generatedAt === "") {
    return "The exported definition has no generatedAt timestamp.";
  }

  const agent = input.agent;
  if (!isRecord(agent) || !hasExactKeys(agent, ["name", "model", "instructions"])) {
    return "The exported definition's agent block is malformed.";
  }
  if (
    typeof agent.name !== "string" ||
    typeof agent.model !== "string" ||
    typeof agent.instructions !== "string"
  ) {
    return "The exported agent's name, model and instructions must all be strings.";
  }

  if (!Array.isArray(input.servers)) return "The exported definition's servers list is missing.";
  for (const server of input.servers) {
    if (!isRecord(server)) return "A server entry in the exported definition isn't an object.";
    if (typeof server.name !== "string" || server.name === "") {
      return "A server entry in the exported definition has no name.";
    }
    if (server.transport === "http") {
      if (!hasExactKeys(server, ["name", "transport", "url", "auth"])) {
        return `Server "${server.name}" in the exported definition has unexpected fields.`;
      }
      if (typeof server.url !== "string" || !/^https:\/\//.test(server.url)) {
        return `Server "${server.name}" in the exported definition needs an https:// URL.`;
      }
      if (server.auth !== "none" && server.auth !== "bearer") {
        return `Server "${server.name}" in the exported definition has an invalid auth mode.`;
      }
    } else if (server.transport === "stdio") {
      if (!hasExactKeys(server, ["name", "transport", "command", "args", "envVarNames"])) {
        return `Server "${server.name}" in the exported definition has unexpected fields.`;
      }
      if (typeof server.command !== "string") {
        return `Server "${server.name}" in the exported definition needs a command string.`;
      }
      if (!Array.isArray(server.args) || !server.args.every((arg) => typeof arg === "string")) {
        return `Server "${server.name}" in the exported definition needs args as a list of strings.`;
      }
      if (
        !Array.isArray(server.envVarNames) ||
        !server.envVarNames.every((name) => typeof name === "string")
      ) {
        return `Server "${server.name}" in the exported definition needs envVarNames as a list of strings.`;
      }
    } else {
      return `Server "${server.name}" in the exported definition has an unknown transport.`;
    }
  }

  if (!Array.isArray(input.tools)) return "The exported definition's tools list is missing.";
  for (const tool of input.tools) {
    if (
      !isRecord(tool) ||
      !hasExactKeys(tool, ["server", "name", "description", "inputSchema", "position"])
    ) {
      return "A tool entry in the exported definition is malformed.";
    }
    if (typeof tool.server !== "string" || tool.server === "") {
      return "A tool entry in the exported definition has no server name.";
    }
    if (typeof tool.name !== "string" || tool.name === "") {
      return "A tool entry in the exported definition has no name.";
    }
    if (typeof tool.description !== "string") {
      return `Tool "${tool.name}" in the exported definition needs a description string.`;
    }
    if (typeof tool.position !== "number") {
      return `Tool "${tool.name}" in the exported definition needs a numeric position.`;
    }
    if (!isRecord(tool.inputSchema)) {
      return `Tool "${tool.name}" in the exported definition needs an inputSchema object.`;
    }
  }

  return null;
}

export function definitionFilename(agentName: string): string {
  return `${slugify(agentName, "agent")}.agent.json`;
}

export type ImportedDefinitionResult =
  | {
      ok: true;
      draft: AgentDraft;
      unmatchedServers: string[];
      unmatchedTools: string[];
    }
  | { ok: false; error: string };

/**
 * Parses an exported `.agent.json` string, validates its schema, and maps
 * referenced servers/tools onto the user's current studio registry.
 */
export function importAgentDefinition(
  rawJson: string,
  servers: McpServer[],
  tools: McpTool[],
): ImportedDefinitionResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: "That file doesn't contain valid JSON." };
  }

  const problem = validateAgentDefinition(parsed);
  if (problem) return { ok: false, error: problem };

  const def = parsed as AgentDefinition;
  const matchedServerIds: string[] = [];
  const unmatchedServers: string[] = [];
  const remoteServerByDefName = new Map<string, McpServer>();

  for (const s of def.servers) {
    if (s.transport === "http") {
      const match =
        servers.find((item) => item.transport === "http" && item.url === s.url) ??
        servers.find((item) => item.transport === "http" && item.name === s.name);
      if (match) remoteServerByDefName.set(s.name, match);
      else unmatchedServers.push(s.name);
    } else {
      const match =
        servers.find(
          (item) =>
            item.transport === "stdio" &&
            item.command === s.command &&
            JSON.stringify(item.args) === JSON.stringify(s.args),
        ) ?? servers.find((item) => item.transport === "stdio" && item.name === s.name);
      if (match) {
        if (!matchedServerIds.includes(match.id)) matchedServerIds.push(match.id);
      } else {
        unmatchedServers.push(s.name);
      }
    }
  }

  const matchedToolIds: string[] = [];
  const unmatchedTools: string[] = [];
  const sortedTools = [...def.tools].sort((a, b) => a.position - b.position);

  for (const t of sortedTools) {
    const server = remoteServerByDefName.get(t.server);
    const match = server
      ? tools.find((item) => item.server_id === server.id && item.name === t.name)
      : undefined;
    if (match) {
      if (!matchedToolIds.includes(match.id)) matchedToolIds.push(match.id);
    } else {
      unmatchedTools.push(`${t.server}.${t.name}`);
    }
  }

  return {
    ok: true,
    draft: {
      name: def.agent.name,
      model: def.agent.model,
      instructions: def.agent.instructions,
      toolIds: matchedToolIds,
      serverIds: matchedServerIds,
    },
    unmatchedServers,
    unmatchedTools,
  };
}
