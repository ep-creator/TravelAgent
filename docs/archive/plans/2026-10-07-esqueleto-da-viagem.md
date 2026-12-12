# Esqueleto da viagem — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Antes do roteiro, a agente propõe e discute um esqueleto com bases, trechos, voo, hospedagem e carro, usando dados reais do Google pela SerpApi e uma reserva quando eles faltam. O roteiro passa a ser montado em cima do esqueleto aprovado e guiado por atrações.

**Architecture:**
- `src/lib/sources/` concentra as fontes externas. Cada função devolve o mesmo formato, venha da SerpApi ou da reserva (OSM ou estimativa), sempre com `source`.
- `src/lib/frame/` concentra o esqueleto: esquema, orçamento parcial, conferência, proposta e ajustes. Tudo é puro, menos a proposta, que chama o modelo e as fontes.
- A conversa ganha 3 ferramentas (`proposeFrame`, `adjustFrame`, `approveFrame`). O frame mora no cliente, como o perfil, e volta a cada requisição.
- `buildTrip` passa a exigir um frame aprovado e monta os dias base por base, com âncoras e refeições perto delas.

**Tech Stack:** Next.js 16.3.8 (App Router), React 19, AI SDK 7 (`tool`, `toModelOutput`, `generateText` + `Output.object`), Zod 4, Vitest, MapLibre 6.12, SerpApi (HTTP JSON).

**Spec:** `docs/archive/specs/2026-10-07-esqueleto-da-viagem.md`. Leia as seções citadas em cada task.

## Global Constraints

- **Chave da SerpApi:** `process.env.SERP_API_API_KEY`. Só no servidor. Nunca em log, mensagem de erro ou resposta: os erros são registrados sem a URL.
- **Base da SerpApi:** `https://serpapi.com/search.json`. A conta fica em `https://serpapi.com/account.json`, que não gasta busca.
- **Cache:** `.data/serp-cache/<sha1 dos parâmetros sem api_key>.json`, válido por 6 h (`SERP_CACHE_MS = 21_600_000`). Arquivo corrompido = ausente.
- **Timeout por busca SerpApi:** 20 s (`SERP_TIMEOUT_MS = 20_000`).
- **Teto de buscas:** propor 20, ajustar 6, montar o roteiro 12.
- **Plano grátis:** 250 buscas/mês (`SERP_MONTHLY_LIMIT = 250`). O rodapé fica âmbar com menos de 25.
- **Moeda:** `currencyOf(profile)` (de `src/lib/trip/budget.ts`). Os parâmetros da SerpApi levam `currency=<moeda>`, `hl=pt-BR` e `gl=br`.
- **Origem de cada número:** `source: "google" | "estimate" | "osm"`, mais `fetchedAt` (ISO) quando é `google`.
- **Duração:** no máximo 14 dias (`MAX_DAYS = 14`, como hoje). Viagem mais longa planeja 14 dias e diz isso na nota.
- **Prazo de `proposeFrame`:** 45 s (`FRAME_DEADLINE_MS = 45_000`). A rota `/api/chat` passa para `maxDuration = 120`.
- **Textos da interface e da agente:** em pt-BR. Preço é sempre faixa e diz "estimativa" quando não vem do Google.
- **Compatibilidade:** perfis com `lodging` em string, viagens sem `frame` e itens sem `role` continuam válidos e abrem.
- **Testes:** nenhum gasta cota. Usam respostas gravadas em `src/lib/sources/__fixtures__/`, montadas a partir das páginas de documentação da SerpApi (google-flights-api, google-hotels-api, google-maps-api, google-maps-directions-api), e `fetch` simulado.

## Review Focus

1. **A SerpApi responde sem resultados**: rota de voo inexistente, bairro sem hotel, IATA desconhecido. O esqueleto sai com a reserva daquela parte, nunca com uma seção vazia. *(Task 3, 4 e 7)*
2. **Um ajuste chega sem frame** (`adjustFrame` antes de `proposeFrame`), ou `proposeFrame` é chamado de novo com frame já existente. A agente recebe um erro em texto que a orienta, e o frame não se perde. *(Task 9)*
3. **Moeda que não é BRL** (`USD`): a SerpApi recebe `currency=USD`, e o orçamento e os cartões mostram USD. *(Task 2 e 6)*
4. **Viagem curta** (2 dias, 1 base) e **noites que não somam `dias − 1`**: o código corrige as noites da última base, e o roteiro tem 1 dia de chegada e 1 de volta. *(Task 7 e 12)*
5. **Viagem antiga e perfil antigo** abertos depois da mudança: `lodging: "hotel"` vira `{ type: "hotel" }`, e uma viagem sem `frame` renderiza sem a seção Logística. *(Task 1 e 13)*

---

### Task 1: Perfil e funil com os obrigatórios novos

Spec §5.

**Files:**
- Modify: `src/lib/profile.ts`, `src/lib/chat/readiness.ts`, `src/lib/profile-rows.ts`, `src/lib/agent/prompt.ts` (rótulos e ordem apenas)
- Test: `src/lib/profile.test.ts`, `src/lib/chat/readiness.test.ts`, `src/lib/profile-rows.test.ts`

**Interfaces:**
- Produces:
  - `LodgingSchema = z.object({ type: z.enum(["hotel","apartment","guesthouse","hostel"]), breakfast: z.enum(["required","nice","no"]).optional(), notes: z.string().optional() })`. O campo `lodging` aceita a string antiga via `z.preprocess`, com o mapa: valores antigos de `LodgingStyle` → `type` (veja o enum atual e mapeie cada um para o mais próximo, documentando no teste).
  - `party.children?: number` (0–10) e `party.childrenAges?: number[]` (0–17 cada).
  - `driving?: "yes" | "no" | "if-worth"`.
  - `REQUIRED_FOR_ITINERARY` passa a ser `["destination","when","party","pacing","origin","budget","interests","lodging","driving"]`.
  - `missingForFrame = missingForItinerary` (alias exportado).
  - `TOPIC_ORDER`: `destination, when, party, pacing, origin, budget, interests, lodging, driving` e depois os opcionais atuais.
- Regras de "fechado":
  - **party**: `type` e `size`; se `children > 0`, `childrenAges.length === children`;
  - **budget**: `level` ou `amount`;
  - **interests**: `length ≥ 1`;
  - **lodging**: `type` e `breakfast`;
  - **driving**: definido.

