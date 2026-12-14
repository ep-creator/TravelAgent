import { SectionTitle } from "../../ui/SectionTitle";

/** Link de um bloco da Logística para um site de fora (voo, hotel, busca); não sai na impressão. */
export const linkCls = "underline underline-offset-4 hover:text-ink print:hidden";

/** Um bloco da Logística: o título pequeno em cima e o conteúdo embaixo. */
export function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line">
      <SectionTitle as="h3">{title}</SectionTitle>
      {children}
    </section>
  );
}
