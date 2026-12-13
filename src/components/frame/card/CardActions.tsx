import { frameMessagesFor } from "@/lib/frame/client";
import type { TripFrame } from "@/lib/frame/schema";
import { useLocale, useT } from "@/lib/i18n/client";

const secondaryCls = "btn-press min-h-11 rounded-full border border-line-strong px-4 hover:border-ink hover:bg-soft";

/** Os botões do fim do cartão: aprovar (no rascunho), gastar menos e menos trocas de hotel. */
export function CardActions({ frame, onSend }: { frame: TripFrame; onSend: (text: string) => void }) {
  const messages = frameMessagesFor(useLocale());
  const tx = useT().frame;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4 text-[15px]">
      {frame.status === "draft" ? (
        <button type="button" onClick={() => onSend(messages.approve)} className="btn-press btn-lift min-h-11 rounded-full bg-accent px-5 font-semibold text-bg">
          {tx.approve}
        </button>
      ) : (
        <p className="mr-2 text-sm text-ink-2">{tx.approvedNote}</p>
      )}
      <button type="button" onClick={() => onSend(messages.cheaper)} className={secondaryCls}>
        {messages.cheaper}
      </button>
      {frame.bases.length > 1 && (
        <button type="button" onClick={() => onSend(messages.fewerMoves)} className={secondaryCls}>
          {messages.fewerMoves}
        </button>
      )}
    </div>
  );
}
