import type { TripFrame } from "@/lib/frame/schema";
import { useT } from "@/lib/i18n/client";
import { CardSection } from "./CardSection";

/** Em quais cidades há carro, e por quê. */
export function CarSection({ frame }: { frame: TripFrame }) {
  const tx = useT().frame;
  return (
    <CardSection title={tx.car}>
      <ul className="flex flex-col gap-1 text-sm">
        {frame.bases.map((b) => {
          const c = frame.car.perBase[b.id];
          return (
            <li key={b.id} className="text-ink-2">
              <span className="text-ink">{b.name}:</span> {c?.use ? tx.withCar : tx.noCar}
              {c?.why ? <span className="text-muted"> · {c.why}</span> : null}
            </li>
          );
        })}
      </ul>
    </CardSection>
  );
}
