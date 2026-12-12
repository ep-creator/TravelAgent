# Preços estimados, funil mais exigente e robustez — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A conversa não trava nem cai por erro do modelo leve, a busca de lugares funciona na rede do Enzo, a agente só oferece o roteiro com os obrigatórios completos, o roteiro traz preços estimados com orçamento final somado pelo código, e o globo mostra o lugar ao espiar (inclusive no sul).

**Architecture:** Correções de robustez no servidor (esquema tolerante, histórico saneado, prazos e servidores Overpass com "resfriamento"); obrigatórios centralizados em `missingForItinerary`; preços como faixas opcionais no esquema do roteiro e um módulo puro `budget.ts` que soma; posição do "espiar" calculada por uma função pura da geometria do horizonte.

**Tech Stack:** Next.js 16, React 19, AI SDK 7, Zod 4, MapLibre GL 6, Vitest, Playwright (verificação visual).

**Spec:** `docs/archive/specs/2026-10-06-precos-funil-e-robustez.md`

## Global Constraints

- Preços só como **estimativa em faixa** (mínimo–máximo), rotulados "estimativa", na moeda `profile.budget.currency` ou `BRL`. Notas, horários e lugares continuam proibidos de inventar.
- Obrigatórios: destino geocodificado; `when` com dias **e** (mês/época **ou** datas); quem; ritmo; origem.
- `suggestReplies`: 1 a 4 atalhos; nunca "Montar roteiro".
- Prazo da busca de lugares: 15 s na conversa, 30 s na montagem. Servidores padrão: `https://overpass.openstreetmap.fr/api/interpreter,https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter`. Servidor que falhou fica 5 min de fora.
- Espiar: ponto a 35% da altura visível do arco a partir do topo do globo; se o centro passar de −80°, bearing 180.
- Texto de interface em português do Brasil; testes sem rede.

## Review Focus

1. Conversa antiga (no navegador) com uma chamada de ferramenta sem resultado → a próxima mensagem funciona (Task 1).
2. Modelo responde texto + `suggestReplies` com 0 atalhos ou só "Montar roteiro" → resposta aparece sem atalhos, sem erro (Task 1).
3. Viagem antiga sem preços → roteiro abre sem cartão de orçamento e sem "≈ R$" (Task 4).
4. Perfil com `party.size` ausente → o orçamento usa o padrão por tipo (solo 1, casal 2, família 3, amigos 3) e diz isso (Task 4).
5. Destino perto do polo sul (Ushuaia) e no norte (Quioto) → o pino do espiar aparece dentro da tela (Task 6).

---

### Task 1: A conversa não cai nem trava

**Files:**
- Create: `src/lib/chat/sanitize.ts`, `src/lib/chat/sanitize.test.ts`
- Modify: `src/lib/agent/tools.ts` (suggestReplies, searchPlaces), `src/app/api/chat/route.ts`, `src/lib/chat/notes.ts`
- Test: `src/lib/agent/tools.test.ts`, `src/lib/chat/notes.test.ts`

**Interfaces:**
- Produces: `dropIncompleteToolCalls<T extends UIMessage>(messages: T[]): T[]` (remove partes `tool-*` cujo `state` não é `output-available` nem `output-error`; remove mensagem do assistente que fique sem partes); `CHAT_PLACES_DEADLINE_MS = 15_000`.

- [ ] **Step 1: Testes que falham**
  - `sanitize.test.ts`: histórico com uma parte `tool-searchPlaces` em `input-available` → some; parte em `output-available` fica; mensagem do assistente que só tinha a parte incompleta some; mensagens do usuário intactas.
  - `tools.test.ts`: `suggestReplies` aceita `{ options: ["Sim"] }`; `{ options: ["Montar roteiro", "Ver mais opções"] }` devolve só `["Ver mais opções"]` (comparação sem maiúsculas/acentos); `{ options: [] }` é válido e devolve `[]`.
  - `notes.test.ts`: `toolNote("searchPlaces", { ok: false, error: "OpenStreetMap indisponível (429)." })` → `"Não consegui buscar lugares: OpenStreetMap indisponível (429)."`.
