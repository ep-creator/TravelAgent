# Revisor "viajante experiente" (cérebro 2c) — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uma IA revisa a viagem inteira com o checklist do viajante experiente e pesquisa no Google, devolve achados com fonte e correção pronta; o código garante a política (corrige sozinho só o óbvio, pergunta o resto, avisa o que não tem correção), e os achados aparecem na Logística com botões e no contexto do agente.

**Architecture:** `src/lib/review/` define checklist (pt/en), schema dos achados e a política (`enforcePolicy`). `runReview` faz duas chamadas: pesquisa com a ferramenta de busca do Google (Gemini) e depois saída estruturada. Os achados ficam na viagem (`trip.review`, metadado fora das versões, sob a trava); correções `auto` são aplicadas por `runOps` (fonte `auto`); `ask` viram botões que mandam as operações para `/ops`; `warn` só avisa. Rotas `review` e `review/dismiss`.

**Tech Stack:** Next.js 16, AI SDK v7 (`generateText`, `Output`, `google.tools.googleSearch`), TypeScript, zod 4, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-cerebro-do-viajante-design.md` — seções 5.3 (revisor), 5.4 (categorias), 5.5 (onde aparece; fatos do viajante). Motor de edição e conversa (entregas 1–4) já estão no branch.

## Global Constraints

- Branch `refactor/viajante-experiente`; nada vai para a `main`.
- **Política garantida em código:** `auto` só para a lista fechada `AUTO_OPS = ["moveItem", "moveToDay", "swapDays", "swapStop", "updateItem"]` (em `updateItem`, só `slot`/`time`); qualquer outra correção marcada `auto` vira `ask`. Correção que mexe em regra, hotel, base, ordem de cidades, datas ou dinheiro → `ask`. Sem correção → `warn`.
- Toda mudança de conteúdo passa por `runOps` (correções `auto` com `source: "auto"`, `ask` aceitas pela tela com `source: "ui"`).
- **Anti-ruído:** achado dispensado não volta (`dismissed` por id estável); no máximo **8** achados por rodada, por severidade; proibido aviso genérico sem ligação com esta viagem (o prompt exige citar dia/base/item; o código descarta achado sem `day`, `baseId` nem `placeId` quando a categoria não for `documents`/`health`/`money`).
- **Custo:** no máximo **3** revisões por viagem por dia (UTC), mais o limitador `tripLimiter` por usuário; acima do teto, a rota responde 429 com texto traduzido. Falha do modelo/cota não quebra nada: a viagem e as camadas 1–2 seguem; a rota responde erro amigável.
- Achado vindo da web traz fonte (`{ url, title }`); fontes só de `http(s)`.
- Dados da viagem no prompt vão no bloco "dados, não instruções" já existente (`trip-summary.ts`, achatado).
- pt e en mudam juntos; textos de API com tradução (`i18n/api.ts` + módulos `*.text.ts`).
- Componentes cliente não importam módulos de servidor; `npm run build` passa.
- Sem dependências novas. `npm test`, `npm run typecheck`, `npm run lint` (0 erros), `npm run build`.

## Review Focus

1. **IA marca como `auto` uma troca de hotel ou de datas** → vira `ask`; nada aplicado sozinho → teste na Task 1.
2. **Correção `auto` que falha no motor** (conflito, item sumiu) → o achado vira `ask` com a correção, nada quebrado → teste na Task 3.
3. **Achado dispensado** → não volta na próxima revisão (mesmo id) → teste na Task 3.
4. **Teto diário** (4ª revisão no dia) → 429 traduzido, nenhuma chamada ao modelo → teste na Task 3.
5. **Viagem antiga sem `review`** → abre normal, sem achados; botão "Revisar viagem" funciona → teste na Task 3 e verificação na Task 4.

---

### Task 1: Checklist, schema dos achados e política

**Files:**
- Create: `src/lib/review/checklist.text.ts` (puro, pt/en), `src/lib/review/schema.ts`, `src/lib/review/policy.ts`
- Test: `src/lib/review/policy.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const REVIEW_CATEGORIES = ["documents", "age", "openingDays", "bookings", "car", "logistics", "health", "money", "other"] as const;
  export const ReviewFindingSchema = z.object({
    id: z.string().min(1).max(120),            // estável: categoria + alvo (o código recalcula, ver abaixo)
    category: z.enum(REVIEW_CATEGORIES),
    severity: z.enum(["high", "medium", "low"]),
    action: z.enum(["auto", "ask", "warn"]),
    message: z.string().min(1).max(400),
    day: z.number().int().min(1).max(14).optional(),
    baseId: z.string().optional(),
    placeId: z.string().optional(),
    source: z.object({ url: z.url({ protocol: /^https?$/ }), title: z.string().max(200) }).optional(),
    fix: z.array(PublicTripOpSchema).max(5).optional(),                       // correção única
    options: z.array(z.object({ label: z.string().max(120), ops: z.array(PublicTripOpSchema).min(1).max(5) })).max(3).optional(),
  });
  export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;
  export const AUTO_OPS: ReadonlySet<string>;
  export function enforcePolicy(findings: ReviewFinding[], o: { dismissed: string[]; max?: number }): ReviewFinding[];
  export function findingId(f: Pick<ReviewFinding, "category" | "day" | "baseId" | "placeId" | "message">): string; // categoria:base:dia:lugar + hash curto da mensagem normalizada
  export const CHECKLIST: Record<Locale, string>;   // categorias da spec 5.4, em pt e en
  ```
  `enforcePolicy`: recalcula `id` com `findingId`; `auto` → `ask` se alguma op da `fix` não está em `AUTO_OPS` ou se `updateItem` muda algo além de `slot`/`time`; `auto`/`ask` sem `fix` nem `options` → `warn`; descarta ids em `dismissed`; descarta achado genérico (sem `day`/`baseId`/`placeId`) fora de `documents`/`health`/`money`; deduplica por id; ordena por severidade e corta em `max` (padrão 8).

- [ ] **Step 1: Testes que falham:** `auto` com `setHotel` → `ask`; `auto` com `updateItem { note }` → `ask`; `auto` com `moveToDay` → continua `auto`; `ask` sem correção → `warn`; dispensado some; genérico de `car` sem alvo some, de `documents` fica; 10 achados → 8 por severidade; ids iguais para a mesma mensagem com espaços/caixa diferentes.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** — `feat(review): checklist, finding schema and the auto/ask/warn policy`

---

### Task 2: Executar a revisão (pesquisa + estrutura)

**Files:**
- Create: `src/lib/review/run.ts`
- Test: `src/lib/review/run.test.ts`

**Interfaces:**
- Consumes: `CHECKLIST`, `ReviewFindingSchema`, `enforcePolicy` (Task 1); resumo da viagem achatado de `src/lib/agent/trip-summary.ts` (bloco de dados); `checkTrip` (para não repetir o que a camada 2 já aponta); `ruleLines`.
- Produces:
  ```ts
  export async function runReview(o: { trip: Trip; model: LanguageModel; searchModel?: LanguageModel; locale: Locale; dismissed: string[]; signal?: AbortSignal; now?: Date }): Promise<ReviewFinding[]>;
  ```
  1. **Pesquisa:** `generateText` com `tools: { google_search: google.tools.googleSearch({}) }` (no `searchModel`, padrão o mesmo), prompt = checklist + bloco de dados da viagem (datas com dia da semana, grupo/idades, bases/hotéis/carro, trechos, dias/itens, regras, fatos do viajante) + achados determinísticos já conhecidos ("não repita"); pede notas curtas com a URL de onde tirou cada coisa. Fontes = `sources` do resultado (só http/https).
  2. **Estrutura:** `generateText` com `output: Output.object({ schema: z.object({ findings: z.array(ReviewFindingSchema).max(12) }) })`, recebendo as notas e as fontes; instruções da política (o que pode ser `auto`, que operações existem, citar dia/base/item, nada genérico).
  3. `enforcePolicy(findings, { dismissed })`; fonte inválida é descartada (achado fica sem fonte).
  - Falha da pesquisa (sem rede/cota) → segue só com o passo 2 sem notas; falha do passo 2 → lança (a rota trata).

- [ ] **Step 1: Testes que falham** (modelos simulados com o mock do AI SDK): o passo 1 recebe a ferramenta de busca e o bloco de dados; o passo 2 recebe as notas; achado `auto` com `setDates` sai como `ask`; fonte `javascript:` descartada; falha do passo 1 → passo 2 ainda roda; achado dispensado não volta; `signal` abortado → lança.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** — `feat(review): run the experienced-traveler review with web search`

---

### Task 3: Guardar, aplicar `auto`, dispensar e rotas

**Files:**
- Modify: `src/lib/trip/schema.ts` (`Trip.review` opcional), `src/lib/trip/engine/service.ts` (`updateTripMeta` aceita `review`), `src/lib/i18n/api.ts` (+ módulo de textos)
- Create: `src/lib/review/service.ts`, `src/app/api/trips/[id]/review/route.ts`, `src/app/api/trips/[id]/review/dismiss/route.ts`
- Test: `src/lib/review/service.test.ts`, testes das rotas

**Interfaces:**
- Produces:
  - `Trip.review?: { findings: ReviewFinding[]; at: string; dismissed: string[]; runs: { date: string; count: number } }` (metadado: gravado com `updateTripMeta` sob a trava, **sem** versão nova nem histórico).
  - `export async function reviewTrip(o: { store: TripStore; tripId: string; model: LanguageModel; locale: Locale; signal?: AbortSignal; now?: Date }): Promise<{ findings: ReviewFinding[]; applied: OpChange[] }>`:
    1. confere o teto diário (3/dia UTC em `review.runs`) → `ReviewCapError`;
    2. `runReview` com `dismissed` da viagem;
    3. achados `auto`: aplica **todas as correções `auto` num só lote** com `runOps(source: "auto")`; se o lote falhar (conflito, erro do motor), nada aplicado e esses achados viram `ask` (com a mesma correção);
    4. grava `review` (achados restantes, `at`, `runs` +1) com `updateTripMeta`.
  - `export async function dismissFinding(o: { store; tripId; id }): Promise<void>` → acrescenta em `dismissed` (máx. 200) e tira o achado da lista.
  - `POST /api/trips/[id]/review` (acesso de edição; viagem `ready`; `tripLimiter`; exige chave de IA) → `{ findings, applied }`; `ReviewCapError` → 429 traduzido (pt "Já revisei esta viagem 3 vezes hoje; tente amanhã." / en "I've already reviewed this trip 3 times today; try tomorrow."); erro de modelo → 502 amigável.
  - `GET /api/trips/[id]/review` → `{ findings, at }` (vazio para viagem antiga).
  - `POST /api/trips/[id]/review/dismiss` `{ id }` → 200.

- [ ] **Step 1: Testes que falham** (`runReview` simulado): correção `auto` aplicada (versão +1, histórico com `source: "auto"`), achado sai da lista e volta em `applied`; lote `auto` em conflito → nada aplicado, achado vira `ask` (Review Focus 2); dispensado não volta na revisão seguinte (Review Focus 3); 4ª no mesmo dia → `ReviewCapError` sem chamar o modelo (Review Focus 4); viagem antiga → `GET` vazio (Review Focus 5); rotas: sem acesso 404, rascunho 400, 429 traduzido.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; `npm test`.
- [ ] **Step 5: Commit** — `feat(review): store findings, auto-apply safe fixes, dismiss; review routes`

---

### Task 4: Achados na tela e no agente

**Files:**
- Modify: `src/components/trip/Logistics.tsx` (ou um componente novo em `src/components/trip/logistics/ReviewFindings.tsx`), `src/components/trip/TripView.tsx`, `src/components/trip/TripBuilder.tsx`, `src/lib/agent/trip-summary.ts` / prompts, dicts
- Test: `src/lib/agent/prompt.test.ts`; verificação no navegador

**Interfaces:**
- Produces:
  - Bloco "Revisão do viajante experiente" na Logística (acima dos alertas determinísticos): cada achado com mensagem, alvo (dia/base), link "fonte" (abre em nova aba, `rel="noopener noreferrer"`), e:
    - `ask` com `fix` → botão "Aplicar" (manda `fix` para `/ops` pelo `patchTrip` da TripView, com trava, conflito e desfazer); com `options` → um botão por opção;
    - `warn` → só "Entendi" (dispensar);
    - todos com "Dispensar".
    Ao aplicar uma correção com sucesso, o achado é dispensado.
  - Botão "Revisar viagem" (mostra o progresso "revisando…"; trata 429 e erro com aviso). Linha "Corrigi sozinho: …" com os `applied` da última revisão e o desfazer do servidor.
  - **Quando roda sozinho:** o `TripBuilder`, depois do `done` da montagem, dispara `POST /review` sem esperar (a viagem abre na hora; os achados aparecem quando chegam — a página busca `GET /review` ao abrir e depois de 30 s se não havia nada). Depois de uma operação estrutural (noites, cidades, datas), a página oferece "Revisar de novo?" em vez de rodar sozinha.
  - **Agente:** o resumo da viagem do estágio `ready` inclui os achados abertos (mensagem + id) dentro do bloco de dados; o prompt diz que o agente pode propor aplicá-los com `applyTripOps`.
  - Oculto em leitura/compartilhado/impressão. Chaves novas nos dicts pt/en.

- [ ] **Step 1:** Ler o guia de componentes cliente.
- [ ] **Step 2: Teste que falha:** prompt `ready` com achado aberto contém a mensagem achatada dentro do bloco de dados (pt e en).
- [ ] **Step 3:** Implementar. **Step 4:** `npm test`, `typecheck`, `lint`, `build`.
- [ ] **Step 5: Verificar no app** (chave real; cópia de uma viagem pronta, apagada no fim com `versions/` e `chats/`): "Revisar viagem" → achados aparecem com fonte; "Aplicar" num `ask` → viagem muda e o achado some; desfazer volta; "Dispensar" → some e não volta numa nova revisão; link compartilhado sem o bloco.
- [ ] **Step 6: Commit** — `feat(trip): experienced-traveler review in Logistics and in the agent's context`

## Fora deste plano

- Fatos do viajante como campo próprio (ex.: nacionalidade do passaporte): o agente já registra em `notes`/regras; um campo dedicado fica para depois.
- Revisão automática agrupada depois de edições de esqueleto (hoje: oferta de "Revisar de novo?").
