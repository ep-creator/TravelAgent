/** O título de uma seção dentro da página, com mais espaço acima do que abaixo. `as`: o nível dele entre os títulos da tela. */
export function SectionTitle({ as: Tag, children }: { as: "h2" | "h3" | "h4"; children: React.ReactNode }) {
  return <Tag className="mb-2 mt-4 text-label text-ink">{children}</Tag>;
}
