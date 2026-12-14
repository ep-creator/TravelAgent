import { SectionTitle } from "../../ui/SectionTitle";

/** Uma seção do cartão do esqueleto: o título pequeno em cima e o conteúdo embaixo. */
export function CardSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line">
      <SectionTitle as="h4">{title}</SectionTitle>
      {children}
    </section>
  );
}
