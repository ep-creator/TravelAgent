import type { AgentUIMessage } from "@/lib/frame/client";

export const CHAT_SESSION_KEY = "ta:chat-session:v1";
export const MAX_STORED_MESSAGES = 40;

type StoredSession = {
  v: 1;
  messages: AgentUIMessage[];
};

function isValidMessage(m: unknown): m is AgentUIMessage {
  if (!m || typeof m !== "object") return false;
  const obj = m as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    obj.id.length > 0 &&
    (obj.role === "user" || obj.role === "assistant") &&
    Array.isArray(obj.parts)
  );
}

/** Lê a conversa salva nesta aba (versão 1); devolve lista vazia se ausente ou corrompida. */
export function loadChatSession(): AgentUIMessage[] {
  if (typeof sessionStorage === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(CHAT_SESSION_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return [];
    const s = parsed as Partial<StoredSession>;
    if (s.v !== 1 || !Array.isArray(s.messages)) return [];
    return s.messages.filter(isValidMessage).slice(-MAX_STORED_MESSAGES);
  } catch (e) {
    console.warn("[chat/session] falha ao ler sessão:", e);
    return [];
  }
}

/** Salva as mensagens mais recentes da conversa nesta aba. */
export function saveChatSession(messages: AgentUIMessage[]): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    const payload: StoredSession = { v: 1, messages: messages.slice(-MAX_STORED_MESSAGES) };
    sessionStorage.setItem(CHAT_SESSION_KEY, JSON.stringify(payload));
  } catch (e) {
    console.warn("[chat/session] falha ao salvar sessão:", e);
  }
}

/** Apaga a conversa salva desta aba. */
export function clearChatSession(): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.removeItem(CHAT_SESSION_KEY);
  } catch (e) {
    console.warn("[chat/session] falha ao limpar sessão:", e);
  }
}
