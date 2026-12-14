import { FrameChangeError } from "@/lib/frame/adjust/context";
import { friendlyModelError } from "@/lib/agent/fallback";
import { localizeError, msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";
import { TripEditError } from "../edit";
import { RefineError } from "../build/refine";
import { SwapError } from "../build/swap";
import { TripOpError } from "./ops";
import { NoHistoryError, TripConflictError } from "./service";

/** Erros "de pedido" que as camadas do motor lançam já com texto para o usuário (400). */
export const isUserError = (e: unknown): e is Error =>
  e instanceof TripOpError || e instanceof FrameChangeError || e instanceof NoHistoryError || e instanceof TripEditError || e instanceof SwapError || e instanceof RefineError;

/** 409 padrão de conflito de versão: `version` é a versão atual para a tela recarregar. */
export const conflictResponse = (req: Request, e: TripConflictError) =>
  Response.json({ error: msg(req).tripConflict, version: e.current }, { status: 409 });

/** Resposta de erro das rotas de edição: conflito 409, erro de pedido 400, o resto 502 amigável. */
export function opErrorResponse(req: Request, e: unknown, tag: string): Response {
  const locale = localeFromRequest(req);
  if (e instanceof TripConflictError) return conflictResponse(req, e);
  // a mensagem do motor vem no idioma da viagem; "nada a desfazer" vale o idioma do pedido
  if (e instanceof NoHistoryError) return Response.json({ error: msg(req).nothingToUndo }, { status: 400 });
  if (isUserError(e)) return Response.json({ error: localizeError(e.message, locale) }, { status: 400 });
  console.error(`[api/${tag}]`, e);
  return Response.json({ error: friendlyModelError(e, locale) }, { status: 502 });
}
