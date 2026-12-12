# TravelAgent — Análise do protótipo atual e plano para recomeçar do zero

> Data: 2026-10-04 · Base: código em `src/` (≈5.000 linhas) + especificação v2.

## 1. Diagnóstico: o que o protótipo realmente é

O app atual é uma **fachada**: parece um agente de IA, mas quase nada é IA nem dado real.

| Promessa da spec v2 | O que o código faz de fato |
|---|---|
| Agente Gemini com 11 ferramentas (function calling) | `AGENT_TOOLS_DEFINITIONS` existe, mas **nenhuma ferramenta é registrada no modelo nem executada**. O radar de "telemetria" é um `setInterval` com animação (`AgentLiveRadar.tsx`). |
| Gemini gera o roteiro | O roteiro vem de `generateCuratedTripPlan()` — **texto fixo por `if (isRecife / isJapan / isItaly / isFrance)`**; qualquer outro destino recebe um template genérico ("Distrito Histórico e Cultural de X"). O Gemini só reescreve tagline/arquétipo/2 dicas, e só se houver `GEMINI_API_KEY` — **não existe `.env.local`**, então nunca roda. O ID `gemini-3.8-flash` também precisa ser conferido. |
| Conversa livre com a agente | `TravelConciergeChat.tsx` usa **`includes()` por palavra-chave**. Exemplos de falso positivo: "pôr do **sol**" → viagem *solo*; "**pai**sagem" → *família*; "quero ver **tudo**" ou "acordar **cedo**" → ritmo *intenso*; respostas da "Helena" também são roteirizadas por `if` só para Recife. |
| Trocar atividade com IA | `regenerateSingleActivity()` **apenas cola o texto do usuário** num título ("Experiência Alternativa: …") com preço fixo. |
| Voos, hotéis, clima, eventos | Inventados. Nenhuma API de dados externa. `searchEventsAndFestivals` e `searchAttractionsAndPasses` nem existem no catálogo. |
| Qualquer destino do mundo | `geoDatabase.ts` tem ~6 cidades fixas. `resolveGeoLocation()` tem bugs graves: `includes('pe')` manda **Peru, Pequim, Copenhague** para Recife; `includes('rio')` captura qualquer palavra com "rio"; correspondência parcial faz uma letra digitada casar com a primeira cidade. |
| Destino em aberto ("montanhas e comida boa em novembro") | Não suportado — o fluxo exige escolher cidade da lista. |
| Compartilhar link | Copia `window.location.href` — o plano não está na URL nem salvo em lugar nenhum, então o link abre a home vazia. |
| Globo → zoom top-down | Dois motores diferentes (Three.js para o globo, Leaflet raster para o mapa) costurados com um "HUD" fake de altitude; a transição é um corte, não um zoom contínuo. |

Outros pontos:
- Nome do pacote ainda `temp-app`; `@types/*` em `dependencies`; README cita `cobe`, que não é mais usado.
- Componentes de 600–960 linhas misturando UI, regra de negócio e "conhecimento" hardcoded.
- Next 16.3 tem mudanças de API (veja `AGENTS.md`) — o agente anterior não seguiu as docs locais.

**Conclusão:** não vale refatorar. O que se aproveita é a **ideia de produto** (spec v2) e alguns aprendizados de UX. Código, dados e design devem ser descartados.

## 2. Problemas na própria spec v2 (corrigir antes de codar)

1. **Faltam dados mínimos para logística.** Voo exige origem, datas e nº de pessoas; hotel exige datas. A spec evita "perguntas burocráticas", mas o agente precisa coletar isso de forma natural (ou o produto assume "estimativas" e diz isso claramente).
2. **"11 ferramentas" é métrica de vaidade.** O que importa é cada ferramenta ter uma fonte de dados real. Várias podem ser uma só (ex.: dining + attractions + hidden gems = busca de lugares com filtros diferentes).
3. **Perfil do viajante não tem esquema.** Precisa ser um objeto tipado que o modelo atualiza por ferramenta (`updateTravelerProfile`), com confiança por campo — não regex no cliente.
4. **Sem critério de "pronto para gerar roteiro".** Definir quais campos são obrigatórios e quando o agente propõe gerar.
5. **Sem persistência/conta.** Compartilhar e "voltar depois" exigem salvar o plano (id na URL).
6. **Sem orçamento de custo de IA nem limites** (rate limit, cache de buscas de lugares).
7. **Design não definido.** "Cinematográfico" sem referências visuais leva ao resultado genérico que você odiou.

