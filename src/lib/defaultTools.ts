import type { JsonSchema } from "./types";

export type DefaultToolSpec = {
  name: string;
  description: string;
  input_schema: JsonSchema;
  annotations: Record<string, unknown>;
};

export type DefaultRemoteServerSpec = {
  name: string;
  url: string;
  tools: DefaultToolSpec[];
};

export type DefaultStdioServerSpec = {
  name: string;
  command: string;
  args: string[];
  env_var_names: string[];
};

export const DEFAULT_REMOTE_SERVERS: DefaultRemoteServerSpec[] = [
  {
    name: "Context7 Docs",
    url: "https://mcp.context7.com/mcp",
    tools: [
      {
        name: "resolve-library-id",
        description:
          "Resolves a package or framework name into a Context7-compatible library ID for documentation lookup.",
        input_schema: {
          type: "object",
          properties: {
            libraryName: {
              type: "string",
              description: "Library or framework name to resolve (e.g. 'Next.js', 'pydantic-ai').",
            },
            query: {
              type: "string",
              description: "What you want to look up in the library documentation.",
            },
          },
          required: ["libraryName", "query"],
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      },
      {
        name: "query-docs",
        description:
          "Retrieves up-to-date documentation and code examples from Context7 for a resolved library ID.",
        input_schema: {
          type: "object",
          properties: {
            libraryId: {
              type: "string",
              description: "Context7 library ID (e.g. '/pydantic/pydantic-ai' or '/supabase/supabase').",
            },
            query: {
              type: "string",
              description: "Specific concept or API question to search.",
            },
            language: {
              type: "string",
              description: "Optional target language (e.g. 'Python', 'TypeScript').",
            },
            version: {
              type: "string",
              description: "Optional library version.",
            },
          },
          required: ["libraryId", "query"],
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      },
    ],
  },
  {
    name: "Cloudflare Docs",
    url: "https://docs.mcp.cloudflare.com/mcp",
    tools: [
      {
        name: "search_cloudflare_documentation",
        description:
          "Search Cloudflare developer documentation across Workers, Pages, R2, D1, KV, AI Gateway, and Zero Trust.",
        input_schema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Documentation search query.",
            },
          },
          required: ["query"],
        },
        annotations: { title: "Search Cloudflare docs", readOnlyHint: true },
      },
      {
        name: "migrate_pages_to_workers_guide",
        description: "Returns the official guide for migrating Cloudflare Pages projects to Workers.",
        input_schema: {
          type: "object",
          properties: {},
        },
        annotations: { title: "Get Pages migration guide", readOnlyHint: true },
      },
    ],
  },
  {
    name: "Microsoft Learn",
    url: "https://learn.microsoft.com/api/mcp",
    tools: [
      {
        name: "microsoft_docs_search",
        description:
          "Search official Microsoft Learn and Azure documentation for authoritative technical excerpts.",
        input_schema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Topic, SDK, or Azure/Microsoft service query.",
            },
          },
        },
        annotations: {
          title: "Microsoft Docs Search",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
        },
      },
      {
        name: "microsoft_docs_fetch",
        description:
          "Fetch a full Microsoft Learn documentation page and convert it to Markdown.",
        input_schema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "URL of the Microsoft documentation page to read.",
            },
          },
          required: ["url"],
        },
        annotations: {
          title: "Microsoft Docs Fetch",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
        },
      },
      {
        name: "microsoft_code_sample_search",
        description:
          "Search official Microsoft Learn code snippets and SDK examples filtered by language.",
        input_schema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "SDK, API, or code sample query.",
            },
            language: {
              type: "string",
              description: "Optional language filter (e.g. python, typescript, csharp, powershell).",
            },
          },
          required: ["query"],
        },
        annotations: {
          title: "Microsoft Code Sample Search",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
        },
      },
    ],
  },
];

export const DEFAULT_STDIO_SERVERS: DefaultStdioServerSpec[] = [
  {
    name: "Local filesystem",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
    env_var_names: [],
  },
  {
    name: "Web fetch",
    command: "uvx",
    args: ["mcp-server-fetch"],
    env_var_names: [],
  },
];
