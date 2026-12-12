# Motor de edição — Entrega 2 — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mudar cidades, noites e datas de uma viagem pronta refazendo só os dias afetados, e editar hotel, bairro, carro, noites e voo direto na Logística, sem esperar a IA, com desfazer.

**Architecture:** A geração de dias sai de dentro de `buildTrip` para `generateDays` (vale para um subconjunto de dias). Um reconciliador (`reconcileDays`) compara o plano de dias antigo com o novo (`dayPlan`), mantém os dias que continuam valendo e gera só os que faltam. Operações estruturais novas no motor (`setNights`, `addBase`, `removeBase`, `replaceBase`, `setDates`, `cheaper`, `frameCustom`) mudam o esqueleto e chamam o reconciliador. A Logística ganha controles que mandam operações para `/ops`.

**Tech Stack:** Next.js 16 (App Router), React 19, TypeScript, zod 4, Vitest, AI SDK v7 + Gemini, SerpApi, OSM.

**Spec:** `docs/superpowers/specs/2026-12-09-motor-de-edicao-e-conversa-design.md` — **entrega 2** (seção 6), tabela de raio de impacto (5.3), regras de funcionamento (6.1). A entrega 1 já está no branch (motor, versões, desfazer, itens de hospedagem, `/ops`, `/undo`, `/hotels`).

## Global Constraints

- Branch `refactor/viajante-experiente`; nada vai para a `main`.
- Todo conteúdo da viagem muda só pelo motor (`runOps`); lote atômico (falha de IA/busca no meio → nada salvo); `baseVersion` em toda operação; conflito → 409.
- **Raio de impacto (spec 5.3):** noites → acrescenta/corta dias **no fim da estadia daquela base**, o resto fica; remover base → os dias dela saem; adicionar/trocar base → só os dias daquela base são gerados; datas/duração → acrescenta/corta nas pontas. **Dias de bases não afetadas e edições manuais neles nunca são tocados.**
- Viagem com no máximo `MAX_DAYS` (14) dias.
- Itens `lodging` continuam gerados pelo código (`reconcileLodging`); só removíveis.
- Uma operação demorada por lote (`LONG_OPS`); operações que geram dias ou chamam a planejadora exigem modelo.
- Campos novos de schema opcionais; viagens antigas carregam.
- pt e en mudam juntos; erros de API com entrada em `src/lib/i18n/api.ts`.
- Ler o guia relevante em `node_modules/next/dist/docs/` antes de mexer em `src/app/**` ou componentes.
- Sem dependências novas. `npm test`, `npm run typecheck`, `npm run lint` (0 erros).
- Código do worktree `fix_text_box_skeleton` (`src/lib/trip/bases.ts`) é **referência**: pode ser copiado e adaptado, revisado como código novo; o worktree não é alterado.

## Review Focus

1. **Diminuir noites de uma base com dias editados à mão** → os primeiros dias da base ficam idênticos; somem só os do fim → teste na Task 3.
2. **Falha da IA ao gerar os dias novos** (operação estrutural) → nada salvo, versão igual → teste na Task 5.
3. **Viagem sem esqueleto** recebendo operação estrutural → erro claro (`TripOpError`), não 500 → teste na Task 5.
4. **Datas que passam de 14 dias** → viagem fica com 14, com aviso nas notas do esqueleto (comportamento atual de `changeDates`), dias excedentes não gerados → teste na Task 5.
5. **Adicionar/trocar para uma cidade que já é base** → erro claro, nada muda → teste na Task 4.

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `src/lib/trip/engine/hotels.ts` | pedido só com palavras genéricas não casa |
| `src/components/trip/ItemRow.tsx` (e onde o arrastar entre dias é tratado) | hospedagem não arrasta |
| `src/lib/trip/build.ts` | `generateDays` extraído; `buildTrip` passa a usá-lo |
| `src/lib/trip/engine/days.ts` (novo) | `partitionDays`, `reconcileDays` |
| `src/lib/frame/single-base.ts` (novo) | `planSingleBase` (uma cidade nova: bairros, hotéis, trechos, carro) |
| `src/lib/trip/engine/ops.ts`, `apply.ts` | operações estruturais |
| `src/app/api/trips/[id]/ops/route.ts` | modelo/prazo para operações estruturais |
| `src/components/trip/Logistics.tsx` (+ componentes pequenos novos se precisar), `TripView.tsx`, dicts | controles diretos e progresso |