- [ ] **Step 2:** `npx vitest run src/lib/chat src/lib/agent` → FAIL.
- [ ] **Step 3: Implementar.** Esquema `options: z.array(z.string().min(1).max(40)).max(4)`; execute filtra "montar roteiro". Rota do chat aplica `dropIncompleteToolCalls` antes de `runAgent`. `searchPlaces` da conversa recebe `{ deadline: Date.now() + CHAT_PLACES_DEADLINE_MS }`. Concierge: não renderiza atalhos vazios.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet` → PASS.
- [ ] **Step 5:** Commit `conversa: não cai com atalho inválido nem trava com ferramenta sem resultado`.

### Task 2: Servidores Overpass que funcionam na rede do Enzo

**Files:**
- Modify: `src/lib/tools/places.ts`, `.env.example`
- Test: `src/lib/tools/places.test.ts`

**Interfaces:**
- Produces: `DEFAULT_OVERPASS_URLS` (ordem da Global Constraints); `COOLDOWN_MS = 300_000`; `resetServerHealth(): void` (para testes).

- [ ] **Step 1: Testes que falham** — `overpassEndpoints(undefined)[0]` é `https://overpass.openstreetmap.fr/api/interpreter`; servidor que respondeu 429 numa chamada é pulado na chamada seguinte (com `now` injetado, dentro de 5 min) e volta depois de 5 min; se todos estão "resfriando", tenta todos mesmo assim.
- [ ] **Step 2:** `npx vitest run src/lib/tools/places.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** Mapa em memória `url → falhou em (ms)`; `searchPlaces` ordena: saudáveis primeiro, na ordem configurada.
- [ ] **Step 4:** `npx vitest run` → PASS.
- [ ] **Step 5:** Commit `lugares: servidor francês primeiro e resfriamento de servidores com falha`.

### Task 3: Funil mais exigente (época e origem)

**Files:**
- Modify: `src/lib/profile.ts` (`missingForItinerary`, `TOPIC_ORDER`), `src/lib/agent/prompt.ts`, `src/lib/chat/readiness.ts`
- Test: `src/lib/profile.test.ts`, `src/lib/agent/prompt.test.ts`, `src/lib/chat/readiness.test.ts`, `src/lib/trip/build.test.ts`

**Interfaces:**
- Produces: `REQUIRED_FOR_ITINERARY = ["destination", "when", "party", "pacing", "origin"]`; `when` completo = `days` **e** (`month` ou `startDate`); ou `startDate` e `endDate`. `TOPIC_ORDER = ["destination","when","party","pacing","origin","interests","food","lodging","budget","avoid"]`.

- [ ] **Step 1: Testes que falham**
  - `missingForItinerary` de um perfil com destino, `when: { days: 14 }`, quem e ritmo → `["when","origin"]`; com `when: { days: 14, month: "dezembro" }` e `origin: "Recife"` → `[]`.
  - `readiness` sem época nem origem → **`"Para montar o roteiro, falta saber: o mês e a duração; de onde vocês saem."`** (frases: destination "o destino", when "o mês e a duração", party "quem vai", pacing "o ritmo", origin "de onde vocês saem"; itens separados por "; " — evita o "e … e …" ambíguo).
  - `systemPrompt` com obrigatórios faltando contém `"NÃO diga que já dá para montar o roteiro"` e não contém `"Os 4 obrigatórios"`.
- [ ] **Step 2:** `npx vitest run src/lib` → FAIL.
- [ ] **Step 3: Implementar.** Remover do prompt a frase fixa "Quando o perfil estiver completo, diga que já dá…"; o bloco dinâmico diz "Os obrigatórios estão preenchidos…" só quando `missingForItinerary` está vazio, e senão a proibição acima. Atualizar fixtures de `build.test.ts` com `origin` e `month`.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `funil: época e origem obrigatórias; a agente não oferece o roteiro antes da hora`.

### Task 4: Preços estimados no roteiro e orçamento somado pelo código

**Files:**
- Create: `src/lib/trip/budget.ts`, `src/lib/trip/budget.test.ts`
- Modify: `src/lib/trip/schema.ts`, `src/lib/trip/build.ts` (prompt e conferência), `src/components/trip/TripView.tsx` (itens e visão geral)
- Test: `src/lib/trip/build.test.ts`

**Interfaces:**
- Produces: `RangeSchema = z.object({ low: z.number().min(0), high: z.number().min(0) })` (`high ≥ low`; o código troca se vier invertido); `ItemSchema.price?: Range | null` (por pessoa); `CostsSchema = { flightPerPerson, lodgingPerNight, foodPerDayPerPerson, localTransportPerDayPerPerson }` (todos `Range`) em `Plan.costs` e `Trip.costs` (opcional); `type Budget = { currency: string; people: number; peopleAssumed: boolean; nights: number; lines: { key: "flights"|"lodging"|"food"|"transport"|"activities"; label: string; range: Range }[]; total: Range }`; `estimateBudget(trip: Trip): Budget | null` (null sem `costs`); `formatRange(r: Range, currency: string): string` (ex.: `"R$ 80–150"`, `"Grátis"` quando `high === 0`).

- [ ] **Step 1: Testes que falham** (`budget.test.ts`)

```ts
// casal, 3 dias (2 noites), voo 1500–2500/pessoa, diária 300–500, comida 120–200/dia/pessoa,
// transporte 20–40/dia/pessoa, atividades: 2 itens 50–80 e 0–0 por pessoa
expect(estimateBudget(trip)!.total).toEqual({ low: 2*1500 + 2*300 + 3*2*120 + 3*2*20 + 2*50, high: 2*2500 + 2*500 + 3*2*200 + 3*2*40 + 2*80 });
expect(estimateBudget({ ...trip, profile: { ...trip.profile, party: { type: "family" } } })!.peopleAssumed).toBe(true); // 3 pessoas
expect(estimateBudget({ ...trip, costs: undefined })).toBeNull();
expect(formatRange({ low: 80, high: 150 }, "BRL")).toBe("R$ 80–150");
expect(formatRange({ low: 0, high: 0 }, "BRL")).toBe("Grátis");
```

  Em `build.test.ts`: o plano simulado traz `costs` e `price` nos itens; a viagem guarda `costs` e mantém `price` só em itens com lugar real; `price` com `low > high` é corrigido.
- [ ] **Step 2:** `npx vitest run src/lib/trip` → FAIL.
- [ ] **Step 3: Implementar.**
  - Prompt do roteiro: troca "Nunca escreva preços" por "Estime preços em faixa na moeda X: `price` por pessoa em cada atividade com lugar (0–0 se grátis) e `costs` (voo ida e volta por pessoa saindo de {origem}, diária no estilo de hospedagem, comida por dia por pessoa, transporte local por dia por pessoa). São estimativas; nada de notas nem horários."
  - TripView: abaixo do título de cada atividade com `price`, `"≈ R$ 80–150 por pessoa"`; na visão geral, cartão "Orçamento estimado" com as linhas, total, número de pessoas (com "considerando 3 pessoas" quando `peopleAssumed`) e a frase "Valores estimados — confira nos links antes de comprar." Some quando `estimateBudget` é null.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet && npx next build` → PASS.
