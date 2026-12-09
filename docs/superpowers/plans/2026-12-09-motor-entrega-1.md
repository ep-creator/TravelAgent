# Motor de edição — Entrega 1 — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Todas as edições de uma viagem salva passam por um motor único de operações tipadas, com versões, desfazer da viagem inteira e itens de hospedagem gerados pelo código, de modo que trocar o hotel atualiza tudo e não deixa texto velho.

**Architecture:** `src/lib/trip/engine/` define o catálogo de operações (`TripOpSchema`), aplica um lote em memória (`applyOps`) e reconcilia os itens de hospedagem; `service.ts` roda o lote sob uma trava por viagem, confere a versão, guarda a versão anterior e salva tudo ou nada. Rotas novas `/ops`, `/undo` e `/hotels`; as rotas antigas (`PATCH`, `/swap`, `/refine`) viram invólucros finos do motor.

**Tech Stack:** Next.js 16 (App Router), React 19, TypeScript, zod 4, Vitest, AI SDK v7 + Gemini, SerpApi, OSM.

**Spec:** `docs/superpowers/specs/2026-12-09-motor-de-edicao-e-conversa-design.md` — este plano é a **entrega 1** (seção 6). Fora: noites/bases/datas/`cheaper` (entrega 2), conversa no servidor (3), gaveta do chat (4).

## Global Constraints

- Branch `refactor/viajante-experiente`; nada vai para a `main`.
- **Um único caminho altera conteúdo da viagem:** o motor. Exceção só para metadados de acesso (`shareToken`, dono), que passam pela mesma trava por viagem.
- **Lote atômico:** uma chamada de operações vira **uma** versão ou nada é salvo (erro de IA/busca, teto atingido ou parada no meio → nada muda).
- **Concorrência:** trava em memória por viagem (o app roda num processo só); toda operação informa `baseVersion`; desatualizada → conflito (HTTP 409 / evento de conflito), nada salvo.
- **Versões:** guarda as últimas **20** versões anteriores por viagem; desfazer restaura a anterior inteira (esqueleto, dias, lugares, perfil/regras).
- **Hospedagem gerada pelo código:** `Item.role` aceita `"lodging"` (opcional; viagens antigas válidas). Itens `lodging` não são editáveis na tela, só removíveis; trocar hotel os regenera. Café da manhã continua `role: "meal"` com título `BREAKFAST_TITLES[locale]` (já é do código).
- Prompts de dias (montar e refinar) **não** citam o nome do hotel nem check-in no texto.
- Campos novos de schema opcionais; viagens antigas carregam sem migração.
- pt e en mudam juntos (padrão `TEXT = { pt, en } satisfies Record<Locale, unknown>`; dicts `src/lib/i18n/dict/{pt,en}.ts`; mensagens de erro de API com entrada em `src/lib/i18n/api.ts`).
- Ler o guia relevante em `node_modules/next/dist/docs/` antes de mexer em `src/app/**` ou componentes (AGENTS.md).
- Sem dependências novas. Testes `npm test`; tipos `npm run typecheck`; lint `npm run lint` (0 erros).

## Review Focus

1. **Viagem antiga** (sem `version`, sem itens `lodging`, café reconhecido só pelo título) → a primeira operação funciona, a versão vira 1 e o desfazer volta ao estado antigo → teste na Task 5.
2. **Duas abas:** operação com `baseVersion` velha → 409, viagem e histórico intactos → teste nas Tasks 5 e 6.
3. **Falha no meio do lote** (2ª operação lança) → nada salvo, versão igual, sem entrada nova no histórico → teste na Task 5.
4. **Desfazer sem histórico** → erro claro (400 com mensagem localizada), não 500 → teste nas Tasks 5 e 6.
5. **Trocar hotel numa base com dias editados à mão** → só os itens `lodging` e o café mudam; os outros itens ficam idênticos → teste na Task 4.

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `src/lib/trip/schema.ts` | `Trip.version`, `Item.role` com `"lodging"` |
| `src/lib/trip/store.ts` | trava por viagem (`withTripLock`), histórico de versões |
| `src/lib/trip/lodging.ts` (novo) | gera/reconcilia check-in e café dos dias a partir do esqueleto |
| `src/lib/trip/build.ts`, `build.text.ts`, `refine.ts` | usar `reconcileLodging`; prompts sem nome de hotel |
| `src/lib/trip/engine/ops.ts` (novo) | `TripOpSchema`, tipos, rótulos das mudanças |
| `src/lib/trip/engine/apply.ts` (novo) | `applyOps` (dia + esqueleto), em memória |
| `src/lib/trip/engine/hotels.ts` (novo) | `searchHotels`, `findHotelByName` (para `pinHotel`) |
| `src/lib/trip/engine/service.ts` (novo) | `runOps`, `undoTrip`, `rememberPlaces` (trava, versão, histórico, checagens) |
| `src/lib/trip/edit.ts` | só o que o motor reaproveita (aplicação de edições de dia); some `restore` |
| `src/app/api/trips/[id]/ops/route.ts`, `undo/route.ts`, `hotels/route.ts` (novos) | rotas do motor |
| `src/app/api/trips/[id]/route.ts`, `swap/route.ts`, `refine/route.ts`, `share/route.ts` | invólucros / trava |
| `src/components/trip/TripView.tsx`, `ItemRow.tsx`, `SwapPanel.tsx`, `RefineDrawer.tsx`, dicts | chamar `/ops` e `/undo`; item `lodging` |

