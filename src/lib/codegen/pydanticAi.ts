import { DEFAULT_GROQ_ENDPOINT, DEFAULT_MAX_TOKENS, DEFAULT_TEMPERATURE } from "../defaults";
import { slugify } from "../slug";
import type { AgentDraft, McpServer, McpTool } from "../types";

/**
 * Emits a runnable Pydantic AI v2 Python module from the on-screen agent.
 *
 * Verified against the current pydantic-ai docs:
 *  - `from pydantic_ai.mcp import MCPToolset`; `MCPToolset("<https url>")` for
 *    Streamable HTTP remote servers.
 *  - `.filtered(lambda ctx, tool: tool.name in {...})` on any toolset (the
 *    predicate receives the run context and a ToolDefinition with `.name`).
 *  - `MCPToolset(StdioTransport(command=..., args=[...]))` with StdioTransport
 *    imported from `fastmcp.client.transports`.
 *  - `Agent("<provider:model>", instructions=..., toolsets=[...])`, run inside
 *    `async with agent:`.
 *
 * The v2-removed classes (MCPServerStreamableHTTP / MCPServerStdio /
 * MCPServerSSE / MCPServerHTTP / load_mcp_servers) are never emitted.
 */

export type FilteredToolsetNote = {
  serverName: string;
  variableName: string;
  toolNames: string[];
};

export type StdioToolsetNote = {
  serverName: string;
  variableName: string;
  envVarNames: string[];
};

export type PythonModule = {
  code: string;
  filename: string;
  filteredToolsets: FilteredToolsetNote[];
  stdioToolsets: StdioToolsetNote[];
};

const PYTHON_RESERVED = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "break", "class",
  "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global",
  "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise",
  "return", "try", "while", "with", "yield", "match", "case", "type", "self", "cls",
]);

/** Names the generated module already uses — a toolset variable must not collide. */
const TAKEN_NAMES = new Set([
  "agent", "asyncio", "os", "main", "result", "ctx", "tool", "name", "lambda",
]);

/** Python double-quoted string literal (JSON escaping is valid Python escaping). */
function pyStr(value: string): string {
  return JSON.stringify(value);
}

/** Uses a raw triple-quoted literal when safe, otherwise an escaped literal. */
function pyText(value: string): string {
  const canUseTriple =
    value.includes("\n") &&
    !value.includes('"""') &&
    !value.includes("\\") &&
    !value.endsWith('"');
  if (canUseTriple) return `"""${value}"""`;
  return pyStr(value);
}

