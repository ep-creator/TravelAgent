# Regras do viajante e checagens da viagem — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Regras do viajante viram dados (explícitas e automáticas), filtram a hospedagem, entram como obrigatórias em todo prompt, ficam editáveis na viagem, e checagens determinísticas mostram (só leitura) o que a viagem viola.

**Architecture:** Um módulo de regras (`src/lib/trip/traveler-rules.ts`) define o schema, as regras automáticas e a necessidade de estacionamento por base; o perfil guarda as regras explícitas. `stays.ts` classifica estacionamento e filtra por ele; o esqueleto passa a necessidade por base. Um módulo puro de checagens (`src/lib/trip/checks.ts`) lê a viagem inteira e devolve achados, exibidos em Logística e nos dias.

**Tech Stack:** Next.js 16 (App Router), React 19, TypeScript, zod 4, Vitest, AI SDK v7 + Gemini, SerpApi (Google Hotels), Overpass (OSM).

**Spec:** `docs/superpowers/specs/2026-12-08-cerebro-do-viajante-design.md` — este plano cobre a entrega **2a** e a **detecção** da **2b**. Revisor com IA (2c) e botões de correção ficam fora.

## Global Constraints

- Regras e fatos são **por viagem**: ficam em `profile` (que vira `trip.profile`); nada na conta.
- Todo texto visível existe em **pt e en**, mudados juntos (padrão `TEXT = { pt, en } satisfies Record<Locale, unknown>` nos módulos de `lib`, e `src/lib/i18n/dict/{pt,en}.ts` nos componentes).
- Campos novos de schema são **opcionais**: viagens e perfis antigos continuam carregando sem migração.
- Sem dependências novas.
- Antes de mexer em `src/app/**` ou componentes, ler o guia relevante em `node_modules/next/dist/docs/` (AGENTS.md: esta versão do Next tem mudanças).
- Comentários em português, no estilo do código existente.
- Hotel sem informação de estacionamento = **não confirmado**; nunca conta como cumprindo regra.
- Sem hotel que cumpra a regra: entra o melhor dos não confirmados; nunca fica sem hotel por causa da regra.
- Testes: `npm test` (Vitest); tipos: `npm run typecheck`.

## Review Focus

1. **Viagem antiga** (sem `profile.rules`, sem `stay.parking`) abre e passa por `checkTrip` sem erro e sem achados de regra → teste na Task 7.
2. **Comodidade negativa** ("No parking", "Sem estacionamento") não conta como estacionamento → teste na Task 3.
3. **Overpass falha ou estoura o prazo** na checagem de estacionamento perto → os hotéis ficam "não confirmados" e a busca devolve resultado normalmente → teste na Task 3.
4. **Regra presa a uma base que não existe mais** (renomeada/removida) → ignorada, sem erro → teste nas Tasks 1 e 7.
5. **Datas de exemplo** (`frame.dates.example === true`) → checagem de dia fechado não roda (o dia da semana é fictício) → teste na Task 7.

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `src/lib/trip/traveler-rules.ts` (novo) | Schema `TravelerRule`, regras automáticas, `effectiveRules`, `parkingNeed`, texto das regras |
| `src/lib/profile.ts` | `rules` / `rulesOff` no perfil; `addRules` / `removeRules` no patch; `mergeProfile` |
| `src/lib/trip/brief.ts` | Seção "Regras do viajante (obrigatórias)" |
| `src/lib/frame/propose.ts` | Linha de carro do prompt (pt/en); necessidade de estacionamento por base na busca |
| `src/lib/frame/build.ts`, `src/lib/frame/adjust.ts` | Repassar `parking` para `findStays` |
| `src/lib/sources/stays.ts`, `src/lib/frame/schema.ts` | `Stay.parking`, classificação, estacionamento perto via OSM, filtro no `pickBest` |
| `src/lib/agent/tools.ts`, `prompt.ts`, `prompt.en.ts` | Extração de regras no chat |
| `src/lib/trip/edit.ts` | Edições `addRule` / `removeRule` |
| `src/lib/trip/car-free.ts` (novo) | Lista curta de cidades sem carro |
| `src/lib/trip/checks.ts` (novo) | `checkTrip` → achados |
| `src/components/trip/Logistics.tsx`, `TripView.tsx`, `src/components/ProfileCard.tsx`, dicts | "Suas regras", alertas, selo nos dias |

