"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import { turnEffect, type TurnEffect } from "@/lib/chat/turn";
import type { AgentUIMessage } from "@/lib/frame/client";
import { useT } from "@/lib/i18n/client";
import { cardPlacement, reviewChatMeta } from "@/lib/review/chat";
import type { Trip } from "@/lib/trip/schema";
import { ChatMessages, friendlyError } from "../ChatMessages";
import { RouteDots } from "../RouteDots";
import { FindingCard, findingCardDomId } from "./logistics/FindingCard";
import type { TripReview } from "./logistics/ReviewFindings";
import type { WriteLock } from "./SwapPanel";

/** Quantas vezes a gaveta procura o cartão pedido pelo indicador antes de desistir. */
const MAX_FOCUS_TRIES = 5;

/**
 * A conversa da viagem pronta, numa gaveta da página (à direita no computador, tela cheia no celular).
 * O servidor guarda o histórico: carrega do GET e cada pedido leva só a mensagem nova.
 * Enquanto a agente responde, a conversa segura a trava de escrita da página (os botões de edição ficam
 * desligados); ao fim da resposta, `onTurn` recebe o efeito sobre a viagem (recarregar, conflito, desfazer)
 * e só então a trava é solta. Uma escrita da página em andamento (`pageBusy`) desliga o envio.
 * A mensagem que a revisão deixa vira cartões (os mesmos da Logística), com o estado vivo de `review`; os achados
 * abertos que nenhuma mensagem cita (revisões de antes da conversa) ficam no topo. `focus` rola até um cartão.
 */