- [ ] **Step 1: Testes que falham**
  - `missingForItinerary` com o perfil completo antigo (5 campos) devolve `["budget","interests","lodging","driving"]`.
  - `party: { type: "family", size: 4, children: 2, childrenAges: [5] }` → contém `"party"`.
  - `TravelerProfileSchema.parse({ lodging: "hotel", inferred: [] }).lodging` → `{ type: "hotel" }`.
  - `missingText` com só `lodging.type` faltando o café → contém `"se fazem questão de café da manhã"`.
  - `missingText` com tudo faltando → `"o destino, a época, quantos dias, quem vai, o ritmo, de onde vocês saem, o orçamento, o que vocês querem ver, o tipo de hospedagem, se fazem questão de café da manhã e se alguém vai dirigir"`. A frase de hospedagem é dividida como a de `when`, ou seja, vira dois itens.
  - `profileRows` mostra as linhas "Hospedagem" (tipo + café) e "Dirigir" ("Sim", "Não", "Se valer a pena").
- [ ] **Step 2:** `npx vitest run src/lib/profile.test.ts src/lib/chat/readiness.test.ts src/lib/profile-rows.test.ts` → FAIL.
- [ ] **Step 3: Implementar.**
  - Frases novas em `PHRASE`/`topicLabel`:
    - budget → "o orçamento";
    - interests → "o que vocês querem ver";
    - lodging → "o tipo de hospedagem e se fazem questão de café da manhã", ou só a parte que falta;
    - driving → "se alguém vai dirigir";
    - party sem idades → "a idade das crianças".
  - Ajuste os fixtures de perfil "completo" nos testes existentes (build.test.ts, run.test.ts, prompt.test.ts) para incluir os campos novos.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `perfil: orçamento, interesses, hospedagem e dirigir viram obrigatórios`.

---

### Task 2: Cliente SerpApi (cache, teto, falhas) e contador de uso

Spec §8 ("Cliente SerpApi", "Contador").

**Files:**
- Create: `src/lib/sources/serpapi.ts`, `src/lib/sources/usage.ts`, `src/app/api/usage/route.ts`
- Test: `src/lib/sources/serpapi.test.ts`, `src/lib/sources/usage.test.ts`

**Interfaces:**
- Produces:
  - `type Source = "google" | "estimate" | "osm"`.
  - `class SearchBudget { constructor(max: number); readonly used: number; take(): boolean }`. `take()` incrementa e devolve `false` quando `used` já chegou ao máximo.
  - `type SerpResult = { ok: true; data: unknown; cached: boolean; fetchedAt: string } | { ok: false; reason: "no-key" | "budget" | "quota" | "timeout" | "error"; message: string }`.
  - `serpSearch(params: Record<string, string | number | boolean>, ctx: { budget: SearchBudget; fetchImpl?: typeof fetch; cacheDir?: string; now?: () => number }): Promise<SerpResult>`.
    - A busca em cache não consome `budget`.
    - Só busca que chega à rede chama `budget.take()`.
    - Uma busca bem-sucedida grava o cache e incrementa o contador local (`usage.ts`).
  - `getUsage(fetchImpl?): Promise<{ used: number; limit: number; left: number; source: "account" | "local" } | null>`, com cache em memória de 5 min. Devolve `null` sem chave. Lê `this_month_usage`, `searches_per_month` e `total_searches_left` de `account.json`; confira os nomes na documentação da Account API.
  - `recordLocalSearch(now?)` e `localUsage(now?)`: contador por mês (`YYYY-MM`) em `.data/serp-usage.json`.
  - `GET /api/usage` → `getUsage()`, ou `204` sem chave.

- [ ] **Step 1: Testes que falham**
  - Mesma busca duas vezes com `fetch` simulado: `fetch` é chamado 1 vez, e a segunda tem `cached: true`.
  - O cache expira depois de `SERP_CACHE_MS` (usando `now`).
  - Sem `SERP_API_API_KEY` → `{ ok:false, reason:"no-key" }`, sem chamar `fetch`.
  - HTTP 429 → `reason: "quota"`. Corpo `{ error: "Your account has run out of searches." }` → `reason: "quota"`.
  - `fetch` que não responde em 20 s → `reason: "timeout"`.
  - `SearchBudget(1)`: na segunda busca diferente → `reason: "budget"`, sem `fetch`.
  - A `message` do erro nunca contém o valor da chave (teste com a chave `"segredo123"`).
  - A chave do cache não muda com `api_key` diferente.
  - Um arquivo de cache corrompido é tratado como ausente.
  - `getUsage` com `account.json` simulado → `{ used, limit, left, source: "account" }`. Com falha → contador local, `source: "local"`.