---

### Task 1: Versão da viagem, trava e histórico

**Files:**
- Modify: `src/lib/trip/schema.ts` (`TripSchema`, `ItemSchema`), `src/lib/trip/store.ts`
- Test: `src/lib/trip/store.test.ts`, `src/lib/trip/schema` (teste de parse onde já houver; senão em `store.test.ts`)

**Interfaces:**
- Produces:
  - `TripSchema.version: z.number().int().min(0).optional()` (ausente = 0); helper `tripVersion(trip: Trip): number` em `schema.ts`.
  - `ItemSchema.role: z.enum(["anchor", "secondary", "meal", "lodging"]).optional()`.
  - Em `store.ts`: `export const MAX_VERSIONS = 20;` e `export function withTripLock<T>(id: string, fn: () => Promise<T>): Promise<T>` (fila de promessas em memória por id; uma falha não trava a fila).
  - Métodos novos do store: `pushVersion(trip: Trip, meta: { source: "ui" | "chat" | "auto"; label: string }): Promise<void>` (guarda a viagem passada como versão anterior; mantém só as `MAX_VERSIONS` mais recentes), `popVersion(id: string): Promise<{ trip: Trip; label: string } | null>` (tira e devolve a mais recente), `versionCount(id: string): Promise<number>`.
  - Arquivos: `data/trips/versions/<id>/<version>.json` (cada um `{ trip, source, label, at }`); `remove(id)` também apaga a pasta de versões.

- [ ] **Step 1: Testes que falham** (`store.test.ts`, store em pasta temporária como os testes existentes):
  - `pushVersion` 22 vezes (viagens com `version` 0..21) → `versionCount === 20`; `popVersion` devolve a de `version` 21, depois 20.
  - `popVersion` sem histórico → `null`.
  - `remove(id)` apaga também as versões (`versionCount === 0` depois).
  - `withTripLock`: duas chamadas concorrentes no mesmo id rodam em série (a 2ª começa depois do fim da 1ª — registre a ordem num array); em ids diferentes podem se sobrepor; a 1ª lançando não impede a 2ª.
  - `TripSchema.parse` aceita viagem sem `version` e item com `role: "lodging"`; `tripVersion` de viagem sem campo é 0.
- [ ] **Step 2:** `npx vitest run src/lib/trip/store.test.ts` → FAIL.
- [ ] **Step 3:** Implementar (gravação atômica como `save` faz: temporário + `rename`).
- [ ] **Step 4:** → PASS; `npm run typecheck`.
- [ ] **Step 5: Commit** — `feat(trip): trip version, per-trip lock and version history`

---

### Task 2: Itens de hospedagem gerados pelo código

**Files:**
- Create: `src/lib/trip/lodging.ts`
- Modify: `src/lib/trip/build.ts` (onde monta os dias e o café, ~linha 759), `src/lib/trip/build.text.ts` (regras pt/en), `src/lib/trip/refine.ts` (regras pt/en)
- Test: `src/lib/trip/lodging.test.ts`, `src/lib/trip/build.test.ts`