---

### Task 1: Pendências da entrega 1

**Files:**
- Modify: `src/lib/trip/engine/hotels.ts`, `src/components/trip/ItemRow.tsx` (e o componente que trata o arrastar entre dias, se for outro)
- Test: `src/lib/trip/engine/hotels.test.ts`

**Interfaces:**
- Produces: `findHotelByName` rejeita (`TripOpError` de "não achei") um pedido cujas palavras, tiradas as genéricas e o nome da cidade, ficam vazias **e** que não tem nenhuma palavra além de genéricas (ex.: "Hotel", "Hotel Lugano" numa base Lugano, "Pousada").

- [ ] **Step 1: Testes que falham:** `findHotelByName(trip, base, "Hotel")` com resultados ["Hotel Lugano Centro", "Hotel Splendide"] → `TripOpError`; "Pousada" → `TripOpError`; "Hotel Lugano" numa base Lugano → `TripOpError`; "Hotel Splendide" continua achando "Hotel Splendide".
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** → PASS.
- [ ] **Step 5:** Item `role: "lodging"` não pode ser arrastado para outro dia nem reordenado na tela (sem alça/controle de arrastar e sem botões de mover; vizinhos não trocam de lugar com ele). `npm run typecheck`, `npm run lint`.
- [ ] **Step 6: Commit** — `fix(engine): generic hotel names don't match; lodging rows can't be dragged`

---

### Task 2: `generateDays` — gerar só alguns dias

**Files:**
- Modify: `src/lib/trip/build.ts`
- Test: `src/lib/trip/build.test.ts`

**Interfaces:**
- Consumes: `dayPlan`, `PlannedDay` (`days.ts`), o pipeline atual de `buildTrip` (atrações por base, comida, plano em blocos, conferência dos itens, refeições, tempos a pé).
- Produces:
  ```ts
  export async function generateDays(opts: {
    profile: TravelerProfile; frame: TripFrame;            // esqueleto aprovado
    planned: PlannedDay[];                                  // só os dias a gerar (n e base finais)
    existing?: { days: Day[]; places: Place[] };            // dias que ficam: seus lugares contam como usados (não repetir) e o catálogo é reaproveitado
    model: LanguageModel; fetchImpl?: typeof fetch; now?: Date; userTexts?: string[];
    placesBudgetMs?: number; cacheDir?: string; usageFile?: string; signal?: AbortSignal;
    onProgress?: (e: ProgressEvent) => void;
  }): Promise<{ days: Day[]; places: Place[] }>;            // places = catálogo completo (existente + novos)
  ```
  - Busca atrações/comida **só das bases** dos dias em `planned`; não repete lugar já usado em `existing.days`; dias saem com `n`, `base` e `type` do `planned`.
  - `buildTrip` passa a chamar `generateDays` para todos os dias e continua montando o resto (visão geral, custos, título, clima) como hoje — **comportamento de `buildTrip` inalterado** (os testes atuais de `build.test.ts` passam sem mudança de expectativa).
  - `signal` é repassado às buscas e ao modelo (aborta).

- [ ] **Step 1: Testes que falham** (mesmo padrão de simulação de `build.test.ts`):
  - `generateDays` com `planned` = só os dias da base B de um esqueleto de 2 bases → devolve exatamente esses dias, com os `n` pedidos; não faz busca de atrações da base A (verifique pelas chamadas simuladas).
  - lugar usado em `existing.days` não aparece nos dias gerados.
  - `signal` abortado → rejeita.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** Extrair; `buildTrip` reaproveita.
- [ ] **Step 4:** `npx vitest run src/lib/trip/build.test.ts` → PASS (antigos e novos); `npm test`.
- [ ] **Step 5: Commit** — `refactor(trip): generateDays builds any subset of days; buildTrip uses it`

