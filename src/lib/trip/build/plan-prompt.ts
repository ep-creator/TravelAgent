import type { Base, TripFrame } from "@/lib/frame/schema";
import type { Locale } from "@/lib/i18n/locale";
import type { TravelerProfile } from "@/lib/profile";
import { haversineM, type LatLng, type Place } from "@/lib/tools/places";
import { currencyOf } from "../budget";
import { dayPlan, MAX_DAYS, type PlannedDay } from "../days";
import { WEEKDAY_KEYS } from "../rules/checks";
import { FOOD_GROUP_M } from "./anchor-groups";
import { BUILD_TEXT, type BuildText } from "./build.text";
import { norm } from "./place-match";

/** Trecho do esqueleto usado em cada dia de deslocamento: chegada, troca de base (na ordem) e volta. */
function legsByDay(frame: TripFrame, days: PlannedDay[]): Map<number, TripFrame["legs"][number]> {
  const out = new Map<number, TripFrame["legs"][number]>();
  let next = 0;
  days.forEach((d, i) => {
    if (d.type !== "travel") return;
    const last = i === days.length - 1 && i > 0;
    const leg = last ? frame.legs[frame.legs.length - 1] : frame.legs[next++];
    if (leg) out.set(d.n, leg);
  });
  return out;
}

function compass(from: LatLng, to: LatLng, dirs: readonly string[]): string {
  const dLat = to.latitude - from.latitude;
  const dLng = (to.longitude - from.longitude) * Math.cos(((from.latitude + to.latitude) / 2) * (Math.PI / 180));
  if (Math.abs(dLat) < 1e-6 && Math.abs(dLng) < 1e-6) return "";
  const deg = ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360;
  return dirs[Math.round(deg / 45) % 8];
}

function zoneLabels(list: Place[], origin: LatLng, w: BuildText): Map<string, { zone: string; distM: number; dir: string }> {
  const sorted = [...list].sort((a, b) => haversineM(origin, a) - haversineM(origin, b));
  const seeds: LatLng[] = [];
  const out = new Map<string, { zone: string; distM: number; dir: string }>();
  for (const p of sorted) {
    let idx = seeds.findIndex((s) => haversineM(s, p) <= FOOD_GROUP_M);
    if (idx < 0) {
      idx = seeds.length;
      seeds.push({ latitude: p.latitude, longitude: p.longitude });
    }
    const zone = w.zone(idx < 26 ? String.fromCharCode(65 + idx) : `${idx + 1}`);
    out.set(p.id, { zone, distM: Math.round(haversineM(origin, p)), dir: compass(origin, p, w.dirs) });
  }
  return out;
}

function formatDist(distM: number, dir: string, refLabel: string): string {
  const d = distM < 1000 ? `${Math.max(50, Math.round(distM / 50) * 50)} m` : `${(distM / 1000).toFixed(1)} km`;
  return `${d}${dir ? ` ${dir}` : ""} ${refLabel}`;
}

export function dayCalendar(startIso: string, n: number, w: BuildText): { dateLabel: string; weekdayKey: string; weekdayPt: string } | null {
  const m = startIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n - 1));
  const wd = d.getUTCDay();
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return { dateLabel: w.dateLabel(dd, mm), weekdayKey: WEEKDAY_KEYS[wd], weekdayPt: w.weekdays[wd] };
}

function attractionLine(alias: string, p: Place, w: BuildText, geo?: { zone: string; distM: number; dir: string }, refLabel = w.fromCenter, isAnchorMatch = false) {
  const rating = p.rating !== undefined ? w.rating(p.rating, p.reviews) : "";
  const cuisine = p.cuisine ? ` | ${p.cuisine}` : "";
  const placeGeo = geo ? ` | ${geo.zone} · ${formatDist(geo.distM, geo.dir, refLabel)}` : "";
  const closed = p.closedDays?.length ? w.closed(p.closedDays.map((k) => w.weekdayShort[k] ?? k).join(", ")) : "";
  const hours = p.openingHours ? w.hours(p.openingHours) : "";
  const desc = p.description ? ` | ${p.description.slice(0, 120)}` : "";
  const star = isAnchorMatch ? w.star : "";
  return `- ${alias} | ${p.name} | ${p.kind}${placeGeo}${cuisine}${rating}${closed}${hours}${desc}${star}`;
}

