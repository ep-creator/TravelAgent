import { describe, expect, it, vi } from "vitest";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import type { Day } from "../schema";
import { groundStops } from "./ground-stops";

describe("groundStops e o cancelamento", () => {
  it("cancelar interrompe na hora a busca das paradas", async () => {
    const base = exampleFrame().bases[0];
    const days: Day[] = [
      {
        n: 1,
        type: "normal",
        base: base.id,
        title: "Dia 1",
        summary: "",
        items: [{ slot: "morning", placeId: null, title: "Castelo antigo", note: "", walkMinFromPrev: null, role: "anchor" }],
      },
    ];
    const ac = new AbortController();
    let seen: AbortSignal | null | undefined;
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      seen = init?.signal;
      ac.abort();
      throw ac.signal.reason;
    }) as unknown as typeof fetch;

    const out = groundStops({ days, byId: new Map(), baseById: new Map([[base.id, base]]), fetchImpl, locale: "pt", signal: ac.signal });
    await expect(out).rejects.toBe(ac.signal.reason);
    expect(seen?.aborted).toBe(true);
  });
});
