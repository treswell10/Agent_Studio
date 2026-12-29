import type { IncomingMessage, ServerResponse } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadEnv, type Plugin } from "vite";

type ChatMessageInput = {
  role: "user" | "assistant";
  content: string;
};

type ToolInput = {
  serverUrl: string;
  serverName: string;
  name: string;
  description?: string | null;
  inputSchema?: Record<string, unknown> | null;
};

type RunRequest = {
  model?: string;
  instructions?: string;
  temperature?: number;
  maxTokens?: number;
  messages?: ChatMessageInput[];
  tools?: ToolInput[];
};

type ToolCallTrace = {
  serverName: string;
  toolName: string;
  args: Record<string, unknown>;
  resultPreview: string;
  error?: string;
};

type OpenAIToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

type OpenAIMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: OpenAIToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

const MAX_BODY_BYTES = 256 * 1024;
const MAX_TOOL_ROUNDS = 4;
const MAX_TOOL_OUTPUT_CHARS = 6_000;
const MCP_TIMEOUT_MS = 15_000;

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

function stripQuotes(raw: string | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isAllowedRemoteUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "::") {
    return false;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && PRIVATE_IPV4_PATTERNS.some((p) => p.test(host))) {
    return false;
  }
  return true;
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("Invalid JSON request body."));
      }
    });
    req.on("error", () => reject(new Error("Failed to read request body.")));
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

function resolveRuntimeConfig(mode: string) {
  const env = loadEnv(mode, process.cwd(), "");
  const apiKey = stripQuotes(env.GROQ_API_KEY);
  const endpoint = (stripQuotes(env.GROQ_ENDPOINT) || "https://api.groq.com/openai/v1").replace(
    /\/+$/,
    "",
  );
  const defaultModel = stripQuotes(env.MODEL) || "openai/gpt-oss-120b";
  const parsedTemp = Number(stripQuotes(env.TEMPERATURE));
  const temperature = Number.isFinite(parsedTemp) ? parsedTemp : 0.7;
  const parsedMaxTokens = Number(stripQuotes(env.MAX_TOKENS));
  const maxTokens =
    Number.isFinite(parsedMaxTokens) && parsedMaxTokens > 0 ? Math.round(parsedMaxTokens) : 1000;

  return {
    apiKey,
    endpoint,
    defaultModel,
    temperature,
    maxTokens,
  };
}

