/**
 * A escolha de um voo, bairro ou hotel: o selo no que já está escolhido e o botão nos outros.
 * Em cartão de versão anterior (`active` falso) não há botão.
 */
export function Choice({ chosen, chosenLabel, label, active, onChoose }: { chosen: boolean; chosenLabel: string; label: string; active: boolean; onChoose: () => void }) {
  if (chosen) return <span className="flex-none rounded-full bg-soft px-3 py-1 text-[12px] text-ink-2">{chosenLabel}</span>;
  if (!active) return null;
  return (
    <button type="button" className="btn-press min-h-9 flex-none rounded-full border border-line-strong px-3.5 text-[13px] font-semibold hover:border-ink hover:bg-soft" onClick={onChoose}>
      {label}
    </button>
  );
}
