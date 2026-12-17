import { ADJ } from "@/lib/frame/adjust.text";
import { OPS_TEXT } from "@/lib/trip/engine/ops.text";
import { REVIEW_TEXT } from "@/lib/review/service.text";
import { SINGLE_BASE_TEXT } from "@/lib/frame/single-base.text";
import type { Locale } from "./locale";
import { localeFromRequest } from "./request";

/** Mensagens de erro das rotas de API, no idioma do pedido. */
const PT = {
  noApiKey: "Falta GOOGLE_GENERATIVE_AI_API_KEY no .env.local.",
  badRequest: "Requisição inválida.",
  messageTooLong: "Mensagem longa demais.",
  oldChat: "Esta conversa é de uma versão antiga; comece uma nova.",
  tripNotFound: "Viagem não encontrada.",
  loginRequired: "Faça login para continuar.",
  adminOnly: "Acesso restrito ao administrador.",
  invalidAction: "Ação inválida.",
  invalidRequest: "Pedido inválido.",
  swapSearchFailed: "Não consegui buscar alternativas agora. Tente de novo.",
  queryTooShort: "Digite pelo menos 2 caracteres para buscar.",
  badCoords: "Parâmetro coords inválido (use 2 a 15 pares lng,lat separados por ;).",
  tripConflict: "A viagem mudou em outra aba. Carreguei a versão mais recente.",
  buildConflict: "A viagem mudou durante a montagem. Tente de novo.",
  alreadyBuilding: "Esta viagem já está sendo montada.",
  invalidOps: "Operações inválidas.",
  oneLongOp: "Uma operação demorada por vez.",
  nothingToUndo: "Não há o que desfazer.",
  notReady: "Esta viagem ainda não está pronta; continue na conversa.",
  reviewCap: REVIEW_TEXT.pt.cap,
  reviewBusy: REVIEW_TEXT.pt.busy,
  hotelsFailed: "Não consegui buscar hotéis agora. Tente de novo.",
  authDisabled: "Autenticação desativada.",
  badOrigin: "Origem inválida.",
  missingCredentials: "Informe e-mail e senha.",
  wrongCredentials: "E-mail ou senha incorretos.",
  fillAccount: "Preencha nome, e-mail válido e senha com pelo menos 10 caracteres.",
  invalidAccountData: "Dados inválidos para criar conta ou convite.",
  cannotRemoveSelf: "Você não pode remover a própria conta.",
  userNotFound: "Usuário não encontrado.",
  inviteNotFound: "Convite não encontrado.",
  tokenMissing: "Token ausente.",
  inviteInvalid: "Convite inválido ou revogado.",
  inviteUnavailable: "Convite indisponível.",
  tooMany: (s: number) => `Muitas solicitações seguidas. Tente de novo em ${s} s.`,
};

const EN: typeof PT = {
  noApiKey: "GOOGLE_GENERATIVE_AI_API_KEY is missing from .env.local.",
  badRequest: "Invalid request.",
  messageTooLong: "Message too long.",
  oldChat: "This conversation is from an older version; start a new one.",
  tripNotFound: "Trip not found.",
  loginRequired: "Sign in to continue.",
  adminOnly: "Admins only.",
  invalidAction: "Invalid action.",
  invalidRequest: "Invalid request.",
  swapSearchFailed: "Couldn't find alternatives right now. Try again.",
  queryTooShort: "Type at least 2 characters to search.",
  badCoords: "Invalid coords parameter (use 2 to 15 lng,lat pairs separated by ;).",
  tripConflict: "The trip changed in another tab. I loaded the latest version.",
  buildConflict: "The trip changed while it was being built. Try again.",
  alreadyBuilding: "This trip is already being built.",
  invalidOps: "Invalid operations.",
  oneLongOp: "One long operation at a time.",
  nothingToUndo: "Nothing to undo.",
  notReady: "This trip isn't ready yet; continue in the chat.",
  reviewCap: REVIEW_TEXT.en.cap,
  reviewBusy: REVIEW_TEXT.en.busy,
  hotelsFailed: "Couldn't find hotels right now. Try again.",
  authDisabled: "Authentication is turned off.",
  badOrigin: "Invalid origin.",
  missingCredentials: "Enter your email and password.",
  wrongCredentials: "Wrong email or password.",
  fillAccount: "Fill in a name, a valid email and a password of at least 10 characters.",
  invalidAccountData: "Invalid data to create an account or invite.",
  cannotRemoveSelf: "You can't remove your own account.",
  userNotFound: "User not found.",
  inviteNotFound: "Invite not found.",
  tokenMissing: "Missing token.",
  inviteInvalid: "Invalid or revoked invite.",
  inviteUnavailable: "Invite unavailable.",
  tooMany: (s: number) => `Too many requests in a row. Try again in ${s} s.`,
};

