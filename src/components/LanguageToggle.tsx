"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setLocaleCookie, useLocale, useT } from "@/lib/i18n/client";

/** Botão PT/EN: grava o cookie e recarrega a página no outro idioma. */
export function LanguageToggle() {
  const locale = useLocale();
  const t = useT();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const next = locale === "en" ? "pt" : "en";

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        setLocaleCookie(next);
        startTransition(() => router.refresh());
      }}
      aria-label={t.lang.switchTo}
      title={t.lang.switchTo}
      translate="no"
      className="btn-press flex h-11 min-w-11 items-center justify-center rounded-full border border-line-strong bg-bg px-3 text-xs font-semibold tracking-[0.08em] text-ink hover:bg-soft disabled:opacity-60 print:hidden"
    >
      {next.toUpperCase()}
    </button>
  );
}