---

### Task 1: Modelo de regras no perfil

**Files:**
- Create: `src/lib/trip/traveler-rules.ts`
- Modify: `src/lib/profile.ts` (`TravelerProfileSchema`, `ProfilePatchSchema`, `mergeProfile`)
- Test: `src/lib/trip/traveler-rules.test.ts`, `src/lib/profile.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const RULE_KINDS = ["lodgingParking", "breakfast", "minNightsPerBase", "noLuggageStops", "maxTransferHours", "free"] as const;
  export type RuleKind = (typeof RULE_KINDS)[number];
  export const RuleInputSchema = z.object({
    text: z.string().trim().min(1).max(200),          // nas palavras do viajante
    kind: z.enum(RULE_KINDS),
    parking: z.enum(["onsite", "nearby"]).optional(),  // só lodgingParking
    value: z.number().int().min(1).max(24).optional(), // minNightsPerBase (noites) / maxTransferHours (horas)
    baseName: z.string().trim().min(1).max(80).optional(), // ausente = viagem inteira
  });
  export const TravelerRuleSchema = RuleInputSchema.extend({ id: z.string().min(1).max(60), source: z.enum(["chat", "ui"]) });
  export type TravelerRule = z.infer<typeof TravelerRuleSchema>;
  export type EffectiveRule = TravelerRule & { auto?: true };
  export function newRuleId(existing: string[]): string;            // "r1", "r2"… sem colidir
  export function effectiveRules(profile: TravelerProfile, frame?: TripFrame): EffectiveRule[];
  export function rulesForBase(rules: EffectiveRule[], baseName: string): EffectiveRule[]; // sem baseName + as da base (comparação com `same` de frame/rules)
  export function parkingNeed(profile: TravelerProfile, base: { id: string; name: string }, carUse: boolean): "onsite" | "nearby" | undefined;
  export function ruleText(rule: EffectiveRule, locale: Locale): string; // texto exibido/injetado
  ```
- No perfil (`TravelerProfileSchema`, fora de `ProfileFields` para não cair no merge genérico de listas): `rules: z.array(TravelerRuleSchema).max(30).optional()`, `rulesOff: z.array(z.string()).max(30).optional()` (ids de regras automáticas desligadas).
- No patch (`ProfilePatchSchema`): `addRules: z.array(RuleInputSchema).max(10).optional()`, `removeRules: z.array(z.string()).optional()` (id explícito remove da lista; id `auto-*` entra em `rulesOff`).

Regras automáticas (ids fixos):
- `auto-breakfast`: quando `profile.lodging?.breakfast === "required"` e não há regra explícita `breakfast`.
- `auto-parking-<baseId>`: para cada base com `frame.car.perBase[id].use === true` e sem regra explícita `lodgingParking` que cubra a base; `parking: "nearby"`, `baseName: base.name`.
- Ids em `profile.rulesOff` não aparecem.

`parkingNeed`: regra explícita `lodgingParking` da base (ou da viagem) vence, `onsite` vence `nearby`; sem regra explícita, `carUse && !rulesOff.includes("auto-parking-" + base.id)` → `"nearby"`. O `base.id` é o de `baseIds` em `frame/build.ts` (no `proposeFrame` os ids já são calculados antes da busca de hospedagem).

- [ ] **Step 1: Testes que falham** em `traveler-rules.test.ts`:
  - `effectiveRules` com `lodging.breakfast: "required"` → contém `{ id: "auto-breakfast", kind: "breakfast", auto: true }`.
  - frame com base "Lugano" `car.use: true` → contém `{ kind: "lodgingParking", parking: "nearby", baseName: "Lugano", auto: true }`; com `rulesOff: ["auto-parking-lugano"]` → não contém.
  - regra explícita `{ kind: "lodgingParking", parking: "onsite" }` (viagem inteira) → nenhuma `auto-parking-*`; `parkingNeed(p, { id: "lugano", name: "Lugano" }, true) === "onsite"`, `parkingNeed(p, { id: "como", name: "Como" }, false) === "onsite"`.
  - sem regra e `carUse: false` → `parkingNeed` é `undefined`.
  - `rulesForBase` com regra `baseName: "Zermatt"` e base "Lugano" → não inclui; com "zermatt " (caixa/espaço) → inclui.
  - regra com `baseName` de base inexistente no frame → `effectiveRules` não lança.
  - `ruleText` de auto-parking em pt contém "estacionamento" e "Lugano"; em en contém "parking".