---

### Task 3: Reconciliar dias depois de mudar o esqueleto

**Files:**
- Create: `src/lib/trip/engine/days.ts`
- Test: `src/lib/trip/engine/days.test.ts`

**Interfaces:**
- Consumes: `dayPlan` (`days.ts`), `generateDays` (Task 2), `reconcileLodging` (`lodging.ts`), `withWalkTimes`.
- Produces:
  ```ts
  export function partitionDays(oldDays: Day[], next: PlannedDay[]): { kept: Map<number, Day>; toGenerate: PlannedDay[] };
  export async function reconcileDays(trip: Trip, nextFrame: TripFrame, ctx: OpContext): Promise<Trip>;   // perfil vem de trip.profile; userTexts = []; progresso do generateDays repassado como ctx.onProgress({ op, message })
  ```
  - `partitionDays` (ponto de partida: a função de mesmo nome em `bases.ts` do worktree): para cada base, os dias antigos dela são reaproveitados **na ordem**, casando por `base` e por "é deslocamento" (`type === "travel"`); o dia da volta (último, `travel`) casa com o último antigo se a base for a mesma. Dias reaproveitados recebem o `n` novo. O que não casa vai para `toGenerate`. Resultado: diminuir noites corta os **últimos** dias normais da base; aumentar acrescenta no fim.
  - `reconcileDays`: `dayPlan(nextFrame)` → `partitionDays` → `generateDays` só para `toGenerate` (sem dias a gerar, não chama modelo) → junta em ordem de `n` → `reconcileLodging` da viagem inteira → viagem com `frame: nextFrame`, `days`, `places`. Precisa de `ctx.model` quando há dias a gerar (senão `TripOpError`).
  - Puro em relação à entrada (não muta `trip`).

- [ ] **Step 1: Testes que falham** (`generateDays` simulado com `vi.mock`/injeção — escolha a forma; o teste afirma quais `PlannedDay` foram pedidos):
  - base A 3→2 noites (a última base ganha 1): dias da base A 1..3 viram 1..2 com **os mesmos itens dos dias 1 e 2 antigos** (Review Focus 1); a base seguinte ganha 1 dia gerado no fim da estadia dela; nada mais gerado.
  - base A 2→3 noites (a última perde 1): 1 dia normal gerado no fim da base A; a última base perde seu último dia normal; o dia da volta fica.
  - remover a base B (a anterior herda as noites, como `adjustFrame` faz): dias da B somem; dias gerados só onde a herdeira ganhou.
  - nada mudou no plano → nenhum dia gerado, dias idênticos, modelo não chamado.
  - sem `ctx.model` e com dia a gerar → `TripOpError`.
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** — `feat(engine): reconcile days after an outline change, generating only what's new`

---

### Task 4: Planejar uma cidade só

**Files:**
- Create: `src/lib/frame/single-base.ts`
- Test: `src/lib/frame/single-base.test.ts`

**Interfaces:**
- Consumes: `runPlanner`/padrões de `frame/build.ts`, `searchStaysFor`, `toBase`, `toLeg`, `checkInDates`, `freshId`, `frameBudget`, `parkingNeed`, regras de `fixFramePlan` aplicáveis (distância máxima do destino, carro só se `carAllowed`).
- Produces:
  ```ts
  export async function planSingleBase(o: {
    frame: TripFrame; profile: TravelerProfile; userTexts: string[];
    name: string; nights: number;
    at: number;              // posição da nova base
    replace?: boolean;       // true = substitui a base em `at` (mantém as noites dela)
    model: LanguageModel; fetchImpl?: typeof fetch; signal?: AbortSignal; deadlineMs?: number; cacheDir?: string; usageFile?: string;
  }): Promise<TripFrame>;    // esqueleto aprovado-ou-não igual ao de entrada no status; só a base nova, seus 2 trechos vizinhos e o orçamento mudam
  ```
  - A planejadora recebe um pedido de **uma** base (bairros com coordenadas, por que, âncoras, bate-voltas, carro, trecho de chegada e de saída), com o dossiê (`buildBrief` com o esqueleto) — ponto de partida: `planSingleBase` em `bases.ts` do worktree.
  - Cidade igual a uma base existente (comparação `same`) → `FrameChangeError` (pt `"${nome}" já é uma base da viagem.` / en `"${name}" is already a base on this trip.`). Cidade fora do raio do destino (`AREA_MAX_KM`) → `FrameChangeError` com a mensagem de distância já existente em `rules.ts`.
  - Total de noites fecha: `replace` mantém as noites da base trocada; inserir (`replace` falso) tira as noites das outras como `shiftNights` faz (a base nova fica com `nights`).
  - Hotéis buscados só para a base nova (com `parkingNeed`); bases existentes intactas (mesmos objetos/valores).

