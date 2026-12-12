import { useCallback, useEffect, useRef, useState } from "react";
import { api, cancelJob, followJob, type Job } from "./api";

export interface AsyncState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** Minimal fetch hook: no cache, no hidden state - just load/reload/error. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fn()
      .then((d) => {
        if (!cancelled) {
          setData(d);
          setError(null);
        }
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}

export interface JobRun {
  job: Job;
  lines: string[];
}

export interface JobController {
  active: { label: string; run: JobRun } | null;
  /** Resolves with the job, or null when the server refused to start it. */
  start: (label: string, request: Promise<{ job: Job }>, onDone?: (job: Job) => void) => Promise<Job | null>;
  /** Kills the CLI process behind the active job (server-side cancel). */
  stop: () => Promise<void>;
  close: () => void;
  error: string | null;
  dismissError: () => void;
  history: Array<{ id: string; label: string; status: Job["status"] }>;
}

export function useJobRunner(): JobController {
  const [active, setActive] = useState<{ label: string; run: JobRun } | null>(null);
  const [history, setHistory] = useState<Array<{ id: string; label: string; status: Job["status"] }>>([]);
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const close = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    setActive(null);
  }, []);

  const dismissError = useCallback(() => setError(null), []);

  const start = useCallback(
    async (label: string, request: Promise<{ job: Job }>, onDone?: (job: Job) => void): Promise<Job | null> => {
      stopRef.current?.();
      stopRef.current = null;
      setError(null);
      let job: Job;
      try {
        ({ job } = await request);
      } catch (e) {
        // The request itself was refused (validation, port in use, 409...).
        // Surface it instead of leaving a silent rejection in the console.
        setError(e instanceof Error ? e.message : String(e));
        setActive(null);
        return null;
      }
      setActive({ label, run: { job, lines: [] } });
      setHistory((h) => [{ id: job.id, label, status: job.status }, ...h].slice(0, 8));
      const stop = followJob(job.id, {
        onLine: (line) =>
          setActive((cur) =>
            cur && cur.run.job.id === job.id
              ? { ...cur, run: { ...cur.run, lines: [...cur.run.lines.slice(-1500), line] } }
              : cur,
          ),
        onStatus: (status) => {
          setActive((cur) =>
            cur && cur.run.job.id === job.id ? { ...cur, run: { job: { ...cur.run.job, ...status }, lines: cur.run.lines } } : cur,
          );
          setHistory((h) => h.map((it) => (it.id === job.id ? { ...it, status: (status.status as Job["status"]) ?? it.status } : it)));
          if (status.status && !["queued", "running"].includes(status.status)) {
            void api
              .get<Job>(`/api/jobs/${job.id}`)
              .then((full) => onDone?.(full))
              .catch(() => undefined);
          }
        },
        onClose: () => undefined,
      });
      stopRef.current = stop;
      return job;
    },
    [],
  );

  const stop = useCallback(async () => {
    const id = active?.run.job.id;
    if (!id) return;
    try {
      const job = await cancelJob(id);
      setActive((cur) => (cur && cur.run.job.id === id ? { ...cur, run: { ...cur.run, job: { ...cur.run.job, ...job } } } : cur));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [active]);

  return { active, start, stop, close, error, dismissError, history };
}

export function useInterval(fn: () => void, ms: number | null): void {
  useEffect(() => {
    if (ms === null) return;
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }, [fn, ms]);
}