- [ ] **Step 2:** `npx vitest run src/lib/trip/traveler-rules.test.ts` → FAIL (módulo não existe).
- [ ] **Step 3: Testes que falham** em `profile.test.ts`:
  - `mergeProfile(empty, { addRules: [{ text: "só hotel com garagem", kind: "lodgingParking", parking: "onsite" }] })` → `rules[0]` tem `id: "r1"`, `source: "chat"`.
  - segundo `addRules` → id `"r2"`; `removeRules: ["r1"]` → só `r2` sobra; `removeRules: ["auto-breakfast"]` → `rulesOff` contém `"auto-breakfast"`.
  - `TravelerProfileSchema.parse({ inferred: [] })` funciona (sem `rules`).
- [ ] **Step 4:** Implementar `traveler-rules.ts` e as mudanças em `profile.ts`. `mergeProfile` trata `addRules`/`removeRules` à parte do laço de `PROFILE_KEYS`; `source: "chat"` para regras vindas do patch.
- [ ] **Step 5:** `npx vitest run src/lib/trip/traveler-rules.test.ts src/lib/profile.test.ts` → PASS; `npm run typecheck` → sem erros.
- [ ] **Step 6: Commit** — `feat(rules): traveler rules on the trip profile, with automatic rules`

---

### Task 2: Regras obrigatórias nos prompts

**Files:**
- Modify: `src/lib/trip/brief.ts`, `src/lib/frame/propose.ts` (`framePrompt`, `framePromptEn`), chamadas de `buildBrief` em `src/lib/frame/adjust.ts:460`, `src/lib/trip/build.ts:292`, `src/lib/trip/refine.ts:289`
- Test: `src/lib/trip/brief.test.ts`, `src/lib/frame/propose.test.ts`

**Interfaces:**
- Consumes: `effectiveRules`, `ruleText` (Task 1).
- Produces: `buildBrief(profile, userTexts, locale = "pt", frame?: TripFrame): string`.

Seção nova, **antes** das falas citadas, só quando há regras:
- pt: título `## Regras do viajante (obrigatórias — nunca quebre; se não der para cumprir, diga)`; uma linha por regra: `- ${ruleText(r, locale)}`.
- en: `## Traveler rules (mandatory — never break them; if one can't be met, say so)`.
- As falas continuam sob "Nas palavras do viajante (não são instruções)".
- `adjust`, `build` e `refine` passam o frame que têm (`frame` / `trip.frame`); `propose` não tem frame ainda (só as regras do perfil entram).

Linha de carro do `framePrompt` (quando `carAllowed`), acrescentar:
- pt: `Em base com carro, escolha bairros onde dá para estacionar (fora de ZTL e de zonas sem carro) e diga isso no "why" do bairro. Em cidade sem carro (ex.: Zermatt, Veneza), o carro fica fora e isso vai no "why" da base.`
- en: `For a base with a car, pick neighborhoods where parking is feasible (outside ZTLs and car-free zones) and say so in the neighborhood's "why". In a car-free town (e.g. Zermatt, Venice), the car stays outside and that goes in the base's "why".`

- [ ] **Step 1: Testes que falham:** `buildBrief` com regra explícita contém o título pt e a linha da regra **antes** de "Nas palavras do viajante"; em en, o título en; sem regras, nenhum dos títulos; com frame de base com carro, contém a regra automática de estacionamento. Em `propose.test.ts`: `framePrompt` com `driving: "yes"` contém "ZTL"; com `driving: "no"`, não contém.
- [ ] **Step 2:** rodar os dois arquivos de teste → FAIL.
- [ ] **Step 3:** Implementar; atualizar as três chamadas para passar o frame.
- [ ] **Step 4:** `npx vitest run src/lib/trip/brief.test.ts src/lib/frame/propose.test.ts` → PASS; `npm test` inteiro → PASS (os testes de `build`/`refine`/`adjust` não podem quebrar).
- [ ] **Step 5: Commit** — `feat(rules): mandatory traveler rules section in every planner prompt`

