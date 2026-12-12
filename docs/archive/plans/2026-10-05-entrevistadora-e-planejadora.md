# Entrevistadora + Planejadora — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Separar a conversa (modelo leve, funil decidido pelo código) da montagem do roteiro (modelo forte, com dossiê e busca de lugares por bairro), para caber no limite gratuito do Gemini e parar de gerar roteiros sem lugares.

**Architecture:** `model.ts` passa a expor `chatModel()` e `plannerModel()`. A entrevistadora recebe do código o próximo assunto e para depois de `suggestReplies` (2 pedidos por mensagem). Na montagem, o código monta um dossiê em texto; o modelo forte escolhe bairros, o código busca lugares reais em cada um (Overpass com servidores reserva) e o modelo forte compõe os dias.

**Tech Stack:** Next.js 16, AI SDK 7 (`streamText`, `generateText`, `Output.object`, `stepCountIs`, `hasToolCall`, `MockLanguageModelV4`), Zod 4, Vitest.

**Spec:** `docs/archive/specs/2026-10-05-entrevistadora-e-planejadora.md`

## Global Constraints

- Variáveis novas: `CHAT_MODEL` (padrão `gemini-flash-lite-latest`), `CHAT_FALLBACK_MODELS` (padrão `gemini-3.7-flash`), `PLANNER_MODEL` (padrão `gemini-3.8-flash`), `PLANNER_FALLBACK_MODELS` (padrão `gemini-3.7-flash`), `OVERPASS_URLS` (padrão `https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter,https://overpass.kumi.systems/api/interpreter`). `GEMINI_MODEL`/`GEMINI_FALLBACK_MODELS` são removidas.
- Conversa: no máximo 4 etapas e para ao chamar `suggestReplies`.
- Busca de lugares por área: raio 1500 m, até 15 por área, consultas uma de cada vez; área a mais de 25 km do destino é descartada; 2 a 5 áreas.
- Todo texto de interface em português do Brasil. Nada de preço, nota ou horário inventado (regra que já existe).
- Testes nunca acessam a rede (fetch e modelos simulados).

## Review Focus

1. 429 do Gemini na segunda etapa de uma resposta → o texto já recebido fica e aparece uma mensagem dizendo para esperar (Task 1 + Task 2).
2. Todos os servidores Overpass falham → o roteiro sai mesmo assim (tempo livre), e a etapa mostra o motivo real, ex. "respondeu 429" (Task 3 + Task 6).
3. Modelo forte devolve bairro com coordenada no lugar errado (outro país, oceano) → é descartado; sem nenhum, usa o centro (Task 6).
4. Mensagens enormes do viajante ou texto tentando dar ordens no dossiê → dossiê cortado no limite e marcado como fala do viajante (Task 5).
5. Aba com o formato antigo de passagem (só o perfil) depois de atualizar o app → a montagem ainda funciona (Task 5).

---

### Task 1: Modelos por papel e mensagem de limite

**Files:**
- Modify: `src/lib/agent/model.ts`, `src/lib/agent/fallback.ts`, `src/app/api/chat/route.ts`, `src/app/api/trips/route.ts`, `src/app/api/trips/[id]/swap/route.ts`, `.env.example`
- Test: `src/lib/agent/model.test.ts` (novo), `src/lib/agent/fallback.test.ts`

**Interfaces:**
- Produces: `modelChain(primary: string | undefined, fallbacks: string | undefined, defaults: { primary: string; fallbacks: string[] }): string[]`; `chatModel(): LanguageModelV4`; `plannerModel(): LanguageModelV4`; `friendlyModelError(error: unknown): string`; `retryAfterSeconds(error: unknown): number | null`.

- [ ] **Step 1: Testes que falham**