**Interfaces:**
- Consumes: `chosenOf` (`dayview.ts`), `BREAKFAST_TITLES`, `isBreakfastTitle` (`meals.ts`), `withWalkTimes` (`build.ts`).
- Produces: `export function reconcileLodging(trip: Trip, baseIds?: string[]): Trip` — para cada base afetada (todas, sem `baseIds`), nos dias da viagem:
  - **check-in:** no primeiro dia cujo `base` é a base, um item `{ slot: "afternoon", role: "lodging", placeId: null, title, note, walkMinFromPrev: null }` com pt `Check-in: ${stay.name}` / en `Check-in: ${stay.name}` e nota pt `Hospedagem em ${area.name}.` / en `Staying in ${area.name}.`; posição: **primeiro** item do período `afternoon` (antes dos outros da tarde). Sem hotel escolhido → sem item. Item `lodging` antigo do mesmo dia é substituído; nos outros dias da base, removido.
  - **café:** nos dias `i > 0` cuja noite anterior foi nesta base (`days[i-1].base`), existe café (`role: "meal"`, título `BREAKFAST_TITLES[locale]`, slot `morning`, primeiro do dia) **se e só se** `stay.breakfast === true`; é acrescentado ou removido conforme (reconhecido pelo título, `isBreakfastTitle`).
  - Os demais itens ficam idênticos (mesmos objetos/valores); `near` das refeições é remapeado quando índices mudam (reaproveite a lógica de `remapMeals` de `edit.ts`, exportando-a); tempos a pé recalculados com `withWalkTimes`.
  - Viagem sem `frame` → devolve a mesma viagem.
- Regra nova nos prompts (montar dias e refinar), pt: `- Não escreva o nome do hotel nem fale de check-in nos textos: o código cuida da hospedagem.` en: `- Don't write the hotel's name or mention check-in in the texts: the code handles the lodging.`
- `buildTrip` chama `reconcileLodging(trip)` no fim (o café atual de `assignMeals` continua; o reconciliador só garante o check-in e a coerência).

