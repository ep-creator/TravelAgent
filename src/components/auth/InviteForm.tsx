"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function InviteForm({ token, lockedEmail }: { token: string; lockedEmail: string | null }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState(lockedEmail ?? "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (password.length < 10) {
      setError("A senha precisa ter pelo menos 10 caracteres.");
      return;
    }
    if (password !== confirm) {
      setError("As senhas não conferem.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/invites/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, name, email: lockedEmail ?? email, password }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Não consegui aceitar o convite.");
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não consegui aceitar o convite.");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
      <div>
        <label htmlFor="invite-name" className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-muted">
          Seu nome
        </label>
        <input
          id="invite-name"
          name="name"
          type="text"
          required
          minLength={2}
          maxLength={80}
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Como quer ser chamado"
          className="w-full rounded-xl border border-line-strong bg-bg px-3.5 py-2.5 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
        />
      </div>
      <div>
        <label htmlFor="invite-email" className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-muted">
          E-mail
        </label>
        <input
          id="invite-email"
          name="email"
          type="email"
          required
          disabled={!!lockedEmail}
          autoComplete="email"
          value={lockedEmail ?? email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="voce@exemplo.com"
          className="w-full rounded-xl border border-line-strong bg-bg px-3.5 py-2.5 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 disabled:opacity-70 sm:text-sm"
        />
      </div>
      <div>
        <label htmlFor="invite-password" className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-muted">
          Senha (mínimo 10 caracteres)
        </label>
        <input
          id="invite-password"
          name="password"
          type="password"
          required
          minLength={10}
          maxLength={200}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-xl border border-line-strong bg-bg px-3.5 py-2.5 text-base text-ink outline-none focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
        />
      </div>
      <div>
        <label htmlFor="invite-confirm" className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-muted">
          Confirmar senha
        </label>
        <input
          id="invite-confirm"
          name="confirm"
          type="password"
          required
          minLength={10}
          maxLength={200}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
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
        className="btn-press btn-lift mt-2 min-h-11 rounded-full bg-accent px-6 text-sm font-semibold text-bg disabled:opacity-50"
      >
        {busy ? "Ativando conta…" : "Criar minha conta"}
      </button>
    </form>
  );
}