export const apiText = (l: Locale): typeof PT => (l === "en" ? EN : PT);

/** Erros que as camadas de baixo (auth, edição, troca, ajuste) lançam em português. */
const KNOWN: Record<string, string> = {
  ...Object.fromEntries(Object.entries(PT).flatMap(([k, v]) => (typeof v === "string" ? [[v, EN[k as keyof typeof EN] as string]] : []))),
  "E-mail inválido.": "Invalid email.",
  "O nome precisa ter entre 2 e 80 caracteres.": "The name must be between 2 and 80 characters.",
  "A senha precisa ter pelo menos 10 caracteres.": "The password needs at least 10 characters.",
  "Não é possível remover a última conta administradora.": "You can't remove the last admin account.",
  "A conta inicial já foi configurada.": "The first account has already been set up.",
  "Já existe uma conta com este e-mail.": "There's already an account with this email.",
  "Este convite já foi utilizado.": "This invite has already been used.",
  "Este convite expirou.": "This invite has expired.",
  "Muitas tentativas com este convite. Tente de novo daqui a uma hora.": "Too many attempts with this invite. Try again in an hour.",
  "Essa atividade não existe no dia.": "That activity isn't on this day.",
  "Essa atividade não existe no roteiro.": "That activity isn't in the itinerary.",
  "Essa regra não existe na viagem.": "That rule isn't on this trip.",
  "Limite de 30 regras por viagem.": "Limit of 30 rules per trip.",
  "Esse fato não existe na viagem.": "That fact isn't on this trip.",
  "Limite de 30 fatos por viagem.": "Limit of 30 facts per trip.",
  "Posição de destino inválida.": "Invalid target position.",
  "Só dá para trocar dias da mesma base.": "You can only swap days that share a base.",
  "A viagem não tem destino definido.": "The trip has no destination set.",
  "O café da manhã é no hotel.": "Breakfast is at the hotel.",
  // textos do motor de operações (no idioma da viagem; aqui vão para o idioma do pedido)
  "Esse lugar não é uma opção para a troca.": "That place isn't an option for the swap.",
  "Item de hospedagem não pode ser editado; só removido.": "Lodging items can't be edited, only removed.",
  "Esta viagem não tem esqueleto para ajustar.": "This trip has no outline to adjust.",
  "Operação cancelada.": "Operation cancelled.",
  "O roteiro não tem dias.": "The itinerary has no days.",
  "Aprove o esqueleto primeiro.": "Approve the trip outline first.",
  [OPS_TEXT.pt.outlineInReady]: OPS_TEXT.en.outlineInReady,
  [OPS_TEXT.pt.daysNeedFrame]: OPS_TEXT.en.daysNeedFrame,
  [OPS_TEXT.pt.profileInvalid]: OPS_TEXT.en.profileInvalid,
  [OPS_TEXT.pt.outlineBad]: OPS_TEXT.en.outlineBad,
  [OPS_TEXT.pt.daysBad]: OPS_TEXT.en.daysBad,
  [OPS_TEXT.pt.patchBad]: OPS_TEXT.en.patchBad,
  "Esta operação precisa de IA e ela não está disponível agora.": "This operation needs AI and it isn't available right now.",
  // ajuste do esqueleto (frame/adjust.ts), nas operações do motor
  "A pessoa disse que ninguém vai dirigir; confirme antes de pôr carro.": "The person said nobody will drive; confirm before adding a car.",
  "Esta mudança precisa da planejadora (IA) e ela não está disponível agora.": "This change needs the planner (AI) and it isn't available right now.",
  "Falta o destino no perfil; sem ele não dá para conferir as bases.": "The profile has no destination; without it the bases can't be checked.",
  // ferramentas do chat (o modelo e as notas leem estes erros)
  "Não consegui consultar o serviço de clima agora.": "Couldn't reach the weather service right now.",
  "Resposta inesperada do serviço de clima.": "Unexpected response from the weather service.",
  "Sem dados de clima para esse lugar e mês.": "No weather data for that place and month.",
  "Não consegui consultar o serviço de mapas agora.": "Couldn't reach the map service right now.",
  "Resposta inesperada do serviço de mapas.": "Unexpected response from the map service.",
};

/** Listas do ajuste do esqueleto: "nenhum(a)" e os rótulos de voo viram inglês. */
const noneEn = (list: string) => (list === "nenhum" || list === "nenhuma" ? "none" : list);
const flightEn = (s: string) => s.replace(/(^|[0-9] )mais barato/g, "$1cheapest").replace(/(^|[0-9] )melhor/g, "$1best");

