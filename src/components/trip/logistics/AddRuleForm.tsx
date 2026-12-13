import { useId, useState } from "react";
import { useT } from "@/lib/i18n/client";
import type { RunOp } from "./LodgingControls";

/** O campo de regra nova. O texto só sai do campo quando a regra foi salva. */
export function AddRuleForm({ locked, run }: { locked: boolean; run: RunOp }) {
  const tr = useT().rules;
  const inputId = useId();
  const [draft, setDraft] = useState("");
  const addRule = async () => {
    const text = draft.trim();
    if (!text) return;
    if (await run({ kind: "addRule", rule: { kind: "free", text } }, tr.added)) setDraft("");
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void addRule();
      }}
      className="mt-3 flex flex-wrap items-center gap-2 print:hidden"
    >
      <label htmlFor={inputId} className="sr-only">
        {tr.label}
      </label>
      <input
        id={inputId}
        aria-describedby={`${inputId}-hint`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={200}
        placeholder={tr.placeholder}
        className="min-h-10 min-w-0 flex-1 rounded-full border border-line-strong bg-surface px-4 text-sm text-ink placeholder:text-muted focus:border-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
      />
      <button
        type="submit"
        disabled={locked || !draft.trim()}
        className="btn-press min-h-10 flex-none rounded-full bg-ink px-4 text-sm font-semibold text-bg disabled:opacity-50"
      >
        {tr.add}
      </button>
      <p id={`${inputId}-hint`} className="basis-full px-1 text-xs text-muted">
        {tr.hint}
      </p>
    </form>
  );
}
