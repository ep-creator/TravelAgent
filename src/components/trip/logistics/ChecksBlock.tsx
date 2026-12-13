import { useT } from "@/lib/i18n/client";
import type { Finding } from "@/lib/trip/rules/checks";
import { Block } from "./Block";
import { SeverityDot } from "./SeverityDot";

/** Os alertas da checagem sem IA; sem nenhum, o bloco não aparece. */
export function ChecksBlock({ findings }: { findings: Finding[] }) {
  const tc = useT().checks;
  if (findings.length === 0) return null;
  return (
    <Block title={tc.title}>
      <ul className="flex flex-col gap-2 text-[15px]">
        {findings.map((f) => {
          // a base já vem na mensagem; o dia, não sempre
          const where = f.day !== undefined ? tc.day(f.day) : undefined;
          return (
            <li key={f.id} className="flex items-baseline gap-2.5 leading-snug">
              <SeverityDot severity={f.severity} />
              <span className="min-w-0 text-ink-2">
                <span className="sr-only">{tc.severity[f.severity]}: </span>
                {where && <span className="mr-1.5 text-sm font-medium text-ink">{where}</span>}
                {f.message}
              </span>
            </li>
          );
        })}
      </ul>
    </Block>
  );
}
