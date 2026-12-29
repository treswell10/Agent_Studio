import { DEFAULT_AGENT_MODEL } from "./defaults";
import { DEFAULT_REMOTE_SERVERS, DEFAULT_STDIO_SERVERS } from "./defaultTools";
import { normalizeUrlForCompare } from "./serverUrl";
import { supabase } from "./supabase";
import type {
  Agent,
  AgentDraft,
  AgentServerLink,
  AgentToolLink,
  McpServer,
  McpTool,
} from "./types";

export type StudioSnapshot = {
  servers: McpServer[];
  tools: McpTool[];
  agents: Agent[];
  agentTools: AgentToolLink[];
  agentServers: AgentServerLink[];
};

export type DiscoveryOutcome = { ok: boolean; message?: string; toolCount?: number };

const NETWORK_MESSAGE =
  "We couldn't reach the studio's backend — check your connection and try again.";

/** Turns a Postgres/RLS error into something a person can act on. */
function friendlyDbError(
  error: { code?: string; message?: string } | null,
  fallback: string,
): string {
  if (!error) return fallback;
  if (error.code === "23505") {
    return "A server with that URL is already registered — refresh its discovery instead.";
  }
  if (error.code === "23514") {
    return "That server didn't pass validation — remote servers need a public https:// URL.";
  }
  if (error.code === "42501" || /row-level security/i.test(error.message ?? "")) {
    return "Your session can't change that record — sign in again.";
  }
  return fallback;
}

function normalizeServer(row: McpServer): McpServer {
  return {
    ...row,
    args: Array.isArray(row.args) ? row.args.map(String) : [],
    env_var_names: Array.isArray(row.env_var_names) ? row.env_var_names.map(String) : [],
  };
}

function fail(error: { code?: string; message?: string } | null, fallback: string): never {
  throw new Error(friendlyDbError(error, fallback));
}

/* ------------------------------------------------------------------------- */
/* Reads                                                                     */
/* ------------------------------------------------------------------------- */

export async function loadStudio(): Promise<StudioSnapshot> {
  const [serversRes, toolsRes, agentsRes, agentToolsRes, agentServersRes] = await Promise.all([
    supabase.from("mcp_servers").select("*").order("created_at", { ascending: true }),
    supabase.from("mcp_tools").select("*").order("name", { ascending: true }),
    supabase.from("agents").select("*").order("updated_at", { ascending: false }),
    supabase.from("agent_tools").select("agent_id, tool_id, position"),
    supabase.from("agent_servers").select("agent_id, server_id, position"),
  ]);

  if (serversRes.error) fail(serversRes.error, "We couldn't load your servers — try again.");
  if (toolsRes.error) fail(toolsRes.error, "We couldn't load your discovered tools — try again.");
  if (agentsRes.error) fail(agentsRes.error, "We couldn't load your agents — try again.");
  if (agentToolsRes.error) fail(agentToolsRes.error, "We couldn't load your agents — try again.");
  if (agentServersRes.error) fail(agentServersRes.error, "We couldn't load your agents — try again.");

  return {
    servers: ((serversRes.data ?? []) as McpServer[]).map(normalizeServer),
    tools: (toolsRes.data ?? []) as McpTool[],
    agents: (agentsRes.data ?? []) as Agent[],
    agentTools: (agentToolsRes.data ?? []) as AgentToolLink[],
    agentServers: (agentServersRes.data ?? []) as AgentServerLink[],
  };
}

export async function loadServersAndTools(): Promise<{ servers: McpServer[]; tools: McpTool[] }> {
  const [serversRes, toolsRes] = await Promise.all([
    supabase.from("mcp_servers").select("*").order("created_at", { ascending: true }),
    supabase.from("mcp_tools").select("*").order("name", { ascending: true }),
  ]);
  if (serversRes.error) fail(serversRes.error, "We couldn't refresh your servers — try again.");
  if (toolsRes.error) fail(toolsRes.error, "We couldn't refresh your tools — try again.");
  return {
    servers: ((serversRes.data ?? []) as McpServer[]).map(normalizeServer),
    tools: (toolsRes.data ?? []) as McpTool[],
  };
}

export async function loadAgents(): Promise<Agent[]> {
  const { data, error } = await supabase
    .from("agents")
    .select("*")
    .order("updated_at", { ascending: false });
  if (error) fail(error, "We couldn't refresh your agents — try again.");
  return (data ?? []) as Agent[];
}

/* ------------------------------------------------------------------------- */
/* Server registry                                                           */
/* ------------------------------------------------------------------------- */

