import type { FramePeek } from "@/lib/frame/map";
import type { StayArea } from "@/lib/frame/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import { numberFmt, ratingFmt } from "@/lib/i18n/format";
import { PlacePhoto } from "../../PlacePhoto";
import { Price } from "../../trip/logistics/Price";
import { CardLink } from "./CardLink";
import { Choice } from "./Choice";
import { peekProps, type OnPeek } from "./peek-props";

/** Um hotel sugerido: foto, nota, diária e total, comodidades, motivo e a escolha. */
export function LodgingStay({
  stay: s,
  chosen,
  currency,
  active,
  onChoose,
  peek,
  onPeek,
}: {
  stay: StayArea["stays"][number];
  chosen: boolean;
  currency: string;
  active: boolean;
  onChoose: () => void;
  peek: FramePeek;
  onPeek: OnPeek;
}) {
  const locale = useLocale();
  const tx = useT().frame;
  return (
    <li className="flex items-start justify-between gap-3 text-sm" {...peekProps(peek, onPeek)}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <PlacePhoto src={s.image} alt={s.name} className="h-18 w-22 flex-none rounded-xl bg-soft object-cover" />
        <div className="min-w-0">
          <p className="font-semibold">
            {s.link ? <CardLink href={s.link}>{s.name}</CardLink> : s.name}
            {s.rating !== undefined && (
              <span className="ml-1.5 inline-flex items-center gap-0.5 font-normal tabular-nums text-muted">
                {ratingFmt(locale).format(s.rating)}
                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="translate-y-[-0.5px]">
                  <path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.3l-5.8 3.1 1.1-6.5L2.6 9.3l6.5-.9L12 2.5z" />
                </svg>
                {s.reviews ? ` (${numberFmt(locale).format(s.reviews)})` : ""}
              </span>
            )}
          </p>
          {s.nightly && (
            <p>
              <Price range={s.nightly} currency={currency} source={s.source} suffix={tx.perNight} />
            </p>
          )}
          {s.total && (
            <p className="text-ink-2">
              <Price range={s.total} currency={currency} source={s.source} suffix={tx.inTotal} />
            </p>
          )}
          {(s.breakfast || s.amenities.length > 0) && (
            <p className="mt-0.5 text-[13px] text-muted">{[s.breakfast ? tx.breakfastIncluded : "", ...s.amenities.slice(0, 4)].filter(Boolean).join(" · ")}</p>
          )}
          {s.why && <p className="mt-1 text-[13px] leading-snug text-ink-2">{s.why}</p>}
        </div>
      </div>
      <Choice chosen={chosen} chosenLabel={tx.chosen} label={tx.choose} active={active} onChoose={onChoose} />
    </li>
  );
}
