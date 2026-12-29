// mcp-discover — the ONLY place MCP network traffic originates from.
//
// POST { serverId: string }
//  * verifies the caller's JWT and that the server row belongs to them
//  * validates the URL as public https (no http, no loopback) before fetching
//  * connects an MCP client over Streamable HTTP, calls initialize + tools/list
//  * upserts the discovered tools into mcp_tools and records the outcome:
//    discovery_status 'ok' | 'error' + a human-readable discovery_error
//
// A bearer token (if the server is configured with one) is read with the
// service-role client and is never returned to the caller.

import { createClient } from "npm:@supabase/supabase-js@2";
import { Client } from "npm:@modelcontextprotocol/sdk@1.32.2/client/index.js";
import { StreamableHTTPClientTransport } from "npm:@modelcontextprotocol/sdk@1.32.2/client/streamableHttp.js";

const TIMEOUT_MS = 15_000;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

class TimeoutError extends Error {
  constructor(label: string) {
    super(`Timed out after ${Math.round(TIMEOUT_MS / 1000)}s — the server did not respond to ${label}`);
    this.name = "TimeoutError";
  }
}

function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(label)), TIMEOUT_MS);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

const MAX_REDIRECTS = 5;

const PRIVATE_IPV4_PATTERNS: RegExp[] = [
  /^0\./,
  /^10\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.0\.0\./,
  /^192\.0\.2\./,
  /^192\.168\./,
  /^198\.1[89]\./,
  /^198\.51\.100\./,
  /^203\.0\.113\./,
  /^(22[4-9]|23\d|24\d|25[0-5])\./,
];

function normalizeHost(rawHostname: string): string {
  return rawHostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
}

function isIpv4Literal(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = normalizeHost(rawIp);
  if (ip === "::" || ip === "::1" || ip === "0.0.0.0") return true;

  if (ip.includes(":")) {
    // IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice("::ffff:".length);
      if (isIpv4Literal(mapped)) return PRIVATE_IPV4_PATTERNS.some((p) => p.test(mapped));
      const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexMatch) {
        const hi = parseInt(hexMatch[1], 16);
        const lo = parseInt(hexMatch[2], 16);
        const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return PRIVATE_IPV4_PATTERNS.some((p) => p.test(dotted));
      }
      return true;
    }
    if (
      ip.startsWith("fe8") ||
      ip.startsWith("fe9") ||
      ip.startsWith("fea") ||
      ip.startsWith("feb") ||
      ip.startsWith("fc") ||
      ip.startsWith("fd") ||
      ip.startsWith("ff")
    ) {
      return true;
    }
    if (/^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(ip)) return true;
    return false;
  }

  return PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(ip));
}

class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

/** Public https only — no http, no loopback, no link-local/private literals or domains. */
function validateRemoteUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "That doesn't look like a valid URL — it should start with https://";
  }
  if (url.protocol !== "https:") return "Remote MCP servers must use https://";
  if (url.username || url.password) {
    return "URLs with embedded credentials aren't allowed — store a bearer token instead";
  }

  const host = normalizeHost(url.hostname);
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isPrivateOrReservedIp(host)
  ) {
    return "That host is on a private or loopback network — use a public https:// endpoint";
  }
  return null;
}

/** Resolves DNS for non-IP hostnames and rejects if any record points to a private/reserved IP. */
async function ensurePublicEndpoint(rawUrl: string): Promise<URL> {
  const urlProblem = validateRemoteUrl(rawUrl);
  if (urlProblem) throw new SsrfBlockedError(urlProblem);

  const parsed = new URL(rawUrl);
  const host = normalizeHost(parsed.hostname);

  // If the hostname is already an IP literal, validateRemoteUrl checked it.
  if (isIpv4Literal(host) || host.includes(":")) return parsed;

  const resolvedIps: string[] = [];
  for (const recordType of ["A", "AAAA"] as const) {
    try {
      const records = await Deno.resolveDns(host, recordType);
      for (const ip of records) {
        if (typeof ip === "string" && ip.trim() !== "") resolvedIps.push(ip.trim());
      }
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) continue;
      // Ignore missing record type (e.g. no AAAA) when the other family exists;
      // if neither resolves we handle it below.
    }
  }

  for (const ip of resolvedIps) {
    if (isPrivateOrReservedIp(ip)) {
      throw new SsrfBlockedError(
        "That hostname resolves to a private or loopback IP address — blocked for security",
      );
    }
  }

  return parsed;
}

/**
 * Custom fetch that blocks redirects to non-https or private/loopback targets
 * and strips Authorization headers when redirecting across origins.
 */
