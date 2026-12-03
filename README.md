# TravelAgent

Uma agente de viagem que pergunta antes de sugerir. A conversa constrói o perfil do viajante; com ele, o app monta um roteiro com lugares reais, mostra tudo num mapa e deixa trocar qualquer atividade.

Especificação, diagnóstico do protótipo antigo e plano por fases: [`docs/ANALISE-RECOMECO.md`](docs/ANALISE-RECOMECO.md). Preços estimados, funil e robustez: [`docs/specs/2026-10-06-precos-funil-e-robustez.md`](docs/specs/2026-10-06-precos-funil-e-robustez.md). Esqueleto da viagem (bases, voo, hospedagem e dados do Google): [`docs/specs/2026-10-07-esqueleto-da-viagem.md`](docs/specs/2026-10-07-esqueleto-da-viagem.md).

## Rodar

```bash
npm install
cp .env.example .env.local   # no Windows: copy .env.example .env.local
# cole sua chave do Google AI Studio em GOOGLE_GENERATIVE_AI_API_KEY
npm run dev
```

Abra http://localhost:3000.

## Comandos

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento |
| `npm test` | Testes (Vitest) — não precisam de chave nem de internet |
| `npm run typecheck` | Checagem de tipos |
| `npm run lint` | ESLint |
| `npm run build` | Build de produção |

## O caminho do viajante

1. **Início** — "Where to?" sobre o horizonte do globo. Passar o mouse num atalho gira o globo até o lugar, "espiando": o ponto fica a ~35% da altura visível do arco, e destinos bem ao sul giram o globo de cabeça para baixo.
2. **Conversa** — a entrevistadora (modelo leve) pergunta uma coisa por vez, seguindo um funil decidido pelo código. O caderno da viagem se preenche com o que ela aprende (o que foi deduzido aparece marcado). Clima e lugares citados vêm de dados reais, com uma nota dizendo a fonte, e os lugares viram pinos no mapa.
3. **Esqueleto da viagem.** Quando o código vê tudo o que é obrigatório, a agente chama a planejadora (modelo forte). São obrigatórios:
   - destino geocodificado;
   - quando: dias e mês/época, ou as datas;
   - quem vai, com a idade das crianças;
   - ritmo;
   - de onde saem;
   - orçamento;
   - o que querem ver;
   - tipo de hospedagem e se fazem questão de café da manhã;
   - se alguém vai dirigir.

   A planejadora propõe:
   - as **bases**: onde dormir e quantas noites;
   - os **trechos** entre elas (trem, ônibus, carro, avião);
   - o **voo** de ida e volta;
   - **2–3 bairros por base, com hotéis reais**;
   - o **carro por base**;
   - um orçamento parcial, somado pelo código.

   O esqueleto aparece como cartão na conversa. A pessoa escolhe bairro, hotel e voo, pede menos noites ou "gastar menos", e a agente ajusta só a parte pedida. Ao aprovar, aparece o botão "Montar roteiro".
4. **Montar roteiro.** É feito em cima do esqueleto aprovado, nesta ordem:
   1. atrações por base, com as mais conhecidas primeiro;
   2. clima;
   3. dias: 1–3 atrações principais por dia conforme o ritmo, bate-voltas, dias de deslocamento e meio dia livre;
   4. refeições, encaixadas pelo código a até 800 m das atrações;
   5. conferência.
5. **Roteiro** (`/trip/<id>`) — seção Logística (voo, trechos, hospedagem e carro), dias com base e hotel, atrações em destaque, linha do tempo, traçado do dia no mapa (clicar numa atividade aproxima o mapa nela), trocar atividade, visão geral (onde ficar, como chegar, clima, antes de ir), compartilhar o link e baixar PDF.

## Como está organizado

```
src/
  app/
    page.tsx                  Início
    chat/page.tsx             Conversa
    trip/new/page.tsx         Montando a viagem
    trip/[id]/page.tsx        Roteiro salvo
    api/chat/route.ts         Agente (streaming)
    api/trips/route.ts        Monta e salva a viagem (NDJSON de progresso)
    api/trips/[id]/route.ts   Lê a viagem
    api/trips/[id]/swap/      Sugere (POST) e aplica (PUT) trocas
  components/                 Hero, Concierge, ProfileCard, Markdown, RouteDots, SiteHeader, ThemeToggle
  components/map/MapStage.tsx O mapa único do app
  components/trip/            TripBuilder, TripView, SwapPanel
  lib/
    agent/                    Prompt, ferramentas, loop, modelo + reservas
    tools/                    geocode (Open-Meteo), climate (Open-Meteo Archive), places (Overpass/OSM)
    sources/                  SerpApi (cache, teto, uso), voos, hotéis, atrações/comida, trajetos — com reserva
    frame/                    Esqueleto: esquema, orçamento parcial, regras, propor, ajustar, resumo
    trip/                     Esquema, montagem, troca, links, store, NDJSON, helpers de tela
    map/                      Estilo, geometria do horizonte, pinos/rota, estado do mapa
    chat/                     O que falta para o roteiro, notas de fonte, passagem do perfil
    profile.ts                Perfil do viajante (Zod)
    ratelimit.ts              Limite de uso por IP
```

### Fontes de dados

