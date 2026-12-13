/**
 * O efeito de uma resposta da agente sobre a viagem, lido dos resultados das ferramentas que a mudam.
 * Puro e sem módulos de servidor: a gaveta da conversa (cliente) decide com ele se recarrega a viagem,
 * se segue o caminho do conflito e se o aviso oferece desfazer.
 */

/** Ferramentas que gravam a viagem pelo motor. */
const WRITE_TOOLS = new Set(["tool-applyTripOps", "tool-undoLastChange", "tool-updateTravelerProfile"]);

export type TurnEffect = {
  /** Mensagem do conflito (a viagem mudou fora da conversa): recarrega pelo mesmo caminho da página. */
  conflict?: string;
  /** Alguma gravação deu certo: a tela busca a viagem de novo. */
  reload: boolean;
  /** A última gravação do turno: uma mudança (o aviso oferece desfazer) ou um desfazer (não oferece outro). */
  last: "change" | "undo" | null;
  /** Os rótulos da última mudança (no idioma da viagem), para o aviso. */
  labels: string[];
  /** A agente fechou algum achado da revisão (resolveFinding): a tela relê os achados (cartões e indicadores). */
  review: boolean;
};

type Part = { type: string; state?: string; output?: unknown };
type Output = { ok?: unknown; conflict?: unknown; error?: unknown; changes?: unknown };

function labelsOf(changes: unknown): string[] {
  if (!Array.isArray(changes)) return [];
  return changes.flatMap((c) => (c && typeof (c as { label?: unknown }).label === "string" ? [(c as { label: string }).label] : []));
}

/** A ferramenta terminou (com resultado ou erro); qualquer outro estado foi cortado no meio. */
export const FINAL_STATES = new Set(["output-available", "output-error"]);

/**
 * `aborted`: a resposta foi cortada (Parar, conexão caída). Uma ferramenta de escrita que já tinha começado e ficou
 * sem resultado pode ter gravado no servidor; então a tela recarrega a viagem por garantia (sem aviso de desfazer).
 */
export function turnEffect(message: { parts: readonly unknown[] } | undefined, opts: { aborted?: boolean } = {}): TurnEffect {
  const out: TurnEffect = { reload: false, last: null, labels: [], review: false };
  for (const raw of message?.parts ?? []) {
    const part = raw as Part;
    // fechar um achado é metadado (sem versão nova): só os achados se releem; cortado no meio, relê por garantia
    if (part.type === "tool-resolveFinding") {
      if ((part.state === "output-available" && (part.output as Output | undefined)?.ok === true) || (opts.aborted && !FINAL_STATES.has(part.state ?? ""))) out.review = true;
      continue;
    }
    if (opts.aborted && WRITE_TOOLS.has(part.type) && !FINAL_STATES.has(part.state ?? "")) out.reload = true;
    if (!WRITE_TOOLS.has(part.type) || part.state !== "output-available") continue;
    const o = (part.output ?? {}) as Output;
    if (o.conflict === true) {
      out.conflict ??= typeof o.error === "string" && o.error ? o.error : "";
      continue;
    }
    if (o.ok !== true) continue;
    out.reload = true;
    if (part.type === "tool-undoLastChange") {
      out.last = "undo";
      out.labels = [];
      continue;
    }
    // applyTripOps sempre grava; o perfil só grava quando algo mudou (aí vem `changes`)
    if (part.type === "tool-applyTripOps" || Array.isArray(o.changes)) {
      out.last = "change";
      out.labels = labelsOf(o.changes);
    }
  }
  return out;
}
