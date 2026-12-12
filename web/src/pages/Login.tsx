import { useState, type ReactNode } from "react";
import { api, setCsrf } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { ErrorBox, Field, Spinner } from "../components/ui";
import { Icon } from "../components/icons";

/**
 * Sign-in frame: a dark console, not a marketing page. One focal point (the
 * form), the product's own identity above it, and the localhost-only fact
 * stated where an admin looks first.
 */
function Frame({ title, sub, children, hint }: { title: string; sub: string; children: ReactNode; hint?: string }) {
  const { t } = useI18n();
  return (
    <div className="relative grid min-h-screen place-items-center px-4 py-10">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(600px_180px_at_50%_-40%,rgba(63,209,160,0.16),transparent_70%)]" />
      <div className="relative w-full max-w-[380px]">
        <div className="mb-6 flex items-center gap-2.5">
          <span
            aria-hidden
            className="grid h-9 w-9 place-items-center rounded-control border border-brand-500/25 bg-brand-500/10 text-brand-400"
          >
            <Icon name="tunnel" size={18} />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight text-slate-100">{t("app_name")}</p>
            <p className="text-2xs leading-tight text-slate-500">{t("login_local_only")}</p>
          </div>
        </div>

        <div className="card p-5 shadow-lift">
          <h1 className="text-base font-semibold text-slate-100">{title}</h1>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">{sub}</p>
          <div className="mt-4">{children}</div>
        </div>

        <p className="mt-4 text-center text-2xs leading-relaxed text-slate-600">{hint ?? t("login_footer")}</p>
      </div>
    </div>
  );
}

export function LoginPage({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ csrf_token: string }>("/api/auth/login", { username, password });
      setCsrf(res.csrf_token);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame title={t("login_title")} sub={t("login_sub")}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t("username")}>
          <input
            className="field"
            value={username}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </Field>
        <Field label={t("password")}>
          <input
            className="field"
            type="password"
            value={password}
            autoComplete="current-password"
            aria-invalid={Boolean(error)}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoFocus
          />
        </Field>
        {error ? <ErrorBox message={error} /> : null}
        <button type="submit" className="btn-primary w-full" disabled={busy || !password}>
          {busy ? <Spinner small /> : null}
          {t("sign_in")}
        </button>
      </form>
    </Frame>
  );
}

export function SetupPage({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [username, setUsername] = useState("admin");
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const mismatch = Boolean(confirm) && password !== confirm;
  const tooShort = Boolean(password) && password.length < 10;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError(t("password_mismatch"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ csrf_token: string }>("/api/auth/setup", {
        username,
        password,
        setup_token: token,
      });
      setCsrf(res.csrf_token);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame title={t("setup_title")} sub={t("login_sub")} hint={t("setup_hint")}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t("setup_token")}>
          <input
            className="field mono"
            dir="ltr"
            value={token}
            autoComplete="one-time-code"
            spellCheck={false}
            onChange={(e) => setToken(e.target.value.trim())}
            required
          />
        </Field>
        <Field label={t("username")}>
          <input
            className="field"
            value={username}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </Field>
        <Field label={t("password")} hint="≥ 10" error={tooShort ? t("password_min") : undefined}>
          <input
            className="field"
            type="password"
            value={password}
            autoComplete="new-password"
            onChange={(e) => setPassword(e.target.value)}
            minLength={10}
            required
          />
        </Field>
        <Field label={t("create_password")} error={mismatch ? t("password_mismatch") : undefined}>
          <input
            className="field"
            type="password"
            value={confirm}
            autoComplete="new-password"
            onChange={(e) => setConfirm(e.target.value)}
            minLength={10}
            required
          />
        </Field>
        {error ? <ErrorBox message={error} /> : null}
        <button type="submit" className="btn-primary w-full" disabled={busy || mismatch || tooShort || !token}>
          {busy ? <Spinner small /> : null}
          {t("create_password")}
        </button>
      </form>
    </Frame>
  );
}
