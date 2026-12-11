"use client";

import { useLocale, useT } from "@/lib/i18n/client";
import { canReopen, closedLabel } from "@/lib/review/chat";
import type { ReviewFinding } from "@/lib/review/schema";
import { describeOps } from "@/lib/trip/engine/labels";
import type { Trip } from "@/lib/trip/schema";
import type { FindingStatus, TripReview } from "./ReviewFindings";

const SEVERITY_DOT: Record<ReviewFinding["severity"], string> = { high: "bg-warn", medium: "bg-ink-2", low: "bg-line-strong" };
export const actionCls =
  "btn-press min-h-9 rounded-full border border-line-strong px-3.5 text-xs font-semibold text-ink hover:border-ink hover:bg-soft disabled:opacity-50";
const quietCls = "btn-press min-h-9 rounded-full px-3 text-xs text-muted hover:bg-soft hover:text-ink disabled:opacity-50";

/** O id do cartão na página: o indicador por dia/base rola até ele na conversa. */
export const findingCardDomId = (id: string) => `review-card-${id.replace(/[^A-Za-z0-9_-]/g, "_")}`;

/**
 * O cartão de um achado da revisão, o mesmo na Logística e na conversa: o alvo (dia/base), a mensagem, a fonte e as
 * ações (aplicar a correção ou uma das opções, com o rótulo do motor; entendi/ignorar), com as regras de versão e de
 * "ficou para trás" do `useTripReview`. Na conversa, um achado já fechado vem sem `finding` (só o texto guardado na
 * mensagem) e aparece apagado com "resolvido" / "ignorado". `locked`: outra escrita da viagem está em andamento.
 */
export function FindingCard({
  trip,
  review,
  locked,
  finding,
  text,
  status = "open",
  idOf,
  domId,
  highlight = false,
}: {
  trip: Trip;
  review: TripReview;
  locked: boolean;
  finding?: ReviewFinding;
  /** O texto guardado na conversa, para o achado fechado (ou ainda não carregado). */
  text?: string;
  status?: FindingStatus | null;
  /** O id do achado quando ele não vem (`finding` ausente: fechado, só com o texto da conversa). */
  idOf?: string;
  domId?: string;
  highlight?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const tr = t.review;
  const tc = t.checks;
  const baseName = (id?: string) => (id ? trip.frame?.bases.find((b) => b.id === id)?.name : undefined);
  const flash = highlight ? " review-flash" : "";

  if (!finding || status !== "open") {
    const id = finding?.id ?? idOf;
    const label = status && status !== "open" ? closedLabel(status, id ? review.answerOf(id) : undefined) : null;
    const labelText = label && (label.kind === "resolvedByChat" ? tr.resolvedByChat : label.kind === "ignored" ? tr.ignored : label.kind === "superseded" ? tr.superseded : tr.resolved);
    return (
      <div id={domId} className={`rounded-xl py-2 text-[15px] leading-snug text-muted${flash}`}>
        <p className={status ? "opacity-70" : undefined}>
          {finding?.message ?? text}
          {label && (
            <span className="ml-2 text-xs">
              <span className="font-semibold uppercase tracking-[0.12em]">{labelText}</span>
              {/* a resposta que a agente citou ao fechar: a pessoa vê por que fechou (texto puro, já numa linha e curto) */}
              {label.kind === "resolvedByChat" && label.answer && <span className="normal-case">: «{label.answer}»</span>}
            </span>
          )}
          {id && canReopen(status) && (
            <>
              {" "}
              <button
                type="button"
                disabled={locked}
                onClick={() => void review.reopen(id)}
                aria-label={`${tr.reopen}: ${finding?.message ?? text ?? ""}`}
                className="ml-1 text-xs font-semibold text-ink underline underline-offset-4 disabled:opacity-50 print:hidden"
              >
                {tr.reopen}
              </button>
            </>
          )}
        </p>
      </div>
    );
  }

  const f = finding;
  const where = [f.day !== undefined ? tc.day(f.day) : undefined, baseName(f.baseId)].filter(Boolean).join(" · ");
  // a correção única e as opções, cada uma com o próprio "ficou para trás"
  const choices = [...(f.fix?.length ? [{ label: tr.apply, ops: f.fix }] : []), ...(f.options ?? [])];
  const fixable = f.action !== "warn" && choices.length > 0;
  return (
    <div id={domId} className={`rounded-xl py-3 text-[15px]${flash}`}>
      <p className="flex items-baseline gap-2.5 leading-snug">
        <span aria-hidden="true" className={`h-1.5 w-1.5 flex-none translate-y-[-2px] rounded-full ${SEVERITY_DOT[f.severity]}`} />
        <span className="min-w-0 text-ink-2">
          <span className="sr-only">{tc.severity[f.severity]}: </span>
          {where && <span className="mr-1.5 text-sm font-medium text-ink">{where}</span>}
          {f.message}
          {f.source && (
            <>
              {" "}
              <a
                href={f.source.url}
                target="_blank"
                rel="noopener noreferrer"
                title={f.source.title}
                aria-label={`${tr.source}: ${f.source.title || f.source.url} (${tr.newTab})`}
                className="text-sm text-muted underline underline-offset-4 hover:text-ink"
              >
                {tr.source}
              </a>
            </>
          )}
        </span>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2 pl-4">
        {fixable && choices.some((c) => review.staleOps(c.ops)) && <span className="text-xs text-muted">{tr.stale}</span>}
        {fixable &&
          choices
            .filter((c) => !review.staleOps(c.ops))
            .map((c, i) => (
              <button key={i} type="button" disabled={locked} onClick={() => void review.apply(f, c.ops)} className={`${actionCls} h-auto py-1.5 text-left`}>
                {c.label}
                {/* o que a correção faz, nas palavras do motor (o rótulo acima é o do modelo) */}
                <span className="font-normal text-muted"> · {describeOps(c.ops, locale, baseName)}</span>
              </button>
            ))}
        <button
          type="button"
          disabled={locked}
          onClick={() => void review.dismiss(f.id, f.action === "warn")}
          aria-label={`${f.action === "warn" ? tr.gotIt : tr.dismiss}: ${f.message}`}
          className={f.action === "warn" ? actionCls : quietCls}
        >
          {f.action === "warn" ? tr.gotIt : tr.dismiss}
        </button>
      </div>
    </div>
  );
}