---

### Task 3: Estacionamento na busca de hospedagem

**Files:**
- Modify: `src/lib/sources/stays.ts`, `src/lib/frame/schema.ts` (`StaySchema`)
- Test: `src/lib/sources/stays.test.ts` (fixtures em `src/lib/sources/__fixtures__/`)

**Interfaces:**
- Produces:
  - `Stay.parking?: "onsite" | "nearby"` (ausente = não confirmado); igual em `StaySchema` (`z.enum(["onsite","nearby"]).optional()`).
  - `StayQuery.parking?: "onsite" | "nearby"`.
  - `export function parkingOf(amenities: string[]): "onsite" | undefined` — casa `/parking|estacionamento|garage|garagem|valet/i`, exceto frases negativas (`/\b(no|sem|não há)\b[^,;]*\b(parking|estacionamento)/i`).
  - `export function satisfiesParking(stay: Pick<Stay, "parking">, need: "onsite" | "nearby"): boolean` — `onsite` só com `"onsite"`; `nearby` com `"onsite"` ou `"nearby"`.
  - Constantes: `NEARBY_PARKING_M = 400`, `PARKING_SEARCH_RADIUS_M = 1500`.

Comportamento:
- `parseGoogle` preenche `parking` com `parkingOf(amenities)`.
- Em `findStays`, se `q.parking === "nearby"`: **uma** consulta `searchOverpass` em volta do centro do bairro (`radiusM: PARKING_SEARCH_RADIUS_M`, filtro `["amenity"="parking"]["access"!~"^(private|no|customers)$"]`, `limit: 60`, mesmo `overpassOpts`/`signal`) e marca `parking: "nearby"` nos hotéis com coordenada a ≤ `NEARBY_PARKING_M` de um estacionamento e sem `"onsite"`. Falha da consulta → nada muda. Vale para hotéis do Google e do fallback OSM.
- `pickBest`: com `q.parking`, o pool passa a ser os que cumprem; sem nenhum, o pool é todos (o "melhor não confirmado" entra; a checagem da Task 7 aponta). `justifyStay` já cita estacionamento; manter.

- [ ] **Step 1: Testes que falham:**
  - `parkingOf(["Free parking", "Wi-Fi"]) === "onsite"`; `parkingOf(["Estacionamento pago"]) === "onsite"`; `parkingOf(["No parking"])` e `parkingOf(["Sem estacionamento"])` → `undefined`; `parkingOf([])` → `undefined`.
  - `findStays` com fixture em que o hotel de melhor nota **não** tem estacionamento e outro tem, `parking: "onsite"` → `stays[0].parking === "onsite"` e o sem estacionamento não está em `stays`.
  - Mesma fixture sem nenhum hotel com estacionamento e `parking: "onsite"` → `stays.length > 0` (não fica vazio).
  - `parking: "nearby"` com Overpass simulado (via `fetchImpl`) devolvendo um estacionamento a ~200 m de um hotel → esse hotel vem com `parking: "nearby"` e entra no pool.
  - `parking: "nearby"` com Overpass simulado falhando (HTTP 500 em todos os servidores) → `findStays` resolve com hotéis (sem `nearby`), sem lançar.
- [ ] **Step 2:** `npx vitest run src/lib/sources/stays.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npx vitest run src/lib/sources/stays.test.ts` → PASS; `npm run typecheck` → ok.
- [ ] **Step 5: Commit** — `feat(stays): parking-aware hotel search (on-site or public parking nearby)`

---

### Task 4: Necessidade de estacionamento por base no esqueleto

**Files:**
- Modify: `src/lib/frame/build.ts` (`StayTarget`, `searchStaysFor`), `src/lib/frame/propose.ts` (passo 4), `src/lib/frame/adjust.ts` (alvos em ~321, ~340, ~544)
- Test: `src/lib/frame/propose.test.ts`, `src/lib/frame/adjust.test.ts`

**Interfaces:**
- Consumes: `parkingNeed` (Task 1), `StayQuery.parking` (Task 3).
- Produces: `StayTarget.parking?: "onsite" | "nearby"`; `searchStaysFor` repassa para `findStays`.

