# Plano — Fases 3 a 6 + revisão de design

Spec: `docs/archive/ANALISE-RECOMECO.md` (seções 3–7). Pedido do Enzo (2026-10-05): "revise o design da página em todas as partes, deixe mais bonito e com animações fluidas que transmitam a ideia do site" + "implementar todas as ideias do plano".

## Global Constraints

- Nada inventado: preços, horários, nomes de lugares só de fontes (OpenStreetMap/Overpass, Open-Meteo) ou marcados como estimativa/placeholder.
- Fontes sem chave de API: Overpass (OSM) para lugares, Open-Meteo Archive para clima, OpenFreeMap para tiles. Gemini (já configurado) para o texto.
- Eventos: não há fonte gratuita sem chave → o app oferece link de busca, não lista inventada.
- Voos/hotéis: links de busca com parâmetros (Google Flights, Booking), sem preço.
- Português do Brasil em toda a interface. Acessível (foco visível, `prefers-reduced-motion`, contraste).
- Testes rodam sem rede (fetch e modelo simulados). `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` verdes ao fim de cada task.

## Design plan (frontend-design)

Direção aprovada: **A · Editorial**, claro/escuro. Revisão para tirar os "tiques" de página gerada e dar identidade de viagem.

- **Cor (mantida, aprovada):** papel `#F4EFE6` / `#15140F`, tinta `#1B1A17` / `#EDE6D8`, mar `#1F5C5A` / `#6FB3A8`, areia `#D6CAB2` / `#2B2821`, superfície `#FBF8F2` / `#1E1C17`. Um acento só (o mar), também usado em rotas e pinos.
- **Tipo:** Instrument Serif = a voz da agente e os títulos (cartas de uma consultora); Instrument Sans = a voz do viajante e a interface. A diferença de família substitui rótulos "AGENTE"/"VOCÊ".
- **Corte de tiques:** sem eyebrows em caixa-alta, sem "A · B · C", sem palavra isolada em itálico colorido no título, sem "→" em botões.
- **Elemento memorável (1 por tela):** tela inicial = o globo no horizonte; chat = o "caderno da viagem", onde cada coisa que a agente aprende entra com um carimbo; roteiro = a rota do dia desenhada no mapa.
- **Movimento (orquestrado, não espalhado):**
  1. Entrada: o globo sobe, o título aparece, depois o campo.
  2. Ação → resposta: passar o mouse num atalho gira o globo até o lugar; enviar faz o globo deslizar para o painel (tween de geometria, sem corte) enquanto o texto sai.
  3. Descoberta: quando a agente localiza o destino, o mapa mergulha; quando aprende algo, o carimbo entra no caderno.
  4. Montagem: cada etapa real marca concluída e seus pinos caem no mapa.
  5. Roteiro: trocar de dia redesenha a rota (linha tracejada que "anda").
  Tudo desligado com `prefers-reduced-motion`.

```
Início                         Chat                                   Roteiro
┌──────────────────────────┐   ┌─────────────┬──────────────────────┐  ┌──────┬──────────────┬───────────┐
│ TravelAgent          ☾   │   │ carta serif │        mapa       ┌──┐│  │ dias │ linha do dia │  mapa +   │
│                          │   │   (agente)  │                   │cad││  │      │ manhã…noite  │  rota     │
│       Where to?          │   │      bolha →│     ● Recife      │ern││  │      │  [Trocar]    │           │
│  [ campo........ ][ir]   │   │  (viajante) │                   │o  ││  │      │              │           │
│   atalhos                │   │ [resposta ] │                   └──┘│  └──────┴──────────────┴───────────┘
│    ╭──── globo ────╮     │   └─────────────┴──────────────────────┘
└──────────────────────────┘
```

## Task 1: Clima (Open-Meteo Archive)