async function safeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  let currentUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  let currentInit: RequestInit = { ...init, redirect: "manual" };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validatedUrl = await ensurePublicEndpoint(currentUrl);
    const response = await fetch(validatedUrl.toString(), currentInit);

    if (response.status < 300 || response.status >= 400) {
      return response;
    }

    const location = response.headers.get("location");
    if (!location) return response;

    if (hop === MAX_REDIRECTS) {
      throw new SsrfBlockedError("Too many redirects from that MCP endpoint");
    }

    const nextUrl = new URL(location, validatedUrl);
    await ensurePublicEndpoint(nextUrl.toString());

    // Strip credentials on cross-origin redirect and follow HTTP redirect method rules.
    const nextHeaders = new Headers(currentInit.headers);
    if (nextUrl.origin !== validatedUrl.origin) {
      nextHeaders.delete("authorization");
    }
    const status = response.status;
    const method = (currentInit.method ?? "GET").toUpperCase();
    const switchToGet = status === 303 || ((status === 301 || status === 302) && method === "POST");

    await response.body?.cancel().catch(() => {});
    currentUrl = nextUrl.toString();
    currentInit = {
      ...currentInit,
      headers: nextHeaders,
      method: switchToGet ? "GET" : currentInit.method,
      body: switchToGet ? undefined : currentInit.body,
    };
  }

  throw new SsrfBlockedError("Too many redirects from that MCP endpoint");
}

type DiscoveredTool = {
  name: string;
  description: string | null;
  input_schema: unknown;
  annotations: unknown;
};

async function discoverTools(url: string, bearerToken: string | null): Promise<DiscoveredTool[]> {
  await ensurePublicEndpoint(url);
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    fetch: safeFetch,
    requestInit: bearerToken ? { headers: { Authorization: `Bearer ${bearerToken}` } } : undefined,
  });
  const client = new Client({ name: "mcp-agent-studio", version: "1.0.0" });

  try {
    await withTimeout(client.connect(transport), "initialize");

    const tools: DiscoveredTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await withTimeout(
        client.listTools(cursor ? { cursor } : undefined),
        "tools/list",
      );
      for (const tool of page.tools ?? []) {
        if (typeof tool?.name !== "string" || tool.name.trim() === "") continue;
        tools.push({
          name: tool.name.trim(),
          description: typeof tool.description === "string" ? tool.description : null,
          input_schema: tool.inputSchema ?? null,
          annotations: tool.annotations ?? null,
        });
      }
      cursor = page.nextCursor;
    } while (cursor);

    return tools;
  } finally {
    await client.close().catch(() => {});
  }
}

function hasHttpStatus(error: unknown): number | null {
  const e = error as { status?: unknown; code?: unknown } | null;
  if (e && typeof e.status === "number") return e.status;
  if (e && typeof e.code === "number") return e.code;
  return null;
}

function isTransportFailure(error: unknown): boolean {
  if (error instanceof SsrfBlockedError) return false;
  if (error instanceof TimeoutError) return true;
  if (hasHttpStatus(error) !== null) return false;
  const message = error instanceof Error ? error.message : String(error);
  return /fetch|network|connect|dns|socket|closed|ECONN|ENOTFOUND/i.test(message);
}