- [ ] **Step 2:** `npx vitest run src/lib/sources` → FAIL.
- [ ] **Step 3: Implementar** com `node:crypto` (sha1), `node:fs/promises` e `AbortController`. Use `cacheDir` padrão `join(process.cwd(), ".data", "serp-cache")`. A URL é montada só dentro da função, e o `catch` registra `message` sem a URL.
- [ ] **Step 4:** `npx vitest run src/lib/sources && npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `fontes: cliente SerpApi com cache, teto de buscas e contador de uso`.

---

### Task 3: Voos e tempo de trajeto

Spec §8 (`findFlights`, `travelTime`, "Aeroportos", "Datas").

**Files:**
- Create: `src/lib/sources/flights.ts`, `src/lib/sources/directions.ts`, `src/lib/sources/__fixtures__/google_flights.json`, `src/lib/sources/__fixtures__/google_maps_directions.json`
- Test: `src/lib/sources/flights.test.ts`, `src/lib/sources/directions.test.ts`

**Interfaces:**
- Consumes: `serpSearch`, `SearchBudget`, `Source` (Task 2), `Range` (`trip/schema.ts`).
- Produces:
  - `type FlightOption = { label: "cheapest" | "best"; price: Range; airlines: string[]; stops: number; durationMin: number; source: Source; link?: string }`.
  - `type FlightsResult = { options: FlightOption[]; typicalRange?: Range; level?: "low" | "typical" | "high"; searchUrl: string; source: Source; fetchedAt?: string; note?: string }`.
  - `findFlights(q: { from: string; to: string; outbound: string; inbound: string; adults: number; children: number; currency: string }, ctx: { budget: SearchBudget; fetchImpl?: typeof fetch; fallback: { perPerson: Range } }): Promise<FlightsResult>`.
    - `from` e `to` são IATA validados por `IATA_LIST = /^[A-Z]{3}(,[A-Z]{3})*$/`. Inválido = reserva sem buscar.
    - "best": o primeiro de `best_flights`. "cheapest": o de menor `price` entre `best_flights` e `other_flights`. Se for o mesmo voo, sai só 1 opção.
    - `price` é o total do grupo como faixa `{ low: p, high: p }`.
    - Reserva: `options = [{ label: "best", price: perPerson × (adults+children), source: "estimate", … }]`.
    - `searchUrl` é o link público do Google Flights, sem chave.
  - `exampleDates(month: number, days: number, today: Date): { start: string; end: string }` (ida no dia 10 do mês, no primeiro futuro).
  - `type TravelTime = { durationMin: number; mode: "car" | "transit"; source: Source }`.
  - `travelTime(a: LatLng, b: LatLng, mode: "car" | "transit", ctx: { budget; fetchImpl?; fallbackKmh?: number }): Promise<TravelTime>`. Reserva: distância haversine × 1,3 ÷ 70 km/h para carro e ÷ 60 para transporte público.

- [ ] **Step 1: Testes que falham**
  - Com o fixture: 2 opções, `cheapest.price.low <= best.price.low`, `level` igual a `price_insights.price_level`, `typicalRange` de `typical_price_range`.
  - `from: "Recife"` → reserva, `source: "estimate"`, sem `fetch`.
  - `reason: "quota"` → reserva com `note` contendo "cota".
  - `best_flights` e `other_flights` vazios → reserva.
  - `exampleDates(4, 14, new Date("2026-10-06"))` → `{ start: "2027-04-10", end: "2027-04-23" }`.
  - `exampleDates(11, 7, new Date("2026-10-06"))` → `{ start: "2026-11-10", end: "2026-11-16" }`.
  - `travelTime` com o fixture → minutos do primeiro trajeto. Sem chave → estimativa com `source: "estimate"`.
- [ ] **Step 2:** `npx vitest run src/lib/sources/flights.test.ts src/lib/sources/directions.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** Monte os fixtures a partir dos exemplos JSON das páginas `serpapi.com/google-flights-api` e `serpapi.com/google-maps-directions-api`, encurtados. Parâmetros:
  - voos: `engine=google_flights`, `type=1`, `adults`, `children`, `currency`, `hl`, `gl`;
  - trajetos: `engine=google_maps_directions` com `start_coords`/`end_coords` e `travel_mode`, conforme a documentação.
- [ ] **Step 4:** `npx vitest run src/lib/sources && npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `fontes: voos do Google Flights e tempo de trajeto, com reserva`.

---

### Task 4: Hospedagem (Google Hotels e OSM)

Spec §8 (`findStays`).

**Files:**
- Create: `src/lib/sources/stays.ts`, `src/lib/sources/__fixtures__/google_hotels.json`
- Modify: `src/lib/tools/places.ts` (exportar `searchOverpass`)
- Test: `src/lib/sources/stays.test.ts`, `src/lib/tools/places.test.ts`

**Interfaces:**
- Consumes: Task 2; `searchPlaces` internals (rotação de servidores, resfriamento).
- Produces:
  - `searchOverpass(input: { latitude; longitude; radiusM; filters: string[]; limit: number }, fetchImpl, opts: SearchOptions): Promise<{ ok: true; elements: OverpassElement[] } | { ok: false; error: string }>`. `searchPlaces` passa a usá-la, sem mudar de comportamento: os testes atuais continuam passando.
  - `type Stay = { name: string; latitude?: number; longitude?: number; nightly?: Range; total?: Range; rating?: number; reviews?: number; amenities: string[]; breakfast?: boolean; link?: string; source: Source }`.
  - `findStays(q: { area: string; city: string; latitude: number; longitude: number; checkIn: string; checkOut: string; adults: number; children: number; childrenAges: number[]; type: Lodging["type"]; breakfast?: "required" | "nice" | "no"; currency: string; targetNightly: Range }, ctx: { budget; fetchImpl? }): Promise<{ stays: Stay[]; source: Source; fetchedAt?: string; note?: string }>`.
    - **Google:** `engine=google_hotels`, `q = "<area>, <city>"`, `vacation_rentals=true` quando `type === "apartment"`, e `children_ages` quando houver.
    - `breakfast = true` quando alguma `amenities` contém "breakfast" ou "café da manhã" (sem distinguir maiúsculas). Com `breakfast: "required"`, ficam só os que têm café, a não ser que isso zere a lista.
    - Ordenação: primeiro os que têm `nightly` dentro de `targetNightly` ±30%; depois por `rating × log10(reviews + 1)`. Até 3.
    - **OSM:** filtros `["tourism"~"^(hotel|guest_house|hostel|apartment)$"]` num raio de 1.000 m, até 3, sem preço, com `nightly = targetNightly` e `source: "osm"`.
    - **Sem nada:** `stays: []`, `source: "estimate"` e `note`.

- [ ] **Step 1: Testes que falham**
  - Fixture → até 3 estadias com `nightly`, `rating` e `link`. A primeira está dentro da faixa.
  - `breakfast: "required"` mantém só as que têm café.
  - `type: "apartment"` → a URL chamada contém `vacation_rentals=true`.
  - Sem chave → `fetch` do Overpass simulado com 2 hotéis → `source: "osm"` e `nightly = targetNightly`.
  - `properties: []` → reserva OSM.
  - Os testes atuais de `searchPlaces` continuam passando.
- [ ] **Step 2:** `npx vitest run src/lib/sources/stays.test.ts src/lib/tools/places.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** O fixture sai do exemplo de `serpapi.com/google-hotels-api`. O `targetNightly` vem da estimativa da planejadora (Task 7).
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `fontes: hospedagem do Google Hotels e reserva no OpenStreetMap`.

---

### Task 5: Atrações e comida (Google Maps e OSM com prioridade Wikidata)

Spec §8 (`findAttractions`, `findFood`) e §10 ("Buscas por base").

**Files:**
- Create: `src/lib/sources/attractions.ts`, `src/lib/sources/__fixtures__/google_maps_search.json`
- Test: `src/lib/sources/attractions.test.ts`