Files: `src/lib/tools/climate.ts`, `src/lib/tools/climate.test.ts`.
Produces: `getClimate({ latitude, longitude, month }, fetchImpl?, now?) → { ok: true, month, avgHighC, avgLowC, rainyDayShare, avgMonthlyRainMm, years: number[], source } | { ok: false, error }`. `ClimateInputSchema`.
Behavior: consulta os 3 últimos anos completos daquele mês (`archive-api.open-meteo.com/v1/archive`, daily max/min/precipitation, timezone auto), agrega; dia chuvoso = precipitação ≥ 1 mm.
Tests: URL e parâmetros; agregação com dados conhecidos; erro HTTP; resposta malformada.
Expected: testes falham sem o módulo; passam depois. Commit "clima".

## Task 2: Lugares (Overpass / OpenStreetMap)

Files: `src/lib/tools/places.ts`, `src/lib/tools/places.test.ts`.
Produces: `PLACE_KINDS = food|cafe|sight|museum|park|viewpoint|market|nightlife`; `searchPlaces({ latitude, longitude, radiusM, kinds, limit }, fetchImpl?) → { ok: true, places: Place[] } | { ok:false, error }`; `Place = { id: "osm:node/1", name, kind, latitude, longitude, cuisine?, openingHours?, website?, wikidata?, distanceM }`; `haversineM(a, b)`; `buildOverpassQuery(...)`.
Behavior: POST `data=` para `overpass-api.de/api/interpreter`; nós e ways (`out center`); descarta sem nome; dedup por nome+tipo; ordena por notoriedade (wikidata/wikipedia > website > horário) e distância; corta em `limit`.
Tests: query contém tags dos tipos pedidos e o raio; parse de node e way; filtro sem nome; ranking; erro HTTP.
Commit "lugares".

## Task 3: Ferramentas novas no agente

Files: `src/lib/agent/tools.ts`, `src/lib/agent/prompt.ts`, `src/lib/agent/run.test.ts`.
Consumes: Task 1 e 2. Produces: ferramentas `getClimate` e `searchPlaces` no chat.
Tests: run.test com o modelo pedindo `getClimate` e `searchPlaces` (fetch simulado) → resultados nos steps.
Commit "agente usa clima e lugares".

## Task 4: Esquema da viagem + montagem do roteiro

Files: `src/lib/trip/schema.ts`, `src/lib/trip/build.ts`, `src/lib/trip/build.test.ts`.
Produces: `Trip` (Zod): `{ id, createdAt, profile, climate|null, places: Place[], days: Day[], overview: { why, neighborhoods: {name, why}[], checklist: string[] } }`; `Day = { n, title, summary, items: Item[] }`; `Item = { slot: morning|lunch|afternoon|sunset|evening, placeId: string|null, title, note, walkMinFromPrev: number|null }`.
`buildTrip({ profile, model, fetchImpl, onProgress, now, newId })`: progresso `climate → places → plan → check` (`{ step, status: running|done|failed, detail }`); places = sight+museum+viewpoint+park (raio 4 km) e food+cafe+market (raio 3 km); LLM (`generateText` + `Output.object`) recebe só a lista de lugares com ids; ids inexistentes viram `placeId: null`; minutos a pé calculados por haversine (80 m/min) entre paradas com lugar; nº de dias = `profile.when.days` (1–14).
Tests: modelo simulado devolve JSON com um id falso → vira null; caminhada calculada; ordem dos eventos de progresso; perfil incompleto rejeitado.
Commit "montagem do roteiro".

## Task 5: Guardar viagens

Files: `src/lib/trip/store.ts`, `src/lib/trip/store.test.ts`.
Produces: `createTripStore(dir)` com `save(trip)`, `get(id)`, `newTripId()`; ids `[A-Za-z0-9_-]{10}`; id inválido → `null` (sem path traversal). Padrão: `.data/trips` (gitignored).
Tests: salvar/ler; id inválido; arquivo ausente.
Commit "store".

## Task 6: Trocar atividade