- [ ] **Step 1: Testes que falham** (`lodging.test.ts`, viagem montada à mão com 2 bases e 4 dias):
  - sem itens de hospedagem → depois de `reconcileLodging`, dia 1 tem `Check-in: Hotel A` como 1º item da tarde, dia 3 (1º da base B) tem `Check-in: Hotel B`; dias 2 e 4 não têm check-in.
  - trocar o hotel escolhido da base A no frame e reconciliar `["a"]` → o check-in vira `Check-in: Hotel A2`; **todos os outros itens dos dias** (comparar `toEqual` dos itens não-`lodging` e não-café) ficam iguais; a base B não muda.
  - hotel novo com `breakfast: true` → dia 2 ganha café no topo; hotel sem café → o café do dia 2 some.
  - item de refeição com `near` apontando para uma âncora continua apontando para a mesma âncora depois da inserção.
  - viagem em inglês (`lang: "en"`) → título do café em inglês; nota do check-in em inglês.
  - viagem sem `frame` → mesma referência devolvida.
  - `build.test.ts`: viagem gerada tem check-in no 1º dia de cada base; o prompt dos dias contém a regra nova (pt e en).
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npx vitest run src/lib/trip` → PASS.
- [ ] **Step 5: Commit** — `feat(trip): lodging items generated from the trip outline`

---

### Task 3: Catálogo de operações e operações de dia

**Files:**
- Create: `src/lib/trip/engine/ops.ts`, `src/lib/trip/engine/apply.ts`
- Modify: `src/lib/trip/edit.ts` (tirar `restore`; exportar o que o motor usa), `src/lib/trip/edit.test.ts`
- Test: `src/lib/trip/engine/apply.test.ts`

**Interfaces:**
- Consumes: `TripEditSchema`/`applyTripEdit` (`edit.ts`), `applySwap` (`swap.ts`), `refineTrip`/`RefineRequestSchema` (`refine.ts`).
- Produces (`ops.ts`):
  ```ts
  export const TripOpSchema = z.discriminatedUnion("kind", [
    ...TripEditSchema.options,                       // moveItem, moveToDay, updateItem, removeItem, addItem, updateDay, swapDays, renameTrip, addRule, removeRule (sem restore)
    z.object({ kind: z.literal("swapStop"), day: DayNum, index: ItemIdx, placeId: z.string().max(80), why: z.string().max(400).default(""), tip: z.string().max(300).optional(), durationMin: z.number().int().min(10).max(480).optional() }),
    z.object({ kind: z.literal("refineDays"), day: DayNum.optional(), instruction: z.string().trim().min(2).max(400) }),
    // operações de esqueleto: Task 4
  ]);
  export type TripOp = z.infer<typeof TripOpSchema>;
  export type OpChange = { kind: TripOp["kind"]; label: string };   // rótulo curto no idioma da viagem
  export class TripOpError extends Error {}
  export const LONG_OPS: ReadonlySet<TripOp["kind"]>;              // operações que usam IA/busca: refineDays, setArea, setStayType, pinHotel (Task 4 completa)
  ```
- Produces (`apply.ts`):
  ```ts
  export type OpContext = { model?: LanguageModel; fetchImpl?: typeof fetch; signal?: AbortSignal; cacheDir?: string; usageFile?: string; onProgress?: (e: { op: number; message: string }) => void };
  export async function applyOps(trip: Trip, ops: TripOp[], ctx: OpContext): Promise<{ trip: Trip; changes: OpChange[]; summary?: string }>;
  ```
  - Aplica em sequência sobre a viagem em memória; qualquer erro (`TripEditError`, `SwapError`, `RefineError`, erro de modelo) propaga e nada do lote é devolvido.
  - `swapStop`: o `placeId` precisa existir em `trip.places` (senão `TripOpError` com a mensagem de "não é uma opção"); usa `applySwap`.
  - `refineDays`: `day` presente = escopo dia, ausente = viagem (comportamento atual do `/refine`); precisa de `ctx.model` (senão `TripOpError`); `summary` do resultado vai no retorno.
  - `ctx.signal` abortado antes ou entre operações → lança.
  - Rótulos pt/en por tipo (ex.: pt `Parada trocada no dia ${day}.`, `Dia ${day} ajustado.`, `Regra adicionada.`); um `OpChange` por operação.
- `edit.ts` exporta `DayNum`, `ItemIdx` e `remapMeals` (usados pelo motor e pela Task 2).
- `edit.ts`: `restore` sai do `TripEditSchema` e de `applyTripEdit` (o desfazer passa a ser do motor); os testes de `restore` saem.

- [ ] **Step 1: Testes que falham** (`apply.test.ts`):
  - lote `[addItem, renameTrip]` → viagem com o item e o título novos; `changes` com 2 rótulos.
  - lote cuja 2ª operação é inválida (`removeItem` de índice inexistente) → `applyOps` rejeita e a viagem passada não foi modificada (objeto original intacto).
  - `swapStop` com `placeId` desconhecido → rejeita com `TripOpError`; com lugar do catálogo → item trocado.
  - `refineDays` sem `ctx.model` → `TripOpError`; com modelo simulado (padrão dos testes de `refine.test.ts`) → dia refeito e `summary` devolvido.
  - `ctx.signal` já abortado → rejeita sem aplicar.
  - `TripOpSchema.safeParse({ kind: "restore", ... })` → falha.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npx vitest run src/lib/trip` → PASS.
- [ ] **Step 5: Commit** — `feat(engine): typed trip operations for days, applied as an atomic batch`

---

### Task 4: Operações de esqueleto e hotéis

**Files:**
- Create: `src/lib/trip/engine/hotels.ts`
- Modify: `src/lib/trip/engine/ops.ts`, `src/lib/trip/engine/apply.ts`
- Test: `src/lib/trip/engine/hotels.test.ts`, `src/lib/trip/engine/apply.test.ts`

**Interfaces:**
- Consumes: `adjustFrame`, `FrameChangeError` (`frame/adjust.ts`), `findStays` (`sources/stays.ts`), `geocode` (`tools/geocode.ts`), `parkingNeed` (`traveler-rules.ts`), `reconcileLodging` (Task 2), `checkInDates`/`addDays` (`frame/build.ts`).
- Produces (operações novas no `TripOpSchema`):
  - `{ kind: "setHotel", base: string, area: number | string, stay: number | string }` → `adjustFrame` `chooseStay`.
  - `{ kind: "setArea", base: string, area: number | string }` → `chooseArea` (pode buscar hotéis do bairro).
  - `{ kind: "setCar", base: string, use: boolean }` → `car`.
  - `{ kind: "setFlight", option: number | "cheapest" | "best" }` → `chooseFlight`.
  - `{ kind: "setStayType", type: LodgingType }` → `stayType`.
  - `{ kind: "pinHotel", base: string, name: string (2..120) }` → `findHotelByName`; o hotel achado entra como **primeiro** da lista do bairro escolhido (a lista continua com no máximo 3; sai o último) e vira o escolhido; orçamento refeito com `frameBudget`.
  - Depois de qualquer uma: `frame.status` continua `"approved"` (o `adjustFrame` devolve `draft`; o motor reaprova) e `reconcileLodging` roda nas bases afetadas (`setHotel`/`setArea`/`pinHotel` → a base; `setStayType` → todas; `setCar`/`setFlight` → nenhuma).
  - Viagem sem `frame` → `TripOpError` (mensagem pt `Esta viagem não tem esqueleto para ajustar.` / en `This trip has no outline to adjust.`).