function sanitizeToolName(raw: string, used: Set<string>): string {
  const base = raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60) || "tool";
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 56)}_${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function formatMcpResult(result: unknown): string {
  if (!result || typeof result !== "object") return String(result ?? "");
  const record = result as { content?: Array<{ type?: string; text?: string }>; structuredContent?: unknown };
  if (Array.isArray(record.content)) {
    const textParts = record.content
      .map((item) => {
        if (item && typeof item.text === "string") return item.text;
        return JSON.stringify(item);
      })
      .filter(Boolean);
    if (textParts.length > 0) {
      return textParts.join("\n\n").slice(0, MAX_TOOL_OUTPUT_CHARS);
    }
  }
  if (record.structuredContent !== undefined) {
    return JSON.stringify(record.structuredContent).slice(0, MAX_TOOL_OUTPUT_CHARS);
  }
  return JSON.stringify(result).slice(0, MAX_TOOL_OUTPUT_CHARS);
}

async function callRemoteMcpTool(
  serverUrl: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<string> {
  if (!isAllowedRemoteUrl(serverUrl)) {
    throw new Error(`Blocked non-public or non-HTTPS MCP server URL: ${serverUrl}`);
  }

  const client = new Client({ name: "mcp-agent-studio-runner", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(serverUrl));

  const runPromise = (async () => {
    try {
      await client.connect(transport);
      const output = await client.callTool({ name: toolName, arguments: args });
      return formatMcpResult(output);
    } finally {
      await client.close().catch(() => {});
    }
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      runPromise,
      new Promise<string>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`MCP tool "${toolName}" timed out after ${MCP_TIMEOUT_MS / 1000}s.`)),
          MCP_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function attachMiddleware(
  middlewares: {
    use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
  },
  mode: string,
): void {
  middlewares.use((req, res, next) => {
    const pathname = (req.url ?? "").split("?")[0];
    if (pathname !== "/api/agent/status" && pathname !== "/api/agent/run") {
      next();
      return;
    }

    const cfg = resolveRuntimeConfig(mode);

    if (pathname === "/api/agent/status" && req.method === "GET") {
      sendJson(res, 200, {
        configured: Boolean(cfg.apiKey),
        provider: "groq",
        endpoint: cfg.endpoint,
        model: cfg.defaultModel,
        agentModel: `groq:${cfg.defaultModel}`,
        temperature: cfg.temperature,
        maxTokens: cfg.maxTokens,
      });
      return;
    }

    if (pathname === "/api/agent/run" && req.method === "POST") {
      void (async () => {
        if (!cfg.apiKey) {
          sendJson(res, 500, {
            error: "GROQ_API_KEY is not set in .env.local. Add it and restart the dev server.",
          });
          return;
        }

        let body: RunRequest;
        try {
          body = (await readJsonBody(req)) as RunRequest;
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid request." });
          return;
        }

        const rawMessages = Array.isArray(body.messages) ? body.messages : [];
        const validMessages = rawMessages.filter(
          (m): m is ChatMessageInput =>
            Boolean(m) &&
            (m.role === "user" || m.role === "assistant") &&
            typeof m.content === "string" &&
            m.content.trim().length > 0,
        );
        if (validMessages.length === 0) {
          sendJson(res, 400, { error: "Send at least one message to run the agent." });
          return;
        }

        const requestedModel = typeof body.model === "string" ? body.model.trim() : "";
        let modelId = cfg.defaultModel;
        if (requestedModel) {
          const colonIndex = requestedModel.indexOf(":");
          if (colonIndex > 0) {
            const provider = requestedModel.slice(0, colonIndex).trim().toLowerCase();
            if (provider !== "groq") {
              sendJson(res, 400, {
                error: `Local runner is configured for Groq (got provider "${provider}"). Switch the model to groq:${cfg.defaultModel}.`,
              });
              return;
            }
            modelId = requestedModel.slice(colonIndex + 1).trim() || cfg.defaultModel;
          } else {
            modelId = requestedModel;
          }
        }

        const temperature =
          typeof body.temperature === "number" && Number.isFinite(body.temperature)
            ? body.temperature
            : cfg.temperature;
        const maxTokens =
          typeof body.maxTokens === "number" && Number.isFinite(body.maxTokens) && body.maxTokens > 0
            ? Math.round(body.maxTokens)
            : cfg.maxTokens;

        const usedNames = new Set<string>();
        const toolRegistry = new Map<string, ToolInput>();
        const openAiTools = (Array.isArray(body.tools) ? body.tools : [])
          .filter((t): t is ToolInput => Boolean(t && t.name && t.serverUrl))
          .map((t) => {
            const fnName = sanitizeToolName(t.name, usedNames);
            toolRegistry.set(fnName, t);
            const schema =
              t.inputSchema && typeof t.inputSchema === "object"
                ? t.inputSchema
                : { type: "object", properties: {} };
            return {
              type: "function" as const,
              function: {
                name: fnName,
                description: (t.description ?? "").slice(0, 1024),
                parameters: schema,
              },
            };
          });

        const conversation: OpenAIMessage[] = [];
        const instructions = typeof body.instructions === "string" ? body.instructions.trim() : "";
        if (instructions) {
          conversation.push({ role: "system", content: instructions });
        }
        for (const msg of validMessages) {
          conversation.push({ role: msg.role, content: msg.content });
        }

        const toolCallsTrace: ToolCallTrace[] = [];
        let lastUsage: unknown = null;

        try {
          for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
            const payload: Record<string, unknown> = {
              model: modelId,
              messages: conversation,
              temperature,
              max_tokens: maxTokens,
            };
            if (openAiTools.length > 0 && round < MAX_TOOL_ROUNDS) {
              payload.tools = openAiTools;
              payload.tool_choice = "auto";
            }

            const upstream = await fetch(`${cfg.endpoint}/chat/completions`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${cfg.apiKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify(payload),
            });

            const json = (await upstream.json().catch(() => null)) as {
              error?: { message?: string };
              usage?: unknown;
              choices?: Array<{
                message?: {
                  role?: string;
                  content?: string | null;
                  tool_calls?: OpenAIToolCall[];
                };
              }>;
            } | null;

            if (!upstream.ok) {
              const msg =
                json?.error?.message ?? `Groq API returned HTTP ${upstream.status}.`;
              sendJson(res, upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502, {
                error: msg,
              });
              return;
            }

            if (json?.usage) lastUsage = json.usage;
            const message = json?.choices?.[0]?.message;
            const toolCalls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];

            if (toolCalls.length === 0 || round >= MAX_TOOL_ROUNDS) {
              sendJson(res, 200, {
                reply: (message?.content ?? "").trim(),
                model: modelId,
                endpoint: cfg.endpoint,
                temperature,
                maxTokens,
                usage: lastUsage,
                toolCalls: toolCallsTrace,
              });
              return;
            }

            conversation.push({
              role: "assistant",
              content: message?.content ?? null,
              tool_calls: toolCalls,
            });

            for (const call of toolCalls) {
              const spec = toolRegistry.get(call.function.name);
              let parsedArgs: Record<string, unknown> = {};
              try {
                const candidate = JSON.parse(call.function.arguments || "{}");
                if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
                  parsedArgs = candidate as Record<string, unknown>;
                }
              } catch {
                parsedArgs = {};
              }

              if (!spec) {
                const errorText = `Tool "${call.function.name}" is not attached to this agent.`;
                toolCallsTrace.push({
                  serverName: "unknown",
                  toolName: call.function.name,
                  args: parsedArgs,
                  resultPreview: errorText,
                  error: errorText,
                });
                conversation.push({
                  role: "tool",
                  tool_call_id: call.id,
                  content: errorText,
                });
                continue;
              }

              try {
                const resultText = await callRemoteMcpTool(spec.serverUrl, spec.name, parsedArgs);
                toolCallsTrace.push({
                  serverName: spec.serverName,
                  toolName: spec.name,
                  args: parsedArgs,
                  resultPreview: resultText.slice(0, 400),
                });
                conversation.push({
                  role: "tool",
                  tool_call_id: call.id,
                  content: resultText || "(empty tool output)",
                });
              } catch (toolErr) {
                const errorText =
                  toolErr instanceof Error ? toolErr.message : "Tool execution failed.";
                toolCallsTrace.push({
                  serverName: spec.serverName,
                  toolName: spec.name,
                  args: parsedArgs,
                  resultPreview: errorText,
                  error: errorText,
                });
                conversation.push({
                  role: "tool",
                  tool_call_id: call.id,
                  content: `Error calling tool ${spec.name}: ${errorText}`,
                });
              }
            }
          }
        } catch (err) {
          sendJson(res, 502, {
            error: err instanceof Error ? err.message : "Failed to reach Groq API.",
          });
        }
      })();
      return;
    }

    sendJson(res, 405, { error: "Method not allowed." });
  });
}

export function agentRuntimePlugin(): Plugin {
  return {
    name: "agent-runtime-middleware",
    configureServer(server) {
      attachMiddleware(server.middlewares, server.config.mode);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares, "production");
    },
  };
}
