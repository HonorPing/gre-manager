export type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "csrf_failed"
  | "rate_limited"
  | "not_found"
  | "validation_failed"
  | "conflict"
  | "cli_failed"
  | "internal";

const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  csrf_failed: 403,
  rate_limited: 429,
  not_found: 404,
  validation_failed: 422,
  conflict: 409,
  cli_failed: 409,
  internal: 500,
};

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.code = code;
    this.status = STATUS[code];
    if (details !== undefined) this.details = details;
  }
}

export const errors = {
  unauthorized: (m = "برای دسترسی باید وارد شوید.") => new ApiError("unauthorized", m),
  forbidden: (m = "دسترسی مجاز نیست.") => new ApiError("forbidden", m),
  csrf: () => new ApiError("csrf_failed", "توکن CSRF نامعتبر است."),
  rateLimited: (retryAfter: number) =>
    new ApiError("rate_limited", "تعداد درخواست‌ها بیش از حد مجاز است. بعداً تلاش کنید.", {
      retry_after: retryAfter,
    }),
  notFound: (what: string) => new ApiError("not_found", `${what} یافت نشد.`),
  validation: (details: unknown, m = "ورودی نامعتبر است.") =>
    new ApiError("validation_failed", m, details),
  conflict: (m: string) => new ApiError("conflict", m),
  cliFailed: (message: string, details?: unknown) => new ApiError("cli_failed", message, details),
};
