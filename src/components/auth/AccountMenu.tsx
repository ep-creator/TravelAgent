"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { PublicUser } from "@/lib/auth/db";

export function AccountMenu() {
  const router = useRouter();
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authEnabled, setAuthEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((r) => (r.ok ? (r.json() as Promise<{ authEnabled?: boolean; user?: PublicUser | null }>) : null))
      .then((data) => {
        if (!active || !data) return;
        setAuthEnabled(Boolean(data.authEnabled));
        setUser(data.user ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!authEnabled || !user) return null;

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    router.push("/login");
    router.refresh();
  };

  return (
    <div className="flex items-center gap-1.5 print:hidden">
      {user.role === "admin" && (
        <Link
          href="/admin"
          className="btn-press inline-flex min-h-9 items-center rounded-full border border-line-strong px-3 text-xs font-medium text-ink-2 hover:bg-soft hover:text-ink"
        >
          Convites
        </Link>
      )}
      <button
        type="button"
        onClick={() => void logout()}
        title={`Conectado como ${user.email}`}
        className="btn-press min-h-9 rounded-full border border-line-strong px-3 text-xs text-ink-2 hover:bg-soft hover:text-ink"
      >
        Sair
      </button>
    </div>
  );
}
