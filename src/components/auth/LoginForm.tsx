"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useT } from "@/lib/i18n/client";

export function LoginForm({ nextPath }: { nextPath: string }) {
  const router = useRouter();
  const t = useT();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? t.auth.loginFailed);
      const safeNext = nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/";
      router.push(safeNext);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.auth.loginFailed);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
      <div>
        <label htmlFor="login-email" className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-muted">
          {t.auth.email}
        </label>
        <input
          id="login-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t.auth.emailPlaceholder}
          className="w-full rounded-xl border border-line-strong bg-bg px-3.5 py-2.5 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
        />
      </div>
      <div>
        <label htmlFor="login-password" className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-muted">
          {t.auth.password}
        </label>
        <input
          id="login-password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-xl border border-line-strong bg-bg px-3.5 py-2.5 text-base text-ink outline-none focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
        />
      </div>
      {error && (
        <p role="alert" className="rounded-xl border border-warn/40 bg-bg px-3.5 py-2.5 text-sm text-warn">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="btn-press btn-lift mt-2 min-h-11 rounded-full bg-ink px-6 text-sm font-semibold text-bg disabled:opacity-50"
      >
        {busy ? t.auth.signingIn : t.auth.signIn}
      </button>
    </form>
  );
}