**Interfaces:**
- Consumes: Task 2, `searchPlaces`, `Place`, `PlaceKind`, `haversineM`.
- Produces:
  - Os lugares saem como `Place` (de `tools/places.ts`) acrescidos de campos opcionais, que passam a fazer parte do `PlaceSchema`: `rating?: number`, `reviews?: number`, `priceLevel?: string`, `source?: Source`.
  - `findAttractions(q: { base: string; latitude; longitude; interests: string[]; avoid: string[]; limit?: number /*20*/ }, ctx: { budget; fetchImpl?; overpassOpts? }): Promise<{ places: Place[]; source: Source; note?: string }>`.
    - **Google:** `engine=google_maps`, `type=search`, `ll=@<lat>,<lng>,13z`, primeiro `q="atrações turísticas"` e depois um `q` por interesse (no máximo 2 extras), enquanto houver `budget`.
    - O `kind` é mapeado pelo `type` do Google: museum/gallery → `museum`; park/garden → `park`; viewpoint/scenic → `viewpoint`; o resto → `sight`.
    - Ficam fora: restaurantes, cafés, hotéis e lojas.
    - Ordena por `reviews` e remove duplicados por nome normalizado ou por distância < 50 m.
    - **OSM:** `searchPlaces` com `kinds: ["sight","museum","park","viewpoint"]`, raio de 5.000 m e `limit: 60`. Ordena primeiro os que têm `wikidata`, depois por distância. Corta em `limit`.
  - `findFood(q: { latitude; longitude; radiusM: number; limit?: number /*6*/ }, ctx): Promise<{ places: Place[]; source: Source }>`.
    - **Google:** `q="restaurantes"`, `ll=@<lat>,<lng>,16z`, só os tipos de comida, ordenados por `rating × log10(reviews+1)`.
    - **OSM:** `kinds: ["food","cafe"]`.

- [ ] **Step 1: Testes que falham**
  - Fixture → nenhum lugar com `kind` `food` ou `cafe`. O primeiro tem o maior `reviews`. Todos têm `source: "google"`.
  - Sem chave e Overpass simulado com 3 atrações (1 com `wikidata`, mais distante) → essa vem primeiro.
  - Duas entradas a 30 m com o mesmo nome → sai 1.
  - `findFood` com o fixture → só comida, até 6.
  - `SearchBudget(1)` → faz só a busca "atrações turísticas", sem a busca por interesse.
- [ ] **Step 2:** `npx vitest run src/lib/sources/attractions.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** O fixture sai do exemplo de `serpapi.com/google-maps-api` (`local_results`).
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `fontes: atrações ordenadas por fama e comida perto, Google e OpenStreetMap`.

---

### Task 6: Esquema do esqueleto e orçamento parcial

Spec §6.

**Files:**
- Create: `src/lib/frame/schema.ts`, `src/lib/frame/budget.ts`
- Test: `src/lib/frame/budget.test.ts`, `src/lib/frame/schema.test.ts`

**Interfaces:**
- Consumes: `Range`, `RangeSchema`, `orderRange`, `currencyOf`, `formatRange` (`trip/budget.ts`); `FlightOption` (Task 3); `Stay` (Task 4).
- Produces:
  - `TripFrameSchema` e os tipos `TripFrame`, `Base`, `StayArea`, `Leg`, conforme o spec §6. Valores fixos:
    - `status: "draft" | "approved"`;
    - `Leg.mode: "flight" | "train" | "bus" | "car" | "ferry"`;
    - `Base.id`: slug do nome;
    - `flights: FlightsResult & { chosen: number }`;
    - `estimates: { foodPerDayPerPerson: Range; localTransportPerDayPerPerson: Range; carPerDay: Range }`;
    - `iata: { from: string; to: string }`.
  - `type FrameBudgetLine = { key: "flights" | "legs" | "lodging" | "car" | "food" | "transport"; label: string; range: Range; source: Source }`.
  - `type FrameBudget = { lines: FrameBudgetLine[]; total: Range; vsBudget?: { status: "under" | "within" | "over"; diff: Range } }`.
  - `frameBudget(frame: TripFrame, profile: TravelerProfile): FrameBudget`. Regras do spec §6:
    - comida `× 0,85` quando o `chosenStay` tem `breakfast: true`;
    - a hospedagem usa o `nightly` do `chosenStay` ou, sem ele, a faixa do bairro (o `nightly` da primeira estadia, ou a estimativa);
    - carro = `carPerDay × noites` das bases com `use`;
    - `vsBudget` só quando há `profile.budget.amount`: `within` se o valor estiver entre `total.low` e `total.high`, `under` se estiver acima de `total.high`, `over` se estiver abaixo de `total.low`. `diff` é a distância até o valor.
  - `frameDays(frame): number` = soma das noites + 1.

- [ ] **Step 1: Testes que falham**
  - Frame com 2 bases (3 + 2 noites), voo de 10.000–10.000 para o grupo, 2 adultos, comida 100–150, trecho de trem 200–300 por pessoa e hotel escolhido com diária 500–700 e café → o total confere linha a linha e a comida é multiplicada por 0,85.
  - Sem `chosenStay` → usa a faixa do bairro.
  - Base com carro → linha `car`.
  - `budget.amount` menor que `total.low` → `over`.
  - `TripFrameSchema` recusa `status: "ok"` e aceita o frame de exemplo.
  - Moeda USD é preservada em `frame.currency`.
- [ ] **Step 2:** `npx vitest run src/lib/frame` → FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4:** `npx vitest run src/lib/frame && npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `esqueleto: esquema e orçamento parcial somado pelo código`.

---

### Task 7: Propor o esqueleto (planejadora + conferência + fontes)

Spec §6 ("Regras da planejadora") e §9.

**Files:**
- Create: `src/lib/frame/rules.ts`, `src/lib/frame/propose.ts`
- Test: `src/lib/frame/rules.test.ts`, `src/lib/frame/propose.test.ts`

