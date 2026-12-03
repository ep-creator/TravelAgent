import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentUIMessage } from "@/lib/frame/client";
import { CHAT_SESSION_KEY, clearChatSession, loadChatSession, MAX_STORED_MESSAGES, saveChatSession } from "./session";

const msg = (id: string, role: "user" | "assistant", text: string): AgentUIMessage => ({
  id,
  role,
  parts: [{ type: "text", text }],
});

beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
});

describe("chat session", () => {
  it("salva e recupera mensagens válidas (round-trip)", () => {
    const list = [msg("1", "user", "Oi"), msg("2", "assistant", "Para onde quer ir?")];
    saveChatSession(list);
    expect(loadChatSession()).toEqual(list);
  });

  it("limita o total salvo às mensagens mais recentes", () => {
    const list = Array.from({ length: MAX_STORED_MESSAGES + 10 }, (_, i) => msg(`m-${i}`, "user", `msg ${i}`));
    saveChatSession(list);
    const loaded = loadChatSession();
    expect(loaded).toHaveLength(MAX_STORED_MESSAGES);
    expect(loaded[0].id).toBe("m-10");
    expect(loaded.at(-1)?.id).toBe(`m-${MAX_STORED_MESSAGES + 9}`);
  });

  it("ignora versão antiga ou diferente e devolve []", () => {
    sessionStorage.setItem(CHAT_SESSION_KEY, JSON.stringify({ v: 2, messages: [msg("1", "user", "Oi")] }));
    expect(loadChatSession()).toEqual([]);
  });

  it("recupera-se de JSON corrompido devolvendo []", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    sessionStorage.setItem(CHAT_SESSION_KEY, "{lixo");
    expect(loadChatSession()).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("filtra entradas inválidas dentro do array salvo", () => {
    sessionStorage.setItem(
      CHAT_SESSION_KEY,
      JSON.stringify({ v: 1, messages: [msg("1", "user", "Oi"), { bad: true }, { id: "x", role: "system", parts: [] }] }),
    );
    expect(loadChatSession()).toEqual([msg("1", "user", "Oi")]);
  });

  it("limpa a sessão salva", () => {
    saveChatSession([msg("1", "user", "Oi")]);
    clearChatSession();
    expect(loadChatSession()).toEqual([]);
  });
});
