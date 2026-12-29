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

function isLoopbackOrPrivateHost(rawHostname: string): boolean {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (host === "::" || host === "::1" || host === "0.0.0.0") return true;
  if (host.includes(":")) {
    if (
      host.startsWith("fe8") ||
      host.startsWith("fe9") ||
      host.startsWith("fea") ||
      host.startsWith("feb") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("ff") ||
      host.startsWith("::ffff:")
    ) {
      return true;
    }
    if (/^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(host)) return true;
  }
  return PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(host));
}

/**
 * Client-side guard for a remote MCP server URL. Remote servers must be
 * public https:// endpoints — no http://, no loopback, no private ranges.
 * (The `mcp-discover` Edge Function re-validates host, DNS and redirects.)
 */
export function validateRemoteServerUrl(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return "Enter the server's https:// URL.";

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "That doesn't look like a URL — it should start with https://";
  }
  if (url.protocol !== "https:") {
    return "Remote MCP servers must use https:// — http:// isn't allowed.";
  }
  if (url.username || url.password) {
    return "Remove username/password credentials from the URL — use a bearer token instead.";
  }
  if (isLoopbackOrPrivateHost(url.hostname)) {
    return "That host is on a private or loopback network — use a public https:// endpoint.";
  }
  return null;
}

/** Canonical form used to detect a server that's already registered. */
export function normalizeUrlForCompare(raw: string): string {
  const value = raw.trim();
  try {
    const url = new URL(value);
    const path = url.pathname.replace(/\/+$/, "");
    return `${url.protocol}//${url.host.toLowerCase()}${path}${url.search}`;
  } catch {
    return value.toLowerCase();
  }
}

const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Splits a textarea into trimmed, non-empty lines. */
export function splitLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

export function invalidEnvVarNames(names: string[]): string[] {
  return names.filter((name) => !ENV_NAME_PATTERN.test(name));
}