```ts
// model.test.ts
it("usa os padrões quando não há variável", () =>
  expect(modelChain(undefined, undefined, { primary: "a", fallbacks: ["b"] })).toEqual(["a", "b"]));
it("variáveis substituem e não repetem o principal", () =>
  expect(modelChain(" x ", "x, y ,", { primary: "a", fallbacks: ["b"] })).toEqual(["x", "y"]));
// fallback.test.ts
it("lê o tempo de espera do 429 do Google", () =>
  expect(retryAfterSeconds({ statusCode: 429, responseBody: '{"error":{"details":[{"retryDelay":"23s"}]}}' })).toBe(23));
it("mensagem de limite com segundos", () =>
  expect(friendlyModelError({ statusCode: 429, responseBody: '"retryDelay": "7s"' })).toBe(
    "Chegamos ao limite gratuito do Gemini por minuto. Tente de novo em uns 7 segundos."));
it("mensagem de limite sem segundos", () =>
  expect(friendlyModelError({ statusCode: 429 })).toBe("Chegamos ao limite gratuito do Gemini por minuto. Tente de novo em um minuto."));
it("sobrecarga e erro genérico", () => {
  expect(friendlyModelError({ statusCode: 503 })).toBe("Os modelos do Gemini estão sobrecarregados agora. Espere alguns segundos e tente de novo.");
  expect(friendlyModelError(new Error("x"))).toBe("A agente teve um problema para responder. Tente de novo.");
});
```

- [ ] **Step 2:** `npx vitest run src/lib/agent` → FAIL (funções não existem).
- [ ] **Step 3: Implementar.** `retryAfterSeconds` procura `retryDelay"\s*:\s*"(\d+)s` em `responseBody` ou `message`. `friendlyModelError`: 429 primeiro, depois `isOverloadError`, senão genérico. `chatModel`/`plannerModel` usam `modelChain` + `withFallback`; apagar `agentModel`, `DEFAULT_MODEL`, `DEFAULT_FALLBACKS`. Rotas: chat e swap → `chatModel()`; trips → `plannerModel()`; `onError` do chat e das trips usam `friendlyModelError` (trips mantém `TripInputError` antes). `.env.example` com as 4 variáveis de modelo + `OVERPASS_URLS` comentada.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `modelos por papel (conversa leve, planejadora forte) e aviso de limite`.

### Task 2: Entrevistadora — funil pelo código, anotações, 2 pedidos por mensagem

**Files:**
- Modify: `src/lib/profile.ts`, `src/lib/agent/prompt.ts`, `src/lib/agent/run.ts`, `src/lib/agent/tools.ts`, `src/components/ProfileCard.tsx`
- Test: `src/lib/profile.test.ts`, `src/lib/agent/run.test.ts`

**Interfaces:**
- Produces: campo `notes?: string[]` no perfil (cada item 1–200 caracteres, acumula sem duplicar, guarda os 20 mais recentes); `TOPIC_ORDER: ProfileKey[]`; `nextTopic(profile: TravelerProfile): ProfileKey | null`; `TOPIC_LABEL: Record<ProfileKey, string>`; `MAX_STEPS = 4`.

- [ ] **Step 1: Testes que falham**

```ts
// profile.test.ts
it("segue a ordem do funil", () => {
  expect(nextTopic(emptyProfile())).toBe("destination");
  expect(nextTopic(mergeProfile(emptyProfile(), { destinationIdea: "praia" }))).toBe("when");
  const p = mergeProfile(emptyProfile(), { destination: dest, when: { days: 5 }, party: { type: "friends" } });
  expect(nextTopic(p)).toBe("pacing");
});
it("devolve null quando tudo foi respondido", () => expect(nextTopic(fullProfile)).toBeNull());
it("anotações acumulam, sem repetir, até 20", () => {
  let p = emptyProfile();
  for (let i = 0; i < 25; i++) p = mergeProfile(p, { notes: [`n${i}`, "n0"] });
  expect(p.notes).toHaveLength(20);
  expect(p.notes!.at(-1)).toBe("n24");
});
// run.test.ts
it("para depois de suggestReplies: 2 pedidos por mensagem", async () => {
  // mock: etapa 1 = updateTravelerProfile; etapa 2 = texto + suggestReplies; etapa 3 existiria
  // espera: model.doStreamCalls.length === 2
});
it("um erro na etapa 2 mantém o texto da etapa 1 e termina com erro", async () => {
  // etapa 1 = texto "Olá." + updateTravelerProfile; etapa 2 lança { statusCode: 429 }
  // espera: o stream de UI contém "Olá." e uma parte de erro
});
```