- Produces (`hotels.ts`):
  ```ts
  export async function searchHotels(trip: Trip, q: { base: string; query?: string }, ctx: OpContext): Promise<Stay[]>;   // só lê; datas reais da base, grupo, tipo, café e parkingNeed da base
  export async function findHotelByName(trip: Trip, baseId: string, name: string, ctx: OpContext): Promise<Stay>;       // Google Hotels pelo nome perto da base; escolhe o resultado cujo nome dobrado (sem acento/caixa) contém o pedido ou é contido por ele; sem resultado → geocode `${name}, ${base.name}` → Stay { name, latitude, longitude, amenities: [], source: "estimate" }; nada → TripOpError pt `Não achei o hotel "${name}" em ${base}.` / en `I couldn't find the hotel "${name}" in ${base}.`
  ```
- `LONG_OPS` passa a conter `setArea`, `setStayType`, `pinHotel` além de `refineDays`.

- [ ] **Step 1: Testes que falham** (frame e viagem de fixture; SerpApi/OSM/geocode simulados por `fetchImpl`, como em `stays.test.ts`/`adjust.test.ts`):
  - `setHotel` para o 2º hotel do bairro → `chosenStay === 1`, `frame.status === "approved"`, check-in do 1º dia da base com o nome novo, **itens não-hospedagem dos dias da base idênticos** (Review Focus 5), orçamento diferente do anterior quando a diária muda.
  - `setCar` → `car.perBase[id].use` muda; dias idênticos.
  - `setFlight "cheapest"` → `flights.chosen` aponta a opção mais barata.
  - `pinHotel` "Hotel Luganodante" com Google simulado devolvendo-o → vira escolhido, é o 1º da lista, lista ≤ 3, check-in com o nome; com Google vazio e geocode simulado → hotel `source: "estimate"` com coordenadas; com tudo vazio → `TripOpError` com a mensagem pt.
  - `searchHotels` repassa `parking: "nearby"` quando a base tem carro (verifique pela chamada Overpass simulada, como na entrega anterior) e devolve hotéis sem alterar a viagem.
  - operação de esqueleto numa viagem sem `frame` → `TripOpError`.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npx vitest run src/lib/trip src/lib/frame` → PASS.
- [ ] **Step 5: Commit** — `feat(engine): outline operations (hotel, area, car, flight, stay type, pin hotel by name)`

---

### Task 5: Serviço do motor — versão, histórico, desfazer

**Files:**
- Create: `src/lib/trip/engine/service.ts`
- Test: `src/lib/trip/engine/service.test.ts`

**Interfaces:**
- Consumes: `withTripLock`, store `get/save/pushVersion/popVersion` (Task 1), `applyOps` (Tasks 3–4), `checkTrip` (`checks.ts`), `tripVersion`.
- Produces:
  ```ts
  export class TripConflictError extends Error { constructor(public current: number) }
  export class NoHistoryError extends Error {}
  export type RunResult = { trip: Trip; changes: OpChange[]; findings: Finding[]; summary?: string };
  export async function runOps(o: { store: TripStore; tripId: string; baseVersion: number; ops: TripOp[]; source: "ui" | "chat" | "auto"; ctx: OpContext }): Promise<RunResult>;
  export async function undoTrip(o: { store: TripStore; tripId: string; baseVersion: number }): Promise<{ trip: Trip; label: string }>;
  export async function rememberPlaces(o: { store: TripStore; tripId: string; places: Place[] }): Promise<void>;   // só acrescenta ao catálogo; sem versão nova, sem histórico
  export async function updateTripMeta(o: { store: TripStore; tripId: string; patch: Partial<Pick<Trip, "shareToken">> }): Promise<Trip>; // metadados de acesso sob a trava
  ```
  - `runOps`: dentro de `withTripLock(tripId)`: carrega; `tripVersion(trip) !== baseVersion` → `TripConflictError`; `applyOps`; `pushVersion(viagemAnterior, { source, label: changes.map(c => c.label).join(" ") })`; salva a nova com `version = baseVersion + 1`; devolve com `findings = checkTrip(nova, locale)`. Erro em qualquer ponto antes do `save` → nada gravado (nem histórico).
  - `undoTrip`: dentro da trava: conflito como acima; `popVersion` → `null` → `NoHistoryError` (pt `Não há o que desfazer.` / en `Nothing to undo.`); salva o conteúdo restaurado com `version = atual + 1` (sem empilhar a desfeita: não há refazer).
  - Viagem inexistente → `TripOpError` (pt `Viagem não encontrada.` / en `Trip not found.`).