function oneLineComment(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function toSnakeCase(input: string): string {
  const base = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  const safe = base || "server";
  return /^[0-9]/.test(safe) ? `mcp_${safe}` : safe;
}

function uniqueIdentifier(raw: string, used: Set<string>): string {
  let base = toSnakeCase(raw);
  if (PYTHON_RESERVED.has(base)) base = `${base}_server`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

type RemotePlan = {
  kind: "http";
  server: McpServer;
  toolNames: string[];
  position: number;
  variable: string;
};

type StdioPlan = {
  kind: "stdio";
  server: McpServer;
  position: number;
  variable: string;
};

type Plan = RemotePlan | StdioPlan;

const EXAMPLE_PROMPT = "What can you help me with?";

const PROVIDER_ENV_VARS: Record<string, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  "google-gla": "GEMINI_API_KEY",
  "google-vertex": "GOOGLE_APPLICATION_CREDENTIALS",
  groq: "GROQ_API_KEY",
  mistral: "MISTRAL_API_KEY",
  cohere: "CO_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  bedrock: "AWS_ACCESS_KEY_ID",
};

export function inferProviderEnvVar(model: string): string | null {
  const colon = model.indexOf(":");
  if (colon <= 0) return null;
  const provider = model.slice(0, colon).trim().toLowerCase();
  return PROVIDER_ENV_VARS[provider] ?? null;
}

export function buildEnvTemplate(args: {
  draft: AgentDraft;
  servers: McpServer[];
}): { filename: string; content: string; keys: string[] } {
  const serverById = new Map(args.servers.map((server) => [server.id, server]));
  const keys: string[] = [];
  const providerKey = inferProviderEnvVar(args.draft.model);
  if (providerKey) keys.push(providerKey);

  args.draft.serverIds.forEach((id) => {
    const server = serverById.get(id);
    if (!server || server.transport !== "stdio") return;
    (server.env_var_names ?? []).forEach((name) => {
      if (name && !keys.includes(name)) keys.push(name);
    });
  });

  const lines = [
    `# Runtime environment variables for ${args.draft.name.trim() || "Untitled agent"}`,
    "# Fill these in locally — MCP Agent Studio never stores or exports secret values.",
    "",
  ];
  if (keys.length === 0) {
    lines.push("# Add your model provider API key below (e.g. GROQ_API_KEY=)");
  } else {
    keys.forEach((key) => lines.push(`${key}=`));
  }
  if (providerKey === "GROQ_API_KEY") {
    lines.push(`GROQ_ENDPOINT=${DEFAULT_GROQ_ENDPOINT}`);
  }
  lines.push(`TEMPERATURE=${DEFAULT_TEMPERATURE}`);
  lines.push(`MAX_TOKENS=${DEFAULT_MAX_TOKENS}`);
  return {
    filename: `${slugify(args.draft.name, "agent")}.env.example`,
    content: `${lines.join("\n")}\n`,
    keys,
  };
}

export function buildPythonModule(args: {
  draft: AgentDraft;
  servers: McpServer[];
  tools: McpTool[];
  generatedAt?: string;
}): PythonModule {
  const { draft, servers, tools } = args;
  const generatedAt = args.generatedAt ?? new Date().toISOString();

  const serverById = new Map(servers.map((server) => [server.id, server]));
  const toolById = new Map(tools.map((tool) => [tool.id, tool]));

  // Group attached remote tools by their server, keeping first-attachment order.
  const remoteByServer = new Map<string, RemotePlan>();
  draft.toolIds.forEach((toolId, index) => {
    const tool = toolById.get(toolId);
    if (!tool) return;
    const server = serverById.get(tool.server_id);
    if (!server || server.transport !== "http") return;
    let plan = remoteByServer.get(server.id);
    if (!plan) {
      plan = { kind: "http", server, toolNames: [], position: index + 1, variable: "" };
      remoteByServer.set(server.id, plan);
    }
    if (!plan.toolNames.includes(tool.name)) plan.toolNames.push(tool.name);
  });

  const stdioPlans: StdioPlan[] = [];
  draft.serverIds.forEach((serverId, index) => {
    const server = serverById.get(serverId);
    if (server && server.transport === "stdio") {
      stdioPlans.push({ kind: "stdio", server, position: 10_000 + index, variable: "" });
    }
  });

  const used = new Set<string>(TAKEN_NAMES);
  const plans: Plan[] = [...Array.from(remoteByServer.values()), ...stdioPlans].sort(
    (a, b) => a.position - b.position,
  );
  plans.forEach((plan) => {
    plan.variable = uniqueIdentifier(plan.server.name, used);
    if (plan.kind === "stdio" && (plan.server.env_var_names ?? []).some(Boolean)) {
      used.add(`${plan.variable}_env`);
    }
  });

  const orderedStdio = plans.filter((plan): plan is StdioPlan => plan.kind === "stdio");
  const hasStdioEnv = orderedStdio.some((plan) => (plan.server.env_var_names ?? []).length > 0);
  const providerEnvVar = inferProviderEnvVar(draft.model);

  const lines: string[] = [];

  lines.push(
    "# MCP Agent Studio — generated agent module",
    `# Agent: ${oneLineComment(draft.name.trim() || "Untitled agent")}`,
    `# Generated: ${generatedAt}`,
    "#",
    "# Generated by MCP Agent Studio, which only exports an agent definition and",
    "# does not run agents. This file is meant to be run in your own Python",
    "# process, with your own model key set in your environment.",
    ...(providerEnvVar ? [`# Expected provider key in environment: ${providerEnvVar}`] : []),
    "#",
    "# Install the runtime dependencies first:",
    '#     pip install "pydantic-ai" fastmcp',
    "",
    "import asyncio",
  );
  if (hasStdioEnv) {
    lines.push("import os");
  }
  lines.push(
    "",
    "from pydantic_ai import Agent, ModelSettings",
    "from pydantic_ai.mcp import MCPToolset",
  );

  if (orderedStdio.length > 0) {
    lines.push("from fastmcp.client.transports import StdioTransport");
  }
  lines.push("");

  // Toolsets
  const filteredToolsets: FilteredToolsetNote[] = [];
  for (const plan of plans) {
    if (plan.kind === "http") {
      const namesLiteral = `{${plan.toolNames.map(pyStr).join(", ")}}`;
      lines.push(
        `# ${oneLineComment(plan.server.name)} — remote MCP server (Streamable HTTP)`,
        `${plan.variable} = MCPToolset(${pyStr(plan.server.url ?? "")}).filtered(`,
        `    lambda ctx, tool: tool.name in ${namesLiteral}`,
        ")",
        "",
      );
      filteredToolsets.push({
        serverName: plan.server.name,
        variableName: plan.variable,
        toolNames: [...plan.toolNames],
      });
    } else {
      const argsLiteral = (plan.server.args ?? []).map(pyStr).join(", ");
      const envNames = (plan.server.env_var_names ?? []).filter(Boolean);
      if (envNames.length > 0) {
        // Trailing comma keeps a single name a tuple — `("API_KEY")` would be a string.
        const tupleLiteral = `(${envNames.map(pyStr).join(", ")},)`;
        lines.push(
          `# ${oneLineComment(plan.server.name)} — local stdio MCP server (run on your machine)`,
          `# Env vars are read from os.environ at runtime — values are never written into this file.`,
          `${plan.variable}_env = {name: os.environ[name] for name in ${tupleLiteral}}`,
          `${plan.variable} = MCPToolset(`,
          `    StdioTransport(command=${pyStr(plan.server.command ?? "")}, args=[${argsLiteral}], env=${plan.variable}_env)`,
          ")",
          "",
        );
      } else {
        lines.push(
          `# ${oneLineComment(plan.server.name)} — local stdio MCP server (run on your machine)`,
          `${plan.variable} = MCPToolset(`,
          `    StdioTransport(command=${pyStr(plan.server.command ?? "")}, args=[${argsLiteral}])`,
          ")",
          "",
        );
      }
    }
  }

  const stdioToolsets: StdioToolsetNote[] = orderedStdio.map((plan) => ({
    serverName: plan.server.name,
    variableName: plan.variable,
    envVarNames: [...(plan.server.env_var_names ?? [])],
  }));

  const toolsetVariables = plans.map((plan) => plan.variable);

  lines.push(
    "agent = Agent(",
    `    ${pyStr(draft.model)},`,
    `    instructions=${pyText(draft.instructions)},`,
    `    model_settings=ModelSettings(temperature=${DEFAULT_TEMPERATURE}, max_tokens=${DEFAULT_MAX_TOKENS}),`,
    `    toolsets=[${toolsetVariables.join(", ")}],`,
    ")",
    "",
    "",
    "async def main() -> None:",
    "    async with agent:",
    `        result = await agent.run(${pyStr(EXAMPLE_PROMPT)})`,
    "        print(result.output)",
    "",
    "",
    'if __name__ == "__main__":',
    "    asyncio.run(main())",
    "",
  );

  return {
    code: lines.join("\n"),
    filename: `agent_${slugify(draft.name, "agent")}.py`,
    filteredToolsets,
    stdioToolsets,
  };
}
