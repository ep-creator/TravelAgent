"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { takeHandoff } from "@/lib/chat/handoff";
import { focusOf } from "@/lib/map/focus";
import { useMapMode } from "@/lib/map/view";
import type { TripFrame } from "@/lib/frame/schema";
import type { TravelerProfile } from "@/lib/profile";
import { FRAME_REQUIRED, FRAME_REQUIRED_HINT, NOTHING_TO_BUILD } from "@/lib/trip/body";
import { readNdjson } from "@/lib/trip/ndjson";
import { PROGRESS_STEPS, type ProgressEvent, type ProgressStep } from "@/lib/trip/schema";
import { SiteHeader } from "../SiteHeader";

const LABEL: Record<ProgressStep, string> = {
  areas: "Atrações por base",
  climate: "Clima típico do mês",
  plan: "Distribuindo os dias no ritmo de vocês",
  places: "Onde comer perto das atrações",
  check: "Conferindo cada lugar e as distâncias a pé",
};

type StepState = { status: "waiting" | ProgressEvent["status"]; detail?: string };
type Event = ({ type: "progress" } & ProgressEvent) | { type: "done"; id: string } | { type: "error"; message: string };

const initial = (): Record<ProgressStep, StepState> =>
  Object.fromEntries(PROGRESS_STEPS.map((s) => [s, { status: "waiting" }])) as Record<ProgressStep, StepState>;

export function TripBuilder() {
  const router = useRouter();
  const userTextsRef = useRef<string[]>([]);
  const frameRef = useRef<TripFrame | undefined>(undefined);
  const [profile, setProfile] = useState<TravelerProfile | null | undefined>(undefined);
  const [steps, setSteps] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  // sem esqueleto aprovado, tentar de novo não adianta: só voltar à conversa
  const [needsFrame, setNeedsFrame] = useState(false);
  const started = useRef(false);

  useMapMode({
    mode: "panel",
    slot: "trip-map trip-map-mobile",
    focus: profile?.destination ? focusOf(profile.destination) : undefined,
  });

  const run = useCallback(
    async (p: TravelerProfile, userTexts: string[], frame: TripFrame | undefined) => {
      setError(null);
      setNeedsFrame(false);
      setSteps(initial());
      try {
        const res = await fetch("/api/trips", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ profile: p, userTexts, frame }),
        });
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          if (res.status === 400 && body.error === FRAME_REQUIRED) setNeedsFrame(true);
          throw new Error(body.error ?? "Não consegui montar o roteiro.");
        }
        let doneId: string | null = null;
        await readNdjson(res.body, (raw) => {
          const e = raw as Event;
          if (e.type === "progress") setSteps((s) => ({ ...s, [e.step]: { status: e.status, detail: e.detail } }));
          if (e.type === "error") setError(e.message);
          if (e.type === "done") doneId = e.id;
        });
        if (doneId) router.replace(`/trip/${doneId}`);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Não consegui montar o roteiro.");
      }
    },
    [router],
  );

  // lê o perfil guardado pela conversa e começa (uma vez, mesmo no StrictMode)
  useEffect(() => {
    const t = setTimeout(() => {
      const h = takeHandoff();
      setProfile(h?.profile ?? null);
      userTextsRef.current = h?.userTexts ?? [];
      frameRef.current = h?.frame;
      if (h && !started.current) {
        started.current = true;
        void run(h.profile, h.userTexts, h.frame);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [run]);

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
          {profile === null ? (
            <div className="flex flex-col gap-4">
              <h1 className="font-serif text-[44px] leading-none">Nada para montar ainda</h1>
              <p className="text-ink-2">{NOTHING_TO_BUILD}</p>
              <Link href="/chat" className="btn-press inline-flex min-h-11 w-fit items-center rounded-full bg-ink px-5 font-semibold text-bg">
                Ir para a conversa
              </Link>
            </div>
          ) : (
            <>
              <div>
                <h1 className="font-serif text-[52px] leading-[0.95] tracking-tight">Montando a viagem</h1>
                <p className="mt-4 max-w-[42ch] text-[17px] leading-relaxed text-ink-2">
                  {profile?.destination ? `${profile.destination.name}. ` : ""}
                  Cada etapa abaixo é uma consulta real. Quando terminar, você revisa tudo e troca o que quiser.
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
                        <span className={st.status === "waiting" ? "text-muted" : "text-ink"}>{LABEL[s]}</span>
                        {st.detail && <span className="text-sm text-muted">{st.detail}</span>}
                        <span className="sr-only">
                          {st.status === "done" ? "concluído" : st.status === "running" ? "em andamento" : st.status === "failed" ? "falhou" : "aguardando"}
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
                    <p className="mt-1 text-sm text-ink-2">{FRAME_REQUIRED_HINT}</p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-3">
                    {!needsFrame && (
                      <button
                        type="button"
                        onClick={() => profile && run(profile, userTextsRef.current, frameRef.current)}
                        className="btn-press min-h-11 rounded-full bg-ink px-5 font-semibold text-bg"
                      >
                        Tentar de novo
                      </button>
                    )}
                    <Link
                      href="/chat"
                      className={`btn-press inline-flex min-h-11 items-center rounded-full px-5 ${needsFrame ? "bg-ink font-semibold text-bg" : "border border-line-strong"}`}
                    >
                      Voltar à conversa
                    </Link>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">Leva cerca de meio minuto. A viagem fica salva com um link próprio.</p>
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
