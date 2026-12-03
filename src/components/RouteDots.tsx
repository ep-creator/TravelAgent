/** Indicador de espera: uma rota tracejada sendo traçada entre dois pontos. */
export function RouteDots({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center gap-3 text-sm text-muted">
      <svg width="64" height="18" viewBox="0 0 64 18" fill="none" aria-hidden="true" className="route-dots">
        <circle cx="5" cy="13" r="3" fill="currentColor" />
        <path d="M8 13 C 22 2, 40 2, 56 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeDasharray="3 4" />
        <circle cx="59" cy="10" r="3" className="route-dots-end" fill="var(--accent)" />
      </svg>
      <span>{label}…</span>
    </div>
  );
}
