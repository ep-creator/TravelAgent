import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dataPath } from "../data-dir";
import { TripSchema, tripStage, tripVersion, type Trip, type TripStage } from "./schema";
import { tripSubtitle } from "./display/view";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";

/**
 * Viagens salvas como arquivos JSON (uma por id). Simples e suficiente para rodar localmente;
 * trocar por um banco depois só mexe aqui.
 */

const ID_RE = /^[A-Za-z0-9_-]{10}$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

export const isTripId = (id: string) => ID_RE.test(id);

export function newTripId(): string {
  const bytes = randomBytes(10);
  return Array.from(bytes, (b) => ALPHABET[b & 63]).join("");
}

export type TripSummary = {
  id: string;
  destination: string;
  subtitle: string;
  daysCount: number;
  basesCount: number;
  placedStops: number;
  coverImage?: string;
  createdAt: string;
  /** Versão atual (sem `version` = 0): a tela a manda como `baseVersion` ao renomear. */
  version: number;
  /** Estágio (sem `stage` = ready); rascunhos abrem na conversa. */
  stage: TripStage;
};

/** Quantas versões anteriores ficam guardadas por viagem. */
export const MAX_VERSIONS = 20;

const locks = new Map<string, Promise<unknown>>();

/** Fila em memória por id de viagem (o app roda num processo só): uma falha não trava a fila. */
export function withTripLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => undefined);
  locks.set(id, tail);
  void tail.then(() => {
    if (locks.get(id) === tail) locks.delete(id);
  });
  return run;
}

export type VersionMeta = { source: "ui" | "chat" | "auto"; label: string };

const VERSION_FILE_RE = /^(\d+)\.json$/;

