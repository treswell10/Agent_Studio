/** MIME payload for palette → canvas attach drags. */
export const MIME_ATTACH = "application/x-mcp-agent-studio-attach";
/** MIME payload for canvas → remove-zone detach drags. */
export const MIME_DETACH = "application/x-mcp-agent-studio-detach";

export type AttachPayload =
  | { kind: "tool"; toolId: string }
  | { kind: "server"; serverId: string };

export type DetachPayload =
  | { kind: "tool"; toolId: string }
  | { kind: "server"; serverId: string };

export function parseAttachPayload(raw: string): AttachPayload | null {
  try {
    const value = JSON.parse(raw) as { kind?: unknown; toolId?: unknown; serverId?: unknown };
    if (value.kind === "tool" && typeof value.toolId === "string") {
      return { kind: "tool", toolId: value.toolId };
    }
    if (value.kind === "server" && typeof value.serverId === "string") {
      return { kind: "server", serverId: value.serverId };
    }
  } catch {
    /* fall through */
  }
  return null;
}

export function parseDetachPayload(raw: string): DetachPayload | null {
  return parseAttachPayload(raw);
}

export function oneLine(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}
