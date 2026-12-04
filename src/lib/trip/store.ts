import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dataPath } from "../data-dir";
import { TripSchema, type Trip } from "./schema";
import { tripSubtitle } from "./view";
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
};

export function createTripStore(dir: string) {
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
          };
        });
    },
    async remove(id: string): Promise<boolean> {
      if (!isTripId(id)) return false;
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
        const trip = await this.get(id);
        if (trip && !trip.ownerId) {
          await this.save({ ...trip, ownerId });
          claimed++;
        }
      }
      return claimed;
    },
  };
}

export type TripStore = ReturnType<typeof createTripStore>;

/** Pasta padrão: `DATA_DIR/trips` (ou `.data/trips` na raiz do projeto). */
export const defaultTripStore = () => createTripStore(dataPath("trips"));
