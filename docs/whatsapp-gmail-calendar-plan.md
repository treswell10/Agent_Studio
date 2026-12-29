# WhatsApp, Gmail, and Calendar Integration Plan

**Status:** Proposed plan; implementation has not started.

## Goal

Let an authorized user message agents built in Natively Studio through WhatsApp. Agents should be able to answer questions about that user's Gmail and Google Calendar, prepare meeting and interview briefs, and optionally send scheduled summaries. The user must remain in control of which account, agent, tools, and actions are available.

## Current system

Studio is a visual agent editor. Agent definitions, tool selections, and remote MCP server metadata are stored in Supabase. Supabase Auth and row-level security scope browser-side records to the signed-in user. Remote MCP discovery and bearer-token storage use Supabase Edge Functions. Local stdio server definitions are for export and are not run by the app.

Studio Run and Playground send requests to `/api/agent/*`. In development and preview, Vite middleware calls the configured model API and executes the selected remote HTTPS MCP tools. A static frontend deployment does not provide these endpoints or a persistent worker.

```mermaid
flowchart LR
    U[User] --> B[React Studio in browser]
    B -->|Sign in| AUTH[Supabase Auth]
    B -->|Read/write agents, tools, servers| DB[(Supabase Postgres + RLS)]
    B -->|Discover remote MCP server| DISC[mcp-discover Edge Function]
    DISC -->|Store discovered tools| DB
    DISC -->|Read/write remote bearer secret| SECRET[mcp-server-secret Edge Function]
    SECRET --> VAULT[(mcp_server_secrets)]

    B -->|POST /api/agent/run| VITE[Vite dev/preview middleware]
    VITE -->|Chat Completions request| LLM[Configured model endpoint]
    VITE -->|MCP tools/list or tools/call| MCP[Remote HTTPS MCP servers]

    STDIO[Local stdio definitions] -. "export configuration only" .-> B
```

### Current constraints relevant to WhatsApp

- There is no public WhatsApp webhook, phone-to-user pairing, channel conversation store, or scheduled-job service.
- The Vite agent runner is suitable for local development/preview, not a production webhook and durable worker.
- The current run request receives selected tool details from the browser. A production channel must load the agent and its tools server-side and enforce ownership there.
- Google OAuth, per-user Google token refresh, and Gmail/Calendar tools do not exist yet.
- Remote MCP secrets are stored per server, not as per-user Google OAuth credentials. Do not reuse that mechanism for Google accounts.

## Recommended target architecture

Use the official WhatsApp Business Cloud API for the first channel, with a provider adapter so another WhatsApp provider can be substituted later. Host a public HTTPS API and a durable worker independently of the Studio frontend. Keep Studio as the place to configure agents, integrations, and automations.

```mermaid
flowchart LR
    WA[WhatsApp user] <-->|WhatsApp messages| META[WhatsApp Business Cloud API]
    META -->|Signed webhook| WEB[Public channel API]
    WEB -->|Verify signature, pairing, ownership, dedupe| AUTHZ[Channel authentication]
    AUTHZ -->|Enqueue accepted event| Q[(Durable job queue)]

    Q --> WORKER[Agent worker]
    WORKER -->|Load user's agent + attached tools| DB[(Supabase Postgres)]
    WORKER -->|Load scoped credentials| VAULT[Server-side secret store]
    WORKER --> ORCH[Shared agent runtime]
    ORCH --> LLM[Configured model provider]
    ORCH --> MCP[Authorized MCP tools]
    ORCH --> GOOGLE[Google connector]
    GOOGLE --> GMAIL[Gmail API]
    GOOGLE --> CAL[Google Calendar API]
    WORKER -->|Persist run, conversation, audit result| DB
    WORKER -->|Send reply| META

    STUDIO[Studio UI] -->|Manage agents, channel link, Google OAuth, policies| DB
    STUDIO -->|Pair WhatsApp / connect Google| WEB

    SCHED[Scheduler] -->|Create opted-in jobs| Q
    Q --> WORKER
```

### Inbound message lifecycle