Files: `src/lib/trip/swap.ts`, `src/lib/trip/swap.test.ts`.
Produces: `suggestSwaps({ trip, day, index, request, model, fetchImpl }) → { options: { place: Place, why: string }[] }` (até 3, só lugares reais, nunca o atual); `applySwap(trip, day, index, place) → Trip` (recalcula caminhada do dia).
Tests: opções inválidas descartadas; applySwap troca e recalcula; índices fora do dia → erro.
Commit "troca".

## Task 7: Links de logística

Files: `src/lib/trip/links.ts`, `src/lib/trip/links.test.ts`.
Produces: `flightsSearchUrl({ origin?, destination, startDate?, endDate? })`, `staysSearchUrl({ city, startDate?, endDate?, adults? })`, `eventsSearchUrl({ city, month? })`.
Tests: parâmetros codificados; ausência de datas.
Commit "links".

## Task 8: Limite de uso

Files: `src/lib/ratelimit.ts`, `src/lib/ratelimit.test.ts`; aplicar em `/api/chat`, `/api/trips*`.
Produces: `createRateLimiter({ limit, windowMs, now })` → `check(key) → { ok, retryAfterS }`.
Tests: limite, janela, chaves independentes.
Commit "rate limit".

## Task 9: Rotas de API da viagem

Files: `src/app/api/trips/route.ts` (POST: NDJSON de progresso + `{type:"done", id}`), `src/app/api/trips/[id]/route.ts` (GET), `src/app/api/trips/[id]/swap/route.ts` (POST sugere, PUT aplica). `src/lib/trip/ndjson.ts` + teste do encoder.
Commit "API da viagem".

## Task 10: Mapa — pontos, rota e transição fluida

Files: `src/lib/map/view.ts`, `src/lib/map/points.ts` (+teste), `src/components/map/MapStage.tsx`, `src/app/globals.css`.
Produces: `MapView` ganha `points?: MapPoint[]`, `activeId?`, `route?: boolean`; `pointsToGeoJSON`, `routeToGeoJSON`; troca de modo por tween de geometria (sem sumir); hover nos atalhos gira o globo (`mode: "horizon", peek?: {lat,lng}`).
Tests: GeoJSON dos pontos/rota.
Commit "mapa: pontos e transições".

## Task 11: Revisão de design — início e chat

Files: `src/app/page.tsx`, `src/components/*`, `src/app/globals.css`, `src/lib/chat/readiness.ts` (+teste).
Produces: tela inicial com entrada orquestrada e atalhos que giram o globo; chat com carta serif da agente, bolha do viajante, notas de margem das ferramentas, indicador "rota" de digitação, caderno com carimbos, linha "falta X para montar o roteiro" e ação "Montar roteiro" que leva a `/trip/new`.
Tests: `readinessText(profile)`.
Verificação visual: screenshots claro/escuro.
Commit "design: início e chat".

## Task 12: Montando a viagem + roteiro + visão geral + troca (UI)

Files: `src/app/trip/new/page.tsx`, `src/app/trip/[id]/page.tsx`, `src/components/trip/*`, `src/lib/trip/view.ts` (+teste).
Produces: tela de montagem lendo o NDJSON; roteiro com dias, linha do tempo, mapa com rota do dia; aba Visão geral; painel de troca; compartilhar (copia link) e imprimir/PDF (`@media print`).
Tests: `dayPoints(trip, n)`, `tripSummary(trip)`.
Verificação visual: screenshots.
Commit "UI da viagem".

## Task 13: Celular, docs e entrega

Files: CSS responsivo, `README.md`, `docs/archive/ANALISE-RECOMECO.md` (status).
Verificação: screenshots 390×844; suíte, typecheck, lint, build verdes.
Commit "mobile e docs".

## Review Focus

- Qualquer caminho em que um nome/preço/horário apareça sem vir de fonte.
- Path traversal no id da viagem; tamanho de entrada nas rotas.
- Mapa: vazamento de listeners/marcadores ao trocar de tela; `prefers-reduced-motion`.
