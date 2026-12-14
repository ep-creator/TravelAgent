"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { readiness } from "@/lib/chat/readiness";
import type { MapPoint } from "@/lib/map/points";
import { focusOf } from "@/lib/map/focus";
import { useMapMode } from "@/lib/map/view";
import { activeFrameCard, isFraming, latestFrame, latestProfile, type AgentUIMessage } from "@/lib/frame/client";
import { frameMapView, type FramePeek } from "@/lib/frame/map";
import type { TripFrame } from "@/lib/frame/schema";
import type { TravelerProfile } from "@/lib/profile";
import { missingForItinerary, REQUIRED_FOR_ITINERARY } from "@/lib/profile/missing";
import type { Place } from "@/lib/tools/places";
import { FrameCard } from "./frame/FrameCard";
import { UsageFooter } from "./frame/UsageFooter";
import { ChatMessages, friendlyError } from "./ChatMessages";
import { ProfileCard } from "./ProfileCard";
import { placeParts } from "@/lib/profile-rows";
import { RouteDots } from "./RouteDots";
import { SiteHeader } from "./SiteHeader";
import { Button } from "./ui/Button";
import { useLocale, useT } from "@/lib/i18n/client";

/** Os lugares da busca mais recente, para virar pinos no mapa. */
function latestPlaces(messages: AgentUIMessage[]): Place[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i].parts;
    for (let j = parts.length - 1; j >= 0; j--) {
      const part = parts[j];
      if (part.type === "tool-searchPlaces" && part.state === "output-available" && part.output.ok) return part.output.places.slice(0, 8);
    }
  }
  return [];
}

const MAP_SLOT = "chat-map chat-map-mobile";
const NOTEBOOK_PAD = 380;
// cartões recolhidos (versões anteriores) não mexem no mapa
const noPeek = () => {};

/** Chaves da conversa de antes (guardada na aba); a conversa agora vive com a viagem, no servidor. */
const OLD_SESSION_KEYS = ["ta:chat-session:v1", "ta:pending-profile"];

