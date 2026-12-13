"use client";

import { useId, useState } from "react";
import { frameDays } from "@/lib/frame/budget";
import type { TripFrame } from "@/lib/frame/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import type { Locale } from "@/lib/i18n/locale";
import type { TravelerProfile } from "@/lib/profile";
import { BudgetSection } from "./card/BudgetSection";
import { CarSection } from "./card/CarSection";
import { CardActions } from "./card/CardActions";
import { FlightsSection } from "./card/FlightsSection";
import { LodgingSection } from "./card/LodgingSection";
import type { OnPeek } from "./card/peek-props";
import { RouteSection } from "./card/RouteSection";

type Props = {
  frame: TripFrame;
  profile: TravelerProfile;
  /** só o esqueleto mais recente fica aberto e com botões; os anteriores ficam recolhidos */
  active: boolean;
  onSend: (text: string) => void;
  onPeek: OnPeek;
};

function day(iso: string, locale: Locale): string {
  const [y, mo, d] = iso.split("-");
  if (!(y && mo && d)) return iso;
  return locale === "en" ? `${mo}/${d}` : `${d}/${mo}`;
}

/** O cartão do esqueleto na conversa: o cabeçalho, as seções em ordem e a versão recolhida. Cada seção mora em `card/`. */
export function FrameCard({ frame, profile, active, onSend, onPeek }: Props) {
  const titleId = useId();
  // a cidade aberta na hospedagem: fica aqui porque o cartão muda de forma ao virar versão anterior
  const [tab, setTab] = useState(0);
  const locale = useLocale();
  const tx = useT().frame;
  const draft = frame.status === "draft";

  const body = (
    <div className="flex flex-col gap-4">
      <RouteSection frame={frame} />
      <FlightsSection frame={frame} active={active} onSend={onSend} />
      <LodgingSection frame={frame} tab={tab} onTab={setTab} active={active} onSend={onSend} onPeek={onPeek} />
      <CarSection frame={frame} />
      <BudgetSection frame={frame} profile={profile} />
      {frame.notes.length > 0 && (
        <ul className="flex flex-col gap-1 border-t border-line pt-4 text-[13px] text-muted">
          {frame.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {active && <CardActions frame={frame} onSend={onSend} />}
    </div>
  );

  if (!active) {
    return (
      <details className="rounded-2xl border border-line bg-surface px-5 py-3 text-sm">
        <summary className="min-h-9 cursor-pointer py-1.5 text-muted">
          {tx.previous(frame.version)}
        </summary>
        <div className="pb-2 pt-3">{body}</div>
      </details>
    );
  }

  return (
    <article aria-labelledby={titleId} className="overflow-hidden rounded-2xl border border-line-strong bg-surface">
      <div
        aria-hidden="true"
        className="h-[2px] w-full"
        style={{ background: "linear-gradient(90deg, var(--kyoto-0) 0%, var(--kyoto-25) 25%, var(--kyoto-50) 50%, var(--kyoto-75) 75%, var(--kyoto-100) 100%)" }}
      />
      <div className="px-5 pb-5 pt-5 sm:px-6">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 id={titleId} className="font-serif text-[26px] leading-none">
            {tx.title}
          </h3>
          <p className="flex items-center gap-2 text-xs tabular-nums text-muted">
            <span>v{frame.version}</span>
            <span className={`rounded-full px-2.5 py-0.5 font-semibold ${draft ? "border border-line-strong text-ink-2" : "bg-accent text-bg"}`}>
              {draft ? tx.draft : tx.approved}
            </span>
          </p>
        </div>
        <p className="mt-2 text-sm text-ink-2">
          {tx.dateRange(day(frame.dates.start, locale), day(frame.dates.end, locale))}
          {frame.dates.example && <em className="text-muted"> {tx.exampleDates}</em>} · {tx.days(frameDays(frame))} · {tx.people(frame.people.adults + frame.people.children)}
        </p>
        <div className="mt-4">{body}</div>
      </div>
    </article>
  );
}