- [ ] **Step 5:** Commit `roteiro: preços estimados e orçamento final somado pelo código`.

### Task 5: A agente pode falar de preços

**Files:**
- Modify: `src/lib/agent/prompt.ts`, `src/lib/agent/tools.ts`, `src/lib/trip/swap.ts`, `src/lib/trip/areas.ts`, `src/components/Hero.tsx`, `src/components/trip/TripView.tsx` (texto dos links), `src/lib/trip/links.ts` (comentário)
- Test: `src/lib/agent/prompt.test.ts`

- [ ] **Step 1: Teste que falha** — `systemPrompt(...)` contém `"estimativa"` e não contém `"Nunca invente preços"`.
- [ ] **Step 2:** `npx vitest run src/lib/agent/prompt.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** Regra nova no prompt: "Pode conversar sobre custos (voo, hospedagem, comida, passeios) com faixas estimadas, sempre dizendo que é estimativa; ajude a pessoa a decidir o que cabe no orçamento. Nunca invente notas, horários ou lugares." Trocas e sugestões de destino podem citar faixa de preço. Textos: Hero → "Lugares do OpenStreetMap e clima do Open-Meteo. Preços são estimativas."; TripView logística → "Os preços estimados estão no orçamento; confirme no site antes de comprar."
- [ ] **Step 4:** `npx vitest run` → PASS.
- [ ] **Step 5:** Commit `agente: conversa sobre custos com faixas estimadas`.

### Task 6: O globo mostra o lugar ao espiar (norte e sul)

**Files:**
- Modify: `src/lib/map/geometry.ts`, `src/components/map/MapStage.tsx` (ramo `v.peek`)
- Test: `src/lib/map/geometry.test.ts`

**Interfaces:**
- Produces: `PEEK_FRACTION = 0.35`; `peekCamera(target: { latitude: number; longitude: number }, g: HorizonGeometry, viewportH: number): { center: [number, number]; bearing: 0 | 180 }`; `peekScreenY(target, cam, g): number` (posição vertical aproximada do ponto, modelo ortográfico: `globeTop + R − R·sin(ângulo entre centro e ponto no meridiano)` para bearing 0, espelhado para 180; `globeTop = g.top + 90`).

- [ ] **Step 1: Testes que falham** — para tela 1440×900 e 563×777: Quioto (35.01, 135.77) e Recife (−8.05, −34.88) e Ushuaia (−54.8, −68.3): `peekScreenY` fica entre `globeTop` e `viewportH`; Ushuaia sai com `bearing: 180`; Quioto com `bearing: 0`; `center[0] === target.longitude`.
- [ ] **Step 2:** `npx vitest run src/lib/map/geometry.test.ts` → FAIL.
- [ ] **Step 3: Implementar** `peekCamera` (ângulo `θ = asin(1 − PEEK_FRACTION·(viewportH − globeTop)/R)`; centro na latitude `target − θ`; se < −80, `bearing 180` e centro em `target + θ`). MapStage usa `ease({ center, bearing, zoom, duration: 1400 })`; ao sair do espiar volta a `bearing: 0`.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit` → PASS.
- [ ] **Step 5: Verificação no navegador** (Playwright, 1440×900 e 390×844): passar o mouse em "Recife", "Quioto no outono" e "Lisboa com calma" → `.ta-peek` com `top` entre 0 e `innerHeight`. Sem erros no console.
- [ ] **Step 6:** Commit `globo: espiar calcula o giro pela geometria e funciona no hemisfério sul`.