/** O prompt da planejadora para um bloco de dias, e o lugar de cada código curto ("P1", "P2"...) que ele cita. */
export function planPrompt(o: {
  brief: string;
  climateLine: string;
  frame: TripFrame;
  days: PlannedDay[];
  bases: Base[];
  attractions: Map<string, Place[]>;
  profile: TravelerProfile;
  alreadyUsedTitles?: string[];
  locale: Locale;
}): { prompt: string; aliasToPlace: Map<string, Place> } {
  const { frame, days, profile } = o;
  const w = BUILD_TEXT[o.locale];
  const baseName = new Map(frame.bases.map((b) => [b.id, b.name]));
  // trechos contados na viagem inteira: um bloco (ou só alguns dias) não começa pelo voo de chegada
  const legs = legsByDay(frame, dayPlan(frame).slice(0, MAX_DAYS));
  const aliasToPlace = new Map<string, Place>();
  let seq = 1;
  const dayLines = days.map((d) => {
    const leg = legs.get(d.n);
    const cal = dayCalendar(frame.dates.start, d.n, w);
    const when = cal ? ` (${cal.dateLabel}, ${cal.weekdayPt})` : "";
    const how = leg ? ` (${w.mode[leg.mode]} ${leg.from} → ${leg.to}${leg.durationMin ? `, ~${Math.round(leg.durationMin / 60)} h` : ""})` : "";
    return w.dayLine(d.n, when, baseName.get(d.base) ?? d.base, d.type, how);
  });
  const baseBlocks = o.bases.map((b) => {
    const list = o.attractions.get(b.id) ?? [];
    const area = b.areas[b.chosenArea];
    const stay = b.chosenStay !== null ? area?.stays[b.chosenStay] : undefined;
    const origin: LatLng =
      stay?.latitude !== undefined && stay?.longitude !== undefined
        ? { latitude: stay.latitude, longitude: stay.longitude }
        : area
          ? { latitude: area.latitude, longitude: area.longitude }
          : { latitude: b.latitude, longitude: b.longitude };
    const stayLine = stay
      ? w.stay(stay.name, area?.name)
      : area
        ? w.area(area.name)
        : "";
    const zones = zoneLabels(list, origin, w);
    const refLabel = stay || area ? w.fromLodging : w.fromCenter;
    const normAnchors = b.anchors.map(norm).filter(Boolean);
    const isAnchorMatch = (name: string) => {
      const n = norm(name);
      return normAnchors.some((a) => n.includes(a) || a.includes(n));
    };
    const lines = list.map((p) => {
      const alias = `P${seq++}`;
      aliasToPlace.set(alias, p);
      return attractionLine(alias, p, w, zones.get(p.id), refLabel, isAnchorMatch(p.name));
    });
    return [
      `### ${b.name} (${b.id})`,
      stayLine,
      b.anchors.length ? w.anchors(b.anchors.join(", ")) : "",
      b.dayTrips.length ? w.dayTrips(b.dayTrips.join(", ")) : "",
      lines.length ? lines.join("\n") : w.noAttractions,
    ]
      .filter(Boolean)
      .join("\n");
  });
  const pace = w.pace[profile.pacing ?? "balanced"];
  const smallChild = frame.people.childrenAges.some((a) => a < 6);
  const freeHalf = smallChild || profile.pacing === "slow" ? w.freeHalf(smallChild) : "";
  const avoidLine = profile.avoid?.length ? w.avoid(profile.avoid.join(", ")) : "";
  const usedLine = o.alreadyUsedTitles?.length ? w.used(o.alreadyUsedTitles.join(", ")) : "";
  const prompt = w.body({
    days: days.length,
    usedLine,
    brief: o.brief,
    avoidLine,
    climateLine: o.climateLine,
    dayLines: dayLines.join("\n"),
    baseBlocks: baseBlocks.join("\n\n"),
    paceRule: pace.rule,
    freeHalf,
    currency: frame.currency || currencyOf(profile, o.locale),
  });
  return { prompt, aliasToPlace };
}