- [ ] **Step 1: Testes que falham** (planejadora e buscas simuladas):
  - trocar a base 2 de 3 por "Lugano" → bases 1 e 3 iguais às de antes (`toEqual`), a 2 é Lugano com as noites da antiga, trechos 1→2 e 2→3 novos, os outros iguais.
  - inserir "Como" com 2 noites depois da base 1 → 4 bases, soma das noites igual à de antes.
  - cidade que já é base → `FrameChangeError` com a mensagem pt (Review Focus 5).
  - base nova com carro → busca de hotel pede estacionamento (chamada Overpass simulada).
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** — `feat(frame): plan a single new or replacement base without touching the others`

---

### Task 5: Operações estruturais no motor

**Files:**
- Modify: `src/lib/trip/engine/ops.ts`, `src/lib/trip/engine/apply.ts`, `src/app/api/trips/[id]/ops/route.ts`, `src/lib/i18n/api.ts`
- Test: `src/lib/trip/engine/apply.test.ts`, `src/app/api/trips/[id]/ops/route.test.ts`

**Interfaces:**
- Consumes: `adjustFrame` (`nights`, `removeBase`, `dates`, `cheaper`, `custom`), `planSingleBase` (Task 4), `reconcileDays` (Task 3).
- Produces (novas no `TripOpSchema`; rótulos pt/en na tabela tipada):
  - `{ kind: "setNights", base: string, nights: int 1..13 }` → `adjustFrame nights` + `reconcileDays`.
  - `{ kind: "removeBase", base: string }` → `adjustFrame removeBase` + `reconcileDays`.
  - `{ kind: "addBase", name: string 2..80, nights: int 1..13, after: string }` → `planSingleBase` (inserir depois de `after`) + `reconcileDays`.
  - `{ kind: "replaceBase", base: string, name: string 2..80 }` → `planSingleBase({ replace: true })` + `reconcileDays`.
  - `{ kind: "setDates", start: "AAAA-MM-DD", end: "AAAA-MM-DD" }` → `adjustFrame dates` + `reconcileDays`.
  - `{ kind: "cheaper" }`, `{ kind: "frameCustom", instruction: string 3..300 }` → `adjustFrame cheaper/custom` + `reconcileDays`.
  - Todas: esqueleto volta a `approved`; `FrameChangeError` → `TripOpError`; viagem sem `frame` → `TripOpError` (Review Focus 3).
  - `LONG_OPS` inclui todas as 7. Exigem modelo (rota passa `plannerModel` e exige a chave): `refineDays`, `setNights`, `removeBase`, `addBase`, `replaceBase`, `setDates`, `cheaper`, `frameCustom` — exporte esse conjunto como `MODEL_OPS` em `ops.ts` e use-o na rota no lugar do teste fixo de `refineDays`.
  - Rota `/ops`: `maxDuration` 800; prazo (`AbortSignal.timeout`) 780 000 ms quando o lote tem operação estrutural, 230 000 ms nos outros casos.

