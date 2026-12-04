import { describe, expect, it } from "vitest";
import { apiText, localizeError } from "./api";
import { tooManyRequests } from "@/lib/ratelimit";
import { friendlyModelError } from "@/lib/agent/fallback";
import { requireApiUser } from "@/lib/auth/session";

const PT_CHARS = /[ãõçáéíóúâêôà]/i;

describe("apiText", () => {
  it("as duas línguas têm as mesmas chaves e o inglês não tem acento", () => {
    expect(Object.keys(apiText("en")).sort()).toEqual(Object.keys(apiText("pt")).sort());
    for (const [k, v] of Object.entries(apiText("en"))) {
      const text = typeof v === "function" ? (v as (...a: unknown[]) => string)(3, "x") : v;
      expect(PT_CHARS.test(text), k).toBe(false);
    }
  });
});

describe("localizeError", () => {
  it("traduz mensagens conhecidas das camadas de baixo", () => {
    expect(localizeError("Viagem não encontrada.", "en")).toBe("Trip not found.");
    expect(localizeError("Dia 4 não existe no roteiro.", "en")).toBe("Day 4 isn't in the itinerary.");
    expect(localizeError("Este convite foi emitido para a@b.com.", "en")).toBe("This invite was issued for a@b.com.");
    expect(localizeError("E-mail ou senha incorretos.", "en")).toBe("Wrong email or password.");
    expect(localizeError("OpenStreetMap indisponível (tempo esgotado).", "en")).toBe("OpenStreetMap unavailable (timed out).");
    expect(localizeError("OpenStreetMap indisponível (falha de rede; resposta inválida).", "en")).toBe(
      "OpenStreetMap unavailable (network error; invalid response).",
    );
  });
  it("português e desconhecidas passam como estão", () => {
    expect(localizeError("Viagem não encontrada.", "pt")).toBe("Viagem não encontrada.");
    expect(localizeError("algo novo", "en")).toBe("algo novo");
  });
});

describe("helpers compartilhados", () => {
  it("tooManyRequests em inglês", async () => {
    expect(((await tooManyRequests(5, "en").json()) as { error: string }).error).toBe("Too many requests in a row. Try again in 5 s.");
    expect(((await tooManyRequests(5).json()) as { error: string }).error).toBe("Muitas solicitações seguidas. Tente de novo em 5 s.");
  });
  it("friendlyModelError em inglês", () => {
    const pt = friendlyModelError(new Error("x"));
    const en = friendlyModelError(new Error("x"), "en");
    expect(en).not.toBe(pt);
    expect(PT_CHARS.test(en)).toBe(false);
  });
  it("requireApiUser fala o idioma do pedido", async () => {
    const prev = process.env.AUTH_ENABLED;
    process.env.AUTH_ENABLED = "true";
    try {
      const r = await requireApiUser(new Request("http://x", { headers: { cookie: "ta_lang=en" } }));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(((await r.response.json()) as { error: string }).error).toBe("Sign in to continue.");
    } finally {
      process.env.AUTH_ENABLED = prev;
    }
  });
});