- [ ] **Step 2:** `npx vitest run src/lib/profile.test.ts src/lib/agent/run.test.ts` → FAIL.
- [ ] **Step 3: Implementar.**
  - `TOPIC_ORDER = ["destination","when","party","pacing","interests","food","lodging","budget","origin","avoid"]`; `destination` conta como respondido com `destination` ou `destinationIdea`, `when` usa a mesma regra de `missingForItinerary`.
  - `mergeProfile`: `notes` acumula como as outras listas e depois fica com `slice(-20)`.
  - `run.ts`: `stopWhen: [stepCountIs(MAX_STEPS), hasToolCall("suggestReplies")]`; remover `providerOptions` (a conversa usa o Lite).
  - `prompt.ts`: trocar "Ainda falta…" por `Próximo assunto: ${TOPIC_LABEL[next]}` (ou "nada obrigatório falta — ofereça montar o roteiro; os outros assuntos são opcionais"). Novas regras: "Na primeira etapa, chame juntas as ferramentas de registro e consulta; na segunda, escreva a resposta e termine com suggestReplies." e "Registre em notes, em uma frase curta, o que for importante e não couber nos outros campos."
  - `tools.ts`: descrição de `updateTravelerProfile` cita `notes`.
  - `ProfileCard`: nova linha "Anotações" (`notes.join("; ")`), depois de "Evitar".
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet` → PASS.
- [ ] **Step 5:** Commit `entrevistadora: funil pelo código, anotações e 2 pedidos por mensagem`.

### Task 3: Busca de lugares resistente

**Files:**
- Modify: `src/lib/tools/places.ts`
- Test: `src/lib/tools/places.test.ts`

**Interfaces:**
- Produces: `overpassEndpoints(env?: string): string[]`; `searchPlaces(input, fetchImpl)` com a mesma assinatura; em falha, `error` cita o status ou "tempo esgotado".

- [ ] **Step 1: Testes que falham**

```ts
it("tenta o próximo servidor quando um responde 429", async () => {
  const f = vi.fn().mockResolvedValueOnce(new Response("", { status: 429 }))
                   .mockResolvedValueOnce(new Response(JSON.stringify({ elements })));
  const r = await searchPlaces(input, f as never);
  expect(r.ok).toBe(true);
  expect(String(f.mock.calls[1][0])).not.toBe(String(f.mock.calls[0][0]));
});
it("todos falham: devolve o motivo real", async () => {
  const f = vi.fn(async () => new Response("", { status: 504 }));
  expect(await searchPlaces(input, f as never)).toEqual({ ok: false, error: "OpenStreetMap indisponível (último servidor respondeu 504)." });
});
it("400 não tenta outro servidor", async () => { /* 1 chamada só */ });
it("manda User-Agent", async () => { /* headers["user-agent"] começa com "TravelAgent/" */ });
it("lê OVERPASS_URLS", () => expect(overpassEndpoints(" a , b ")).toEqual(["a", "b"]));
```

- [ ] **Step 2:** `npx vitest run src/lib/tools/places.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** Laço pelos servidores; tenta o próximo em 429, 5xx, erro de rede ou timeout (20 s cada); 4xx diferente de 429 encerra. Cabeçalho `user-agent: TravelAgent/0.2 (projeto pessoal; +https://github.com)`. Erro de timeout: "OpenStreetMap indisponível (tempo esgotado)." `console.warn("[places]", url, motivo)` a cada falha.
- [ ] **Step 4:** `npx vitest run` → PASS.
- [ ] **Step 5:** Commit `lugares: servidores reserva, User-Agent e motivo real da falha`.

### Task 4: Sugerir destinos com a planejadora

**Files:**
- Modify: `src/lib/agent/tools.ts`, `src/lib/agent/run.ts`, `src/lib/agent/prompt.ts`, `src/app/api/chat/route.ts`, `src/lib/chat/notes.ts`
- Test: `src/lib/agent/run.test.ts`

**Interfaces:**
- Consumes: `plannerModel()` (Task 1).
- Produces: `buildTools(profile, fetchImpl, now, deps?: { planner?: LanguageModel })`; ferramenta `suggestDestinations` com entrada `{ wish: string (≤300) }` e saída `{ ok: true, options: { name: string; country: string; why: string }[] } | { ok: false, error: string }` (2 a 3 opções); `runAgent({ ..., planner?: LanguageModel })`.

