import { frameBudget } from "@/lib/frame/budget";
import type { TripFrame } from "@/lib/frame/schema";
import type { ProfileKey, TravelerProfile } from "@/lib/profile";
import { formatRange } from "@/lib/trip/budget";

const PARTY = { solo: "Sozinho(a)", couple: "Casal", friends: "Amigos", family: "Família" } as const;
const PACING = { slow: "Tranquilo", balanced: "Equilibrado", intense: "Intenso" } as const;
const LODGING_TYPE = { hotel: "Hotel", apartment: "Apartamento", guesthouse: "Pousada", hostel: "Hostel" } as const;
const BREAKFAST = { required: "café da manhã indispensável", nice: "café da manhã desejável", no: "sem questão de café da manhã" } as const;
const DRIVING = { yes: "Sim", no: "Não", "if-worth": "Se valer a pena" } as const;
const BUDGET = { economic: "Econômico", moderate: "Moderado", comfortable: "Confortável", luxury: "Sem economizar" } as const;
const PRIORITY = { low: "Pouca prioridade", medium: "Importante", high: "Prioridade alta" } as const;

const fold = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Partes do lugar sem repetir nomes iguais (ignora maiúsculas e acentos): "Tóquio, Tóquio, Japão" vira "Tóquio, Japão". */
export function placeParts(d: { name: string; admin1?: string; country?: string }): string[] {
  const out: string[] = [];
  for (const part of [d.name, d.admin1, d.country]) {
    if (part && !out.some((o) => fold(o) === fold(part))) out.push(part);
  }
  return out;
}

export function placeLabel(d: { name: string; admin1?: string; country?: string }): string {
  return placeParts(d).join(", ");
}

export type Row = { key: ProfileKey; label: string; value?: string };

export function profileRows(p: TravelerProfile): Row[] {
  const when = [p.when?.month, p.when?.days ? `${p.when.days} dias` : undefined,
    p.when?.startDate && p.when?.endDate ? `${p.when.startDate} → ${p.when.endDate}` : undefined]
    .filter(Boolean)
    .join(" · ");
  const food = [p.food?.priority ? PRIORITY[p.food.priority] : undefined, ...(p.food?.likes ?? []),
    ...(p.food?.restrictions ?? []).map((r) => `sem ${r}`)]
    .filter(Boolean)
    .join(", ");
  const party = p.party
    ? [PARTY[p.party.type], p.party.size && p.party.size > 2 ? `${p.party.size} pessoas` : undefined,
        p.party.children ? `${p.party.children} ${p.party.children === 1 ? "criança" : "crianças"}${p.party.childrenAges?.length ? ` (${p.party.childrenAges.join(", ")} anos)` : ""}` : undefined,
        p.party.notes]
        .filter(Boolean)
        .join(" · ")
    : undefined;
  const budget = p.budget
    ? [p.budget.level ? BUDGET[p.budget.level] : undefined,
        p.budget.amount ? `${p.budget.currency ?? "BRL"} ${p.budget.amount.toLocaleString("pt-BR")}` : undefined]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  const lodging = p.lodging
    ? [LODGING_TYPE[p.lodging.type], p.lodging.breakfast ? BREAKFAST[p.lodging.breakfast] : undefined, p.lodging.notes]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  return [
    {
      key: "destination",
      // a ideia de destino só aparece enquanto não há destino concreto
      label: p.destination ? "Destino" : "Ideia",
      value: p.destination ? placeLabel(p.destination) : p.destinationIdea,
    },
    { key: "party", label: "Quem", value: party },
    { key: "when", label: "Quando", value: when || undefined },
    { key: "pacing", label: "Ritmo", value: p.pacing ? PACING[p.pacing] : undefined },
    { key: "lodging", label: "Hospedagem", value: lodging },
    { key: "driving", label: "Dirigir", value: p.driving ? DRIVING[p.driving] : undefined },
    { key: "food", label: "Comida", value: food || undefined },
    { key: "interests", label: "Gosta de", value: p.interests?.join(", ") || undefined },
    { key: "avoid", label: "Evitar", value: p.avoid?.join(", ") || undefined },
    { key: "notes", label: "Anotações", value: p.notes?.join("; ") || undefined },
    { key: "origin", label: "Saindo de", value: p.origin },
    { key: "budget", label: "Orçamento", value: budget || undefined },
  ];
}

export type FrameSummary = {
  status: "rascunho" | "aprovado";
  bases: { id: string; name: string; nights: string; stay: string }[];
  /** total parcial do esqueleto (frameBudget), na moeda do frame */
  total: string;
};

/** O resumo do esqueleto para o caderno: bases com noites, hotel escolhido, total parcial e selo. */
export function frameSummary(frame: TripFrame, profile: TravelerProfile): FrameSummary {
  return {
    status: frame.status === "approved" ? "aprovado" : "rascunho",
    bases: frame.bases.map((b) => {
      const area = b.areas[b.chosenArea];
      const stay = b.chosenStay === null ? undefined : area?.stays[b.chosenStay];
      return {
        id: b.id,
        name: b.name,
        nights: `${b.nights} ${b.nights === 1 ? "noite" : "noites"}`,
        stay: stay ? stay.name : area ? `${area.name} · hotel a escolher` : "hospedagem a definir",
      };
    }),
    total: formatRange(frameBudget(frame, profile).total, frame.currency),
  };
}
