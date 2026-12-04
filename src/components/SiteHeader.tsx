"use client";

import Link from "next/link";
import { AccountMenu } from "./auth/AccountMenu";
import { LanguageToggle } from "./LanguageToggle";
import { ThemeToggle } from "./ThemeToggle";
import { useT } from "@/lib/i18n/client";

export function SiteHeader({ compact = false, children }: { compact?: boolean; children?: React.ReactNode }) {
  const t = useT();
  return (
    <header
      className={`relative z-10 flex h-[69px] flex-none items-center justify-between gap-2 sm:gap-4 ${
        compact ? "border-b border-line bg-bg px-4 sm:px-6" : "px-4 sm:px-10"
      }`}
    >
      <Link href="/" translate="no" className="shrink-0 font-serif text-[22px] tracking-tight sm:text-[26px]" aria-label={t.app.home}>
        TravelAgent
      </Link>
      <nav className="flex min-w-0 items-center gap-2 text-sm sm:gap-3">
        {children}
        <AccountMenu />
        <LanguageToggle />
        <ThemeToggle />
      </nav>
    </header>
  );
}