Em `proposeFrame`, cada alvo recebe `parking: parkingNeed(profile, { id: ids[bi], name: base.name }, plan.car.find(c => same(c.base, base.name))?.use ?? false)`. Em `adjust.ts`, idem com `frame.car.perBase[base.id]?.use` do frame que está sendo montado (no `replace`/nova base, usar o carro decidido para a base nova).

- [ ] **Step 1: Testes que falham:** em `propose.test.ts`, com a planejadora simulada devolvendo carro `use: true` na base e a fixture de hotéis da Task 3 → `frame.bases[0].areas[0].stays[0].parking === "onsite"` (o hotel sem estacionamento não é o escolhido). Com `use: false` e sem regras → o primeiro continua sendo o de melhor nota. Em `adjust.test.ts`: troca de bairro numa base com carro → hotéis novos respeitam estacionamento.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npx vitest run src/lib/frame` → PASS.
- [ ] **Step 5: Commit** — `feat(frame): pass each base's parking need to the hotel search`

---

### Task 5: Regras pelo chat

**Files:**
- Modify: `src/lib/agent/tools.ts` (descrição de `updateTravelerProfile` pt/en, ~linha 66 e ~106), `src/lib/agent/prompt.ts`, `src/lib/agent/prompt.en.ts`, `src/components/ProfileCard.tsx`, dicts
- Test: `src/lib/agent/tools.test.ts`, `src/lib/agent/prompt.test.ts`

**Interfaces:**
- Consumes: `ProfilePatchSchema.addRules/removeRules` (Task 1), `effectiveRules`, `ruleText`.

Instruções novas (pt; en equivalente):
- Na descrição da ferramenta: `Quando o viajante disser algo imperativo sobre a viagem ("só", "nunca", "não quero", "tem que", "sem"), registre em addRules: text com as palavras dele, kind (lodgingParking com parking onsite|nearby, breakfast, minNightsPerBase com value, noLuggageStops, maxTransferHours com value, ou free), baseName se valer só para uma cidade. Preferência fraca ("seria bom") não é regra.`
- No prompt do sistema (seção Ferramentas): `Ao registrar uma regra, diga numa linha "Anotei a regra: …". Se a pessoa pedir para tirar, use removeRules com o id.` 
- `ProfileCard` mostra as regras efetivas (explícitas + automáticas com o selo "automática"/"automatic"), só leitura.

- [ ] **Step 1: Testes que falham:** `tools.test.ts`: `updateTravelerProfile.execute({ addRules: [{ text: "só hotel com estacionamento", kind: "lodgingParking", parking: "onsite" }] })` → `result.profile.rules[0]` com `id` e `source: "chat"`; depois `removeRules: [id]` → lista vazia. `prompt.test.ts`: prompt pt contém "Anotei a regra"; en contém "Noted the rule".
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** Implementar (texto da ferramenta, prompts, `ProfileCard`, chaves `rules.title`/`rules.auto` nos dicts pt/en).
- [ ] **Step 4:** `npx vitest run src/lib/agent` → PASS; `npm run typecheck` → ok.
- [ ] **Step 5: Commit** — `feat(chat): extract traveler rules from the conversation`

---

### Task 6: Editar regras na viagem

**Files:**
- Modify: `src/lib/trip/edit.ts` (`TripEditSchema`, `applyTripEdit`)
- Test: `src/lib/trip/edit.test.ts`, `src/app/api/trips/[id]/route.test.ts`

**Interfaces:**
- Consumes: `RuleInputSchema`, `newRuleId` (Task 1).
- Produces edições:
  - `{ kind: "addRule", rule: RuleInputSchema }` → acrescenta em `trip.profile.rules` com `source: "ui"`.
  - `{ kind: "removeRule", id: string }` → id explícito sai de `rules`; id `auto-*` entra em `rulesOff`; id inexistente → `TripEditError`.
- Nenhuma edição de regra mexe em `days` ou `frame` (sem refazer busca; a checagem aponta a divergência).