export async function insertRemoteServer(
  userId: string,
  name: string,
  url: string,
): Promise<McpServer> {
  const { data, error } = await supabase
    .from("mcp_servers")
    .insert({
      user_id: userId,
      name,
      transport: "http",
      url,
      auth_type: "none",
      discovery_status: "not_applicable",
    })
    .select("*")
    .single();
  if (error) fail(error, "We couldn't save that server — try again.");
  return normalizeServer(data as McpServer);
}

export async function insertStdioServer(
  userId: string,
  input: { name: string; command: string; args: string[]; envVarNames: string[] },
): Promise<McpServer> {
  const { data, error } = await supabase
    .from("mcp_servers")
    .insert({
      user_id: userId,
      name: input.name,
      transport: "stdio",
      command: input.command,
      args: input.args,
      env_var_names: input.envVarNames,
      auth_type: "none",
      discovery_status: "not_applicable",
    })
    .select("*")
    .single();
  if (error) fail(error, "We couldn't save that server — try again.");
  return normalizeServer(data as McpServer);
}

export async function updateRemoteServer(
  serverId: string,
  input: { name: string; url: string; urlChanged: boolean },
): Promise<McpServer> {
  const patch: Record<string, unknown> = {
    name: input.name,
    url: input.url,
  };
  if (input.urlChanged) {
    patch.discovery_status = "not_applicable";
    patch.discovery_error = null;
    patch.last_discovered_at = null;
  }
  const { data, error } = await supabase
    .from("mcp_servers")
    .update(patch)
    .eq("id", serverId)
    .select("*")
    .single();
  if (error) fail(error, "We couldn't update that server — try again.");

  if (input.urlChanged) {
    const { error: toolsError } = await supabase
      .from("mcp_tools")
      .delete()
      .eq("server_id", serverId);
    if (toolsError) fail(toolsError, "Server updated, but we couldn't clear its old tools.");
  }

  return normalizeServer(data as McpServer);
}

export async function updateStdioServer(
  serverId: string,
  input: { name: string; command: string; args: string[]; envVarNames: string[] },
): Promise<McpServer> {
  const { data, error } = await supabase
    .from("mcp_servers")
    .update({
      name: input.name,
      command: input.command,
      args: input.args,
      env_var_names: input.envVarNames,
    })
    .eq("id", serverId)
    .select("*")
    .single();
  if (error) fail(error, "We couldn't update that server — try again.");
  return normalizeServer(data as McpServer);
}

export async function deleteServerRow(serverId: string): Promise<void> {
  const { error } = await supabase.from("mcp_servers").delete().eq("id", serverId);
  if (error) fail(error, "We couldn't delete that server — try again.");
}

/**
 * Seeds verified public remote MCP servers (plus their pre-discovered tools)
 * and starter local stdio configs into the current user's workspace, skipping
 * any entries that are already registered.
 */
export async function seedDefaultTools(
  userId: string,
  existingServers: McpServer[],
): Promise<{ addedServers: number; addedTools: number }> {
  const existingUrls = new Set(
    existingServers
      .filter((s) => s.transport === "http" && s.url)
      .map((s) => normalizeUrlForCompare(s.url as string)),
  );
  const existingStdio = new Set(
    existingServers
      .filter((s) => s.transport === "stdio")
      .map((s) => `${s.command ?? ""}\0${JSON.stringify(s.args ?? [])}`),
  );

  let addedServers = 0;
  let addedTools = 0;
  const now = new Date().toISOString();

  for (const spec of DEFAULT_REMOTE_SERVERS) {
    if (existingUrls.has(normalizeUrlForCompare(spec.url))) continue;

    const { data: inserted, error: serverErr } = await supabase
      .from("mcp_servers")
      .insert({
        user_id: userId,
        name: spec.name,
        transport: "http",
        url: spec.url,
        auth_type: "none",
        discovery_status: "ok",
        last_discovered_at: now,
      })
      .select("*")
      .single();

    if (serverErr) {
      if (serverErr.code === "23505") continue;
      fail(serverErr, "We couldn't add the default servers — try again.");
    }

    addedServers += 1;

    if (spec.tools.length > 0) {
      const rows = spec.tools.map((tool) => ({
        user_id: userId,
        server_id: (inserted as McpServer).id,
        name: tool.name,
        description: tool.description,
        input_schema: tool.input_schema,
        annotations: tool.annotations,
      }));
      const { error: toolErr } = await supabase
        .from("mcp_tools")
        .upsert(rows, { onConflict: "server_id,name" });
      if (toolErr) fail(toolErr, "Default server added, but its tools couldn't be saved.");
      addedTools += rows.length;
    }
  }

  for (const spec of DEFAULT_STDIO_SERVERS) {
    const sig = `${spec.command}\0${JSON.stringify(spec.args)}`;
    if (existingStdio.has(sig)) continue;

    const { error: stdioErr } = await supabase.from("mcp_servers").insert({
      user_id: userId,
      name: spec.name,
      transport: "stdio",
      command: spec.command,
      args: spec.args,
      env_var_names: spec.env_var_names,
      auth_type: "none",
      discovery_status: "not_applicable",
    });
    if (stdioErr) fail(stdioErr, "We couldn't add the default local servers — try again.");
    addedServers += 1;
  }

  return { addedServers, addedTools };
}

