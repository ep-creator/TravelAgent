"use client";

import { sourceMark } from "@/lib/frame/client";
import { useLocale } from "@/lib/i18n/client";
import type { Source } from "@/lib/sources/serpapi";
import { formatRange } from "@/lib/trip/budget";
import type { Range } from "@/lib/trip/schema";

/** Um valor com a origem logo depois: "Google" (com a data, quando há) ou "estimativa". */
export function Price({ range, currency, source, fetchedAt, suffix }: { range: Range; currency: string; source: Source; fetchedAt?: string; suffix?: string }) {
  const locale = useLocale();
  return (
    <span>
      <span className="whitespace-nowrap tabular-nums text-ink">{formatRange(range, currency, locale)}</span>
      {suffix && <span className="text-muted"> {suffix}</span>}{" "}
      <span className="whitespace-nowrap text-[11px] uppercase tracking-wide text-muted">{sourceMark(source, fetchedAt, locale)}</span>
    </span>
  );
}