## 3. Arquitetura proposta (v3)

```
Cliente (Next.js App Router)
 ├─ Hero: mapa MapLibre em projeção globo (sem satélite, estilo vetorial próprio)
 ├─ Chat streaming (mensagens + chips gerados pelo modelo + cards ricos)
 ├─ Painel lateral: mapa da cidade (o MESMO mapa, com zoom/pitch) + perfil do viajante ao vivo
 └─ Relatório: roteiro editável, persistido em /trip/[id]

Servidor
 ├─ /api/chat  → loop de agente com tool calling real + streaming
 ├─ tools/     → wrappers finos sobre APIs reais (cada um testável sozinho)
 ├─ schemas/   → Zod: TravelerProfile, Place, DayPlan, TripPlan
 └─ db         → trips, mensagens, cache de buscas
```

**Decisões-chave**
- **Um só motor de mapa para globo e cidade:** MapLibre GL JS (v5+) tem projeção de globo; o zoom do globo até a vista top-down da cidade vira um `flyTo` contínuo, sem trocar de componente. Estilo vetorial customizado (sem textura de satélite) resolve o "realista mas limpo". O efeito "horizonte" vem de padding/offset da câmera. Alternativa: manter Three.js só no hero e fazer crossfade — mais trabalho, transição pior.
- **Agente de verdade:** o modelo conduz a conversa e chama ferramentas; o front só renderiza. Usar um SDK com abstração de provedor (ex.: Vercel AI SDK) para poder trocar Gemini/Claude/OpenAI sem reescrever.
- **Saída estruturada:** o roteiro final é gerado validado por schema Zod; se falhar a validação, o servidor pede correção ao modelo.
- **Chips e cards são gerados pelo agente** (ferramenta `suggestReplies`, `showPlaceCards`), não fixos no código.

## 4. Ferramentas × fontes de dados (candidatas — validar preço/disponibilidade atual)

| Ferramenta | Fonte sugerida |
|---|---|
| `geocode` (substitui geoDatabase) | Google Geocoding/Places, Mapbox ou Nominatim (OSM) |
| `updateTravelerProfile` | Interna (estado no servidor) |
| `searchPlaces` (restaurantes, atrações, cafés, "hidden gems" por filtro) | Google Places API (New) ou Foursquare; LLM só para curadoria/explicação |
| `searchNeighborhoods` | LLM + validação geográfica (polígonos/centro via geocoding) |
| `getWeather` / sazonalidade | Open-Meteo (sem chave; tem climatologia histórica) |
| `searchFlights` | Duffel ou SerpApi (Google Flights); no MVP: apenas link para Google Flights com parâmetros |
| `searchHotels` | No MVP: link de busca Booking/Google Hotels com filtros; depois API de afiliado |
| `searchEvents` | Ticketmaster Discovery / PredictHQ |
| `buildItinerary` | LLM + schema Zod + distâncias reais (rota a pé/transporte) |
| `swapItineraryItem` | LLM com contexto do dia (horários, vizinhança, orçamento) + `searchPlaces` |

Regra: **nunca mostrar preço, nota ou horário que não veio de uma fonte**; quando for estimativa, rotular como estimativa.

## 5. Roadmap sugerido

0. **Design primeiro (1–2 dias):** moodboard de referências, paleta, tipografia, 3 telas em mockup (hero, chat+mapa, relatório). Só codar depois de aprovar.
1. **Fundação:** Next.js limpo, Zod schemas, `/api/chat` com streaming e 2 ferramentas reais (`geocode`, `updateTravelerProfile`). Testes unitários das ferramentas.
2. **Mapa:** MapLibre globo → cidade com `flyTo`; pinos vindos das ferramentas.
3. **Dados:** `searchPlaces`, `getWeather`; cache.
4. **Roteiro:** `buildItinerary` estruturado, relatório, `swap` real, persistência em `/trip/[id]`.
5. **Logística:** voos/hotéis (links → APIs), eventos.
6. **Polimento:** PDF, mobile, acessibilidade, limites de custo, avaliação de qualidade das respostas (conjunto de conversas de teste).

## 6. Critérios de "pronto" do MVP
- Funciona para **qualquer** cidade do mundo, não só uma lista.
- Toda resposta do agente vem do modelo; nenhum texto de destino hardcoded.
- Todo lugar do roteiro existe e tem coordenada real no mapa.
- Link compartilhado reabre o mesmo plano.
- Trocar uma atividade devolve um lugar real, coerente com horário e bairro.

