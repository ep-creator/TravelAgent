import Link from "next/link";
import { ThemeToggle } from "./ThemeToggle";

export function SiteHeader({ compact = false, children }: { compact?: boolean; children?: React.ReactNode }) {
  return (
    <header
      className={`relative z-10 flex h-[69px] flex-none items-center justify-between gap-4 ${
        compact ? "border-b border-line bg-bg px-6" : "px-5 sm:px-10"
      }`}
    >
      <Link href="/" translate="no" className="font-serif text-[26px] tracking-tight" aria-label="TravelAgent, início">
        TravelAgent
      </Link>
      <nav className="flex items-center gap-3 text-sm">
        {children}
        <ThemeToggle />
      </nav>
    </header>
  );
}
