import { frameMessagesFor } from "@/lib/frame/client";
import type { TripFrame } from "@/lib/frame/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import { Button } from "../../ui/Button";

/** Os botões do fim do cartão: aprovar (no rascunho), gastar menos e menos trocas de hotel. */
export function CardActions({ frame, onSend }: { frame: TripFrame; onSend: (text: string) => void }) {
  const messages = frameMessagesFor(useLocale());
  const tx = useT().frame;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
      {frame.status === "draft" ? (
        <Button variant="primary" onClick={() => onSend(messages.approve)}>
          {tx.approve}
        </Button>
      ) : (
        <p className="mr-2 text-sm text-ink-2">{tx.approvedNote}</p>
      )}
      <Button variant="secondary" onClick={() => onSend(messages.cheaper)}>
        {messages.cheaper}
      </Button>
      {frame.bases.length > 1 && (
        <Button variant="secondary" onClick={() => onSend(messages.fewerMoves)}>
          {messages.fewerMoves}
        </Button>
      )}
    </div>
  );
}