**Interfaces:**
- Consumes: Tasks 2–6; `buildBrief`, `AREA_MAX_KM`, `destinationKind`, `peopleOf`, `currencyOf`, `monthFromProfile` (de `trip/build.ts`).
- Produces:
  - `FramePlanSchema`: o que o modelo devolve.
    - Bases: `name, latitude, longitude, nights, why, anchors (2–4), dayTrips`, e para cada uma `areas` (2–3) com `name, latitude, longitude, why`.
    - Trechos: `from, to, mode, why, costPerPerson`.
    - `car` por base: `{ base, use, why }`.
    - `iata: { from, to }`.
    - `estimates: { flightPerPerson, nightly, foodPerDayPerPerson, localTransportPerDayPerPerson, carPerDay }`.
  - `fixFramePlan(plan, ctx: { days: number; destination; kind; pacing; youngestChild?: number; driving }): { plan; warnings: string[] }`:
    - descarta bases fora de `AREA_MAX_KM[kind]`; sem nenhuma base, lança `FrameError`;
    - ajusta as noites da última base para a soma dar `dias − 1` (mínimo 1);
    - com `driving === "no"`, força `use: false` em todos e troca `mode: "car"` por `"bus"`;
    - IATA fora de `/^[A-Z]{3}(,[A-Z]{3})*$/` vira `""`, o que faz o voo ir para a reserva;
    - avisa (sem corrigir) base com menos noites que o mínimo do ritmo.
  - `class FrameError extends Error {}`.
  - `proposeFrame(opts: { profile; userTexts: string[]; model: LanguageModel; fetchImpl?; now?: Date; budget?: SearchBudget /*20*/ }): Promise<TripFrame>`:
    1. Chama o modelo com o dossiê e as regras de bases no prompt. Se `fixFramePlan` lançar erro, faz 1 nova tentativa com o erro no prompt.
    2. Datas: `startDate`/`endDate` do perfil, ou `exampleDates`.
    3. Em paralelo: o voo, e os trechos terrestres (`travelTime`, até 3).
    4. Hospedagem: em sequência, primeiro o bairro 0 de cada base; depois os outros, enquanto houver `budget` e tempo (`FRAME_DEADLINE_MS`).
    5. Padrões: `chosenArea = 0`; `chosenStay` = a primeira estadia do bairro 0, ou `null`; voo `chosen` = índice de "best".
    6. `notes`: avisos, "datas de exemplo…", "cota acabou…" (uma vez) e "planejo até 14 dias".
    7. `version: 1`, `status: "draft"`.

- [ ] **Step 1: Testes que falham** (`rules.test.ts`)
  - Soma 13 para 10 dias → a última base passa a ter `9 − (soma das outras)`, mínimo 1.
  - Base a 6.000 km de um destino `country` → descartada.
  - `driving: "no"` → nenhum carro.
  - `iata.from = "Recife"` → `""`.
- [ ] **Step 2: Testes que falham** (`propose.test.ts`, com `MockLanguageModelV4` devolvendo um `FramePlan` fixo e `fetch` simulado que serve os fixtures das Tasks 3–4)
  - O frame sai válido em `TripFrameSchema`, com `status: "draft"` e a soma das noites igual a `dias − 1`.
  - Voo com `source: "google"`, e cada base tem `areas[0].stays.length > 0`.
  - Sem chave → tudo com reserva, `flights.options[0].source === "estimate"`, e o frame continua válido.
  - `SearchBudget(2)` → o voo e uma hospedagem vêm do Google, e o resto vem da reserva.
  - O modelo devolve bases inválidas duas vezes → `FrameError`.
- [ ] **Step 3:** `npx vitest run src/lib/frame` → FAIL.
- [ ] **Step 4: Implementar.** O prompt fica em pt-BR, com as regras do spec §6 ao pé da letra:
  - noites somam `dias − 1`;
  - ritmo tranquilo ≥ 2 noites por base;
  - criança < 6 anos ≥ 3 noites, exceto parada de 1 noite justificada;
  - passeio de um dia vai em `dayTrips`;
  - carro só com `driving` yes/if-worth;
  - trechos em ordem: origem → bases → origem.
- [ ] **Step 5:** `npx vitest run && npx tsc --noEmit` → PASS.
- [ ] **Step 6:** Commit `esqueleto: a planejadora propõe bases e trechos, o código confere e busca voo e hospedagem`.

---

### Task 8: Ajustar e aprovar o esqueleto

Spec §7 (`adjustFrame`, `approveFrame`).

**Files:**
- Create: `src/lib/frame/adjust.ts`
- Test: `src/lib/frame/adjust.test.ts`

**Interfaces:**
- Consumes: Tasks 4, 6 e 7 (`fixFramePlan`, `findStays`, `findFlights`).
- Produces:
  - `FrameChangeSchema`: união discriminada por `kind` com os 10 tipos do spec §7, com os nomes de campo exatos:
    - `nights { base, nights }`;
    - `removeBase { base }`;
    - `addBase { name, nights, after }`;
    - `chooseArea { base, area }`;
    - `chooseStay { base, area, stay }`;
    - `stayType { type }`;
    - `car { base, use }`;
    - `chooseFlight { option }`;
    - `dates { start, end }`;
    - `cheaper {}`.

    `base` aceita o id ou o nome (sem distinguir maiúsculas nem acentos). `area` e `stay` são índices.
  - `adjustFrame(frame: TripFrame, change: FrameChange, opts: { profile; userTexts; model: LanguageModel; fetchImpl?; now?; budget?: SearchBudget /*6*/ }): Promise<TripFrame>`:
    - **Só contas, sem busca nem modelo:** `chooseArea`, `chooseStay`, `car`, `chooseFlight`, e `nights` quando a soma ainda fecha. Se não fechar, `nights` tira a diferença da última outra base, com mínimo de 1.
    - **Com busca:** `stayType` (refaz a hospedagem de cada base), `dates` (refaz voo e hospedagem, com `example: false`), e `chooseArea` num bairro sem estadias (busca só esse bairro).
    - **Com modelo:** `addBase`, `removeBase` e `cheaper`. Chamam a planejadora com o frame atual resumido e o pedido, e depois `fixFramePlan` e as buscas só das bases novas.
    - Em todos os casos: `version + 1`, `status: "draft"`, e o orçamento é recalculado pela interface com `frameBudget`.
  - `approveFrame(frame): TripFrame` → `status: "approved"`.
  - `class FrameChangeError extends Error {}` para base, área ou estadia inexistente, com uma mensagem pt-BR que cita as opções válidas.

