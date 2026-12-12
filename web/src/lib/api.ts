export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
  request_id?: string;
}

export class ApiFailure extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.status = status;
    this.code = body.code;
    if (body.details !== undefined) this.details = body.details;
    if (body.request_id) this.requestId = body.request_id;
  }
}

let csrfToken = "";
export function setCsrf(token: string): void {
  csrfToken = token;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  if (!["GET", "HEAD"].includes(method) && csrfToken) headers.set("x-csrf-token", csrfToken);

  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiFailure(0, { code: "network", message: "network error: the panel did not answer" });
  }
  const text = await res.text();
  // A reverse proxy error page is HTML, not our JSON envelope: parse defensively
  // so the user sees "HTTP 502" instead of "Unexpected token '<'".
  let payload: { data?: T; error?: ApiErrorBody } = {};
  if (text) {
    try {
      payload = JSON.parse(text) as { data?: T; error?: ApiErrorBody };
    } catch {
      if (res.ok) {
        throw new ApiFailure(res.status, { code: "bad_response", message: "unexpected response from the panel" });
      }
      payload = {};
    }
  }
  if (!res.ok) {
    const body = payload.error ?? { code: "internal", message: `HTTP ${res.status}` };
    if (res.status === 401) window.dispatchEvent(new CustomEvent("gm:unauthorized"));
    throw new ApiFailure(res.status, body);
  }
  return (payload.data ?? (payload as T)) as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}), headers }),
  patch: <T>(path: string, body: unknown) => request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  del: <T>(path: string) => request<T>(path, { method: "DELETE" }),
  raw: request,
};

export interface Job {
  id: string;
  action: string;
  summary: string;
  args: string[];
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  exit_code: number | null;
  error: string | null;
  created_at: number;
  finished_at: number | null;
  result?: Record<string, unknown>;
}

/**
 * Clipboard access is blocked in insecure contexts (plain http on a LAN) and
 * the async API can still reject; the execCommand path keeps copy working.
 */
export async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/** Asks the server to stop a running job; the CLI process is killed. */
export function cancelJob(id: string): Promise<Job> {
  return api.post<Job>(`/api/jobs/${id}/cancel`);
}

/** Polls until a job leaves the queue (for callers that need its result). */
export async function waitJobDone(id: string, timeoutMs = 300_000): Promise<Job> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const job = await api.get<Job>(`/api/jobs/${id}`);
    if (job.status !== "queued" && job.status !== "running") return job;
    if (Date.now() > deadline) return job;
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Subscribes to a job's live output; returns an unsubscribe function. */
export function followJob(
  id: string,
  handlers: { onLine: (line: string) => void; onStatus: (status: Partial<Job>) => void; onClose: () => void },
): () => void {
  const source = new EventSource(`/api/jobs/${id}/events`, { withCredentials: true });
  source.addEventListener("line", (e) => {
    try {
      handlers.onLine((JSON.parse((e as MessageEvent).data) as { line: string }).line);
    } catch {
      /* ignore malformed frame */
    }
  });
  source.addEventListener("status", (e) => {
    try {
      handlers.onStatus(JSON.parse((e as MessageEvent).data) as Partial<Job>);
    } catch {
      /* ignore */
    }
  });
  source.onerror = () => {
    source.close();
    handlers.onClose();
  };
  return () => source.close();
}
