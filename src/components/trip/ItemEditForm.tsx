"use client";

import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useT } from "@/lib/i18n/client";
import { SLOTS, type Item, type Slot } from "@/lib/trip/schema";
import { clashes, draftOf, DURATION, invalidFields, patchOf, textChanged, type CheckedField, type ItemDraft, type ItemPatch } from "./item-edit";

/**
 * O formulário de uma atividade do dia. Só fecha quando gravou (ou quando a pessoa cancela): numa falha o texto fica para
 * tentar de novo. Se a atividade mudou por fora enquanto isso, o que a pessoa não tocou segue a versão nova, e o que ela
 * tocou só troca o de lá depois de o formulário mostrar o que há lá. Horário ou duração que não servem não são enviados:
 * o aviso fica junto do campo, que recebe o foco.
 */
export function ItemEditForm({
  dayN,
  before,
  item,
  days,
  busy,
  onSave,
  onMoveDay,
  onClose,
}: {
  dayN: number;
  /** A atividade como estava quando o formulário abriu. */
  before: Item;
  /** A atividade como está agora; sem ela (saiu do dia), não há onde salvar e o texto fica para ser copiado. */
  item?: Item;
  days: { n: number; title: string }[];
  busy: boolean;
  /** Devolvem se gravou. */
  onSave: (patch: ItemPatch) => Promise<boolean>;
  /** `patch`: o texto também mudou e vai na mesma gravação. */
  onMoveDay?: (toDay: number, slot: Slot, patch?: ItemPatch) => Promise<boolean>;
  onClose: () => void;
}) {
  const t = useT();
  const tx = t.item;
  const id = useId();
  // só o que a pessoa mudou; o resto acompanha a atividade
  const [typed, setTyped] = useState<Partial<ItemDraft>>({});
  const [targetDay, setTargetDay] = useState(dayN);
  const [saving, setSaving] = useState(false);
  // a ref barra o segundo clique no mesmo instante, antes de a tela redesenhar
  const savingRef = useRef(false);
  const current = draftOf(item ?? before);
  const draft: ItemDraft = { ...current, ...typed };
  // os campos que seguraram o último envio, até a pessoa mexer neles
  const [invalid, setInvalid] = useState<CheckedField[]>([]);
  const timeRef = useRef<HTMLInputElement>(null);
  const durationRef = useRef<HTMLInputElement>(null);
  const type = (change: Partial<ItemDraft>) => {
    setTyped((d) => ({ ...d, ...change }));
    setInvalid((fs) => fs.filter((f) => !(f in change)));
  };
  const clashing = item ? clashes(typed, before, item) : [];
  const labels: Record<keyof ItemDraft, string> = { title: tx.titleLabel, note: tx.description, tip: tx.tip, slot: tx.slot, time: tx.time, duration: tx.duration };

  const submit = async () => {
    if (!item || !draft.title.trim() || busy || savingRef.current) return;
    // um horário pela metade chega aqui vazio: só o navegador sabe que há algo escrito
    const refused = invalidFields(timeRef.current?.validity.badInput ? { ...typed, time: "--:--" } : typed);
    if (refused.length) {
      // o aviso entra na tela antes do foco, para o leitor de tela ler os dois juntos
      flushSync(() => setInvalid(refused));
      (refused[0] === "time" ? timeRef : durationRef).current?.focus();
      return;
    }
    savingRef.current = true;
    setSaving(true);
    const ok = await (targetDay !== dayN && onMoveDay ? onMoveDay(targetDay, draft.slot, textChanged(draft, item) ? patchOf(draft) : undefined) : onSave(patchOf(draft)));
    savingRef.current = false;
    setSaving(false);
    if (ok) onClose();
  };

  const problemId = (f: CheckedField) => (invalid.includes(f) ? `edit-${f}-problem-${id}` : undefined);
  /** No celular, logo abaixo do campo; nas telas largas, numa linha inteira abaixo dos três campos. */
  const problem = (f: CheckedField) =>
    invalid.includes(f) && (
      <p id={problemId(f)} role="alert" className="text-sm text-warn sm:order-last sm:col-span-full">
        {f === "time" ? tx.timeInvalid : tx.durationInvalid(DURATION.min, DURATION.max)}
      </p>
    );

  return (
    <li className="border-b border-line bg-surface/70 px-4 py-4">
      <form
        // o aviso do navegador sai no idioma dele e some sozinho: quem avisa é o formulário
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !saving) onClose();
        }}
        className="flex flex-col gap-3"
      >
        <div className="grid gap-2.5 sm:grid-cols-[1fr_auto_auto]">
          <div>
            <label htmlFor={`edit-title-${id}`} className="sr-only">
              {tx.titleLabel}
            </label>
            <input
              id={`edit-title-${id}`}
              value={draft.title}
              readOnly={saving}
              onChange={(e) => type({ title: e.target.value })}
              required
              maxLength={120}
              placeholder={tx.titlePlaceholder}
              className="w-full rounded-xl border border-line-strong bg-bg px-3 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-[15px]"
            />
          </div>
          <select
            aria-label={tx.slot}
            value={draft.slot}
            disabled={saving}
            onChange={(e) => type({ slot: e.target.value as Slot })}
            className="min-h-10 rounded-xl border border-line-strong bg-bg px-3 text-base text-ink focus-visible:border-ink focus-visible:ring-2 focus-visible:ring-accent/30 sm:text-sm"
          >
            {SLOTS.map((s) => (
              <option key={s} value={s} className="bg-surface text-ink">
                {t.slots[s]}
              </option>
            ))}
          </select>
          {days.length > 1 && onMoveDay && (
            <select
              aria-label={tx.moveToDay}
              value={targetDay}
              disabled={saving}
              onChange={(e) => setTargetDay(Number(e.target.value))}
              className="min-h-10 rounded-xl border border-line-strong bg-bg px-3 text-base text-ink focus-visible:border-ink focus-visible:ring-2 focus-visible:ring-accent/30 sm:text-sm"
            >
              {days.map((d) => (
                <option key={d.n} value={d.n} className="bg-surface text-ink">
                  {t.trip.dayN(d.n)}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="grid gap-2.5 sm:grid-cols-[1fr_110px_110px]">
          <div>
            <label htmlFor={`edit-note-${id}`} className="sr-only">
              {tx.description}
            </label>
            <textarea
              id={`edit-note-${id}`}
              rows={2}
              maxLength={500}
              value={draft.note}
              readOnly={saving}
              onChange={(e) => type({ note: e.target.value })}
              placeholder={tx.notePlaceholder}
              className="w-full resize-none rounded-xl border border-line-strong bg-bg px-3 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
            />
          </div>
          <div>
            <label htmlFor={`edit-time-${id}`} className="sr-only">
              {tx.time}
            </label>
            <input
              ref={timeRef}
              id={`edit-time-${id}`}
              type="time"
              aria-invalid={invalid.includes("time")}
              aria-describedby={problemId("time")}
              value={draft.time}
              readOnly={saving}
              onChange={(e) => type({ time: e.target.value })}
              className="w-full rounded-xl border border-line-strong bg-bg px-3 py-2 text-base tabular-nums text-ink outline-none aria-invalid:border-warn focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
            />
          </div>
          {problem("time")}
          <div>
            <label htmlFor={`edit-dur-${id}`} className="sr-only">
              {tx.duration}
            </label>
            <input
              ref={durationRef}
              id={`edit-dur-${id}`}
              // o campo de número do navegador descarta letras calado, e o valor sumiria sem aviso
              type="text"
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={invalid.includes("duration")}
              aria-describedby={problemId("duration")}
              value={draft.duration}
              readOnly={saving}
              onChange={(e) => type({ duration: e.target.value })}
              placeholder="Min…"
              className="w-full rounded-xl border border-line-strong bg-bg px-3 py-2 text-base tabular-nums text-ink outline-none aria-invalid:border-warn placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
            />
          </div>
          {problem("duration")}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <input
            aria-label={tx.tip}
            maxLength={300}
            value={draft.tip}
            readOnly={saving}
            onChange={(e) => type({ tip: e.target.value })}
            placeholder={tx.tipPlaceholder}
            className="min-w-0 flex-1 rounded-xl border border-line-strong bg-bg px-3 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
          />
          <div className="flex items-center gap-2">
            <button type="button" disabled={saving} onClick={onClose} className="btn-press min-h-9 rounded-full border border-line-strong px-3.5 text-xs hover:bg-soft disabled:opacity-50">
              {tx.cancel}
            </button>
            <button type="submit" disabled={busy || !item || !draft.title.trim()} className="btn-press min-h-9 rounded-full bg-ink px-4 text-xs font-semibold text-bg disabled:opacity-50">
              {saving ? tx.saving : tx.save}
            </button>
          </div>
        </div>
        {!saving && (!item || clashing.length > 0) && (
          <div role="alert" className="rounded-xl border border-warn/40 bg-bg px-3.5 py-2.5 text-sm text-warn">
            {item ? (
              <>
                <p>{tx.changedMeanwhile}</p>
                <ul className="mt-1 flex flex-col gap-0.5">
                  {clashing.map((c) => (
                    <li key={c}>
                      <span className="font-semibold">{labels[c]}:</span> {c === "slot" ? t.slots[current.slot] : current[c] || tx.empty}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              tx.gone
            )}
          </div>
        )}
      </form>
    </li>
  );
}
