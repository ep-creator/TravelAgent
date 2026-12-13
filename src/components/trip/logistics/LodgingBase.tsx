import type { Base, TripFrame } from "@/lib/frame/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import { chosenOf } from "@/lib/trip/display/dayview";
import { staysSearchUrl } from "@/lib/trip/display/links";
import { parkingStateOf } from "@/lib/trip/rules/parking";
import { PlacePhoto } from "../../PlacePhoto";
import { linkCls } from "./Block";
import { LodgingControls, ParkingBadge, type RunOp } from "./LodgingControls";
import { NightsControl } from "./NightsControl";
import { Price } from "./Price";

/**
 * A hospedagem de uma base: foto, noites, bairro, hotel, diária e link; para quem edita, as noites e a troca de hotel.
 * `unmet`: o hotel não cumpre uma regra do viajante. `reviewCount`: pontos abertos da revisão nesta base (o selo abre a conversa neles).
 */
export function LodgingBase({
  tripId,
  frame,
  base: b,
  unmet,
  reviewCount,
  onOpenReview,
  editable,
  locked,
  pending,
  run,
}: {
  tripId: string;
  frame: TripFrame;
  base: Base;
  unmet: boolean;
  reviewCount?: number;
  onOpenReview?: (baseId: string) => void;
  editable: boolean;
  locked: boolean;
  pending: string | null;
  run: RunOp;
}) {
  const locale = useLocale();
  const t = useT();
  const tx = t.logistics;
  const tf = t.frame;
  const { area, stay } = chosenOf(b);
  const withCar = frame.car.perBase[b.id]?.use ?? false;
  const parking = withCar && stay ? (parkingStateOf(stay) ?? "unknown") : undefined;
  const searchUrl = staysSearchUrl(
    {
      city: area ? `${area.name}, ${b.name}` : b.name,
      startDate: frame.dates.example ? undefined : frame.dates.start,
      endDate: frame.dates.example ? undefined : frame.dates.end,
      adults: frame.people.adults || undefined,
    },
    locale,
  );
  return (
    <li className="flex items-start gap-3.5 text-[15px]">
      <PlacePhoto src={stay?.image} alt={stay?.name ?? b.name} className="h-20 w-24 flex-none rounded-xl bg-soft object-cover sm:h-24 sm:w-28" />
      <div className="min-w-0 flex-1">
        <p className="font-serif text-[21px] leading-snug">
          {b.name} <span className="font-sans text-sm text-muted">({tf.nights(b.nights)})</span>
          {!!reviewCount && onOpenReview && (
            <button
              type="button"
              onClick={() => onOpenReview(b.id)}
              aria-label={t.review.baseCount(reviewCount)}
              title={t.review.baseCount(reviewCount)}
              className="btn-press ml-2 inline-flex min-h-8 translate-y-[-2px] items-center gap-1.5 rounded-full border border-line-strong px-2.5 align-middle font-sans text-xs font-semibold text-ink hover:border-ink hover:bg-soft print:hidden"
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
              <span aria-hidden="true">{reviewCount}</span>
            </button>
          )}
        </p>
        {editable && <NightsControl bases={frame.bases} base={b} locked={locked} pending={pending} run={run} />}
        {area && <p className="text-ink-2">{tx.neighborhood(area.name)}</p>}
        <p>
          {stay ? stay.name : <span className="text-ink-2">{tx.noHotel}</span>}
          {parking && <ParkingBadge state={parking} />}
          {unmet && <span className="ml-2 inline-block rounded-full border border-warn/40 px-2 py-px align-[1px] text-[11px] font-medium text-warn">{t.rules.unmet}</span>}
        </p>
        {stay?.why && <p className="mt-0.5 text-sm leading-snug text-ink-2">{stay.why}</p>}
        <p className="mt-0.5 text-sm">
          {stay?.nightly ? (
            <Price range={stay.nightly} currency={frame.currency} source={stay.source} suffix={tf.perNight} />
          ) : (
            <Price range={frame.estimates.nightly} currency={frame.currency} source="estimate" suffix={tf.perNight} />
          )}
          {" · "}
          <a href={stay?.link ?? searchUrl} target="_blank" rel="noopener noreferrer" className={linkCls}>
            {stay?.link ? tx.seeHotel : tx.seeStays}
          </a>
        </p>
        {editable && <LodgingControls tripId={tripId} base={b} currency={frame.currency} withCar={withCar} locked={locked} pending={pending} run={run} />}
      </div>
    </li>
  );
}