const PATTERNS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Não achei a base '(.*)'\. Bases: (.*)\.$/, (m) => `Couldn't find the base '${m[1]}'. Bases: ${m[2]}.`],
  [/^Não achei o bairro (.+) em (.+)\. Bairros: (.*)\.$/, (m) => `Couldn't find the neighborhood ${m[1]} in ${m[2]}. Neighborhoods: ${noneEn(m[3])}.`],
  [
    /^Não achei a estadia (.+) em (.+) \((.+)\)\. Estadias: (.*)\.$/,
    (m) =>
      `Couldn't find the stay ${m[1]} in ${m[2]} (${m[3]}). Stays: ${m[4] === "nenhuma ainda; escolha o bairro para eu buscar" ? "none yet; choose the neighborhood so I can search" : m[4]}.`,
  ],
  [/^Não achei a opção de voo (.+)\. Opções: (.*)\.$/, (m) => `Couldn't find the flight option ${flightEn(m[1])}. Options: ${flightEn(noneEn(m[2]))}.`],
  [/^Não achei o hotel "(.+)" em (.+)\.$/, (m) => `I couldn't find the hotel "${m[1]}" in ${m[2]}.`],
  [/^A base (.+) não tem bairro escolhido para receber o hotel\.$/, (m) => `The base ${m[1]} has no chosen neighborhood to hold the hotel.`],
  [/^Dia (\d+) não existe no roteiro\.$/, (m) => `Day ${m[1]} isn't in the itinerary.`],
  [/^Este convite foi emitido para (.+)\.$/, (m) => `This invite was issued for ${m[1]}.`],
  [/^Serviço de clima respondeu (\d+)\.$/, (m) => `The weather service answered ${m[1]}.`],
  [/^Serviço de mapas respondeu (\d+)\.$/, (m) => `The map service answered ${m[1]}.`],
  [
    /^OpenStreetMap indisponível \((.*)\)\.$/,
    (m) => {
      const reason = m[1]
        .replaceAll("tempo esgotado", "timed out")
        .replaceAll("falha de rede", "network error")
        .replaceAll("resposta inválida", "invalid response");
      return `OpenStreetMap unavailable (${reason}).`;
    },
  ],
];

/** "2 noites" → "2 nights" (o ajuste monta os textos com a contagem já escrita). */
const nightsEn = (s: string) => s.replace(/\b1 noite\b/g, "1 night").replace(/\b(\d+) noites\b/g, "$1 nights");

/**
 * Um padrão derivado de um texto com parâmetros que existe nos dois idiomas: monta o regex a partir do texto em português
 * (com marcadores no lugar dos parâmetros) e remonta o texto em inglês com o que casou. Uma fonte só, sem copiar a frase.
 */
function derived<N extends number>(n: N, pt: (...a: never[]) => string, en: (...a: never[]) => string): [RegExp, (m: RegExpMatchArray) => string] {
  const marks = Array.from({ length: n }, (_, i) => `\u0001${i}\u0001`);
  let src = (pt as (...a: string[]) => string)(...marks).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const mark of marks) src = src.replace(mark, "(.+)");
  return [new RegExp(`^${src}$`), (m) => (en as (...a: string[]) => string)(...m.slice(1).map(nightsEn))];
}

const S = SINGLE_BASE_TEXT;
const DERIVED: { known: Record<string, string>; patterns: [RegExp, (m: RegExpMatchArray) => string][] } = {
  known: { [S.pt.plannerTimeout]: S.en.plannerTimeout },
  patterns: [
    derived(1, S.pt.alreadyBase, S.en.alreadyBase),
    derived(2, S.pt.badPosition, S.en.badPosition),
    // o plural da base está dentro do texto: o número é o que varia
    [/^Esta viagem já está com o máximo de (\d+) bases?\.$/, (m) => S.en.tooMany(Number(m[1]))],
    derived(1, ADJ.pt.onlyBase, ADJ.en.onlyBase),
    derived(2, ADJ.pt.onlyBaseNights, ADJ.en.onlyBaseNights),
    derived(3, ADJ.pt.maxNights, ADJ.en.maxNights),
    derived(1, ADJ.pt.badDate, ADJ.en.badDate),
    derived(2, ADJ.pt.badRange, ADJ.en.badRange),
    derived(2, ADJ.pt.past, ADJ.en.past),
    derived(2, ADJ.pt.baseExists, ADJ.en.baseExists),
  ],
};

/** A mensagem no idioma pedido; uma mensagem desconhecida passa como está. */
export function localizeError(message: string, l: Locale): string {
  if (l === "pt") return message;
  if (KNOWN[message]) return KNOWN[message];
  const d = DERIVED;
  if (d.known[message]) return d.known[message];
  for (const [re, make] of [...PATTERNS, ...d.patterns]) {
    const m = message.match(re);
    if (m) return make(m);
  }
  return message;
}

/** As mensagens no idioma de um pedido (cookie ta_lang, senão Accept-Language). */
export const msg = (req: Request) => apiText(localeFromRequest(req));