/* ------------------------------------------------------------------------- */
/* Edge Functions (the only path to an MCP server)                           */
/* ------------------------------------------------------------------------- */

async function invokeFunction<T>(
  name: string,
  body: Record<string, unknown>,
): Promise<{ data: T | null; error: string | null }> {
  try {
    const { data, error } = await supabase.functions.invoke(name, { body });
    if (!error) return { data: (data ?? null) as T | null, error: null };

    let message = NETWORK_MESSAGE;
    const context = (error as { context?: unknown }).context;
    if (context && typeof context === "object" && "json" in context) {
      try {
        const payload = (await (context as Response).json()) as { error?: unknown };
        if (typeof payload?.error === "string" && payload.error) message = payload.error;
      } catch {
        /* keep the network message */
      }
    }
    return { data: null, error: message };
  } catch {
    return { data: null, error: NETWORK_MESSAGE };
  }
}

/** Calls `mcp-discover`; the function does the tools/list call and stores results. */
export async function discoverServer(serverId: string): Promise<DiscoveryOutcome> {
  const res = await invokeFunction<{
    ok?: boolean;
    toolCount?: number;
    message?: string;
    error?: string;
  }>("mcp-discover", { serverId });

  if (res.error) return { ok: false, message: res.error };
  const payload = res.data;
  if (!payload) return { ok: false, message: "Discovery returned an empty response — try again." };
  if (payload.ok) return { ok: true, toolCount: payload.toolCount ?? 0 };
  return {
    ok: false,
    message: payload.message ?? payload.error ?? "Discovery failed — try again.",
  };
}

/** Stores (or clears, with `null`) a server's bearer token inside the Edge Function. */
export async function saveBearerToken(
  serverId: string,
  token: string | null,
): Promise<{ ok: boolean; message?: string }> {
  const res = await invokeFunction<{ ok?: boolean; error?: string }>("mcp-server-secret", {
    serverId,
    token,
  });
  if (res.error) return { ok: false, message: res.error };
  if (!res.data?.ok) {
    return { ok: false, message: res.data?.error ?? "We couldn't save that token — try again." };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------------- */
/* Agents                                                                    */
/* ------------------------------------------------------------------------- */

export async function insertAgent(userId: string): Promise<Agent> {
  const { data, error } = await supabase
    .from("agents")
    .insert({
      user_id: userId,
      name: "Untitled agent",
      model: DEFAULT_AGENT_MODEL,
      instructions: "",
    })
    .select("*")
    .single();
  if (error) fail(error, "We couldn't create an agent — try again.");
  return data as Agent;
}

export async function persistAgentDraft(agentId: string, draft: AgentDraft): Promise<void> {
  const { error: agentError } = await supabase
    .from("agents")
    .update({ name: draft.name, model: draft.model, instructions: draft.instructions })
    .eq("id", agentId);
  if (agentError) fail(agentError, "We couldn't save the agent — try again.");

  const { error: clearToolsError } = await supabase
    .from("agent_tools")
    .delete()
    .eq("agent_id", agentId);
  if (clearToolsError) fail(clearToolsError, "We couldn't save the tool selection — try again.");

  if (draft.toolIds.length > 0) {
    const { error: insertToolsError } = await supabase.from("agent_tools").insert(
      draft.toolIds.map((toolId, position) => ({
        agent_id: agentId,
        tool_id: toolId,
        position,
      })),
    );
    if (insertToolsError) {
      fail(insertToolsError, "We couldn't save the tool selection — try again.");
    }
  }

  const { error: clearServersError } = await supabase
    .from("agent_servers")
    .delete()
    .eq("agent_id", agentId);
  if (clearServersError) fail(clearServersError, "We couldn't save the server selection — try again.");

  if (draft.serverIds.length > 0) {
    const { error: insertServersError } = await supabase.from("agent_servers").insert(
      draft.serverIds.map((serverId, position) => ({
        agent_id: agentId,
        server_id: serverId,
        position,
      })),
    );
    if (insertServersError) {
      fail(insertServersError, "We couldn't save the server selection — try again.");
    }
  }
}

export async function deleteAgentRow(agentId: string): Promise<void> {
  const { error } = await supabase.from("agents").delete().eq("id", agentId);
  if (error) fail(error, "We couldn't delete that agent — try again.");
}