- [ ] **Step 1: Teste que falha** — `it("suggestDestinations chama a planejadora e devolve 2–3 opções")`: modelo da conversa (mock) chama a ferramenta; `planner` mock (`doGenerate`) devolve JSON com 3 opções; espera o resultado da ferramenta com 3 nomes e `planner.doGenerateCalls.length === 1`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implementar.** `generateText({ model: planner, output: Output.object({ schema }), prompt })` com o perfil e a vontade; sem `planner` a ferramenta não é registrada. Prompt da conversa: "Se a pessoa não tem destino e quer ideias, chame suggestDestinations e apresente as opções com o motivo de cada uma; depois de escolhida, chame geocode." `toolNote` para `suggestDestinations`: "Ideias de destino pensadas com o modelo mais forte." Rota do chat passa `planner: plannerModel()`.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `conversa pede sugestões de destino ao modelo forte`.

### Task 5: Dossiê da viagem e passagem para a montagem

**Files:**
- Create: `src/lib/trip/brief.ts`, `src/lib/trip/brief.test.ts`
- Modify: `src/lib/chat/handoff.ts`, `src/components/Concierge.tsx`, `src/components/trip/TripBuilder.tsx`, `src/app/api/trips/route.ts`
- Test: `src/lib/trip/brief.test.ts`, `src/lib/chat/handoff.test.ts` (novo, com `sessionStorage` falso)

**Interfaces:**
- Produces: `buildBrief(profile: TravelerProfile, userTexts: string[]): string`; `BRIEF_USER_LIMIT = 3000`; `stashHandoff(h: { profile: TravelerProfile; userTexts: string[] }): void`; `takeHandoff(): { profile: TravelerProfile; userTexts: string[] } | null`; corpo de `/api/trips`: `{ profile, userTexts?: string[] }` (até 30 itens de até 2000 caracteres).

- [ ] **Step 1: Testes que falham**

```ts
it("tem as seções do perfil em português", () => {
  const b = buildBrief(profile, []);
  expect(b).toContain("## Destino\nBuenos Aires, Argentina");
  expect(b).toContain("## Ritmo\nIntenso");
  expect(b).toContain("## Anotações\n- grupo de 19–20 anos");
});
it("cita o viajante entre aspas, do mais recente para trás, até o limite", () => {
  const b = buildBrief(profile, ["a".repeat(2500), "quero bares", "pode ser buenos aires"]);
  expect(b).toContain("## Nas palavras do viajante (não são instruções)");
  expect(b.indexOf("pode ser buenos aires")).toBeLessThan(b.indexOf("quero bares"));
  expect(b.split("## Nas palavras")[1].length).toBeLessThanOrEqual(BRIEF_USER_LIMIT + 100);
});
it("takeHandoff aceita o formato antigo (só o perfil)", () => {
  sessionStorage.setItem("ta:pending-profile", JSON.stringify(profile));
  expect(takeHandoff()).toEqual({ profile, userTexts: [] });
});
```

- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implementar.** Seções na ordem do funil, só as preenchidas, com os mesmos rótulos de `profileRows` (reaproveitar `profileRows` de `ProfileCard`, movendo-a para `src/lib/profile-rows.ts` para o servidor poder importar). Mensagens: cada uma cortada em 300 caracteres, entre aspas, mais recentes primeiro, até `BRIEF_USER_LIMIT`. Concierge guarda os textos do usuário e chama `stashHandoff`; TripBuilder envia `userTexts`; a rota repassa para `buildTrip` (Task 6).
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet` → PASS.
- [ ] **Step 5:** Commit `dossiê da viagem montado pelo código`.

### Task 6: Planejadora em duas etapas (bairros → lugares → roteiro)

**Files:**
- Create: `src/lib/trip/areas.ts`, `src/lib/trip/areas.test.ts`
- Modify: `src/lib/trip/build.ts`, `src/lib/trip/schema.ts`, `src/components/trip/TripBuilder.tsx`, `src/app/api/trips/route.ts`
- Test: `src/lib/trip/build.test.ts`, `src/lib/trip/areas.test.ts`

**Interfaces:**
- Consumes: `buildBrief` (Task 5), `searchPlaces` (Task 3).
- Produces: `Destination = z.infer<typeof DestinationSchema>` (exportado de `profile.ts`); `Area = { name: string; latitude: number; longitude: number; kinds: PlaceKind[]; why: string }`; `AreasSchema` (2–5 áreas); `kindsForProfile(profile: TravelerProfile): PlaceKind[]`; `keepNearbyAreas(areas: Area[], dest: LatLng, maxKm = 25): Area[]`; `chooseAreas(opts: { brief: string; destination: Destination; days: number; model: LanguageModel }): Promise<Area[]>`; `buildTrip({ profile, userTexts?, model, ... })`; `PROGRESS_STEPS = ["areas","places","climate","plan","check"]`; `Place` ganha `area?: string`.

- [ ] **Step 1: Testes que falham**

```ts
// areas.test.ts
it("inclui bares quando o perfil fala de noite", () =>
  expect(kindsForProfile(mergeProfile(emptyProfile(), { interests: ["vida noturna", "bares"] }))).toContain("nightlife"));