- [ ] **Step 1: Testes que falham**
  - `chooseStay` com índice válido → `chosenStay` muda, `fetch` não é chamado e `version` cresce.
  - `nights { base: "Tóquio", nights: 3 }` num frame 5 + 5 de 11 dias → Tóquio fica com 3 e Quioto com 7.
  - `car` com `driving: "no"` no perfil → `FrameChangeError`.
  - `chooseStay` com índice inexistente → `FrameChangeError`, com a mensagem citando as opções.
  - `stayType { type: "apartment" }` → refaz as buscas, e a URL simulada contém `vacation_rentals=true`.
  - `approveFrame` → `approved`. Um `adjustFrame` depois → `draft`.
  - Base por nome sem acento ("Quioto" = "quioto").
- [ ] **Step 2:** `npx vitest run src/lib/frame/adjust.test.ts` → FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `esqueleto: ajustes que só refazem o necessário e aprovação`.

---

### Task 9: Ferramentas da conversa, prompt por fase e frame no corpo do chat

Spec §4 e §7.

**Files:**
- Modify: `src/lib/agent/tools.ts`, `src/lib/agent/prompt.ts`, `src/lib/agent/run.ts`, `src/app/api/chat/route.ts`
- Create: `src/lib/frame/summary.ts`
- Test: `src/lib/agent/tools.test.ts`, `src/lib/agent/prompt.test.ts`, `src/lib/frame/summary.test.ts`, `src/lib/agent/run.test.ts`

**Interfaces:**
- Consumes: Tasks 6–8; `missingForFrame`, `missingText`.
- Produces:
  - `buildTools(profile, fetchImpl, now, deps: { planner?: LanguageModel; frame?: TripFrame; userTexts?: string[] })` ganha 3 ferramentas:
    - `proposeFrame({})`: com `missingForFrame` não vazio, devolve `{ ok: false, error: "Ainda falta saber <missingText>." }`. Com frame já existente, devolve `{ ok: false, error: "Já existe um esqueleto; use adjustFrame." }`. Fora isso, devolve `{ ok: true, frame }`.
    - `adjustFrame({ change })`: sem frame, devolve `{ ok: false, error: "Ainda não há esqueleto; use proposeFrame." }`. Com `FrameChangeError`, devolve `{ ok: false, error }`.
    - `approveFrame({})`: devolve `{ ok: true, frame }`.

    As três usam `toModelOutput` (confira a assinatura em `node_modules/@ai-sdk/provider-utils/dist/index.d.ts`) para mandar ao modelo só `frameSummary(frame)` ou o texto do erro.
  - `frameSummary(frame, profile): string`: no máximo ~1.200 caracteres, com:
    - uma linha por base: "Tóquio (5 noites) — bairro Shinjuku, Hotel X R$ 600–700/noite [google]";
    - o voo escolhido;
    - o total parcial e `vsBudget`;
    - o status.
  - `systemPrompt(profile, today, frame?)` descreve as fases:
    - **sem frame e com obrigatórios faltando:** proibido falar de hospedagem, voo ou roteiro como se desse para montar;
    - **sem frame e completo:** "chame proposeFrame agora";
    - **frame `draft`:** discuta, use `adjustFrame` para qualquer mudança, use os números do frame e não invente outros, chame `approveFrame` quando a pessoa aprovar;
    - **frame `approved`:** diga que o botão "Montar roteiro" está liberado.
  - `runAgent({ …, frame?, userTexts? })` repassa o frame. O corpo de `/api/chat` aceita `frame: TripFrameSchema.optional()`. `maxDuration = 120`.
  - O `MAX_STEPS` sobe para 5, para caber a ferramenta do esqueleto + texto + atalhos.

- [ ] **Step 1: Testes que falham**
  - `proposeFrame` com perfil incompleto → `ok: false`, com o texto do que falta.
  - `proposeFrame` com frame existente → `ok: false`.
  - `adjustFrame` sem frame → `ok: false`.
  - Com planejadora simulada e `fetch` sem chave → `ok: true`, e o resultado do `toModelOutput` tem menos de 1.500 caracteres e contém "noites".
  - `frameSummary` para o frame de exemplo → contém o nome de cada base e "[google]" ou "[estimativa]".
  - `systemPrompt` com frame `draft` → contém "adjustFrame" e não contém "Montar roteiro está liberado". Com `approved` → contém "Montar roteiro".
  - O teste da rota (em `run.test.ts`) aceita o corpo com frame.