- [ ] **Step 1: Testes que falham** (planejadora e `generateDays` simulados):
  - `setNights` numa viagem pronta → `frame.bases[i].nights` novo, `status "approved"`, dias conforme a Task 3, versão +1 via `runOps`.
  - `removeBase` da última base restante → `TripOpError` com a mensagem de "única base".
  - `addBase "Como"` → base nova, dias só dela gerados, dias das outras bases idênticos.
  - `setDates` para 20 dias → viagem com 14 dias e nota de teto no esqueleto (Review Focus 4).
  - geração dos dias falha (mock rejeita) → `runOps` rejeita; versão e histórico iguais (Review Focus 2).
  - viagem sem `frame` + `setNights` → `TripOpError`.
  - rota: lote `[setNights]` sem chave de API → 500 com a mensagem de chave (como `refineDays`); `[setNights, addBase]` → 400 "uma operação demorada por vez".
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** `npx vitest run src/lib/trip src/app/api/trips` → PASS; `npm test`.
- [ ] **Step 5: Commit** — `feat(engine): structural outline operations regenerate only the affected days`

---

### Task 6: Controles diretos na Logística

**Files:**
- Modify: `src/components/trip/Logistics.tsx` (extrair blocos para componentes pequenos em `src/components/trip/logistics/` se o arquivo passar de ~450 linhas), `src/components/trip/TripView.tsx`, dicts pt/en
- Test: verificação manual no navegador; `npm run typecheck`, `npm run lint`, `npm test`

**Interfaces:**
- Consumes: `POST /ops` (via o `patchTrip`/trava de escrita de `TripView`), `GET /api/trips/[id]/hotels?base=&q=`, `chosenOf`, `tripVersion`.
- Produces (cada base, no bloco de hospedagem da Logística; tudo escondido em `readOnly`/impressão; desabilitado com `busy`):
  - **Hotel:** lista dos hotéis do bairro escolhido (nome, diária, nota, selo de estacionamento quando a base tem carro) com "Escolher" → `setHotel`.
  - **Bairro:** seletor entre os bairros da base → `setArea`.
  - **Buscar hotel pelo nome:** campo + "Buscar" → `GET /hotels?base&q` mostra até 5 resultados (mesmas informações) com "Fixar" → `pinHotel { base, name: resultado.name }`.
  - **Carro:** liga/desliga por base → `setCar` (escondido quando o perfil diz que ninguém dirige).
  - **Noites:** − / + por base → `setNights` (desabilitado nos limites; mostra o progresso enquanto gera dias).
  - **Voo:** escolher entre as opções buscadas → `setFlight`.
  - Operação demorada mostra a mensagem de progresso do ndjson (`{ type: "progress", message }`) no aviso enquanto roda; ao terminar, aviso com "desfazer" como as outras edições.
  - Chaves novas nos dicts pt/en (ex.: `logistics.choose`, `logistics.pin`, `logistics.search`, `logistics.searchPlaceholder`, `logistics.nights`, `logistics.car`, `logistics.area`, `logistics.flightChoose`, `logistics.working`).

- [ ] **Step 1: Ler** o guia de componentes cliente em `node_modules/next/dist/docs/`.
- [ ] **Step 2:** Implementar.
- [ ] **Step 3:** `npm run typecheck`, `npm run lint` (0 erros), `npm test`.
- [ ] **Step 4: Verificar no app** (`npm run dev`; **cópia** de uma viagem local com esqueleto, apagada no fim, junto com `versions/<id>`): trocar hotel → pin `H`, check-in e orçamento mudam; desfazer → volta; trocar bairro; buscar e fixar um hotel pelo nome; ligar carro numa base → selo de estacionamento aparece nos hotéis; +1 noite numa base → aparece "gerando…" e depois um dia novo no fim da estadia dela, os outros dias iguais; −1 noite → some o último dia normal da base; escolher outro voo → orçamento muda; link compartilhado → sem controles.
- [ ] **Step 5: Commit** — `feat(trip): edit hotel, area, car, nights and flight directly in Logistics`

---

## Fora deste plano

- Botões para adicionar/remover/trocar cidade e mudar datas na tela: as operações existem no motor e em `/ops` nesta entrega; a interface para pedi-las vem com a conversa (entregas 3 e 4).
- Revisor com IA e pesquisa na web (cérebro 2c) — depois da conversa.
