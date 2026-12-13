import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lodgingTrip, luganodante, routedFetch } from "@/lib/trip/engine/__fixtures__/trip";
import { runOps } from "@/lib/trip/engine/service";
import { cleanupTripCtxs, storedTrip } from "./__fixtures__/trip";
import { buildTools } from "./tools";

const ctx = { toolCallId: "t", messages: [] } as never;

afterAll(cleanupTripCtxs);

describe("o estado do turno é um só para os grupos de ferramentas", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "turn-"));
    vi.stubEnv("SERP_API_API_KEY", "chave-de-teste");
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it("a busca vê a mudança gravada no mesmo turno: searchHotels procura no bairro novo", async () => {
    const t = lodgingTrip();
    const lisboa = t.frame!.bases[0];
    lisboa.areas.push({ ...lisboa.areas[0], name: "Alfama" });
    const { trip, tripStore } = await storedTrip(t);
    const fetchImpl = routedFetch({ google: luganodante });
    const tools = buildTools({ trip, tripStore }, fetchImpl as unknown as typeof fetch, undefined, { cacheDir: join(dir, "cache"), usageFile: join(dir, "usage.json") });
    /** O texto da última busca feita no Google Hotels. */
    const lastQuery = () => {
      const urls = fetchImpl.mock.calls.map(([u]) => new URL(String(u))).filter((u) => u.searchParams.get("engine") === "google_hotels");
      return urls.at(-1)?.searchParams.get("q");
    };

    expect(await tools.searchHotels.execute!({ base: "lisboa" }, ctx)).toMatchObject({ ok: true });
    expect(lastQuery()).toContain("Baixa");
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "setHotel", base: "lisboa", area: 1, stay: 0 }] }, ctx)).toMatchObject({ ok: true });
    expect(await tools.searchHotels.execute!({ base: "lisboa" }, ctx)).toMatchObject({ ok: true });
    expect(lastQuery()).toContain("Alfama");
  });

  it("o conflito visto pelo perfil vale na hora para a viagem: nada é cobrado nem lido do store", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const limitLong = vi.fn(() => ({ ok: true as const }));
    const limitStructural = vi.fn(() => ({ ok: true as const }));
    const tools = buildTools({ trip, tripStore }, routedFetch({}) as unknown as typeof fetch, undefined, { limitLong, limitStructural });
    // outra aba muda a viagem depois que o turno a leu, e o grupo do perfil é o primeiro a notar
    await runOps({ store: tripStore, tripId: trip.id, baseVersion: 0, ops: [{ kind: "renameTrip", title: "Outra aba" }], source: "ui", ctx: {} });
    const conflict = { ok: false, conflict: true };
    expect(await tools.updateTravelerProfile.execute!({ interests: ["mar"] }, ctx)).toMatchObject(conflict);

    const read = vi.spyOn(tripStore, "get");
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "setNights", base: "lisboa", nights: 2 }] }, ctx)).toMatchObject(conflict);
    expect(await tools.undoLastChange.execute!({}, ctx)).toMatchObject(conflict);
    expect(limitLong).not.toHaveBeenCalled();
    expect(limitStructural).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it("a viagem parte da versão que o perfil gravou no mesmo turno, sem conflito falso", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, routedFetch({}) as unknown as typeof fetch);
    expect(await tools.updateTravelerProfile.execute!({ interests: ["mar"] }, ctx)).toMatchObject({ ok: true });
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "renameTrip", title: "Portugal a dois" }] }, ctx)).toMatchObject({ ok: true, version: 2 });
    const saved = await tripStore.get(trip.id);
    expect(saved).toMatchObject({ version: 2, title: "Portugal a dois" });
    expect(saved?.profile.interests).toEqual(["mar"]);
  });
});