- [ ] **Step 2:** `npx vitest run src/lib/agent src/lib/frame/summary.test.ts` → FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet` → PASS.
- [ ] **Step 5:** Commit `agente: fases da conversa e ferramentas do esqueleto`.

---

### Task 10: Cartão do esqueleto no chat e estado no cliente

Spec §11 ("Cartão do esqueleto no chat").

**Files:**
- Create: `src/components/frame/FrameCard.tsx`, `src/lib/frame/client.ts`
- Modify: `src/components/Concierge.tsx`, `src/lib/chat/handoff.ts`
- Test: `src/lib/frame/client.test.ts`, `src/lib/chat/handoff.test.ts`

**Interfaces:**
- Consumes: Task 6 (`TripFrame`, `frameBudget`), Task 9 (partes `tool-proposeFrame`, `tool-adjustFrame` e `tool-approveFrame`).
- Produces:
  - `latestFrame(messages): TripFrame | null`: o último `output.frame` com `ok: true` entre as três ferramentas.
  - `frameMessages`: textos dos botões, exatamente:
    - `chooseStay`: `` `Escolho ${stay.name} (${area.name}) em ${base.name}.` ``;
    - `chooseArea`: `` `Prefiro ficar em ${area.name}, em ${base.name}.` ``;
    - `chooseFlight`: `` `Prefiro o voo ${label === "cheapest" ? "mais barato" : "melhor"}.` ``;
    - aprovar: `"Aprovo o esqueleto."`;
    - atalhos: `"Quero gastar menos."`, `"Quero menos trocas de hotel."`.
  - `Handoff` ganha `frame?: TripFrame`, e `takeHandoff` aceita o formato sem `frame`.
  - `FrameCard({ frame, profile, active, onSend, onPeek })`:
    - seções Rota, Voo, Hospedagem (abas por base), Carro, Orçamento e as ações;
    - os anteriores (`active = false`) ficam recolhidos como "versão anterior";
    - cada número mostra a origem: "Google · 06/10" ou "estimativa";
    - `onPeek(point | null)` é chamado no hover de um bairro ou hotel com coordenadas.
  - No `Concierge`:
    - envia `{ profile, frame }` em `sendMessage` e `regenerate`;
    - enquanto `tool-proposeFrame` ou `tool-adjustFrame` está `input-available`, mostra "Montando o esqueleto…";
    - "Montar roteiro" só aparece com `ready && frame?.status === "approved"`;
    - `stashHandoff({ profile, userTexts, frame })`.

- [ ] **Step 1: Testes que falham**
  - `latestFrame` com mensagens contendo proposeFrame v1 e adjustFrame v2 → v2.
  - Uma saída `ok: false` posterior não apaga o frame.
  - `takeHandoff` com o JSON antigo (sem frame) → `frame` indefinido. Com frame → frame válido.
- [ ] **Step 2:** `npx vitest run src/lib/frame/client.test.ts src/lib/chat/handoff.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** Siga o estilo editorial atual (tokens de `globals.css`, tema claro e escuro). Os links abrem em nova aba com `rel="noreferrer"`. Formate os valores com `formatRange`.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet && npx next build` → PASS.
- [ ] **Step 5: Verificação no navegador** (Playwright, 1440×900 e 390×844). Com uma conversa simulada, monte uma página de teste fora do repositório ou injete mensagens com o fixture de frame: o cartão aparece, as abas trocam, "Escolher" dispara `sendMessage` com o texto exato e não há erro no console.
- [ ] **Step 6:** Commit `chat: cartão do esqueleto com escolhas e aprovação`.

---

### Task 11: Caderno, mapa da conversa e rodapé de uso

Spec §11 ("Caderno", "Mapa do chat", "Rodapé do chat").

**Files:**
- Modify: `src/components/ProfileCard.tsx`, `src/components/Concierge.tsx`, `src/lib/profile-rows.ts`
- Create: `src/components/frame/UsageFooter.tsx`, `src/lib/frame/map.ts`
- Test: `src/lib/frame/map.test.ts`

**Interfaces:**
- Consumes: Task 10 (`latestFrame`, `onPeek`), `MapView` (`lib/map/view.ts`), `MapPoint`, `GET /api/usage` (Task 2).
- Produces:
  - `frameMapView(frame, slot: string, peek?: { id: string; name: string; latitude: number; longitude: number }): MapView`: modo `panel`, `points` com as bases na ordem (`id = base.id`, nome com o número), `route: true`. Com `peek`, o ponto é acrescentado e `zoomTo = peek.id`.
  - `ProfileCard` ganha a seção "Esqueleto": as bases com noites, o hotel escolhido, o total parcial (`frameBudget`) e o selo "rascunho" ou "aprovado".
  - `UsageFooter`: busca `/api/usage` ao montar e depois de cada resposta concluída (`status` volta a `ready`). Mostra "Buscas Google este mês: {used}/{limit}" e fica âmbar com `left < 25`. Não renderiza nada com 204 ou erro.

- [ ] **Step 1: Testes que falham**
  - `frameMapView` com 3 bases → 3 pontos em ordem e `route: true`.
  - Com `peek` → 4 pontos e `zoomTo = peek.id`.
- [ ] **Step 2:** `npx vitest run src/lib/frame/map.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** No `Concierge`, use `frameMapView` quando há frame. Sem frame, o mapa continua como hoje.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet && npx next build` → PASS.
- [ ] **Step 5: Verificação no navegador:** com o fixture de frame, as bases aparecem numeradas, o hover num hotel aproxima, e o rodapé some sem chave.
- [ ] **Step 6:** Commit `chat: esqueleto no caderno, bases no mapa e uso da cota`.

---

### Task 12: Roteiro guiado por atrações em cima do esqueleto

Spec §10.

**Files:**
- Modify: `src/lib/trip/schema.ts`, `src/lib/trip/build.ts`, `src/lib/trip/body.ts`, `src/app/api/trips/route.ts`, `src/lib/trip/budget.ts`, `src/lib/trip/swap.ts`
- Create: `src/lib/trip/days.ts`, `src/lib/trip/meals.ts`
- Test: `src/lib/trip/days.test.ts`, `src/lib/trip/meals.test.ts`, `src/lib/trip/build.test.ts`, `src/lib/trip/budget.test.ts`, `src/lib/trip/swap.test.ts`

**Interfaces:**
- Consumes: Tasks 5 e 6 (`findAttractions`, `findFood`, `TripFrame`, `frameBudget`, `SearchBudget`).
- Produces:
  - Esquema, todos os campos opcionais (viagens antigas):
    - `DaySchema` ganha `type?: "normal" | "daytrip" | "travel" | "free"` e `base?: string` (id);
    - `ItemSchema` ganha `role?: "anchor" | "secondary" | "meal"`, `durationMin?: number`, `tip?: string` e `near?: number` (índice do item âncora no mesmo dia);
    - `TripSchema` ganha `frame?: TripFrameSchema`.
  - `dayPlan(frame): { n: number; base: string; type: "travel" | "normal" }[]`:
    - um dia por `frameDays(frame)`;
    - o dia 1 e o primeiro dia de cada base seguinte são `travel`;
    - o último dia é `travel` quando há mais de 1 dia;
    - o resto é `normal`.
  - `PlanSchema` passa a devolver, por dia, `type` (o modelo só pode trocar `normal` por `daytrip` ou `free`) e itens não-refeição com `role`, `durationMin`, `tip` e `price`. As refeições não vêm do modelo.
  - `assignMeals(day, places, food: Place[], usedIds: Set<string>, ctx: { breakfastIncluded: boolean }): Day`:
    - café da manhã "no hotel" (sem lugar) quando incluso;
    - almoço = a comida mais bem ranqueada a até 800 m da âncora da manhã (ou da primeira âncora);
    - jantar = a mais bem ranqueada a até 800 m da última âncora, sem repetir lugar na viagem;
    - sem candidata: item `title: "Livre perto de <âncora>"`, `placeId: null`, `role: "meal"`;
    - no máximo 2 refeições com lugar.

    Ranqueamento: `rating × log10(reviews+1)` quando há; senão, a distância.
  - `buildTrip({ profile, userTexts, frame, model, … })`:
    - lança `TripInputError("Aprove o esqueleto primeiro.")` se `frame?.status !== "approved"`;
    - busca `findAttractions` por base (teto: `SearchBudget(12)` para o roteiro inteiro);
    - pega o clima;
    - chama o modelo com `dayPlan`, as atrações por base, `dayTrips`, o ritmo (tranquilo 1 âncora + 1 secundária; moderado 2; intenso 3) e a regra do meio dia livre (criança < 6 ou ritmo tranquilo: 1 a cada ~4 dias);
    - busca `findFood` por grupo de âncoras (âncoras a até 1,5 km se juntam; no máximo 3 grupos por base) e chama `assignMeals`;
    - confere: lugares só da lista; todo `normal` com ≥ 1 item não-comida com lugar, senão vira `free` com aviso; a `base` do dia vem de `dayPlan`;
    - salva `trip.frame`.
  - Os passos de progresso continuam os 5 atuais. O passo `areas` vira "Atrações por base".
  - `estimateBudget(trip)`: com `trip.frame`, as linhas são as de `frameBudget` + `activities` (ingressos de itens `role !== "meal"` × pessoas), cada uma com `source`. Sem frame, o comportamento continua o atual.
  - `TripBodySchema` ganha `frame: TripFrameSchema.optional()`. A rota responde 400 com "Aprove o esqueleto primeiro." quando falta frame aprovado.
  - `suggestSwaps`/`applySwap`:
    - âncora ou secundária → candidatas entre as atrações da mesma base;
    - refeição → comida a até 800 m da âncora `near`;
    - sem `role` (viagem antiga) → como hoje.

- [ ] **Step 1: Testes que falham**
  - `dayPlan` com bases 3 + 2 noites (6 dias) → tipos `[travel, normal, normal, travel, normal, travel]` e bases `[A, A, A, B, B, B]`.
  - `dayPlan` com 1 base de 1 noite (2 dias) → `[travel, travel]`.
  - `assignMeals`:
    - com o café incluso, o primeiro item é o café no hotel;
    - almoço a ≤ 800 m da âncora da manhã;
    - sem comida perto → "Livre perto de X";
    - nunca 3 refeições com lugar;
    - não repete um lugar já usado.
  - `buildTrip` sem frame aprovado → `TripInputError`.
  - Com frame aprovado, modelo simulado e `fetch` sem chave (OSM simulado):
    - cada dia `normal` tem ≥ 1 item com `role` `anchor` e lugar não-comida;
    - nenhum item do modelo com `placeId` fora da lista;
    - `trip.frame` foi salvo;
    - `trip.days.length === frameDays(frame)`.
  - O modelo devolve um dia `normal` só com comida → vira `free` com aviso no progresso.
  - `estimateBudget` com frame → a linha `flights` vem do frame (`source: "google"`), e refeições não entram em `activities`.
  - Viagem antiga (fixture atual) → o orçamento e a renderização continuam iguais.
  - A rota `/api/trips` sem frame → 400.
- [ ] **Step 2:** `npx vitest run src/lib/trip` → FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet && npx next build` → PASS.
- [ ] **Step 5:** Commit `roteiro: dias por base, atrações no centro e refeições perto delas`.

