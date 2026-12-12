import { spawn } from "node:child_process";
import { config } from "../config.ts";

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
  /** Combined, in arrival order - what the job log shows. */
  output: string;
  timedOut: boolean;
}

export interface CliOptions {
  /** Lines written to the CLI's stdin, in order. Commands are prompt-driven:
   *  a fixed answer script is how the same code path is reused non-interactively. */
  stdin?: string[];
  timeoutMs?: number;
  onLine?: (line: string, stream: "stdout" | "stderr") => void;
  signal?: AbortSignal;
}

export class CliMissingError extends Error {
  constructor(bin: string) {
    super(`هسته gre-manager در ${bin} یافت نشد. ابتدا نصب‌کننده را اجرا کنید.`);
  }
}

const MAX_CAPTURE = 4 * 1024 * 1024;

/**
 * Runs the real CLI with a fixed argument vector. There is no shell involved,
 * so no request value can ever be interpreted as code or as an extra flag:
 * every argument reaches the CLI as a single, validated argv element.
 */
export function runCli(args: string[], opts: CliOptions = {}): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const bin = config.cliPath;
    let child;
    try {
      child = spawn(bin, args, {
        env: { ...process.env, GM_NONINTERACTIVE: "1" },
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (e) {
      reject(new CliMissingError(bin));
      return;
    }

    let stdout = "";
    let stderr = "";
    let output = "";
    let timedOut = false;
    let settled = false;
    const pending: Record<"stdout" | "stderr", string> = { stdout: "", stderr: "" };

    const emit = (stream: "stdout" | "stderr", chunk: string) => {
      const parts = (pending[stream] + chunk).split(/\r?\n/);
      pending[stream] = parts.pop() ?? "";
      for (const line of parts) {
        output += line + "\n";
        if (output.length > MAX_CAPTURE) output = output.slice(-MAX_CAPTURE);
        opts.onLine?.(line, stream);
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    }, opts.timeoutMs ?? config.cliTimeoutMs);

    const abort = () => {
      timedOut = true;
      child.kill("SIGTERM");
    };
    opts.signal?.addEventListener("abort", abort, { once: true });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if ((err as NodeJS.ErrnoException).code === "ENOENT") reject(new CliMissingError(bin));
      else reject(err);
    });

    child.stdout?.on("data", (b: Buffer) => {
      const s = b.toString("utf8");
      stdout += s;
      emit("stdout", s);
    });
    child.stderr?.on("data", (b: Buffer) => {
      const s = b.toString("utf8");
      stderr += s;
      emit("stderr", s);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", abort);
      for (const stream of ["stdout", "stderr"] as const) {
        if (pending[stream]) {
          output += pending[stream] + "\n";
          opts.onLine?.(pending[stream], stream);
          pending[stream] = "";
        }
      }
      resolve({ code: code ?? -1, stdout, stderr, output, timedOut });
    });

    if (opts.stdin?.length) {
      child.stdin?.write(opts.stdin.map((l) => l + "\n").join(""));
    }
    child.stdin?.end();
  });
}

/** First meaningful error line of a failed CLI run, for the API error message. */
export function cliErrorLine(res: CliResult): string {
  const lines = res.output
    .split("\n")
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trim())
    .filter(Boolean);
  const bad = lines.find((l) => /\[(ERROR|FAIL)\]/.test(l));
  if (bad) return bad.replace(/^\[(ERROR|FAIL)\]\s*/, "");
  return lines.at(-1) ?? `دستور با کد ${res.code} خارج شد.`;
}