```mermaid
sequenceDiagram
    participant User as WhatsApp user
    participant WA as WhatsApp Cloud API
    participant API as Channel API
    participant Queue as Durable queue
    participant Worker as Agent worker
    participant DB as Supabase
    participant Google as Gmail / Calendar

    User->>WA: "Prepare me for my 2 PM meeting"
    WA->>API: Signed webhook event
    API->>API: Verify signature, pairing, rate limit, idempotency
    API->>Queue: Enqueue once; return success promptly
    Queue->>Worker: Deliver job
    Worker->>DB: Resolve phone binding and authorized agent
    Worker->>DB: Load agent, tool allowlist, conversation context
    Worker->>Google: Read allowed event and relevant email data
    Google-->>Worker: Scoped results
    Worker->>Worker: Run agent and apply policy checks
    Worker->>DB: Store run audit and conversation state
    Worker->>WA: Send WhatsApp response
    WA-->>User: Meeting brief
```

## Product and data design

### Studio settings

Add a **Channels & Integrations** area with:

- WhatsApp connection state and one-time phone pairing flow.
- A default agent for WhatsApp, plus a user-controlled way to switch agents.
- Google account connection state, granted scopes, last successful access, and disconnect/revoke controls.
- Per-agent tool allowlists and action policies.
- Opt-in automations with timezone, delivery time, quiet hours, and destination.
- Run history showing the selected agent, tools invoked, delivery status, and errors without exposing secrets.

Agent definitions remain in the existing `agents`, `agent_tools`, and `agent_servers` tables. Add channel and integration records rather than putting provider tokens or phone identifiers into the agent definition.

### Proposed server-side records

Names are provisional and should be finalized with the migration:

- `channel_connections`: owner, channel, verified address/phone identifier, default agent, link status, timestamps.
- `google_connections`: owner, granted scopes, token reference, expiry/status, revocation timestamps. Store refresh credentials encrypted or as a reference to a managed secret store.
- `channel_conversations`: connection, selected agent, bounded conversation state, last activity, expiry.
- `channel_events`: unique provider message ID, processing status, retry count, and run reference for webhook idempotency.
- `automations`: owner, agent, trigger, schedule/timezone, allowed data sources, quiet hours, enabled state.
- `agent_runs` / `action_approvals`: execution audit, proposed side effects, approval result, and provider operation ID.

All user-owned records need owner-scoped RLS. Background workers may use a service role only on the server and must still explicitly resolve the owner and verify every agent, connection, and tool belongs to that owner.

## Google integration plan

1. Implement Google OAuth with state validation and an authorization-code flow. Keep refresh credentials server-side; never send them to the model or browser.
2. Start with read-only Gmail and Calendar scopes. Request additional scopes only when a user turns on a feature that needs them.
3. Implement a first-party Google connector in the server runtime (optionally exposed internally as MCP tools). Do not treat a user's Google OAuth token as a shared static MCP bearer token.
4. Add tools with narrow inputs and bounded outputs, such as:
   - `search_gmail`, `get_gmail_thread`
   - `list_calendar_events`, `get_calendar_event`
   - `create_calendar_event` or `send_gmail` only in a later, separately consented phase
5. Apply provider quotas, pagination limits, time windows, and result truncation. Log the tool/action metadata needed for audit, not whole private email bodies by default.
6. Make disconnect revoke or delete the stored refresh credential and prevent future tool calls.

## WhatsApp interaction design

- Pair the phone from the authenticated Studio account with a short-lived, single-use code. Do not link an account merely because a webhook contains a phone number.
- Verify provider webhook signatures, reject replays/duplicates, limit requests, and acknowledge accepted webhooks quickly before doing model work.
- Use a queue and worker for model/tool execution so webhook delivery does not depend on a long-running model call.
- Keep conversation context separate by owner, channel connection, and agent; expire or clear it on user request.
- Support simple commands such as `agents`, `use Interview Coach`, `clear chat`, and `help`.
- Respect WhatsApp's current user-initiated conversation window and template rules for proactive notifications.
- Provide clear errors when an integration is disconnected, a tool is unavailable, or the agent needs approval.

## Automation and approval policy

Start with user-requested, read-only work. Make scheduled delivery explicitly opt-in. Scheduled jobs should carry an owner, agent, timezone, allowed data sources, and idempotency key.

Examples:

- **Morning briefing:** today's calendar events plus a user-selected summary of recent/unread email.
- **Meeting prep:** a brief a configurable number of minutes before an event, using the event and relevant email only when the user has enabled both sources.
- **Interview prep:** use a selected interview event and user-provided job description/resume to produce a briefing and practice questions.

