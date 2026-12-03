import { describe, expect, it } from "vitest";
import { clientKey, createRateLimiter } from "./ratelimit";

describe("createRateLimiter", () => {
  it("deixa passar até o limite na janela e depois bloqueia com tempo de espera", () => {
    let t = 0;
    const rl = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => t });
    expect(rl.check("a").ok).toBe(true);
    expect(rl.check("a").ok).toBe(true);
    const blocked = rl.check("a");
    expect(blocked).toEqual({ ok: false, retryAfterS: 60 });
    t = 30_000;
    expect(rl.check("a")).toEqual({ ok: false, retryAfterS: 30 });
  });

  it("libera quando a janela passa", () => {
    let t = 0;
    const rl = createRateLimiter({ limit: 1, windowMs: 1000, now: () => t });
    rl.check("a");
    t = 1001;
    expect(rl.check("a").ok).toBe(true);
  });

  it("conta cada chave separadamente", () => {
    const rl = createRateLimiter({ limit: 1, windowMs: 1000, now: () => 0 });
    expect(rl.check("a").ok).toBe(true);
    expect(rl.check("b").ok).toBe(true);
    expect(rl.check("a").ok).toBe(false);
  });
});

describe("clientKey", () => {
  it("usa o primeiro IP do x-forwarded-for ou 'local'", () => {
    expect(clientKey(new Request("http://x", { headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" } }))).toBe("1.2.3.4");
    expect(clientKey(new Request("http://x"))).toBe("local");
  });
});
