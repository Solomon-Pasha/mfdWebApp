// ---------------------------------------------------------------------------
// api.ts
// The one way the client talks to the server.
//
// Every request goes through `api()`: JSON in, JSON out, the session cookie
// sent along, and on failure an ApiError that keeps the server's message,
// HTTP status and `reason`. Rule-based refusals come back as 409
// `{ reason, message }` (CLAUDE.md conventions) — `isRule` / `noticeTone`
// let screens show those as amber warnings and everything else as red.
// ---------------------------------------------------------------------------

export class ApiError extends Error {
  status: number;
  reason?: string;
  constructor(status: number, message: string, reason?: string) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
  /** A rule-based refusal (409) — shown as a warning, not an error. */
  get isRule() {
    return this.status === 409;
  }
}

export interface ApiOptions {
  method?: string;
  /** Sent as JSON when given. */
  body?: unknown;
  /** Message used when the server sends none (default "Server responded with N"). */
  fallback?: string;
}

/**
 * Calls the server and returns the parsed JSON (null for an empty reply).
 * Throws ApiError with the server's message on a non-2xx status.
 */
export async function api<T = any>(url: string, opts: ApiOptions = {}): Promise<T> {
  const r = await apiResponse(url, opts);
  const text = await r.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** Like api() but returns the raw Response (for downloads). Still throws on failure. */
export async function apiResponse(url: string, opts: ApiOptions = {}): Promise<Response> {
  const hasBody = opts.body !== undefined;
  const r = await fetch(url, {
    method: opts.method ?? (hasBody ? "POST" : "GET"),
    headers: hasBody ? { "Content-Type": "application/json" } : undefined,
    credentials: "include",
    body: hasBody ? JSON.stringify(opts.body) : undefined,
  });
  if (!r.ok) {
    const b = await r.json().catch(() => null);
    throw new ApiError(r.status, b?.message ?? opts.fallback ?? `Server responded with ${r.status}`, b?.reason);
  }
  return r;
}

/** The message to show for a caught error. */
export function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** "warn" for a rule-based refusal (409), otherwise "error". */
export function noticeTone(err: unknown): "warn" | "error" {
  return err instanceof ApiError && err.isRule ? "warn" : "error";
}