export function Concierge({
  tripId,
  initialMessages,
  initialQuery,
  initialProfile,
  initialFrame,
}: {
  tripId: string;
  initialMessages: AgentUIMessage[];
  initialQuery: string;
  initialProfile: TravelerProfile;
  initialFrame: TripFrame | null;
}) {
  const router = useRouter();
  const locale = useLocale();
  const tx = useT().chat;
  // o servidor guarda o histórico e monta o contexto: o pedido leva só a mensagem nova
  const transport = useMemo(
    () =>
      new DefaultChatTransport<AgentUIMessage>({
        api: `/api/trips/${tripId}/chat`,
        prepareSendMessagesRequest: ({ messages }) => ({ body: { message: messages.at(-1) } }),
      }),
    [tripId],
  );
  const { messages, sendMessage, status, error, regenerate, stop } = useChat<AgentUIMessage>({ id: tripId, messages: initialMessages, transport });

  // perfil e esqueleto exibidos: os resultados das ferramentas (cada um já gravado na viagem pelo motor);
  // sem nenhum na conversa, os guardados na viagem
  const profile = useMemo(() => latestProfile(messages, initialProfile), [messages, initialProfile]);
  // o cartão ativo mostra este esqueleto (já com a aprovação, se houver)
  const frame = useMemo(() => latestFrame(messages, initialFrame), [messages, initialFrame]);
  const activeCard = useMemo(() => activeFrameCard(messages), [messages]);
  const places = useMemo(() => latestPlaces(messages), [messages]);
  const points: MapPoint[] = places.map((p, i) => ({ id: p.id, name: p.name, latitude: p.latitude, longitude: p.longitude, label: String(i + 1) }));
  const [activeId, setActiveId] = useState<string>();
  // o ponto espiado vale só para o cartão em que o mouse estava: um esqueleto novo o descarta
  const [peeked, setPeeked] = useState<{ card: string; point: FramePeek } | null>(null);
  const peek = peeked && peeked.card === activeCard ? peeked.point : undefined;
  const onPeek = (point: FramePeek | null) => setPeeked(point && activeCard ? { card: activeCard, point } : null);

  // O mapa global ocupa o painel; com destino, mergulha até ele; com lugares, mostra os pinos.
  // Com esqueleto, mostra as bases numeradas e a rota entre elas (e espia o bairro/hotel do cartão).
  useMapMode(
    frame
      ? { ...frameMapView(frame, MAP_SLOT, peek), padRight: NOTEBOOK_PAD }
      : {
          mode: "panel",
          slot: MAP_SLOT,
          padRight: NOTEBOOK_PAD,
          focus: profile.destination ? focusOf(profile.destination) : undefined,
          points,
          activeId,
        },
  );

  // a conversa guardada na aba (versões anteriores) não vale mais: some na primeira carga
  useEffect(() => {
    try {
      for (const key of OLD_SESSION_KEYS) sessionStorage.removeItem(key);
    } catch {}
  }, []);

  // Primeira mensagem vinda da tela inicial (uma vez, mesmo no StrictMode); a conversa guardada já veio do servidor.
  const sentInitial = useRef(false);
  useEffect(() => {
    if (!initialQuery || sentInitial.current) return;
    const t = setTimeout(() => {
      sentInitial.current = true;
      sendMessage({ text: initialQuery });
      window.history.replaceState(null, "", `/chat/${tripId}`); // um F5 não reenvia
    }, 0);
    return () => clearTimeout(t);
  }, [initialQuery, sendMessage, tripId]);

  const [input, setInput] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [mobileMapOpen, setMobileMapOpen] = useState(false);
  const confirmTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(confirmTimer.current), []);

  const busy = status === "submitted" || status === "streaming";
  const nearBottomRef = useRef(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const onChatScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const send = (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    nearBottomRef.current = true;
    setConfirmReset(false);
    sendMessage({ text: t });
    setInput("");
  };

  // a conversa é desta viagem: recomeçar é abrir outra viagem (o rascunho atual continua em "Minhas viagens")
  const startNewTrip = () => {
    if (frame && !confirmReset) {
      setConfirmReset(true);
      clearTimeout(confirmTimer.current);
      confirmTimer.current = setTimeout(() => setConfirmReset(false), 4000);
      return;
    }
    clearTimeout(confirmTimer.current);
    setConfirmReset(false);
    router.push("/chat");
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !nearBottomRef.current) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [messages, status]);

  const ready = readiness(profile, locale);
  const totalReq = REQUIRED_FOR_ITINERARY.length;
  const doneReq = totalReq - missingForItinerary(profile).length;
  // o roteiro é montado no servidor, na mesma viagem, a partir do perfil, do esqueleto e da conversa guardados
  const buildTrip = () => router.push(`/trip/new?trip=${tripId}`);
  const canBuild = ready.ready && frame?.status === "approved";
  const readyText = !ready.ready || !frame ? ready.text : canBuild ? tx.frameApproved : tx.frameDraft;
  // "Montar roteiro" ou "Aprovar" na tela: a ação principal é essa, e "Enviar" cede a vez
  const decisionPending = canBuild || (!!activeCard && frame?.status === "draft");
  const framing = isFraming(messages);
  const waitingFirst = !!initialQuery && messages.length === 0 && !error;

  return (
    <div className="flex h-dvh flex-col">
      <div className="pointer-events-auto">
        <SiteHeader compact>
          {messages.length > 0 && !busy && (
            <button
              type="button"
              onClick={startNewTrip}
              className={`btn-press min-h-11 rounded-full border px-4 text-sm ${
                confirmReset ? "border-warn text-warn" : "border-line-strong text-ink-2 hover:border-ink hover:text-ink"
              }`}
            >
              {confirmReset ? tx.confirmReset : tx.startNewTrip}
            </button>
          )}
        </SiteHeader>
      </div>

      {/* no celular o mapa abre sob demanda para preservar espaço para a conversa e o teclado */}
      {mobileMapOpen && (
        <div className="relative h-[24vh] min-h-[160px] flex-none border-b border-line lg:hidden">
          <div id="chat-map-mobile" aria-hidden="true" className="absolute inset-0" />
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <section id="main-content" className="pointer-events-auto flex min-h-0 w-full min-w-0 flex-col bg-bg lg:w-[600px] lg:flex-none lg:border-r lg:border-line">
          <div className="px-4 pb-3 pt-5 sm:px-8 sm:pb-4 sm:pt-7">
            <h1 className="font-serif text-[32px] leading-[0.95] tracking-tight sm:text-[44px]">
              {profile.destination ? profile.destination.name : profile.destinationIdea ? tx.findingPlace : tx.newTrip}
            </h1>
            {profile.destination && placeParts(profile.destination).length > 1 && (
              <p className="mt-1.5 text-sm text-muted">{placeParts(profile.destination).slice(1).join(", ")}</p>
            )}
            {/* no celular o caderno e o mapa ficam sob demanda, em vez de disputar espaço na tela */}
            <div className="mt-3 flex flex-wrap items-start justify-between gap-2 lg:hidden">
              <details className="min-w-0 flex-1">
                <summary className="min-h-11 cursor-pointer py-2 text-sm text-ink-2">{tx.showNotebook}</summary>
                <div className="mt-2">
                  <ProfileCard profile={profile} frame={frame} />
                </div>
              </details>
              <button
                type="button"
                onClick={() => setMobileMapOpen((v) => !v)}
                className="btn-press mt-1 min-h-10 shrink-0 rounded-full border border-line-strong px-3.5 text-xs font-medium text-ink hover:bg-soft"
              >
                {mobileMapOpen ? tx.hideMap : tx.showMap}
              </button>
            </div>
          </div>

          <div ref={scrollRef} onScroll={onChatScroll} className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-3 sm:gap-6 sm:px-8 sm:py-4">
            {messages.length === 0 && !busy && !initialQuery && (
              <p className="font-serif text-[18px] leading-[1.45] text-ink-2 sm:text-[21px]">
                {tx.empty}
              </p>
            )}

            <ChatMessages
              messages={messages}
              busy={busy}
              onSend={send}
              renderPart={(p, i) => {
                if ((p.type === "tool-proposeFrame" || p.type === "tool-adjustFrame") && p.state === "output-available" && p.output.ok) {
                  const active = p.toolCallId === activeCard;
                  return (
                    <div key={i} className="msg-in">
                      <FrameCard frame={active && frame ? frame : p.output.frame} profile={profile} active={active} onSend={send} onPeek={active ? onPeek : noPeek} />
                    </div>
                  );
                }
                return undefined;
              }}
            />

            {/* com esqueleto o mapa mostra as bases, não estes lugares */}
            {places.length > 0 && !busy && !frame && (
              <ol className="flex flex-col gap-0.5 border-l border-line pl-4 text-sm" aria-label={tx.mapPlaces}>
                {places.map((p, i) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveId(p.id);
                        if (window.innerWidth < 1024) setMobileMapOpen(true);
                      }}
                      onMouseEnter={() => setActiveId(p.id)}
                      onMouseLeave={() => setActiveId(undefined)}
                      onFocus={() => setActiveId(p.id)}
                      onBlur={() => setActiveId(undefined)}
                      className="flex min-h-10 items-baseline gap-2.5 text-left text-ink-2 hover:text-ink"
                    >
                      <span className="w-4 text-right text-xs text-muted">{i + 1}</span>
                      <span>{p.name}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}

            {framing && busy ? <RouteDots label={tx.framing} /> : (status === "submitted" || waitingFirst) && <RouteDots label={tx.thinking} />}
            {error && (
              <div role="alert" className="rounded-2xl border border-line-strong bg-surface p-4 text-sm">
                <p>{friendlyError(error.message, tx.replyFailed)}</p>
                <button type="button" onClick={() => regenerate()} className="mt-2 font-semibold underline underline-offset-4">
                  {tx.retry}
                </button>
              </div>
            )}
          </div>

          <div className="flex-none px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-8 sm:pb-6">
            <div className={`mb-3 rounded-2xl px-4 py-2.5 text-sm transition-colors duration-300 ${canBuild ? "ready-in bg-soft" : ""}`}>
              <div className="flex min-h-9 items-center justify-between gap-4">
                <p className={ready.ready ? "text-ink" : "text-muted"} aria-live="polite">
                  {readyText}
                </p>
                {canBuild ? (
                  <Button variant="primary" onClick={buildTrip} className="flex-none">
                    {tx.build}
                  </Button>
                ) : (
                  <span className="flex-none text-xs tabular-nums text-muted" aria-label={tx.requiredCount(doneReq, totalReq)}>
                    {doneReq}/{totalReq}
                  </span>
                )}
              </div>
              {!ready.ready && (
                <div className="mt-2 h-[2px] w-full overflow-hidden rounded-full bg-line" aria-hidden="true">
                  <div
                    className="h-full w-full origin-left bg-accent transition-transform duration-300"
                    style={{ transform: `scaleX(${doneReq / totalReq})` }}
                  />
                </div>
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
              className="flex items-center gap-2 rounded-full border border-line-strong bg-surface p-1.5 pl-4 focus-within:border-ink focus-within:ring-2 focus-within:ring-accent/30 sm:pl-5"
            >
              <label htmlFor="msg" className="sr-only">
                {tx.yourAnswer}
              </label>
              <input
                id="msg"
                name="message"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={2000}
                autoComplete="off"
                placeholder={tx.placeholder}
                className="min-w-0 flex-1 bg-transparent py-2.5 text-base text-ink outline-none placeholder:text-muted"
              />
              {busy ? (
                <Button variant="secondary" onClick={() => stop()}>
                  {tx.stop}
                </Button>
              ) : (
                <Button variant={decisionPending ? "secondary" : "primary"} type="submit">
                  {tx.send}
                </Button>
              )}
            </form>
            <UsageFooter status={status} />
          </div>
        </section>

        {/* o mapa (MapStage) fica por trás desta área; só o caderno recebe cliques */}
        <aside className="pointer-events-none relative hidden min-w-0 flex-1 lg:block">
          <div id="chat-map" aria-hidden="true" className="absolute inset-0" />
          <div className="notebook-in pointer-events-auto absolute right-6 top-6 max-h-[calc(100%-3rem)] w-[330px] overflow-y-auto rounded-2xl">
            <ProfileCard profile={profile} frame={frame} />
          </div>
        </aside>
      </div>
    </div>
  );
}