### Task 7: Textos que não faziam sentido

**Files:**
- Modify: `src/lib/profile-rows.ts`, `src/components/Concierge.tsx`
- Test: `src/lib/profile-rows.test.ts` (novo)

**Interfaces:**
- Produces: `placeLabel(d: { name: string; admin1?: string; country?: string }): string` (sem repetir nomes iguais, ignorando maiúsculas/acentos).

- [ ] **Step 1: Testes que falham** — `placeLabel({ name: "Tóquio", admin1: "Tóquio", country: "Japão" }) === "Tóquio, Japão"`; `profileRows` com só `destinationIdea: "Japão em família"` → linha com rótulo `"Ideia"` e valor `"Japão em família"`; com destino → rótulo `"Destino"`.
- [ ] **Step 2:** `npx vitest run src/lib/profile-rows.test.ts` → FAIL.
- [ ] **Step 3: Implementar** e usar `placeLabel` no caderno, no subtítulo do Concierge e no dossiê.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet && npx next build` → PASS.
- [ ] **Step 5:** Commit `textos: destino sem repetição, ideia de destino rotulada`.

### Task 8: Documentação e instalação
- [ ] README (preços estimados, obrigatórios novos, servidores Overpass) e ANALISE-RECOMECO (uma linha + link da spec); `npx vitest run && npx next build`; commit `docs: preços estimados e funil`; instalar na pasta do Enzo depois da revisão final.