Initially, agents may read but must not send email, create/update calendar events, or contact other people. For later write actions, show the exact proposed operation and ask for an explicit confirmation in WhatsApp; expire approvals and record the result. Never interpret silence as approval.

## Delivery phases

### Phase 0 — Decisions and deployment foundation

- Choose Meta Cloud API for the first provider; choose a public HTTPS host for API and worker.
- Decide whether launch is personal/single-user or multi-user. Recommended: support per-user isolation from the beginning, but pilot with one account and one paired number.
- Add production secrets management, migrations, deployment environments, structured logs, and a queue.
- Extract the reusable model/MCP execution logic from Vite middleware into a server module used by both local development and the production worker.

### Phase 1 — WhatsApp MVP

- Pair/unpair a number in Studio.
- Verify webhook signatures and link messages only to the paired account.
- Load the selected Studio agent and its allowed tools server-side.
- Reply to inbound text messages; add agent selection/help commands.
- Persist deduplicated inbound events, run status, and minimal conversation context.
- No proactive messages, Google access, or write-capable tools yet.

### Phase 2 — Gmail and Calendar read-only

- Add Google OAuth connect/disconnect and secure per-user token storage.
- Implement bounded Gmail search/thread and Calendar list/detail tools.
- Add integration availability and permission explanations to Studio.
- Test that one user's WhatsApp session cannot read another user's Google data or run another user's agent.

### Phase 3 — Meeting and interview workflows

- Add explicit WhatsApp intents for today's schedule, email summaries, meeting briefs, and interview practice.
- Add scheduled morning and pre-meeting briefs with timezone, quiet hours, opt-in, cancellation, and idempotent delivery.
- Use templates or other approved delivery mechanisms when required by WhatsApp's current policy.

### Phase 4 — Confirmed write actions and operations

- Add optional Gmail send and Calendar create/update scopes only after the user enables them.
- Add a confirmation/approval flow and auditable action records.
- Add monitoring for webhook failures, queue age, model/tool failures, token refresh errors, and delivery failures.
- Add retention/deletion controls, rate limits, retries, and recovery procedures.

## MVP acceptance criteria

- Unpaired or invalidly signed webhook events cannot invoke an agent.
- Re-delivery of the same WhatsApp event causes at most one agent run and one response.
- A WhatsApp user can access only their own linked Studio account, agents, tools, and Google connection.
- Revoking Google access prevents subsequent Gmail/Calendar calls; disconnecting WhatsApp prevents subsequent runs.
- Read-only prompts can return upcoming events and relevant email summaries without exposing credentials.
- Scheduled messages are opt-in, timezone-aware, respect quiet hours, and are not duplicated on worker retries.
- No email is sent and no calendar event is modified without an explicit, unexpired confirmation.
- Errors and run history are understandable, while secrets and unnecessary message contents are excluded from logs.

## Key risks and mitigations

| Risk | Mitigation |
| --- | --- |
| A forged webhook or guessed phone number impersonates a user | Verify signatures; require an authenticated, one-time pairing flow; rate-limit and audit |
| Cross-account data leakage | Resolve all records server-side by owner; enforce RLS and explicit ownership checks at every tool boundary |
| Refresh token or MCP secret exposure | Managed secret storage, least privilege, server-only access, redacted logs, revocation path |
| Duplicate messages or scheduled sends | Unique provider event IDs, idempotency keys, durable job state, delivery tracking |
| Agent takes an unintended external action | Read-only initial release; explicit confirmation and audit for every write action |
| WhatsApp policy or delivery limitations | Validate current Cloud API rules, templates, and conversation windows before enabling proactive messaging |
| Slow or unavailable model/tool | Queue-backed workers, timeouts, bounded retries, user-visible status, and no duplicate side effects |

## Decisions to confirm before implementation

1. Use Meta Cloud API directly for the first release, or use Twilio as the initial WhatsApp provider?
2. Is the first deployment for your own account only, or should multiple Studio users be able to pair their own numbers?
3. Should Gmail/Calendar be read-only for the first release? Recommended: yes.
4. Should meeting and morning briefings be opt-in scheduled WhatsApp messages? Recommended: yes, with a timezone and quiet-hours setting.
