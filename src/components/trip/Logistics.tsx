"use client";

import { useMemo, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/client";
import type { TripOp } from "@/lib/trip/engine/ops";
import { checkTrip } from "@/lib/trip/rules/checks";
import type { Trip } from "@/lib/trip/schema";
import { Block } from "./logistics/Block";
import { CarBlock } from "./logistics/CarBlock";
import { ChecksBlock } from "./logistics/ChecksBlock";
import { FlightBlock } from "./logistics/FlightBlock";
import { LegsBlock } from "./logistics/LegsBlock";
import { LodgingBase } from "./logistics/LodgingBase";
import type { DoneMsg, RunOp } from "./logistics/LodgingControls";
import { RulesBlock } from "./logistics/RulesBlock";

/**
 * Voo, trechos, hospedagem e carro do esqueleto aprovado. Viagens sem esqueleto não têm esta seção.
 * Aqui ficam a ordem dos blocos e a trava de uma mudança por vez; cada bloco mora em `logistics/`.
 * `onEdit` liga os controles (regras, hotel, bairro, carro, noites, voo); sem ele (ou em `readOnly`, e na impressão)
 * tudo é só leitura. Cada controle manda uma operação do motor com o aviso a mostrar ao terminar; `long` marca as
 * demoradas (busca ou dias gerados pela IA). `onEdit` pode devolver se salvou: com `false` o texto digitado fica no campo.
 * `busy`: outra escrita da viagem está em andamento; os controles ficam desligados até ela acabar.
 * `review`: o bloco da revisão do viajante experiente (só para quem edita), acima dos alertas da checagem.
 * `reviewCounts`: pontos abertos da revisão por base; o selo ao lado da base chama `onOpenReview` (abre o cartão na conversa).
 */
export function Logistics({
  trip,
  onEdit,
  readOnly = false,
  busy = false,
  review,
  reviewCounts,
  onOpenReview,
}: {
  trip: Trip;
  onEdit?: (op: TripOp, done: DoneMsg, opts?: { long?: boolean }) => void | Promise<boolean>;
  readOnly?: boolean;
  busy?: boolean;
  review?: React.ReactNode;
  reviewCounts?: ReadonlyMap<string, number>;
  onOpenReview?: (baseId: string) => void;
}) {
  const locale = useLocale();
  const t = useT();
  const frame = trip.frame;
  // puro e sem rede: roda a cada mudança da viagem, no idioma da tela
  const findings = useMemo(() => checkTrip(trip, locale), [trip, locale]);
  // o controle cuja operação está rodando (mostra "trabalhando" ao lado dele); qualquer um trava os outros
  const [pending, setPending] = useState<string | null>(null);
  if (!frame) return null;
  const editable = !readOnly && !!onEdit;
  const unmetBases = new Set(findings.filter((f) => (f.check === "parking" || f.check === "breakfast") && f.baseId).map((f) => f.baseId));

  const locked = pending !== null || busy;
  const run: RunOp = async (op, done, opts) => {
    if (!onEdit || locked) return false;
    setPending(opts?.key ?? op.kind);
    try {
      return (await onEdit(op, done, opts?.long ? { long: true } : undefined)) !== false;
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="max-w-[720px]">
      <h2 className="font-serif text-[34px] leading-tight">{t.logistics.title}</h2>
      <p className="mt-2 max-w-[60ch] text-ink-2">
        {t.logistics.intro}
      </p>

      <div className="mt-6 flex flex-col gap-7">
        {!readOnly && review}
        <ChecksBlock findings={findings} />
        <RulesBlock trip={trip} editable={editable} locked={locked} run={run} />
        <FlightBlock frame={frame} editable={editable} locked={locked} run={run} />
        <LegsBlock frame={frame} />
        <Block title={t.frame.lodging}>
          <ul className="flex flex-col gap-4">
            {frame.bases.map((b) => (
              <LodgingBase
                key={b.id}
                tripId={trip.id}
                frame={frame}
                base={b}
                unmet={unmetBases.has(b.id)}
                reviewCount={readOnly ? undefined : reviewCounts?.get(b.id)}
                onOpenReview={onOpenReview}
                editable={editable}
                locked={locked}
                pending={pending}
                run={run}
              />
            ))}
          </ul>
        </Block>
        <CarBlock frame={frame} canToggle={editable && trip.profile.driving !== "no"} locked={locked} run={run} />
      </div>
    </div>
  );
}
