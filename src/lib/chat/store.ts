import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { UIMessage } from "ai";
import { dataPath } from "../data-dir";
import { isTripId, withTripLock } from "../trip/store";

/** Quantas mensagens da conversa ficam guardadas por viagem (as mais recentes). */
export const MAX_CHAT_MESSAGES = 200;

function isValidMessage(m: unknown): m is UIMessage {
  if (!m || typeof m !== "object") return false;
  const obj = m as Record<string, unknown>;
  return typeof obj.id === "string" && obj.id.length > 0 && (obj.role === "user" || obj.role === "assistant") && Array.isArray(obj.parts);
}

/** Conversa de cada viagem, no servidor: um JSON por viagem. Trava própria ("chat:<id>"), sem disputar com a da viagem. */
export function createChatStore(dir: string) {
  const fileOf = (id: string) => join(dir, `${id}.json`);
  const read = async (id: string): Promise<UIMessage[]> => {
    try {
      const parsed: unknown = JSON.parse(await readFile(fileOf(id), "utf8"));
      return Array.isArray(parsed) ? parsed.filter(isValidMessage) : [];
    } catch {
      return [];
    }
  };
  return {
    async get(tripId: string): Promise<UIMessage[]> {
      return isTripId(tripId) ? read(tripId) : [];
    },
    async append(tripId: string, messages: UIMessage[]): Promise<void> {
      if (!isTripId(tripId)) throw new Error("id de viagem inválido");
      await withTripLock(`chat:${tripId}`, async () => {
        const next = [...(await read(tripId)), ...messages.filter(isValidMessage)].slice(-MAX_CHAT_MESSAGES);
        await mkdir(dir, { recursive: true });
        const file = fileOf(tripId);
        // grava em arquivo temporário e renomeia: nunca deixa um JSON pela metade
        const tmp = `${file}.${process.pid}.tmp`;
        try {
          await writeFile(tmp, JSON.stringify(next), "utf8");
          await rename(tmp, file);
        } catch (e) {
          await rm(tmp, { force: true }).catch(() => undefined);
          throw e;
        }
      });
    },
    async remove(tripId: string): Promise<void> {
      if (!isTripId(tripId)) return;
      await withTripLock(`chat:${tripId}`, () => rm(fileOf(tripId), { force: true }));
    },
  };
}

export type ChatStore = ReturnType<typeof createChatStore>;

/** Pasta padrão: `DATA_DIR/trips/chats`. */
export const defaultChatStore = () => createChatStore(dataPath("trips", "chats"));