- [ ] **Step 1: Testes que falham** (store em pasta temporária):
  - viagem antiga sem `version` → `runOps(baseVersion 0, [renameTrip])` → `version 1`, `versionCount 1`; `undoTrip(baseVersion 1)` → título antigo, `version 2`, `versionCount 0` (Review Focus 1).
  - `runOps` com `baseVersion` 0 numa viagem em `version 3` → `TripConflictError`, arquivo e histórico intactos (Review Focus 2).
  - lote com a 2ª operação inválida → rejeita; `version` e `versionCount` iguais aos de antes (Review Focus 3).
  - `undoTrip` sem histórico → `NoHistoryError` (Review Focus 4).
  - duas `runOps` concorrentes com o mesmo `baseVersion` → uma vence, a outra `TripConflictError`.
  - `findings` presentes no resultado (viagem com lugar fechado no dia → achado `closedDay`).
  - `rememberPlaces` acrescenta lugares sem mudar `version` nem histórico.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** → PASS; `npm run typecheck`.
- [ ] **Step 5: Commit** — `feat(engine): versioned, atomic trip operations with undo`

---

### Task 6: Rotas do motor e invólucros

**Files:**
- Create: `src/app/api/trips/[id]/ops/route.ts`, `src/app/api/trips/[id]/undo/route.ts`, `src/app/api/trips/[id]/hotels/route.ts`
- Modify: `src/app/api/trips/[id]/route.ts` (PATCH), `src/app/api/trips/[id]/swap/route.ts`, `src/app/api/trips/[id]/refine/route.ts`, `src/app/api/trips/[id]/share/route.ts`, `src/lib/i18n/api.ts`
- Test: `route.test.ts` ao lado de cada rota nova; `src/app/api/trips/[id]/route.test.ts` existente

**Interfaces:**
- Consumes: `runOps`, `undoTrip`, `rememberPlaces`, `updateTripMeta`, `TripConflictError`, `NoHistoryError`, `TripOpError`, `TripOpSchema`, `LONG_OPS`, `searchHotels` (Tasks 3–5); `ndjsonStream` (`ndjson.ts`); padrão de auth/limite das rotas atuais (`requireApiUser`, `canEditTrip`, `swapLimiter`).
- Produces:
  - `POST /api/trips/[id]/ops` corpo `{ baseVersion: number, ops: TripOp[] (1..10) }`. Antes de abrir o fluxo: auth, acesso, parse (400), versão atual ≠ `baseVersion` → **409** `{ error, version }`. Resposta ndjson: `{ type: "progress", message }`…, fim `{ type: "done", trip, changes, findings, summary? }` ou `{ type: "error", error, conflict?: true }`. Operações em `LONG_OPS` exigem `GOOGLE_GENERATIVE_AI_API_KEY` quando usam modelo (como `/refine`). `maxDuration` 240.
  - `POST /api/trips/[id]/undo` corpo `{ baseVersion }` → 200 `{ trip, label }` | 409 `{ error, version }` | 400 `{ error }` (sem histórico).
  - `GET /api/trips/[id]/hotels?base=<id>&q=<texto opcional>` → `{ stays }`.
  - Invólucros (mesmas respostas de hoje para a tela não quebrar): `PATCH` → `runOps` com a edição como operação (`baseVersion` opcional no corpo via campo `baseVersion`; ausente = versão atual, sem checagem); `/swap` `PUT` → `swapStop`; `/swap` `POST` → sugestões + `rememberPlaces` (em vez de `store.save`); `/refine` → `refineDays`. `/share` grava o token via `updateTripMeta`.
  - Mensagens novas (conflito: pt `A viagem mudou em outra aba. Recarregue para continuar.` / en `The trip changed in another tab. Reload to continue.`; e as dos erros do motor) com entrada em `i18n/api.ts`.

