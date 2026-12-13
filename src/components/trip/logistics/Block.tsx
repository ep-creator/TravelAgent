/** Link de um bloco da Logística para um site de fora (voo, hotel, busca); não sai na impressão. */
export const linkCls = "underline underline-offset-4 hover:text-ink print:hidden";

/** Um bloco da Logística: o título pequeno em cima e o conteúdo embaixo. */
export function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line pt-5">
      <h3 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{title}</h3>
      {children}
    </section>
  );
}
