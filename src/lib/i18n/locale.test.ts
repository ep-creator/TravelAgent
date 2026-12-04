import { describe, expect, it } from "vitest";
import { intlTag, localeOrDefault, pick, pickLocale } from "./locale";
import { localeFromRequest } from "./request";

describe("pickLocale", () => {
  it("a saved cookie wins over the browser", () => {
    expect(pickLocale("en", "pt-BR")).toBe("en");
    expect(pickLocale("pt", "en-US")).toBe("pt");
  });

  it("ignores an unknown or malformed cookie", () => {
    expect(pickLocale("fr", "en-US,en;q=0.9")).toBe("en");
    expect(pickLocale("EN", null)).toBe("pt");
    expect(pickLocale("", "en")).toBe("en");
  });

  it("without a cookie, takes the highest-ranked of pt/en from Accept-Language", () => {
    expect(pickLocale(null, "pt-BR,en;q=0.8")).toBe("pt");
    expect(pickLocale(null, "fr,en;q=0.5")).toBe("en");
    expect(pickLocale(null, "en-GB;q=0.9,pt-PT;q=0.95")).toBe("pt");
    expect(pickLocale(undefined, "en-US,en;q=0.9,pt;q=0.8")).toBe("en");
  });

  it("ignores q=0 entries", () => {
    expect(pickLocale(null, "en;q=0,pt;q=0.1")).toBe("pt");
    expect(pickLocale(null, "pt;q=0,en;q=0.1")).toBe("en");
  });

  it("falls back to Portuguese", () => {
    expect(pickLocale(null, "fr")).toBe("pt");
    expect(pickLocale(null, "*")).toBe("pt");
    expect(pickLocale(null, "")).toBe("pt");
    expect(pickLocale(null, null)).toBe("pt");
  });
});

describe("localeFromRequest", () => {
  it("reads the ta_lang cookie among others", () => {
    const req = new Request("http://x", { headers: { cookie: "a=1; ta_lang=en", "accept-language": "pt-BR" } });
    expect(localeFromRequest(req)).toBe("en");
  });

  it("falls back to Accept-Language", () => {
    expect(localeFromRequest(new Request("http://x", { headers: { "accept-language": "en-US" } }))).toBe("en");
    expect(localeFromRequest(new Request("http://x"))).toBe("pt");
  });
});

describe("helpers", () => {
  it("localeOrDefault treats a missing stored lang as Portuguese", () => {
    expect(localeOrDefault(undefined)).toBe("pt");
    expect(localeOrDefault("en")).toBe("en");
    expect(localeOrDefault("xx")).toBe("pt");
  });

  it("intlTag and pick", () => {
    expect(intlTag("pt")).toBe("pt-BR");
    expect(intlTag("en")).toBe("en-US");
    expect(pick({ pt: "oi", en: "hi" }, "en")).toBe("hi");
  });
});