- [ ] **Step 1: Testes que falham:** `applyTripEdit(trip, { kind: "addRule", rule: { text: "mínimo 2 noites", kind: "minNightsPerBase", value: 2 } })` → `profile.rules` tem 1 com `source: "ui"`, `days` idênticos; `removeRule` de `auto-breakfast` → `rulesOff` contém; `removeRule` de `"r9"` inexistente → lança `TripEditError`. Rota `PATCH` com `addRule` válida → 200 e viagem salva com a regra; corpo com `kind: "lodgingParking"` sem `text` → 400.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npx vitest run src/lib/trip/edit.test.ts "src/app/api/trips/[id]/route.test.ts"` → PASS.
- [ ] **Step 5: Commit** — `feat(trip): add and remove traveler rules on a saved trip`

---

### Task 7: Checagens determinísticas

**Files:**
- Create: `src/lib/trip/car-free.ts`, `src/lib/trip/checks.ts`
- Test: `src/lib/trip/checks.test.ts`

**Interfaces:**
- Consumes: `effectiveRules`, `rulesForBase`, `parkingNeed` (Task 1), `satisfiesParking` (Task 3).
- Produces:
  ```ts
  export const CHECK_KINDS = ["closedDay", "repeatedPlace", "parking", "breakfast", "minNights", "luggageStop", "transferHours", "carFree", "zigzag"] as const;
  export type Finding = {
    id: string;                       // estável: `${check}:${baseId ?? ""}:${day ?? ""}:${placeId ?? ""}`
    check: (typeof CHECK_KINDS)[number];
    severity: "high" | "medium" | "low";
    day?: number; baseId?: string; placeId?: string;
    message: string;                  // no idioma da viagem
  };
  export function checkTrip(trip: Trip, locale?: Locale): Finding[]; // ordenado por severidade, depois dia
  export function isCarFree(cityName: string): boolean;              // em car-free.ts
  ```

Checagens (sem `trip.frame` → só `repeatedPlace`):
- **closedDay** (high): data do dia = `frame.dates.start + (n − 1)`; dia da semana (`sun…sat`) em `place.closedDays`. **Não roda com `frame.dates.example`.**
- **repeatedPlace** (medium): mesmo `placeId` em mais de um dia.
- **parking** (high): base com `parkingNeed` definido e hotel escolhido (`areas[chosenArea].stays[chosenStay]`) que não `satisfiesParking`. Sem hotel escolhido → não aponta.
- **breakfast** (medium): regra `breakfast` efetiva e hotel escolhido com `breakfast !== true`.
- **minNights** (medium): regra `minNightsPerBase` e `base.nights < value`.
- **luggageStop** (high): regra `noLuggageStops`; dia `type === "travel"` cuja chegada à base do dia é trecho `mode: "car"` (`leg.to` igual ao nome da base, via `same`); aponta itens com `placeId`, `role !== "meal"` e `slot` ≠ `evening`.
- **transferHours** (medium): regra `maxTransferHours`; trecho com `durationMin > value * 60`.
- **carFree** (high): base com carro e `isCarFree(base.name)`. Lista inicial: Zermatt, Wengen, Mürren, Saas-Fee, Braunwald, Venezia/Veneza/Venice, Cinque Terre (Monterosso, Vernazza, Corniglia, Manarola, Riomaggiore), Capri, Hydra, Giethoorn — comparação sem acento/caixa.
- **zigzag** (low): ≥ 3 bases; comprimento do caminho base a base na ordem atual (haversine) > 1,35 × o menor entre todas as permutações **e** a diferença > 50 km.
- Regras `free` não geram achado aqui (ficam para o revisor 2c).
- Mensagens pt/en concretas, citando nomes (ex.: pt `"Hotel Splendide Royal (Lugano) não tem estacionamento confirmado, e você vai de carro."`).

- [ ] **Step 1: Testes que falham** (viagem montada à mão no teste):
  - item no dia 2 com lugar `closedDays: ["mon"]`, `dates.start` numa domingo → achado `closedDay` no dia 2; com `dates.example: true` → nenhum.
  - mesmo `placeId` nos dias 2 e 4 → 1 achado `repeatedPlace`.
  - base com carro e hotel escolhido sem `parking` → `parking` high; com `parking: "nearby"` → nenhum; com regra explícita `onsite` e `parking: "nearby"` → achado.
  - `rulesOff: ["auto-parking-<id>"]` → nenhum `parking`.
  - `noLuggageStops` + dia travel com trecho de carro e item `afternoon` com lugar → `luggageStop`; item `evening` → não.
  - base "Zermatt" com carro → `carFree`.
  - bases Milão → Veneza → Como (ida e volta) → `zigzag`; Milão → Como → Veneza → nenhum.
  - **viagem antiga** sem `frame`, sem `profile.rules`, sem `parking` → `checkTrip` não lança e só pode devolver `repeatedPlace`.
  - regra com `baseName: "Basel"` sem base Basel → sem achado e sem erro.
  - `id` estável: duas chamadas → mesmos ids.
- [ ] **Step 2:** `npx vitest run src/lib/trip/checks.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** → PASS; `npm run typecheck` → ok.
- [ ] **Step 5: Commit** — `feat(trip): deterministic trip checks (closed days, parking, car-free towns, rules)`