Com `SERP_API_API_KEY` no `.env.local`, voos, hotéis, atrações, restaurantes e tempos de trajeto vêm do Google pela [SerpApi](https://serpapi.com). O plano grátis dá 250 buscas por mês.

- **Cache:** as respostas ficam guardadas por 6 h em `.data/serp-cache/`.
- **Teto de buscas por etapa:** 20 para propor o esqueleto, 6 para cada ajuste e 12 para montar o roteiro.
- **Uso do mês:** aparece no rodapé do chat.
- **Reserva:** sem chave, sem cota ou com erro, cada fonte cai sozinha na reserva da tabela abaixo (OpenStreetMap ou estimativa da IA).
- **Origem:** cada número diz de onde veio ("Google · data" ou "estimativa").

Spec: [`docs/specs/2026-10-07-esqueleto-da-viagem.md`](docs/specs/2026-10-07-esqueleto-da-viagem.md).

Reservas sem chave:

| O quê | Fonte |
|---|---|
| Destino e coordenadas | Open-Meteo Geocoding (GeoNames) |
| Clima típico do mês | Open-Meteo Archive (médias dos 3 últimos anos, ERA5) |
| Restaurantes, cafés, bares, atrações, museus, parques, mirantes | Overpass API (OpenStreetMap), servidores em `OVERPASS_URLS` tentados em ordem (padrão: `overpass.openstreetmap.fr`, `overpass-api.de`, `overpass.private.coffee`; um servidor que falhou fica 5 min de fora) |
| Mapa da cidade | OpenFreeMap (OpenStreetMap / OpenMapTiles) |
| Voos, hospedagem, eventos | Links de busca já preenchidos (Google Flights, Booking, Google); os preços são estimativas em faixa, não cotações |
| Texto do roteiro | Gemini (planejadora), só com os lugares buscados nos bairros escolhidos |

O roteiro passa por uma conferência no servidor: lugar que não está na lista real vira "tempo livre", o número de dias é o pedido e os minutos a pé são calculados pela distância.

### Modelos

Dois papéis, cada um com seu modelo (trocáveis por variável de ambiente, veja `.env.example`):

| Papel | Modelo padrão | Variáveis | Faz |
|---|---|---|---|
| Entrevistadora | `gemini-4-neon` → reserva `gemini-4-carbon`, `gemini-4-hydrogen` | `CHAT_MODEL`, `CHAT_FALLBACK_MODELS` | Conversa, registra perfil e anotações, geocode, clima, atalhos de resposta |
| Planejadora | `gemini-4-carbon` → reserva `gemini-4-neon`, `gemini-4-hydrogen` | `PLANNER_MODEL`, `PLANNER_FALLBACK_MODELS` | Sugerir destinos; escolher bairros; montar e refinar o roteiro; trocas de atividade |

Orçamento de pedidos (o nível gratuito limita pedidos por minuto, não tokens):

| Momento | Pedidos | Modelo |
|---|---|---|
| Cada mensagem na conversa | 2 | Lite |
| Pessoa sem destino pede sugestões | +1 | Forte |
| Montar roteiro | 2 (bairros → roteiro) | Forte |
| Trocar atividade | 1 | Lite |

Destino pode ser cidade, região ou país (tipo vindo do geocode): num país a planejadora escolhe cidades pelo território. Modelos recomendados no nível pago: [`docs/ANALISE-MODELOS.md`](docs/ANALISE-MODELOS.md).

Com 15 pedidos/minuto no Lite, dá para ~7 mensagens por minuto; uma viagem completa usa 2–3 pedidos do modelo forte (limite de 5 por minuto). `OVERPASS_URLS` lista os servidores Overpass (separados por vírgula) usados na busca de lugares; a busca tem prazo de 15 s na conversa e 30 s na montagem. Detalhes: [`docs/specs/2026-10-05-entrevistadora-e-planejadora.md`](docs/specs/2026-10-05-entrevistadora-e-planejadora.md).

### Mapa

Um único mapa [MapLibre GL](https://maplibre.org/) em globo, montado no `layout.tsx`. Ele sobrevive à navegação: o globo da tela inicial desliza até o espaço que cada página reserva (um elemento com id, o "slot"), mergulha até o destino, mostra os pinos e desenha a rota do dia.

- Zoom baixo: contornos de continentes locais (`public/geo/land-110m.geojson`) — o globo aparece sem rede.
- Zoom alto: tiles do OpenFreeMap. Se não carregarem, o mapa mantém o contorno dos continentes.
- O worker do MapLibre 6 é copiado para `public/maplibre/` por `scripts/copy-maplibre-worker.mjs` (roda sozinho no `npm install`, `npm run dev` e `npm run build`).

### Viagens salvas

Cada viagem vira um arquivo em `.data/trips/<id>.json` (fora do git). O link `/trip/<id>` abre a mesma viagem. Para publicar o app num servidor, troque `src/lib/trip/store.ts` por um banco.

## Decisões

- **Modelo trocável:** AI SDK da Vercel. `CHAT_MODEL`/`CHAT_FALLBACK_MODELS` (entrevista) e `PLANNER_MODEL`/`PLANNER_FALLBACK_MODELS` (roteiro) mudam o principal e os reservas usados na hora quando o principal está sobrecarregado.
- **Preços só como estimativa:** voos (por pessoa, ida e volta da origem), hospedagem (por noite, no estilo escolhido) e atividades (por pessoa) aparecem em faixa mínimo–máximo, rotulados "estimativa", na moeda do orçamento do perfil (padrão BRL). O orçamento final da visão geral é somado pelo código (voos × pessoas, noites × diária, comida e transporte por dia e pessoa, atividades × pessoas), não pelo total do modelo. A agente também conversa sobre custos, sempre como estimativa.
- **Nada inventado:** notas, horários e lugares não aparecem a não ser que venham da fonte (o horário vem do OpenStreetMap quando existe, com aviso para conferir).
- **Movimento:** uma sequência de entrada na tela inicial; o resto responde a ações. Tudo desliga com "reduzir movimento" do sistema.
- **Tema:** Editorial claro/escuro. Segue o sistema até o usuário escolher no botão do cabeçalho.
- **Fontes locais** (`@fontsource`): o build funciona sem acesso ao Google Fonts.
