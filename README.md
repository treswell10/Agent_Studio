# Natively Studio

Natively Studio is a visual workspace for designing, connecting, testing, and exporting AI agents.

## What you can do

- Create agents with custom instructions and model settings.
- Connect remote HTTPS tool sources, discover their tools, and add tools to an agent.
- Configure local stdio sources for export. Local stdio tools are configuration-only; this app does not discover or run them.
- Arrange tools, inspect the agent topology, validate the configuration, and save agent definitions.
- Test agents locally in the Run view or Playground with a Groq API key.
- Export agent definitions as JSON or Python for Pydantic AI.
- Work in Dark, Light, or System appearance, and resize or collapse the workspace panels.

## Stack

- React, TypeScript, and Vite
- Tailwind CSS
- Supabase Auth, Postgres, Row Level Security, and Edge Functions
- Model Context Protocol (MCP) SDK
- Groq's OpenAI-compatible API for local agent runs

## Quick start

### Requirements

- Node.js 20.19+ or 22.12+
- npm
- A Supabase project
- A Groq API key for local agent runs (optional for designing and exporting)

### Install and configure

```powershell
npm install
Copy-Item .env.example .env.local
```

On macOS or Linux, use `cp .env.example .env.local` instead of `Copy-Item`.

Set the following values in `.env.local`:

| Variable | Required | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Yes | Your Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Yes | Supabase browser key; database access is restricted by Row Level Security |
| `GROQ_API_KEY` | For Groq runs | Server-side Groq key; can also be entered for the current Run or Playground session |
| `GROQ_ENDPOINT` | No | Groq-compatible base URL; defaults to `https://api.groq.com/openai/v1` |
| `OPENAI_API_KEY` | For hosted OpenAI-compatible APIs | Server-side key; omit for keyless local endpoints |
| `OPENAI_ENDPOINT` | No | OpenAI-compatible base URL; defaults to `https://api.openai.com/v1` |
| `AZURE_OPENAI_API_KEY` | For Azure OpenAI | Server-side Azure key; can also be entered for the current Run or Playground session |
| `AZURE_OPENAI_ENDPOINT` | For Azure OpenAI | Azure resource root, such as `https://your-resource.openai.azure.com` |
| `AZURE_OPENAI_DEPLOYMENT` | For Azure OpenAI | Azure model deployment name |
| `AZURE_OPENAI_API_VERSION` | No | Azure API version; defaults to `2024-10-21` |
| `MODEL` | No | Default model; defaults to `openai/gpt-oss-120b` |
| `TEMPERATURE` | No | Default generation temperature; defaults to `0.7` |
| `MAX_TOKENS` | No | Default response token limit; defaults to `1000` |

Never put a service-role key or provider secret in a `VITE_*` variable. Do not commit `.env.local`.

### Configure Supabase

1. Create a Supabase project and set its URL and anon key in `.env.local`.
2. Apply [`supabase/migrations/20261216000000_init_mcp_agent_studio.sql`](./supabase/migrations/20261216000000_init_mcp_agent_studio.sql) to the project using the Supabase SQL Editor.
3. Configure Supabase Auth email sign-in and allow the app's local and deployed URLs for email redirects.
4. Install and authenticate the Supabase CLI, then deploy the Edge Functions from the repository root:

   ```sh
   supabase functions deploy mcp-discover --project-ref YOUR_PROJECT_REF
   supabase functions deploy mcp-server-secret --project-ref YOUR_PROJECT_REF
   ```

   The functions use Supabase's project URL, anon key, and service-role key. Keep the service-role key in Supabase's server-side function environment only.

### Run

```sh
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`). Create an account or sign in, then create an agent and connect tool sources.

## Local agent runner

The Run view and Playground call `/api/agent/*` endpoints supplied by the Vite dev and preview middleware. Both support Groq, OpenAI-compatible Chat Completions endpoints (including OpenAI, OpenRouter, Ollama, LM Studio, and vLLM), and Azure OpenAI. In Studio, choose the provider and model in the Inspector, then expand **Connection settings** for its base URL, API key, or Azure API version. In Playground, use **Parameters** to configure the provider, model ID, endpoint, API key, or Azure deployment and API version. Native Anthropic and Gemini APIs are not implemented directly; use an OpenAI-compatible gateway for those providers.

For persistent credentials, set the relevant provider variables in `.env.local` and restart Vite. Keys entered in Inspector connection settings or Playground Parameters are kept in page memory and sent to the same-origin local runner only when you run a prompt; they are not saved to Supabase, browser storage, or transcript exports. Never put provider secrets in a `VITE_*` variable.

`npm run build` creates the client assets in `dist`. A static deployment of those assets does not include the Vite agent-runner endpoints; production hosting that needs live agent runs must provide a suitable backend for `/api/agent/status` and `/api/agent/run`.

## Data and security

- Supabase stores accounts' agents, connections, discovered remote tools, and agent-to-tool selections. Row Level Security scopes these records to the signed-in user.
- Remote bearer tokens are stored in the `mcp_server_secrets` table, which is not readable by browser roles. The `mcp-server-secret` Edge Function handles token updates.
- Remote tool discovery is handled by the `mcp-discover` Edge Function.
- Local stdio connection details are saved as configuration for export; the app does not launch local processes.
- `.env.local` is ignored by Git. Keep API keys and service credentials out of source control.

## Useful commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development app and local runner |
| `npm run build` | Build production client assets into `dist` |
| `npm run preview` | Preview the production build locally, including the Vite preview middleware |

## Project layout

```text
src/
  components/       Studio, agent canvas, connections, inspector, and playground UI
  lib/              Supabase API, auth, validation, types, and exporters
server/
  agentRuntime.ts   Local Vite middleware for agent status and runs
supabase/
  functions/        Remote tool discovery and bearer-token Edge Functions
  migrations/       Database schema, policies, and grants
```

## Commercial licensing

Natively Studio is proprietary software and is available for commercial licensing or acquisition. This repository does not grant permission to reuse, modify, or distribute the project; see [`LICENSE`](./LICENSE). Commercial inquiries are welcome via [the project owner's GitHub profile](https://github.com/treswell10).

Third-party packages and assets remain subject to their respective licenses.
