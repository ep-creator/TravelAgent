import type { Locale } from "./locale";
import { localeFromRequest } from "./request";

/** Mensagens de erro das rotas de API, no idioma do pedido. */
const PT = {
  noApiKey: "Falta GOOGLE_GENERATIVE_AI_API_KEY no .env.local.",
  badRequest: "Requisição inválida.",
  messageTooLong: "Mensagem longa demais.",
  invalidProfile: "Perfil inválido.",
  tripNotFound: "Viagem não encontrada.",
  loginRequired: "Faça login para continuar.",
  adminOnly: "Acesso restrito ao administrador.",
  invalidEdit: "Edição inválida.",
  invalidAction: "Ação inválida.",
  invalidRefine: "Pedido de ajuste inválido.",
  invalidRequest: "Pedido inválido.",
  swapSearchFailed: "Não consegui buscar alternativas agora. Tente de novo.",
  queryTooShort: "Digite pelo menos 2 caracteres para buscar.",
  badCoords: "Parâmetro coords inválido (use 2 a 15 pares lng,lat separados por ;).",
  tripConflict: "A viagem mudou em outra aba. Carreguei a versão mais recente.",
  invalidOps: "Operações inválidas.",
  nothingToUndo: "Não há o que desfazer.",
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
  invalidProfile: "Invalid profile.",
  tripNotFound: "Trip not found.",
  loginRequired: "Sign in to continue.",
  adminOnly: "Admins only.",
  invalidEdit: "Invalid edit.",
  invalidAction: "Invalid action.",
  invalidRefine: "Invalid adjustment request.",
  invalidRequest: "Invalid request.",
  swapSearchFailed: "Couldn't find alternatives right now. Try again.",
  queryTooShort: "Type at least 2 characters to search.",
  badCoords: "Invalid coords parameter (use 2 to 15 lng,lat pairs separated by ;).",
  tripConflict: "The trip changed in another tab. I loaded the latest version.",
  invalidOps: "Invalid operations.",
  nothingToUndo: "Nothing to undo.",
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
  "Essa atividade não existe no dia.": "That activity isn't on this day.",
  "Essa atividade não existe no roteiro.": "That activity isn't in the itinerary.",
  "Essa regra não existe na viagem.": "That rule isn't on this trip.",
  "Limite de 30 regras por viagem.": "Limit of 30 rules per trip.",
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
  // ferramentas do chat (o modelo e as notas leem estes erros)
  "Não consegui consultar o serviço de clima agora.": "Couldn't reach the weather service right now.",
  "Resposta inesperada do serviço de clima.": "Unexpected response from the weather service.",
  "Sem dados de clima para esse lugar e mês.": "No weather data for that place and month.",
  "Não consegui consultar o serviço de mapas agora.": "Couldn't reach the map service right now.",
  "Resposta inesperada do serviço de mapas.": "Unexpected response from the map service.",
};

const PATTERNS: [RegExp, (m: RegExpMatchArray) => string][] = [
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

/** A mensagem no idioma pedido; uma mensagem desconhecida passa como está. */
export function localizeError(message: string, l: Locale): string {
  if (l === "pt") return message;
  if (KNOWN[message]) return KNOWN[message];
  for (const [re, make] of PATTERNS) {
    const m = message.match(re);
    if (m) return make(m);
  }
  return message;
}

/** As mensagens no idioma de um pedido (cookie ta_lang, senão Accept-Language). */
export const msg = (req: Request) => apiText(localeFromRequest(req));