export function createTripStore(dir: string) {
  const versionsDir = (id: string) => join(dir, "versions", id);
  /** Números das versões guardadas, da mais antiga para a mais nova. */
  const versionNumbers = async (id: string): Promise<number[]> => {
    if (!isTripId(id)) return [];
    try {
      const names = await readdir(versionsDir(id));
      return names
        .map((n) => VERSION_FILE_RE.exec(n)?.[1])
        .filter((n): n is string => !!n)
        .map(Number)
        .sort((a, b) => a - b);
    } catch {
      return [];
    }
  };
  return {
    async save(trip: Trip) {
      if (!isTripId(trip.id)) throw new Error("id de viagem inválido");
      const valid = TripSchema.parse(trip);
      await mkdir(dir, { recursive: true });
      const file = join(dir, `${trip.id}.json`);
      // grava em arquivo temporário e renomeia: nunca deixa um JSON pela metade
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(valid), "utf8");
      await rename(tmp, file);
    },
    async get(id: string): Promise<Trip | null> {
      if (!isTripId(id)) return null;
      try {
        const raw = await readFile(join(dir, `${id}.json`), "utf8");
        const parsed = TripSchema.safeParse(JSON.parse(raw));
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    async list(limit = 12, filter?: { ownerId?: string; includeUnowned?: boolean; locale?: Locale }): Promise<TripSummary[]> {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return [];
      }
      const ids = entries
        .filter((e) => e.isFile() && e.name.endsWith(".json"))
        .map((e) => e.name.slice(0, -5))
        .filter(isTripId);
      const loaded = await Promise.all(ids.map((id) => this.get(id)));
      return loaded
        .filter((t): t is Trip => {
          if (!t) return false;
          if (!filter?.ownerId) return true;
          return t.ownerId === filter.ownerId || (!!filter.includeUnowned && !t.ownerId);
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
        .map((t) => {
          const coverImage = t.coverImage ?? t.places.find((p) => p.image)?.image;
          const placedStops = t.days.reduce(
            (n, d) => n + d.items.filter((it) => it.placeId && it.role !== "meal").length,
            0,
          );
          return {
            id: t.id,
            destination: t.title?.trim() || t.profile.destination?.name || t.frame?.bases[0]?.name || (filter?.locale === "en" ? "Trip" : "Viagem"),
            subtitle: tripSubtitle(t, filter?.locale),
            daysCount: t.days.length,
            basesCount: t.frame?.bases.length ?? 1,
            placedStops,
            ...(coverImage ? { coverImage } : {}),
            createdAt: t.createdAt,
            version: tripVersion(t),
            stage: tripStage(t),
          };
        });
    },
    async pushVersion(trip: Trip, meta: VersionMeta): Promise<void> {
      if (!isTripId(trip.id)) throw new Error("id de viagem inválido");
      const valid = TripSchema.parse(trip);
      const folder = versionsDir(trip.id);
      await mkdir(folder, { recursive: true });
      const file = join(folder, `${valid.version ?? 0}.json`);
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify({ trip: valid, source: meta.source, label: meta.label, at: new Date().toISOString() }), "utf8");
      await rename(tmp, file);
      const nums = await versionNumbers(trip.id);
      for (const n of nums.slice(0, Math.max(0, nums.length - MAX_VERSIONS))) {
        await unlink(join(folder, `${n}.json`)).catch(() => undefined);
      }
    },
    /**
     * Tira e devolve a versão anterior mais nova. `accept`: a versão que não passa fica guardada e nada sai (null),
     * como se não houvesse histórico (ex.: a de antes da montagem, que voltaria a viagem pronta ao rascunho).
     */
    async popVersion(id: string, accept?: (trip: Trip) => boolean): Promise<{ trip: Trip; label: string } | null> {
      const nums = await versionNumbers(id);
      // percorre da mais nova para a mais antiga, pulando arquivos ilegíveis
      for (const n of nums.reverse()) {
        const file = join(versionsDir(id), `${n}.json`);
        try {
          const raw = JSON.parse(await readFile(file, "utf8")) as { trip?: unknown; label?: unknown };
          const parsed = TripSchema.safeParse(raw.trip);
          if (parsed.success && accept && !accept(parsed.data)) return null;
          await unlink(file);
          if (parsed.success) return { trip: parsed.data, label: typeof raw.label === "string" ? raw.label : "" };
          console.warn(`[trips] versão inválida descartada: viagem ${id}, arquivo ${n}.json`);
        } catch (e) {
          // arquivo corrompido: descarta (se der) e tenta a anterior
          console.warn(`[trips] versão ilegível descartada: viagem ${id}, arquivo ${n}.json`, e);
          await unlink(file).catch(() => undefined);
        }
      }
      return null;
    },
    async versionCount(id: string): Promise<number> {
      return (await versionNumbers(id)).length;
    },
    async remove(id: string): Promise<boolean> {
      if (!isTripId(id)) return false;
      await rm(versionsDir(id), { recursive: true, force: true }).catch(() => undefined);
      // a conversa da viagem (chats/<id>.json, ver chat/store.ts) some junto
      await rm(join(dir, "chats", `${id}.json`), { force: true }).catch(() => undefined);
      try {
        await unlink(join(dir, `${id}.json`));
        return true;
      } catch {
        return false;
      }
    },
    async duplicate(id: string, ownerId?: string): Promise<Trip | null> {
      const orig = await this.get(id);
      if (!orig) return null;
      const en = localeOrDefault(orig.lang) === "en";
      const baseName = orig.title?.trim() || orig.profile.destination?.name || orig.frame?.bases[0]?.name || (en ? "Trip" : "Viagem");
      const suffix = en ? " (copy)" : " (cópia)";
      const title = `${baseName.slice(0, 80 - suffix.length)}${suffix}`;
      const nextOwner = ownerId ?? orig.ownerId;
      const copy: Trip = {
        ...orig,
        id: newTripId(),
        createdAt: new Date().toISOString(),
        title,
        shareToken: null,
        ...(nextOwner ? { ownerId: nextOwner } : {}),
      };
      // a cópia começa sem revisão (nem o teto diário da original)
      delete copy.review;
      await this.save(copy);
      return copy;
    },
    async claimUnowned(ownerId: string): Promise<number> {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return 0;
      }
      const ids = entries
        .filter((e) => e.isFile() && e.name.endsWith(".json"))
        .map((e) => e.name.slice(0, -5))
        .filter(isTripId);
      let claimed = 0;
      for (const id of ids) {
        // sob a trava da viagem: lê e grava sem atropelar uma operação em curso
        const took = await withTripLock(id, async () => {
          const trip = await this.get(id);
          if (!trip || trip.ownerId) return false;
          await this.save({ ...trip, ownerId });
          return true;
        });
        if (took) claimed++;
      }
      return claimed;
    },
  };
}

export type TripStore = ReturnType<typeof createTripStore>;

/** Pasta padrão: `DATA_DIR/trips` (ou `.data/trips` na raiz do projeto). */
export const defaultTripStore = () => createTripStore(dataPath("trips"));