---

### Task 13: Tela do roteiro com Logística, base do dia e atrações em destaque

Spec §11 ("Tela do roteiro").

**Files:**
- Modify: `src/components/trip/TripView.tsx`, `src/components/trip/TripBuilder.tsx`, `src/components/trip/SwapPanel.tsx` (só se precisar do `role`)
- Create: `src/components/trip/Logistics.tsx`, `src/lib/trip/dayview.ts`
- Test: `src/lib/trip/dayview.test.ts`

**Interfaces:**
- Consumes: Tasks 6 e 12.
- Produces:
  - `dayHeader(trip, day): { base?: string; stay?: string; badge?: "Bate-volta" | "Deslocamento" | "Livre" }`. O nome da base e da hospedagem escolhida saem de `trip.frame`.
  - `dayMapPoints(trip, day): MapPoint[]`: como hoje, mas com o hotel escolhido (quando tem coordenadas) como primeiro e último ponto, com id `"stay"`.
  - `Logistics({ trip })`: voo escolhido, trechos com meio, tempo e custo, hospedagem por base (bairro, hotel, diária, link), carro por base e a origem de cada número. Só aparece com `trip.frame`.
  - No `TripView`:
    - itens `anchor`: nome maior, duração ("~2 h"), ingresso (`formatItemPrice`) e dica;
    - `meal`: estilo discreto, indentado sob a âncora `near`;
    - o cartão do orçamento mostra "Google" ou "estimativa" por linha.
  - `TripBuilder` envia o `frame` do handoff no `POST /api/trips`.

- [ ] **Step 1: Testes que falham**
  - `dayHeader` de um dia `daytrip` na base Quioto com o hotel X → `{ base: "Quioto", stay: "Hotel X", badge: "Bate-volta" }`.
  - Viagem sem frame → `{}`.
  - `dayMapPoints` com hotel → primeiro e último ponto com id `"stay"`. Sem coordenadas do hotel → igual a hoje.
- [ ] **Step 2:** `npx vitest run src/lib/trip/dayview.test.ts` → FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet && npx next build` → PASS.
- [ ] **Step 5: Verificação no navegador** (Playwright, 1440×900 e 390×844), com uma viagem de fixture com frame salva em `.data/trips` e outra antiga:
  - a Logística aparece só na nova;
  - o traçado do dia começa no hotel;
  - a viagem antiga abre sem erro;
  - nenhum erro no console.
- [ ] **Step 6:** Commit `roteiro: logística, base do dia e atrações em destaque`.

---

### Task 14: Documentação e verificação real

**Files:**
- Modify: `README.md`, `docs/archive/ANALISE-RECOMECO.md`, `.env.example`

- [ ] **Step 1: Atualizar a documentação.**
  - README: as fases da conversa; a SerpApi (`SERP_API_API_KEY`, plano grátis de 250/mês, cache de 6 h, tetos 20/6/12, reserva); os obrigatórios novos.
  - `.env.example`: `SERP_API_API_KEY=` com um comentário.
  - ANALISE-RECOMECO: uma linha com o link para o spec.
- [ ] **Step 2:** `npx vitest run && npx next build` → PASS.
- [ ] **Step 3:** Commit `docs: esqueleto da viagem e SerpApi`.
- [ ] **Step 4: Verificação real** (pelo controlador, no computador do Enzo, depois da revisão final): com o app instalado e o `npm run dev` rodando, gaste 2 ou 3 buscas reais, usando o navegador embutido ou a rota direta: voo Recife → Tóquio e um bairro de Tóquio. Confira:
  - os preços em BRL;
  - o cache funcionando (a segunda chamada não gasta);
  - o rodapé de uso.