- [ ] **Step 1: Ler** o guia de route handlers em `node_modules/next/dist/docs/`.
- [ ] **Step 2: Testes que falham:**
  - `/ops` com `renameTrip` e `baseVersion` certo → evento `done` com `trip.version === 1`; com `baseVersion` errado → 409 com `version` atual (Review Focus 2); corpo inválido → 400; sem acesso → 404.
  - `/undo` depois de um `/ops` → 200 e título antigo; sem histórico → 400 com a mensagem localizada (Review Focus 4).
  - `PATCH` com uma edição (sem `baseVersion`) continua respondendo a viagem como hoje e agora incrementa `version` e cria histórico.
  - `/swap` `POST` continua devolvendo opções e acrescenta lugares sem mudar `version`.
  - `/hotels?base=…` devolve `stays` (SerpApi simulada) e não altera a viagem.
- [ ] **Step 3:** rodar → FAIL.
- [ ] **Step 4:** Implementar.
- [ ] **Step 5:** `npx vitest run src/app/api/trips` → PASS; `npm test` inteiro → PASS.
- [ ] **Step 6: Commit** — `feat(api): ops, undo and hotels routes; old edit routes go through the engine`

---

### Task 7: Tela usando o motor

**Files:**
- Modify: `src/components/trip/TripView.tsx` (`patchTrip`, desfazer, `undoTripRef`), `src/components/trip/SwapPanel.tsx`, `src/components/trip/RefineDrawer.tsx`, `src/components/trip/ItemRow.tsx`, dicts pt/en
- Test: verificação manual no navegador (projeto sem testes de componente); `npm run typecheck`, `npm run lint`

**Interfaces:**
- Consumes: rotas da Task 6; `readNdjson` (`ndjson.ts`).
- Produces:
  - `patchTrip(edit, toastMsg, allowUndo)` mantém a assinatura, mas chama `POST /ops` com `{ baseVersion: trip.version ?? 0, ops: [edit] }`, lendo o ndjson; `done` → `setTrip(trip)`.
  - Desfazer (botão do aviso) chama `POST /undo` com `baseVersion`; `undoTripRef` e o envio de `restore` somem. Depois de trocar parada (`SwapPanel`) e de ajustar (`RefineDrawer`), o aviso também oferece desfazer (pelo servidor).
  - Conflito (409 ou evento com `conflict`) → aviso com a mensagem do servidor e a viagem é recarregada (`GET` da viagem ou `router.refresh()`, o que a página já usa).
  - Item `role: "lodging"`: aparece como linha discreta de hospedagem (sem botões de editar/trocar; com remover), chave nova nos dicts se precisar (`item.lodging`).

- [ ] **Step 1: Ler** o guia de componentes cliente em `node_modules/next/dist/docs/`.
- [ ] **Step 2:** Implementar.
- [ ] **Step 3:** `npm run typecheck`, `npm run lint` (0 erros), `npm test` → PASS.
- [ ] **Step 4: Verificar no app** (`npm run dev` em segundo plano; usar uma **cópia** de uma viagem local e apagá-la no fim): editar um item → recarregar → continua; desfazer → volta; trocar parada e desfazer; abrir a viagem em duas abas, editar numa e depois na outra → aviso de conflito e recarga; viagem com check-in mostra a linha de hospedagem sem botão de editar.
- [ ] **Step 5: Commit** — `feat(trip): trip page edits and undo go through the engine`

---

## Fora deste plano (entregas seguintes)

- `setNights`, `addBase`, `removeBase`, `replaceBase`, `setDates`, `cheaper`, `frameCustom` (estruturais, com raio de impacto) e os controles diretos na Logística — **entrega 2**. (`cheaper` saiu da lista desta entrega porque replaneja bases — decisão do Claude.)
- Conversa única no servidor, rascunho desde a entrevista, estágios — **entrega 3**.
- Gaveta da conversa substituindo o "Ajustar viagem"; remoção das rotas antigas — **entrega 4**.
