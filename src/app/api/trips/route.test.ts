import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Trip } from "@/lib/trip/schema";
import { defaultTripStore } from "@/lib/trip/store";
import * as route from "./route";

const trip: Trip = {
  id: "AbCdEf1234",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: { destination: { name: "Lisboa", latitude: 38.72, longitude: -9.14, kind: "city" }, inferred: [] },
  climate: null,
  places: [],
  days: [{ n: 1, type: "travel", title: "Chegada", summary: "", items: [] }],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "trips-route-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

describe("/api/trips", () => {
  it("GET lista as viagens guardadas", async () => {
    await defaultTripStore().save(trip);
    const res = await route.GET();
    expect(res.status).toBe(200);
    const listed = (await res.json()) as { trips: Array<{ id: string; destination: string }> };
    expect(listed.trips).toHaveLength(1);
    expect(listed.trips[0].destination).toBe("Lisboa");
  });

  it("a rota antiga de montar viagem (POST) saiu: só GET existe", () => {
    expect(Object.keys(route).filter((k) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(k))).toEqual(["GET"]);
  });
});