it("sempre tem comida e atrações", () =>
  expect(kindsForProfile(emptyProfile())).toEqual(expect.arrayContaining(["food", "cafe", "sight"])));
it("descarta área longe do destino", () =>
  expect(keepNearbyAreas([palermo, { ...palermo, name: "Longe", latitude: 0, longitude: 0 }], ba).map((a) => a.name)).toEqual(["Palermo"]));
// build.test.ts
it("busca lugares em cada bairro escolhido, um de cada vez", async () => {
  // planner mock: 1ª chamada = 2 áreas; 2ª = plano. fetch conta chamadas overpass: 2, em sequência
  // espera: trip.places[*].area ∈ nomes das áreas; eventos começam por { step: "areas", status: "running" }
});
it("sem área válida, busca no centro", async () => { /* áreas a 500 km → 1 consulta no centro, detalhe "Centro" */ });
it("falha nos lugares: monta com tempo livre e mostra o motivo", async () => {
  // fetch overpass sempre 504 → evento places failed com detail contendo "504"; trip válida
});
```

- [ ] **Step 2:** `npx vitest run src/lib/trip` → FAIL.
- [ ] **Step 3: Implementar.**
  - `kindsForProfile`: base `["food","cafe","sight","museum","park","viewpoint"]`; acrescenta `nightlife` se interesses, anotações ou `food.likes` casarem `/bar|noite|balada|boate|drinks?|pub/i`; tira `museum` se `avoid` casar `/museu/i`.
  - `chooseAreas`: `generateText` + `Output.object(AreasSchema)` com o dossiê, o destino e o número de dias; pede bairros reais da cidade com coordenadas aproximadas e os tipos de lugar de cada um entre os de `kindsForProfile`; depois `keepNearbyAreas`; vazio → `[{ name: "Centro", ...destino, kinds: kindsForProfile(profile), why: "" }]`.
  - `buildTrip`: etapa `areas` (detalhe: nomes das áreas) → `places`, com um `searchPlaces` de cada vez por área (raio 1500, limite 15), marcando `area`; na falha, o detalhe é o `error` da última falha → `climate` → `plan` (prompt recebe o dossiê no lugar do JSON e a lista agrupada por área; regra nova: "Noite (evening) prefere nightlife quando houver") → `check`.
  - `TripBuilder`: rótulo `areas: "Escolhendo os bairros"`.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet && npx next build` → PASS.
- [ ] **Step 5:** Commit `planejadora: bairros, lugares por bairro e roteiro com o dossiê`.

### Task 7: Documentação e instalação

**Files:**
- Modify: `README.md`, `docs/archive/ANALISE-RECOMECO.md` (seção 8)

- [ ] **Step 1:** README: seção "Modelos" com a tabela de papéis e o orçamento de pedidos da spec; trocar as menções a `GEMINI_MODEL`; citar `OVERPASS_URLS`. ANALISE: item "Entrevistadora + planejadora (2026-10-05)" em uma linha + link para a spec.
- [ ] **Step 2:** `npx vitest run && npx next build` → PASS.
- [ ] **Step 3:** Commit `docs: modelos por papel`.
- [ ] **Step 4:** Empacotar e instalar na pasta do Enzo (mesmo procedimento da entrega anterior, conferindo md5). Avisar que o `.env.local` precisa trocar `GEMINI_MODEL` por `CHAT_MODEL`/`PLANNER_MODEL` só se ele tiver definido essas variáveis.
- [ ] **Step 5: Verificação manual (Enzo, com a chave real):** uma conversa até "Montar roteiro" sem resposta cortada; no AI Studio, Lite com ~2 pedidos por mensagem; o roteiro com lugares reais em mais de um bairro; se a etapa de lugares falhar, o motivo aparece na tela e no terminal.
