"use client";

import { useState } from "react";
import type { InviteSummary, UserWithUsage } from "@/lib/auth/db";
import { useLocale, useT } from "@/lib/i18n/client";
import { dateFmt as dateFmtOf, numberFmt } from "@/lib/i18n/format";

export function AdminPanel({
  currentUserId,
  initialUsers,
  initialInvites,
}: {
  currentUserId: string;
  initialUsers: UserWithUsage[];
  initialInvites: InviteSummary[];
}) {
  const locale = useLocale();
  const t = useT().admin;
  const dateFmt = dateFmtOf(locale, { day: "2-digit", month: "short", year: "numeric" });
  const numFmt = numberFmt(locale);
  const [users, setUsers] = useState(initialUsers);
  const [invites, setInvites] = useState(initialInvites);
  const [inviteEmail, setInviteEmail] = useState("");
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [directName, setDirectName] = useState("");
  const [directEmail, setDirectEmail] = useState("");
  const [directPassword, setDirectPassword] = useState("");
  const [confirmUserId, setConfirmUserId] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    const res = await fetch("/api/auth/invites");
    if (!res.ok) return;
    const data = (await res.json()) as { users: UserWithUsage[]; invites: InviteSummary[] };
    setUsers(data.users);
    setInvites(data.invites);
  };

  const monthTotalAll = users.reduce((s, u) => s + u.usage.monthTotalTokens, 0);
  const totalAll = users.reduce((s, u) => s + u.usage.totalTokens, 0);

  const createInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const res = await fetch("/api/auth/invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "invite", email: inviteEmail.trim() || undefined }),
      });
      const body = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !body.url) throw new Error(body.error ?? t.inviteFailed);
      const full = typeof window !== "undefined" ? `${window.location.origin}${body.url}` : body.url;
      setCreatedUrl(full);
      setInviteEmail("");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.inviteFailed);
    } finally {
      setBusy(false);
    }
  };

  const createDirectUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "user", name: directName, email: directEmail, password: directPassword }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? t.createUserFailed);
      setDirectName("");
      setDirectEmail("");
      setDirectPassword("");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.createUserFailed);
    } finally {
      setBusy(false);
    }
  };

  const revokeInvite = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/invites/${id}`, { method: "DELETE" });
      if (res.ok) setInvites((prev) => prev.filter((inv) => inv.id !== id));
    } finally {
      setBusy(false);
    }
  };

  const removeUser = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/invites/${id}?kind=user`, { method: "DELETE" });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? t.removeFailed);
      setUsers((prev) => prev.filter((u) => u.id !== id));
      setConfirmUserId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.removeFailed);
    } finally {
      setBusy(false);
    }
  };

  const copyCreated = async () => {
    if (!createdUrl) return;
    try {
      await navigator.clipboard.writeText(createdUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex flex-col gap-8">
      {error && (
        <p role="alert" className="rounded-2xl border border-warn/40 bg-surface px-4 py-3 text-sm text-warn">
          {error}
        </p>
      )}

      <section className="rounded-2xl border border-line-strong bg-surface p-5 sm:p-6">
        <h2 className="font-serif text-[26px] leading-tight">{t.makeInvite}</h2>
        <p className="mt-1 text-sm text-ink-2">
          {t.makeInviteIntro}
        </p>
        <form onSubmit={createInvite} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <label htmlFor="invite-target-email" className="sr-only">
            {t.inviteEmailLabel}
          </label>
          <input
            id="invite-target-email"
            type="email"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder={t.inviteEmailPlaceholder}
            className="min-w-0 flex-1 rounded-xl border border-line-strong bg-bg px-3.5 py-2.5 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="btn-press btn-lift min-h-11 rounded-full bg-accent px-5 text-sm font-semibold text-bg disabled:opacity-50"
          >
            {t.generate}
          </button>
        </form>

        {createdUrl && (
          <div className="mt-4 flex flex-col gap-2 rounded-xl border border-line-strong bg-bg p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0 break-all font-mono text-xs text-ink">{createdUrl}</p>
            <button
              type="button"
              onClick={() => void copyCreated()}
              className="btn-press min-h-9 shrink-0 rounded-full bg-ink px-4 text-xs font-semibold text-bg"
            >
              {copied ? t.copied : t.copyLink}
            </button>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-line-strong bg-surface p-5 sm:p-6">
        <h2 className="font-serif text-[26px] leading-tight">{t.issued(invites.length)}</h2>
        {invites.length === 0 ? (
          <p className="mt-2 text-sm text-muted">{t.noInvites}</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {invites.map((inv) => {
              const expired = !inv.usedAt && inv.expiresAt <= new Date().toISOString();
              return (
                <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-ink">{inv.email ?? t.anyEmail}</p>
                    <p className="text-xs text-muted">
                      {inv.usedAt
                        ? t.usedOn(dateFmt.format(new Date(inv.usedAt)))
                        : expired
                          ? t.expired
                          : t.validUntil(dateFmt.format(new Date(inv.expiresAt)))}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void revokeInvite(inv.id)}
                    className="min-h-9 rounded-full border border-line-strong px-3.5 text-xs text-danger hover:border-danger hover:bg-soft disabled:opacity-50"
                  >
                    {t.revoke}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-line-strong bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-serif text-[26px] leading-tight">{t.activeAccounts(users.length)}</h2>
            <p className="mt-1 text-xs text-ink-2">
              {t.keyNote} (<code className="font-mono">GOOGLE_GENERATIVE_AI_API_KEY</code>). {t.usageThisMonth}{" "}
              <strong className="tabular-nums text-ink">{numFmt.format(monthTotalAll)} tokens</strong> · {t.usageTotal}{" "}
              <strong className="tabular-nums text-ink">{numFmt.format(totalAll)} tokens</strong>.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void reload()}
            className="btn-press min-h-9 rounded-full border border-line-strong px-3.5 text-xs text-ink-2 hover:bg-soft hover:text-ink disabled:opacity-50"
          >
            {t.refresh}
          </button>
        </div>

        <ul className="mt-4 divide-y divide-line">
          {users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-start justify-between gap-3 py-3.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink">
                  {u.name}{" "}
                  <span className="ml-1 rounded-full bg-soft px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-ink-2">
                    {u.role === "admin" ? t.roleAdmin : t.roleGuest}
                  </span>
                </p>
                <p className="text-xs text-muted">{u.email}</p>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums text-ink-2">
                  <span>
                    {t.thisMonth} <strong className="text-ink">{numFmt.format(u.usage.monthTotalTokens)}</strong> tokens (
                    {numFmt.format(u.usage.monthRequests)} {u.usage.monthRequests === 1 ? t.call : t.calls})
                  </span>
                  <span className="text-muted">·</span>
                  <span>
                    {t.total} <strong className="text-ink">{numFmt.format(u.usage.totalTokens)}</strong> ({numFmt.format(u.usage.inputTokens)} {t.input} ·{" "}
                    {numFmt.format(u.usage.outputTokens)} {t.output}
                    {u.usage.reasoningTokens > 0 ? ` · ${numFmt.format(u.usage.reasoningTokens)} ${t.reasoning}` : ""}
                    {u.usage.cachedTokens > 0 ? ` · ${numFmt.format(u.usage.cachedTokens)} cache` : ""})
                  </span>
                  <span className="text-muted">·</span>
                  <span className="text-muted">
                    {u.usage.lastUsedAt ? t.lastUsed(dateFmt.format(new Date(u.usage.lastUsedAt))) : t.neverUsed}
                  </span>
                </p>
              </div>
              {u.id !== currentUserId && u.role !== "admin" && (
                confirmUserId === u.id ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void removeUser(u.id)}
                      className="min-h-9 rounded-full bg-danger px-3.5 text-xs font-semibold text-bg disabled:opacity-50"
                    >
                      {t.confirm}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmUserId(null)}
                      className="min-h-9 rounded-full border border-line-strong px-3 text-xs hover:bg-soft"
                    >
                      {t.cancel}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmUserId(u.id)}
                    className="min-h-9 rounded-full border border-line-strong px-3.5 text-xs text-danger hover:border-danger hover:bg-soft disabled:opacity-50"
                  >
                    {t.remove}
                  </button>
                )
              )}
            </li>
          ))}
        </ul>

        <form onSubmit={createDirectUser} className="mt-6 grid gap-3 border-t border-line pt-5 sm:grid-cols-4">
          <input
            type="text"
            required
            minLength={2}
            maxLength={80}
            value={directName}
            onChange={(e) => setDirectName(e.target.value)}
            placeholder={t.namePlaceholder}
            aria-label={t.nameLabel}
            className="rounded-xl border border-line-strong bg-bg px-3 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink sm:text-sm"
          />
          <input
            type="email"
            required
            value={directEmail}
            onChange={(e) => setDirectEmail(e.target.value)}
            placeholder={t.emailPlaceholder}
            aria-label={t.emailLabel}
            className="rounded-xl border border-line-strong bg-bg px-3 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink sm:text-sm"
          />
          <input
            type="password"
            required
            minLength={10}
            value={directPassword}
            onChange={(e) => setDirectPassword(e.target.value)}
            placeholder={t.passwordPlaceholder}
            aria-label={t.passwordLabel}
            className="rounded-xl border border-line-strong bg-bg px-3 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink sm:text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="btn-press min-h-10 rounded-full bg-ink px-4 text-xs font-semibold text-bg disabled:opacity-50"
          >
            {t.createDirect}
          </button>
        </form>
      </section>
    </div>
  );
}
