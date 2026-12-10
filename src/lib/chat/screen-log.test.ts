import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultChatStore } from "./store";
import { logScreenChange } from "./screen-log";

const ID = "LogTrip001";
let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "screen-log-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

describe("logScreenChange", () => {
  it("grava uma linha de registro com os rótulos", async () => {
    await logScreenChange(ID, "pt", { labels: ["Hotel trocado."] });
    const chat = await defaultChatStore().get(ID);
    expect(chat).toHaveLength(1);
    expect(chat[0].parts).toEqual([{ type: "text", text: "(Mudança feita na tela) Hotel trocado." }]);
  });

  it("sem rótulos (ou só vazios): não grava linha nenhuma (M7.1)", async () => {
    await logScreenChange(ID, "pt", { labels: [] });
    await logScreenChange(ID, "en", { labels: ["", "  "] });
    expect(await defaultChatStore().get(ID)).toEqual([]);
  });

  it("desfazer sem rótulo ainda é registrado", async () => {
    await logScreenChange(ID, "pt", { undone: "" });
    expect(await defaultChatStore().get(ID)).toHaveLength(1);
  });
});