## 7. Decisão de design (2026-10-04)
- Direção escolhida: **A · Editorial de viagem**, com **modo escuro sempre disponível** (botão no cabeçalho de todas as telas).
- Tipografia: Instrument Serif (títulos) + Instrument Sans (texto).
- Tokens claro: fundo `#F4EFE6`, superfície `#FBF8F2`, texto `#1B1A17`, secundário `#4A453D`, apagado `#6B655B`, destaque `#1F5C5A`.
- Tokens escuro: fundo `#15140F`, superfície `#1E1C17`, balão do usuário `#2A2720`, texto `#EDE6D8`, secundário `#C9C1B1`, apagado `#A39B8C`, destaque `#6FB3A8`.
- No app: tema inicial segue o sistema (`prefers-color-scheme`); a escolha manual fica salva por usuário.
- Telas desenhadas: Início, Chat + mapa, Montando a viagem, Roteiro dia a dia, Trocar atividade, Visão geral (todas com tema claro/escuro). Mobile fica para depois.

## 8. Status da construção
- **Fase 1 — Fundação (feita em 2026-10-04):** Next.js 16 + AI SDK 7 + Gemini (`gemini-3.8-flash`), agente com tool calling real (`geocode` via Open-Meteo, `updateTravelerProfile`, `suggestReplies`), perfil validado com Zod, telas Início e Chat no tema Editorial claro/escuro, 14 testes passando sem rede.
- **Fase 2 — Mapa (feita em 2026-10-04):** MapLibre 6 em globo, um só mapa no layout: arco girando na tela inicial com animação de entrada, painel no chat e mergulho contínuo até a cidade quando a agente localiza o destino. Estilo Editorial claro/escuro; continentes locais (funciona sem rede) + tiles OpenFreeMap na cidade. Também: troca automática de modelo quando o Gemini está sobrecarregado, markdown nas respostas, correção do envio da primeira mensagem.
- **Fases 3 a 6 + revisão de design (feitas em 2026-10-05):**
  - Dados: `getClimate` (Open-Meteo Archive, médias de 3 anos) e `searchPlaces` (Overpass/OpenStreetMap) no chat e na montagem.
  - Roteiro: montagem estruturada com conferência no servidor (só lugares reais, nº de dias, minutos a pé), salvo em `/trip/<id>`, troca de atividade com até 3 lugares reais, visão geral, compartilhar link, PDF pela impressão.
  - Logística: links de busca de voos, hospedagem e eventos (sem preço no app; eventos não têm fonte aberta sem chave).
  - Polimento: limite de uso por IP, celular, foco visível, "reduzir movimento".
  - Design: entrada orquestrada (globo sobe, letras assentam), atalhos que giram o globo, o globo desliza até o painel, caderno da viagem com carimbos, notas de fonte, rota do dia desenhada.
- **Entrevistadora + planejadora (2026-10-05):** modelo leve conduz a conversa (funil por código, dossiê montado pelo código) e o forte escolhe bairros e monta o roteiro; busca de lugares por bairro com servidores Overpass reserva. Spec: [`docs/archive/specs/2026-10-05-entrevistadora-e-planejadora.md`](specs/2026-10-05-entrevistadora-e-planejadora.md).
- **Mapa do dia e correções (2026-10-05):** mapa protegido contra tamanho 0 (aba carregada escondida), zoom na atividade clicada, destino-país com cidades pelo território, análise de modelos do nível pago. Spec: [`docs/archive/specs/2026-10-05-mapa-do-dia-e-correcoes.md`](specs/2026-10-05-mapa-do-dia-e-correcoes.md).
- **Preços estimados, funil e robustez (2026-10-06):** preços em faixa como estimativa, orçamento somado pelo código, obrigatórios com origem, servidores Overpass com cooldown, globo espiando pela geometria. Spec: [`docs/archive/specs/2026-10-06-precos-funil-e-robustez.md`](specs/2026-10-06-precos-funil-e-robustez.md).
- **Esqueleto da viagem (2026-10-07):** bases, trechos, voo e hospedagem são discutidos e aprovados antes do roteiro, com dados do Google pela SerpApi (e reserva quando eles faltam). O roteiro é guiado por atrações, com as refeições perto delas. Spec: [`docs/archive/specs/2026-10-07-esqueleto-da-viagem.md`](specs/2026-10-07-esqueleto-da-viagem.md).
- **Próximo:** testar com a chave e a rede reais; avaliar a qualidade das respostas com um conjunto de conversas de teste; trocar o armazenamento em arquivo por um banco se o app for publicado.
