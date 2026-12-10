import { msg } from "@/lib/i18n/api";

/**
 * Rota antiga da conversa (o cliente mandava histórico, perfil e esqueleto). A conversa agora é da viagem,
 * guardada no servidor: `/api/trips/[id]/chat`. Quem ainda chama esta rota é uma versão antiga da página.
 */
export async function POST(req: Request) {
  return Response.json({ error: msg(req).oldChat }, { status: 410 });
}