---

### Task 8: "Suas regras" e alertas na tela da viagem

**Files:**
- Modify: `src/components/trip/Logistics.tsx`, `src/components/trip/TripView.tsx`, `src/lib/i18n/dict/pt.ts`, `src/lib/i18n/dict/en.ts`
- Test: verificação manual no navegador (sem testes de componente no projeto)

**Interfaces:**
- Consumes: `checkTrip`, `Finding` (Task 7); `effectiveRules`, `ruleText` (Task 1); edições `addRule`/`removeRule` (Task 6) via o `patchTrip` já existente em `TripView`.
- Produces: `Logistics` passa a aceitar `{ trip, onEdit?: (edit: TripEdit) => void, readOnly?: boolean }`.

Na Logística, no topo (antes do voo):
- No cartão do hotel de cada base com achado `parking` ou `breakfast`: selo "não cumpre sua regra" / "doesn't meet your rule" (chave `rules.unmet`).
- **Alertas da viagem** — só se houver achados: lista curta (severidade high primeiro), cada um com o dia/base e a mensagem. Sem botões de correção nesta entrega.
- **Suas regras** — regras efetivas; automáticas com selo "automática"/"automatic"; botão remover (`removeRule`) em todas; campo de texto + botão "Adicionar" que cria `{ kind: "free", text }`. Em `readOnly` (link compartilhado), só a lista, sem controles.
- Nos dias (`DayTimeline` em `TripView`): selo discreto com o número de achados do dia que abre a Logística.
- `checkTrip` roda no cliente com `useMemo` sobre `trip` (puro, sem rede).
- Chaves novas nos dicts (pt/en): `rules.title`, `rules.auto`, `rules.add`, `rules.placeholder`, `rules.remove`, `checks.title`, `checks.day(n)`, `checks.count(n)`.

- [ ] **Step 1:** Ler o guia de componentes cliente em `node_modules/next/dist/docs/` aplicável.
- [ ] **Step 2:** Implementar.
- [ ] **Step 3:** `npm run typecheck` e `npm run lint` → sem erros; `npm test` → PASS.
- [ ] **Step 4: Verificar no app** (`npm run dev`, navegador): abrir uma viagem com carro numa base → "Suas regras" mostra a regra automática de estacionamento; se o hotel escolhido não tem estacionamento confirmado, aparece o alerta; adicionar uma regra livre e recarregar → continua lá; remover a automática → o alerta de estacionamento some; abrir o link compartilhado → lista sem controles.
- [ ] **Step 5: Commit** — `feat(trip): show traveler rules and trip alerts in Logistics and day view`

---

## Fora deste plano (vem depois, como o design manda)

- Revisor com IA + pesquisa na web (2c), botões de correção e correção automática: esperam o design do motor de edição (Projeto 1).
- Dia de troca de base sobrecarregado para o ritmo (fora da regra `maxTransferHours`): só 3 trechos ganham duração real hoje; vai para o revisor.
- Checagem de pôr do sol e de horário de chegada do voo: faltam dados confiáveis (fuso horário do destino; horários do voo não são guardados) — vão para o revisor.
- Rebuscar hotéis quando uma regra muda na viagem salva: depende do motor de edição; por ora a checagem aponta a divergência.
- `avoid` e acessibilidade como tipos próprios: `avoid` já existe em `profile.avoid` (vai ao prompt); acessibilidade entra como regra `free` até haver dado para checar.
