"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { focusOf } from "@/lib/map/focus";
import { useMapMode } from "@/lib/map/view";
import type { TravelerProfile } from "@/lib/profile";
import { frameRequired } from "@/lib/trip/body";
import { useLocale, useT } from "@/lib/i18n/client";
import { readNdjson } from "@/lib/trip/ndjson";
import { PROGRESS_STEPS, type ProgressEvent, type ProgressStep } from "@/lib/trip/schema";
import { SiteHeader } from "../SiteHeader";

type StepState = { status: "waiting" | ProgressEvent["status"]; detail?: string };
type Event = ({ type: "progress" } & ProgressEvent) | { type: "done"; id: string } | { type: "error"; message: string };

const initial = (): Record<ProgressStep, StepState> =>
  Object.fromEntries(PROGRESS_STEPS.map((s) => [s, { status: "waiting" }])) as Record<ProgressStep, StepState>;

/**
 * A montagem do roteiro de um rascunho: o servidor usa o perfil, o esqueleto aprovado e a conversa guardados e grava
 * os dias na mesma viagem. Sem viagem para montar (`tripId` nulo), mostra o caminho de volta à conversa.
 */
export function TripBuilder({ tripId, destination }: { tripId: string | null; destination?: TravelerProfile["destination"] }) {
  const router = useRouter();
  const locale = useLocale();
  const tx = useT().build;
  const [steps, setSteps] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  // sem esqueleto aprovado, tentar de novo não adianta: só voltar à conversa
  const [needsFrame, setNeedsFrame] = useState(false);
  // outra aba (ou um recarregar) já está montando esta viagem (409): tentar de novo relê a viagem antes
  const [elsewhere, setElsewhere] = useState(false);
  const retrying = useRef(false);
  const started = useRef(false);

  useMapMode({
    mode: "panel",
    slot: "trip-map trip-map-mobile",
    focus: destination ? focusOf(destination) : undefined,
  });

  const run = useCallback(
    async (id: string) => {
      setError(null);
      setNeedsFrame(false);
      setElsewhere(false);
      setSteps(initial());
      try {
        const res = await fetch(`/api/trips/${id}/build`, { method: "POST" });
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          if (res.status === 400 && body.error === frameRequired(locale)) setNeedsFrame(true);
          if (res.status === 409) setElsewhere(true);
          throw new Error(body.error ?? tx.failed);
        }
        let doneId: string | null = null;
        await readNdjson(res.body, (raw) => {
          const e = raw as Event;
          if (e.type === "progress") setSteps((s) => ({ ...s, [e.step]: { status: e.status, detail: e.detail } }));
          if (e.type === "error") setError(e.message);
          if (e.type === "done") doneId = e.id;
        });
        if (doneId) {
          // a revisão do viajante experiente roda sozinha, sem esperar: a viagem abre na hora e os achados chegam
          // depois (a página busca os achados ao abrir e de novo enquanto não houver revisão)
          void fetch(`/api/trips/${doneId}/review`, { method: "POST" }).catch(() => undefined);
          router.replace(`/trip/${doneId}`);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : tx.failed);
      }
    },
    [router, locale, tx.failed],
  );

  /**
   * Tentar de novo. Depois de um 409, relê a viagem: pronta (a outra montagem terminou) → abre; ainda no esqueleto
   * (a outra falhou) → monta de novo; se a outra ainda estiver rodando, o 409 volta e a mensagem continua.
   */
  const retry = useCallback(
    async (id: string) => {
      if (retrying.current) return;
      retrying.current = true;
      try {
        if (elsewhere) {
          const res = await fetch(`/api/trips/${id}`, { cache: "no-store" }).catch(() => null);
          const trip = res?.ok ? ((await res.json().catch(() => null)) as { stage?: string } | null) : null;
          if (trip && (trip.stage ?? "ready") === "ready") {
            router.replace(`/trip/${id}`);
            return;
          }
        }
        await run(id);
      } finally {
        retrying.current = false;
      }
    },
    [elsewhere, router, run],
  );

  // começa a montagem (uma vez, mesmo no StrictMode)
  useEffect(() => {
    if (!tripId) return;
    const t = setTimeout(() => {
      if (started.current) return;
      started.current = true;
      void run(tripId);
    }, 0);
    return () => clearTimeout(t);
  }, [run, tripId]);

  const chatHref = tripId ? `/chat/${tripId}` : "/chat";

  return (
    <div className="flex h-dvh flex-col">
      <div className="pointer-events-auto">
        <SiteHeader compact />
      </div>
      <div className="relative h-[30vh] flex-none lg:hidden">
        <div id="trip-map-mobile" aria-hidden="true" className="absolute inset-0" />
      </div>
      <div className="flex min-h-0 flex-1">
        <section id="main-content" className="pointer-events-auto flex w-full flex-col gap-8 overflow-y-auto bg-bg px-8 py-10 lg:w-[560px] lg:flex-none lg:border-r lg:border-line lg:px-14">
          {!tripId ? (
            <div className="flex flex-col gap-4">
              <h1 className="font-serif text-[44px] leading-none">{tx.nothingTitle}</h1>
              <p className="text-ink-2">{tx.nothing}</p>
              <Link href="/chat" prefetch={false} className="btn-press inline-flex min-h-11 w-fit items-center rounded-full bg-ink px-5 font-semibold text-bg">
                {tx.goToChat}
              </Link>
            </div>
          ) : (
            <>
              <div>
                <h1 className="font-serif text-[52px] leading-[0.95] tracking-tight">{tx.heading}</h1>
                <p className="mt-4 max-w-[42ch] text-[17px] leading-relaxed text-ink-2">
                  {destination ? `${destination.name}. ` : ""}
                  {tx.intro}
                </p>
              </div>
              <ol className="flex flex-col border-t border-line" aria-live="polite">
                {PROGRESS_STEPS.map((s) => {
                  const st = steps[s];
                  return (
                    <li key={s} data-status={st.status} className="build-step flex items-start gap-4 border-b border-line py-4">
                      <span className="step-mark mt-1 grid h-5 w-5 flex-none place-items-center" aria-hidden="true">
                        {st.status === "done" ? (
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <path className="check-path" d="M5 12.5l4.5 4.5L19 7.5" />
                          </svg>
                        ) : st.status === "running" ? (
                          <span className="step-running h-2.5 w-2.5 rounded-full bg-accent" />
                        ) : st.status === "failed" ? (
                          <span className="text-muted">!</span>
                        ) : (
                          <span className="h-1.5 w-1.5 rounded-full bg-line-strong" />
                        )}
                      </span>
                      <span className="flex flex-col">
                        <span className={st.status === "waiting" ? "text-muted" : "text-ink"}>{tx.steps[s]}</span>
                        {st.detail && <span className="text-sm text-muted">{st.detail}</span>}
                        <span className="sr-only">
                          {tx.status[st.status]}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
              {error ? (
                <div role="alert" className="rounded-2xl border border-line-strong bg-surface p-4">
                  <p>{error}</p>
                  {needsFrame && (
                    <p className="mt-1 text-sm text-ink-2">{tx.frameRequiredHint}</p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-3">
                    {!needsFrame && (
                      <button
                        type="button"
                        onClick={() => void retry(tripId)}
                        className="btn-press min-h-11 rounded-full bg-ink px-5 font-semibold text-bg"
                      >
                        {tx.retry}
                      </button>
                    )}
                    <Link
                      href={chatHref}
                      className={`btn-press inline-flex min-h-11 items-center rounded-full px-5 ${needsFrame ? "bg-ink font-semibold text-bg" : "border border-line-strong"}`}
                    >
                      {tx.backToChat}
                    </Link>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">{tx.takesTime}</p>
              )}
            </>
          )}
        </section>
        <div className="relative hidden flex-1 lg:block">
          <div id="trip-map" aria-hidden="true" className="absolute inset-0" />
        </div>
      </div>
    </div>
  );
}
