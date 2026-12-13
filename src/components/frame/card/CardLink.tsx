/** Link do cartão para um site de fora (voo, hotel, busca), em outra aba. */
export function CardLink({ href, children }: { href: string | undefined; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="underline decoration-line-strong underline-offset-4 hover:decoration-ink">
      {children}
    </a>
  );
}
