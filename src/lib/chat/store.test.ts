import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UIMessage } from "ai";
import { createTripStore } from "../trip/store";
import { createChatStore, MAX_CHAT_MESSAGES } from "./store";

const ID = "AbCdEf1234";
const msg = (n: number, role: "user" | "assistant" = "user"): UIMessage => ({ id: `m${n}`, role, parts: [{ type: "text", text: `t${n}` }] });

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "chat-store-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("chat store", () => {
  it("vazio se não existe; guarda e lê na ordem", async () => {
    const store = createChatStore(join(dir, "chats"));
    expect(await store.get(ID)).toEqual([]);
    await store.append(ID, [msg(1)]);
    await store.append(ID, [msg(2, "assistant"), msg(3)]);
    expect((await store.get(ID)).map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
  });

  it("guarda só as 200 mais recentes", async () => {
    const store = createChatStore(join(dir, "chats"));
    await store.append(ID, Array.from({ length: MAX_CHAT_MESSAGES + 5 }, (_, i) => msg(i)));
    const got = await store.get(ID);
    expect(got).toHaveLength(MAX_CHAT_MESSAGES);
    expect(got[0].id).toBe("m5");
    expect(got.at(-1)?.id).toBe(`m${MAX_CHAT_MESSAGES + 4}`);
  });

  it("arquivo corrompido vale como conversa vazia e o próximo append recomeça", async () => {
    const chats = join(dir, "chats");
    await mkdir(chats, { recursive: true });
    await writeFile(join(chats, `${ID}.json`), "{não é json", "utf8");
    const store = createChatStore(chats);
    expect(await store.get(ID)).toEqual([]);
    await store.append(ID, [msg(1)]);
    expect((await store.get(ID)).map((m) => m.id)).toEqual(["m1"]);
  });

  it("ignora mensagens inválidas e ids inválidos", async () => {
    const chats = join(dir, "chats");
    await mkdir(chats, { recursive: true });
    await writeFile(join(chats, `${ID}.json`), JSON.stringify([msg(1), { id: "", role: "user", parts: [] }, { role: "system" }]), "utf8");
    const store = createChatStore(chats);
    expect((await store.get(ID)).map((m) => m.id)).toEqual(["m1"]);
    expect(await store.get("../x")).toEqual([]);
    await expect(store.append("../x", [msg(1)])).rejects.toThrow();
  });

  it("appends concorrentes não perdem mensagens", async () => {
    const store = createChatStore(join(dir, "chats"));
    await Promise.all([1, 2, 3, 4, 5].map((n) => store.append(ID, [msg(n)])));
    expect(await store.get(ID)).toHaveLength(5);
  });

  it("remove apaga a conversa", async () => {
    const store = createChatStore(join(dir, "chats"));
    await store.append(ID, [msg(1)]);
    await store.remove(ID);
    expect(await store.get(ID)).toEqual([]);
  });

  it("remover a viagem apaga a conversa junto", async () => {
    const trips = createTripStore(dir);
    const chats = createChatStore(join(dir, "chats"));
    await chats.append(ID, [msg(1)]);
    await trips.remove(ID);
    expect(await chats.get(ID)).toEqual([]);
    await expect(readFile(join(dir, "chats", `${ID}.json`))).rejects.toThrow();
  });
});
