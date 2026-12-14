import { describe, expect, it, vi } from "vitest";
import { FrameChangeError } from "@/lib/frame/adjust/context";
import { opErrorResponse } from "./http";
import { TripOpError } from "./ops";
import { NoHistoryError, TripConflictError } from "./service";

const req = (lang = "pt") => new Request("http://localhost/x", { headers: { cookie: `ta_lang=${lang}` } });

describe("opErrorResponse", () => {
  it("erro genérico: 502 amigável, sem texto interno", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = opErrorResponse(req(), new Error("internal secret"), "t");
    expect(res.status).toBe(502);
    const { error } = (await res.json()) as { error: string };
    expect(error).toBeTruthy();
    expect(error).not.toContain("internal secret");
    vi.restoreAllMocks();
  });

  it("NoHistoryError: 400 no idioma do pedido", async () => {
    const res = opErrorResponse(req("en"), new NoHistoryError("Não há o que desfazer."), "t");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Nothing to undo." });
  });

  it("FrameChangeError e TripOpError: 400 localizados; conflito: 409 com versão", async () => {
    const f = opErrorResponse(req("en"), new FrameChangeError("Aprove o esqueleto primeiro."), "t");
    expect(f.status).toBe(400);
    expect(await f.json()).toEqual({ error: "Approve the trip outline first." });
    const o = opErrorResponse(req("en"), new TripOpError("Operação cancelada."), "t");
    expect(await o.json()).toEqual({ error: "Operation cancelled." });
    const c = opErrorResponse(req(), new TripConflictError(4), "t");
    expect(c.status).toBe(409);
    expect((await c.json()).version).toBe(4);
  });
});