/** Turns any failure into something a person can act on. */
function toFriendlyMessage(error: unknown, hadToken: boolean): string {
  if (error instanceof SsrfBlockedError) return error.message;
  if (error instanceof TimeoutError) return error.message;

  const status = hasHttpStatus(error);
  if (status === 401) {
    return hadToken
      ? "401 Unauthorized — the server rejected the stored bearer token"
      : "401 Unauthorized — this server requires a bearer token";
  }
  if (status === 403) return "403 Forbidden — the server refused access to tools/list";
  if (status === 404) return "404 Not Found — there's no MCP endpoint at that URL";
  if (status === 405) return "405 Method Not Allowed — that URL isn't an MCP endpoint";
  if (status === 429) return "429 Too Many Requests — the server is rate limiting us, try again shortly";
  if (status !== null && status >= 500) {
    return `The server returned ${status} — it's having problems on its side`;
  }

  const raw = error instanceof Error ? error.message : String(error);

  if (/invalid.*(initialize|json|content)|unexpected.*(json|content)|parse|json-rpc/i.test(raw)) {
    return "Not an MCP endpoint: no initialize response";
  }
  if (/fetch|network|connect|dns|socket|ECONN|ENOTFOUND/i.test(raw)) {
    return "Couldn't reach that server — check the URL is live and public";
  }
  if (/session/i.test(raw)) {
    return "The server dropped the MCP session — try discovering again";
  }
  const trimmed = raw.length > 180 ? `${raw.slice(0, 180)}…` : raw;
  return `Discovery failed: ${trimmed || "unknown error"}`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return json({ ok: false, error: "Method not allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ ok: false, error: "Function is missing its Supabase configuration" }, 500);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ ok: false, error: "Not signed in" }, 401);
  }

  // User-scoped client: every read/write here is enforced by RLS.
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await userClient.auth.getUser();
  const userId = userData?.user?.id;
  if (userError || !userId) {
    return json({ ok: false, error: "Your session has expired — sign in again" }, 401);
  }

  let body: { serverId?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Expected a JSON body with a serverId" }, 400);
  }
  const serverId = typeof body.serverId === "string" ? body.serverId : "";
  if (!serverId) {
    return json({ ok: false, error: "Missing serverId" }, 400);
  }

  // Ownership check: RLS only returns this row if it belongs to the caller.
  const { data: server, error: serverError } = await userClient
    .from("mcp_servers")
    .select("id, transport, url, auth_type")
    .eq("id", serverId)
    .maybeSingle();

  if (serverError) {
    return json({ ok: false, error: "Couldn't load that server" }, 500);
  }
  if (!server) {
    return json({ ok: false, error: "That server doesn't exist, or isn't yours" }, 404);
  }
  if (server.transport !== "http") {
    return json(
      { ok: false, error: "Only remote (https) servers can be discovered — stdio servers are config-only" },
      400,
    );
  }

  const urlProblem = validateRemoteUrl(server.url ?? "");
  if (urlProblem) {
    await recordFailure(userClient, serverId, urlProblem);
    return json({ ok: false, status: "error", message: urlProblem }, 200);
  }

  // Read the stored bearer token with the service-role client. It never
  // leaves this function.
  let bearerToken: string | null = null;
  if (server.auth_type === "bearer") {
    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: secret } = await adminClient
      .from("mcp_server_secrets")
      .select("bearer_token")
      .eq("server_id", serverId)
      .maybeSingle();
    bearerToken = secret?.bearer_token ?? null;
  }

  // One retry on a transport-level failure (timeout / network), as the PRD asks.
  let tools: DiscoveredTool[] | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      tools = await discoverTools(server.url as string, bearerToken);
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 0 && isTransportFailure(error)) continue;
      break;
    }
  }

  if (lastError !== null || tools === null) {
    const message = toFriendlyMessage(lastError, bearerToken !== null);
    await recordFailure(userClient, serverId, message);
    return json({ ok: false, status: "error", message }, 200);
  }

  // Persist the discovered tool set: upsert on (server_id, name), then drop
  // tools the server no longer exposes.
  const rows = tools.map((tool) => ({
    user_id: userId,
    server_id: serverId,
    name: tool.name,
    description: tool.description,
    input_schema: tool.input_schema,
    annotations: tool.annotations,
  }));

  if (rows.length > 0) {
    const { error: upsertError } = await userClient
      .from("mcp_tools")
      .upsert(rows, { onConflict: "server_id,name" });
    if (upsertError) {
      const message = "Discovered tools, but couldn't save them — try again";
      await recordFailure(userClient, serverId, message);
      return json({ ok: false, status: "error", message }, 500);
    }
  }

  const keep = new Set(tools.map((tool) => tool.name));
  const { data: existing } = await userClient
    .from("mcp_tools")
    .select("id, name")
    .eq("server_id", serverId);

  const staleIds = (existing ?? []).filter((row) => !keep.has(row.name)).map((row) => row.id);
  if (staleIds.length > 0) {
    await userClient.from("mcp_tools").delete().in("id", staleIds);
  }

  const { error: okError } = await userClient
    .from("mcp_servers")
    .update({
      discovery_status: "ok",
      discovery_error: null,
      last_discovered_at: new Date().toISOString(),
    })
    .eq("id", serverId);

  if (okError) {
    return json({ ok: false, error: "Discovered the tools but couldn't update the server record" }, 500);
  }

  return json({ ok: true, status: "ok", toolCount: rows.length, removedCount: staleIds.length }, 200);
});

async function recordFailure(
  // deno-lint-ignore no-explicit-any
  userClient: any,
  serverId: string,
  message: string,
): Promise<void> {
  await userClient
    .from("mcp_servers")
    .update({
      discovery_status: "error",
      discovery_error: message,
      last_discovered_at: new Date().toISOString(),
    })
    .eq("id", serverId);
}
