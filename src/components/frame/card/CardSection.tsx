/** Uma seção do cartão do esqueleto: o título pequeno em cima e o conteúdo embaixo. */
export function CardSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line pt-4">
      <h4 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{title}</h4>
      {children}
    </section>
  );
}
