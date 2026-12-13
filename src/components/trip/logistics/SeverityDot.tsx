const COLOR = { high: "bg-warn", medium: "bg-ink-2", low: "bg-line-strong" };

/** Ponto discreto da severidade: só a alta usa a cor de aviso. Quem usa põe o texto para leitor de tela ao lado. */
export function SeverityDot({ severity }: { severity: keyof typeof COLOR }) {
  return <span aria-hidden="true" className={`h-1.5 w-1.5 flex-none translate-y-[-2px] rounded-full ${COLOR[severity]}`} />;
}
