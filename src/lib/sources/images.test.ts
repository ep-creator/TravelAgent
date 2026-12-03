import { describe, expect, it, vi } from "vitest";
import type { Place } from "../tools/places";
import { enrichTripImages, fetchWikiImage } from "./images";

describe("fetchWikiImage", () => {
  it("busca pt.wikipedia primeiro e cai para en.wikipedia quando não há imagem em pt", async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const u = String(input);
      if (u.includes("pt.wikipedia")) return new Response("", { status: 404 });
      return new Response(JSON.stringify({ thumbnail: { source: "https://upload.wikimedia.org/yosemite.jpg" } }), { status: 200 });
    }) as unknown as typeof fetch;

    const img = await fetchWikiImage("Yosemite National Park", f);
    expect(img).toBe("https://upload.wikimedia.org/yosemite.jpg");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("retorna null silenciosamente quando falha", async () => {
    const f = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await fetchWikiImage("Lisboa", f)).toBeNull();
  });
});

describe("enrichTripImages", () => {
  it("preenche coverImage e fotos apenas de âncoras sem imagem", async () => {
    const places: Place[] = [
      { id: "a1", name: "Golden Gate Bridge", kind: "sight", latitude: 37.8, longitude: -122.4, distanceM: 0 },
      { id: "a2", name: "Alcatraz", kind: "sight", latitude: 37.8, longitude: -122.4, distanceM: 0, image: "https://existing.example/alcatraz.jpg" },
    ];
    const f = vi.fn(async (input: string | URL | Request) => {
      const u = String(input);
      if (u.includes("San_Francisco")) return new Response(JSON.stringify({ originalimage: { source: "https://img.example/sf.jpg" } }));
      if (u.includes("Golden_Gate")) return new Response(JSON.stringify({ thumbnail: { source: "https://img.example/gg.jpg" } }));
      return new Response("", { status: 404 });
    }) as unknown as typeof fetch;

    const res = await enrichTripImages({ destinationName: "San Francisco", places, anchorIds: ["a1", "a2"] }, f);
    expect(res.coverImage).toBe("https://img.example/sf.jpg");
    expect(res.places[0].image).toBe("https://img.example/gg.jpg");
    expect(res.places[1].image).toBe("https://existing.example/alcatraz.jpg");
  });
});
