import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { LocaleProvider } from "@/lib/i18n/client";
import type { Locale } from "@/lib/i18n/locale";
import type { TravelerProfile } from "@/lib/profile";
import { ProfileCard } from "./ProfileCard";

/** O caderno com um orçamento de 9000, na tela em `locale` e com o plano na moeda `plan` (sem ela, ainda sem plano). */
const notebook = (locale: Locale, plan?: string, currency?: string) =>
  renderToStaticMarkup(
    <LocaleProvider locale={locale}>
      <ProfileCard
        profile={{ inferred: [], budget: { amount: 9000, currency } } as TravelerProfile}
        frame={plan ? { ...exampleFrame(), currency: plan } : null}
      />
    </LocaleProvider>,
  );

describe("ProfileCard: moeda do orçamento", () => {
  it("segue a do plano, mesmo com a tela em outro idioma", () => {
    expect(notebook("en", "BRL")).toContain(">R$9,000<");
    expect(notebook("pt", "USD")).toContain(">US$ 9.000<");
  });

  it("a moeda que a pessoa disse vence a do plano", () => {
    expect(notebook("pt", "BRL", "EUR")).toContain(">€ 9.000<");
  });

  it("sem plano, a moeda padrão do idioma", () => {
    expect(notebook("en")).toContain(">$9,000<");
    expect(notebook("pt")).toContain(">R$ 9.000<");
  });
});
