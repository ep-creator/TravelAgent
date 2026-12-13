import { useT } from "@/lib/i18n/client";
import type { TravelerProfile } from "@/lib/profile";
import type { RunOp } from "./LodgingControls";

/** O que o app guardou da pessoa nesta viagem (passaporte, saúde…), para ela conferir e remover. Dado pessoal: só para quem edita. */
export function FactsList({ facts, locked, run }: { facts: NonNullable<TravelerProfile["facts"]>; locked: boolean; run: RunOp }) {
  const tfa = useT().facts;
  if (facts.length === 0) return null;
  return (
    <div className="mt-5 print:hidden">
      <h4 className="mb-1 text-sm font-medium text-ink-2">{tfa.title}</h4>
      <ul className="flex flex-col text-[15px]">
        {facts.map((f) => (
          <li key={f.id} className="flex min-h-10 items-center justify-between gap-3 border-b border-line py-1.5 last:border-b-0">
            <span className="min-w-0 leading-snug text-ink">{f.text}</span>
            <button
              type="button"
              disabled={locked}
              onClick={() => void run({ kind: "removeFact", id: f.id }, tfa.removed, { key: `fact-${f.id}` })}
              aria-label={`${tfa.remove}: ${f.text}`}
              className="btn-press min-h-9 flex-none rounded-full px-3 text-xs text-muted hover:bg-soft hover:text-ink disabled:opacity-50"
            >
              {tfa.remove}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