export function TripChat({
  tripId,
  trip,
  review,
  onUndo,
  focus,
  open,
  onClose,
  pageBusy,
  writeLock,
  onTurn,
  onWorking,
  prefill,
  historyKey = 0,
}: {
  tripId: string;
  trip: Trip;
  /** A revisão da página (o mesmo hook da Logística): achados abertos, aplicar, ignorar. */
  review: TripReview;
  /** O desfazer do servidor (a linha "corrigi sozinho" da revisão). */
  onUndo: () => void;
  /** Rolar até o cartão deste achado (indicador do dia/base); cada pedido traz um `nonce` diferente. */
  focus?: { id: string; nonce: number };
  open: boolean;
  onClose: () => void;
  pageBusy: boolean;
  writeLock: WriteLock;
  onTurn: (effect: TurnEffect) => Promise<void>;
  /** A agente segura (ou soltou) a trava de escrita da página: a tela avisa no botão "Conversa" com a gaveta fechada. */
  onWorking?: (working: boolean) => void;
  /** Texto para pôr no campo ao abrir (ex.: "Refaça o dia 3: "); cada pedido novo traz um `nonce` diferente. */
  prefill?: { text: string; nonce: number };
  /** Muda a cada escrita da página gravada (que deixa uma linha de registro): a gaveta relê o histórico, já ou ao abrir. */
  historyKey?: number;
}) {
  const tx = useT().tripChat;
  const tc = useT().chat;
  const tr = useT().review;
  const tu = useT().trip;
  const transport = useMemo(
    () =>
      new DefaultChatTransport<AgentUIMessage>({
        api: `/api/trips/${tripId}/chat`,
        prepareSendMessagesRequest: ({ messages }) => ({ body: { message: messages.at(-1) } }),
      }),
    [tripId],
  );

  // a trava é desta conversa entre o envio e o fim do recarregamento da viagem
  const holdingRef = useRef(false);
  const [holding, setHolding] = useState(false);
  const release = () => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    setHolding(false);
    writeLock.end();
  };
  const take = () => {
    if (holdingRef.current || !writeLock.begin()) return false;
    holdingRef.current = true;
    setHolding(true);
    return true;
  };

  const { messages, setMessages, sendMessage, status, error, regenerate, stop } = useChat<AgentUIMessage>({
    id: `trip-${tripId}`,
    transport,
    // chamado ao fim de toda resposta (inteira, cortada pelo Parar ou com erro)
    onFinish: async ({ message, isAbort }) => {
      try {
        // resposta cortada com uma escrita começada e sem resultado: pode ter gravado, então a tela recarrega
        await onTurn(turnEffect(message, { aborted: isAbort }));
      } finally {
        release();
      }
    },
  });
  const busy = status === "submitted" || status === "streaming";

  // o histórico vem do servidor; viagem antiga (sem conversa) devolve lista vazia
  const [load, setLoad] = useState<"loading" | "ready" | "failed">("loading");
  const [loadTry, setLoadTry] = useState(0);
  // a escrita da página que o histórico lido já mostra: uma nova (linha de registro no servidor) relê com a gaveta
  // aberta, ou na próxima vez que ela abrir; nunca no meio de uma resposta (ela substituiria a mensagem em curso)
  const [syncedKey, setSyncedKey] = useState(historyKey);
  if (open && !busy && historyKey !== syncedKey) setSyncedKey(historyKey);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/trips/${tripId}/chat`, { cache: "no-store", signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { messages?: AgentUIMessage[] };
        // uma resposta começou enquanto a releitura corria: ela vale mais que o histórico lido antes dela
        if (holdingRef.current) return;
        setMessages(body.messages ?? []);
        setLoad("ready");
      })
      .catch(() => {
        // a releitura que falha deixa a conversa que já estava na tela
        if (!ctrl.signal.aborted) setLoad((l) => (l === "ready" ? l : "failed"));
      });
    return () => ctrl.abort();
  }, [tripId, setMessages, loadTry, syncedKey]);

  useEffect(() => {
    onWorking?.(holding);
  }, [holding, onWorking]);

  // fechar a página no meio de uma resposta não deixa a trava presa
  useEffect(
    () => () => {
      if (holdingRef.current) writeLock.end();
    },
    [writeLock],
  );

  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  // pedido de texto pronto (botão "ajustar dia"): põe no campo e deixa o cursor no fim. O texto entra durante a
  // renderização (padrão do React para ajustar estado quando uma propriedade muda); o foco, no efeito.
  const prefillNonce = prefill?.nonce;
  const [seenPrefill, setSeenPrefill] = useState(prefillNonce);
  if (prefill && prefill.nonce !== seenPrefill) {
    setSeenPrefill(prefill.nonce);
    setInput(prefill.text);
  }
  useEffect(() => {
    if (prefillNonce === undefined) return;
    const frame = requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [prefillNonce]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const onChatScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (!open || !el || !nearBottomRef.current) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [messages, status, open]);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // cartão pedido pelo indicador do dia/base: rola até ele (com o histórico carregado) e destaca por um instante
  const [handledFocus, setHandledFocus] = useState<number | undefined>();
  const [flashId, setFlashId] = useState<string | null>(null);
  // tentativas do pedido de agora (um cartão que nunca aparece não fica pendurado)
  const focusTries = useRef({ nonce: -1, n: 0 });
  useEffect(() => {
    if (!focus || !open || load !== "ready" || focus.nonce === handledFocus) return;
    // o cartão pode ainda não estar na tela (histórico relido, achados chegando): o efeito tenta de novo quando
    // as mensagens ou os achados mudam, e só dá o pedido por atendido quando acha o cartão. Desiste quando o achado
    // não está aberto nem em mensagem nenhuma (não haverá cartão) ou depois de algumas tentativas.
    if (focusTries.current.nonce !== focus.nonce) focusTries.current = { nonce: focus.nonce, n: 0 };
    const tries = ++focusTries.current.n;
    const frame = requestAnimationFrame(() => {
      const el = document.getElementById(findingCardDomId(focus.id));
      if (!el) {
        const known = (review.findings ?? []).some((f) => f.id === focus.id) || cardPlacement(messages).has(focus.id);
        if (!known || tries >= MAX_FOCUS_TRIES) setHandledFocus(focus.nonce);
        return;
      }
      setHandledFocus(focus.nonce);
      nearBottomRef.current = false;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
      setFlashId(focus.id);
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, open, load, handledFocus, messages, review.findings]);
  useEffect(() => {
    if (!flashId) return;
    const timer = setTimeout(() => setFlashId(null), 1800);
    return () => clearTimeout(timer);
  }, [flashId]);

  // a página está gravando (botão, troca, ajuste): a conversa espera
  const blocked = pageBusy && !holding;
  const canSend = load === "ready" && !busy && !holding && !pageBusy;

  const send = (text: string) => {
    const t = text.trim();
    if (!t || !canSend || !take()) return;
    nearBottomRef.current = true;
    void sendMessage({ text: t });
    setInput("");
  };
  // os cartões da revisão: cada achado na última mensagem que o cita; os abertos sem mensagem, no topo
  const placement = useMemo(() => cardPlacement(messages), [messages]);
  const reviewLocked = pageBusy || busy || holding || review.running || review.pending !== null;
  const orphans = (review.findings ?? []).filter((f) => !placement.has(f.id));
  const card = (id: string, text?: string) => (
    <FindingCard
      key={id}
      trip={trip}
      review={review}
      locked={reviewLocked}
      finding={review.findings?.find((f) => f.id === id) ?? review.closed.find((f) => f.id === id)}
      idOf={id}
      text={text}
      status={review.statusOf(id)}
      domId={findingCardDomId(id)}
      highlight={flashId === id}
    />
  );
  const renderMessage = (m: AgentUIMessage) => {
    const meta = m.role === "assistant" ? reviewChatMeta(m) : null;
    if (!meta) return undefined;
    const text = m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
    return (
      <div key={m.id} className="msg-in flex max-w-[96%] flex-col gap-1">
        <p className="font-serif text-[17px] leading-[1.45] text-ink">
          {text}
          {/* o desfazer só vale enquanto a correção sozinha for a última mudança da viagem */}
          {meta.applied && meta.version === review.liveAppliedVersion && (
            <>
              {" "}
              <button type="button" disabled={reviewLocked} onClick={onUndo} className="font-sans text-sm font-semibold text-ink underline underline-offset-4 disabled:opacity-50">
                {tu.undo}
              </button>
            </>
          )}
        </p>
        {meta.ids.map((id, i) => (placement.get(id) === m.id ? card(id, meta.texts[i]) : null))}
      </div>
    );
  };

  const retry = () => {
    if (!canSend || !take()) return;
    void regenerate();
  };

  return (
    <aside
      aria-labelledby="trip-chat-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      className={`drawer pointer-events-auto fixed inset-0 z-40 flex-col bg-surface md:left-auto md:w-[440px] md:border-l md:border-line md:shadow-2xl print:hidden ${open ? "flex" : "hidden"}`}
    >
      <div className="flex flex-none items-center justify-between gap-4 border-b border-line px-4 py-3 sm:px-6">
        <h2 id="trip-chat-title" className="font-serif text-[24px] leading-tight">
          {tx.title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={tx.close}
          className="btn-press grid h-11 w-11 flex-none place-items-center rounded-full border border-line-strong hover:bg-soft"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div ref={scrollRef} onScroll={onChatScroll} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
        {load === "loading" && <RouteDots label={tx.loading} />}
        {load === "failed" && (
          <div role="alert" className="rounded-2xl border border-line-strong bg-bg p-4 text-sm">
            <p>{tx.loadFailed}</p>
            <button
              type="button"
              onClick={() => {
                setLoad("loading");
                setLoadTry((n) => n + 1);
              }}
              className="mt-2 font-semibold underline underline-offset-4"
            >
              {tc.retry}
            </button>
          </div>
        )}
        {load === "ready" && messages.length === 0 && !busy && <p className="font-serif text-[17px] leading-[1.45] text-ink-2">{tx.welcome}</p>}

        {load === "ready" && orphans.length > 0 && (
          <section aria-label={tr.earlier} className="flex flex-col gap-1">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{tr.earlier}</h3>
            {orphans.map((f) => card(f.id))}
          </section>
        )}

        <ChatMessages messages={messages} busy={busy || blocked} onSend={send} compact renderMessage={renderMessage} />

        {status === "submitted" && <RouteDots label={tc.thinking} />}
        {error && !busy && (
          <div role="alert" className="rounded-2xl border border-line-strong bg-bg p-4 text-sm">
            <p>{friendlyError(error.message, tc.replyFailed)}</p>
            <button type="button" disabled={!canSend} onClick={retry} className="mt-2 font-semibold underline underline-offset-4 disabled:opacity-50">
              {tc.retry}
            </button>
          </div>
        )}
      </div>

      <div className="flex-none border-t border-line px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
        {blocked && (
          <p className="mb-2 text-xs text-muted" aria-live="polite">
            {tx.pageBusy}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
          className="flex items-center gap-2 rounded-full border border-line-strong bg-bg p-1.5 pl-4 focus-within:border-ink focus-within:ring-2 focus-within:ring-accent/30"
        >
          <label htmlFor="trip-chat-msg" className="sr-only">
            {tc.yourAnswer}
          </label>
          <input
            id="trip-chat-msg"
            ref={inputRef}
            name="message"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={blocked || load !== "ready"}
            maxLength={2000}
            autoComplete="off"
            placeholder={tx.placeholder}
            className="min-w-0 flex-1 bg-transparent py-2.5 text-base text-ink outline-none placeholder:text-muted disabled:opacity-50"
          />
          {busy ? (
            <button type="button" onClick={() => stop()} className="btn-press min-h-11 rounded-full border border-line-strong px-5 font-semibold hover:bg-soft">
              {tc.stop}
            </button>
          ) : (
            <button type="submit" disabled={!canSend || !input.trim()} className="btn-press btn-lift min-h-11 rounded-full bg-ink px-5 font-semibold text-bg disabled:opacity-50">
              {tc.send}
            </button>
          )}
        </form>
      </div>
    </aside>
  );
}
