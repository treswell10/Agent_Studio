export type Transport = "http" | "stdio";
export type AuthType = "none" | "bearer";
export type DiscoveryStatus = "ok" | "error" | "not_applicable";

export type McpServer = {
  id: string;
  user_id: string;
  name: string;
  transport: Transport;
  url: string | null;
  command: string | null;
  args: string[];
  env_var_names: string[];
  auth_type: AuthType;
  discovery_status: DiscoveryStatus;
  discovery_error: string | null;
  last_discovered_at: string | null;
  created_at: string;
  updated_at: string;
};

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<
    string,
    { type?: string | string[]; description?: string } & Record<string, unknown>
  >;
  required?: string[];
} & Record<string, unknown>;

export type McpTool = {
  id: string;
  user_id: string;
  server_id: string;
  name: string;
  description: string | null;
  input_schema: JsonSchema | null;
  annotations: unknown;
};

export type Agent = {
  id: string;
  user_id: string;
  name: string;
  model: string;
  instructions: string;
  created_at: string;
  updated_at: string;
};

export type AgentToolLink = {
  agent_id: string;
  tool_id: string;
  position: number;
};

export type AgentServerLink = {
  agent_id: string;
  server_id: string;
  position: number;
};

/** The on-screen (possibly unsaved) state of the selected agent. */
export type AgentDraft = {
  name: string;
  model: string;
  instructions: string;
  /** attached remote tool ids, in attachment order */
  toolIds: string[];
  /** attached local (stdio) server ids, in attachment order */
  serverIds: string[];
};

export const EMPTY_DRAFT: AgentDraft = {
  name: "",
  model: "",
  instructions: "",
  toolIds: [],
  serverIds: [],
};

export function draftEquals(a: AgentDraft, b: AgentDraft): boolean {
  if (a.name !== b.name || a.model !== b.model || a.instructions !== b.instructions) return false;
  if (a.toolIds.length !== b.toolIds.length || a.serverIds.length !== b.serverIds.length) return false;
  return (
    a.toolIds.every((id, index) => id === b.toolIds[index]) &&
    a.serverIds.every((id, index) => id === b.serverIds[index])
  );
}

/** Human-readable one-line command for a stdio server, e.g. `python server.py`. */
export function stdioCommandLine(server: McpServer): string {
  return [server.command ?? "", ...(server.args ?? [])].filter(Boolean).join(" ");
}
