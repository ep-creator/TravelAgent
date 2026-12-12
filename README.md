<div align="center">
  <img src="public/icons/icon-512.png" width="88" alt="Ícone do TravelAgent" />
  <h1>TravelAgent</h1>
  <p>
    <strong>Uma agente de viagem que pergunta antes de sugerir</strong> — conversa guiada, mapa 3D contínuo e roteiro verificável com lugares reais.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Next.js-16-0a1533?style=flat-square&logo=nextdotjs&logoColor=f2ece3" alt="Next.js 16" />
    <img src="https://img.shields.io/badge/React-19-1e3d6e?style=flat-square&logo=react&logoColor=f2ece3" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5-1e3d6e?style=flat-square&logo=typescript&logoColor=f2ece3" alt="TypeScript 5" />
    <img src="https://img.shields.io/badge/Gemini-4%20Neon%20%26%20Carbon-c66c27?style=flat-square&logo=googlegemini&logoColor=f2ece3" alt="Gemini 4" />
    <img src="https://img.shields.io/badge/MapLibre%20GL-6-0a1533?style=flat-square&logo=mapbox&logoColor=f2ece3" alt="MapLibre GL 6" />
    <img src="https://img.shields.io/badge/Tailwind%20CSS-4-1e3d6e?style=flat-square&logo=tailwindcss&logoColor=f2ece3" alt="Tailwind CSS 4" />
    <img src="https://img.shields.io/badge/SQLite-node%3Asqlite-4e5e73?style=flat-square&logo=sqlite&logoColor=f2ece3" alt="SQLite" />
  </p>

  <p>
    <a href="#recursos">Recursos</a> ·
    <a href="#tour-visual">Tour visual</a> ·
    <a href="#como-funciona">Como funciona</a> ·
    <a href="#comecar-localmente">Começar</a> ·
    <a href="#deploy--self-hosting">Deploy</a> ·
    <a href="#como-esta-organizado">Arquitetura</a>
  </p>
</div>

<br />

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-light.png" />
    <img src="docs/images/hero-light.png" alt="Tela inicial do TravelAgent com globo 3D no horizonte e viagens salvas" width="100%" />
  </picture>
</p>

---

<a id="recursos"></a>
## Recursos

- **Entrevista orientada por funil & Caderno ao vivo** — A entrevistadora pergunta uma coisa por vez, preenche o perfil do viajante em tempo real e marca automaticamente o que foi inferido como `(deduzido)`, consultando geocodificação e clima histórico antes de responder.
- **Esqueleto aprovável da viagem** — Antes de gerar dias detalhados, a planejadora propõe bases, noites, trechos, opções de voo, 2–3 bairros com hotéis reais, necessidade de carro por base e orçamento parcial somado pelo código.
- **Montagem verificada no servidor** — Constrói o roteiro sobre o esqueleto aprovado (atrações primeiro, clima real, refeições encaixadas a até 800 m, tempos a pé calculados por distância) e transforma qualquer lugar inventado fora das buscas reais em tempo livre.
- **Edição completa & Refino com IA (`/trip/[id]`)** — Troque atividades, adicione paradas, reordene itens ou dias, ajuste um dia específico ou toda a viagem via `RefineDrawer`, desfaça alterações e renomeie, duplique ou exclua viagens.
- **Mapa 3D contínuo (`MapLibre GL`)** — Um único globo montado na raiz que desliza da tela inicial para o painel do chat e para o roteiro, exibindo pinos numerados, rotas rodoviárias (`OSRM`), contornos offline e tiles `OpenFreeMap`.
- **Compartilhamento & PDF** — Gere links somente leitura protegidos por token (`/trip/[id]?share=...`) e exporte o roteiro com layout dedicado para impressão/PDF.
- **Contas por convite & PWA** — Autenticação SQLite nativa (`node:sqlite`), painel administrativo `/admin` com convites e rastreamento de uso de tokens por usuário, além de manifesto web instalável no Android e iOS.

---

<a id="tour-visual"></a>
## Tour visual

### Tema editorial Kyoto Dusk (Claro & Escuro)

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/hero-light.png" alt="Tela inicial do TravelAgent no tema claro" width="100%" />
      <br />
      <sub><strong>Tema claro</strong> — papel quente e azul índigo profundo sobre o horizonte do globo.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/hero-dark.png" alt="Tela inicial do TravelAgent no tema escuro" width="100%" />
      <br />
      <sub><strong>Tema escuro</strong> — paleta noturna Kyoto Dusk com acentos em terracota dourada.</sub>
    </td>
  </tr>
</table>

### Conversa, Caderno do Viajante & Notas de fonte

<p align="center">
  <img src="docs/images/chat-concierge.png" alt="Tela de conversa com notas de clima real, atalhos de resposta, Caderno da viagem e mapa focado em Quioto" width="100%" />
</p>
<p align="center">
  <sub>A entrevistadora consulta coordenadas e clima real antes de responder, preenche o <strong>Caderno da viagem</strong> ao vivo com marcações <em>deduzido</em> e mostra o contador mensal de buscas no rodapé.</sub>
</p>

### Logística multi-base no mapa 3D

<p align="center">
  <img src="docs/images/trip-logistics.png" alt="Aba Logística mostrando voos, trechos entre bases e rota rodoviária no mapa 3D" width="100%" />
</p>
<p align="center">
  <sub>A aba <strong>Logística</strong> reúne voos, trechos entre bases, hospedagens e a rota rodoviária calculada via OSRM no mapa 3D.</sub>
</p>

### Roteiro dia a dia, fotos reais e edição interativa

<p align="center">
  <img src="docs/images/trip-day.png" alt="Dia 2 do roteiro com fotos reais das atrações, linha do tempo e traçado do dia no mapa" width="100%" />
</p>
<p align="center">
  <sub>Cada dia apresenta tempo estimado a pé, clima típico, galeria de atrações da base, botões para <strong>Ajustar dia com IA</strong>, adicionar paradas, trocar atividades e visualizar o traçado numerado no mapa.</sub>
</p>

---

<a id="como-funciona"></a>
## Como funciona

```mermaid
flowchart LR
  A["1. Início (/)"] -->|"Globo 3D desliza para o painel"| B["2. Entrevistadora (gemini-4-neon)"]
  B -->|"Geocode, clima ERA5 e lugares OSM"| C["Caderno da viagem"]
  C -->|"Funil completo (9 obrigatórios)"| D["3. Planejadora (gemini-4-carbon)"]
  D -->|"SerpApi + OSM + orçamento em código"| E["Esqueleto aprovável"]
  E -->|"Aprovação + streaming NDJSON"| F["4. Montagem verificada"]
  F -->|"OSRM + conferência anti-alucinação"| G["5. Roteiro (/trip/[id])"]
```

### O caminho do viajante

1. **Início (`/`)** — `"Where to?"` sobre o horizonte do globo. Passar o mouse num atalho gira o globo até o lugar, "espiando": o ponto fica a ~35% da altura visível do arco, e destinos bem ao sul giram o globo de cabeça para baixo. Abaixo aparecem as viagens salvas com ações para abrir, renomear, duplicar ou excluir.
2. **Conversa (`/chat`)** — A entrevistadora (`CHAT_MODEL`, padrão `gemini-4-neon`) pergunta uma coisa por vez, seguindo um funil decidido pelo código. O **Caderno da viagem** se preenche com o que ela aprende (itens inferidos ficam marcados como `deduzido`). Clima e lugares citados vêm de dados reais, com nota de fonte e pinos no mapa.
3. **Esqueleto da viagem** — Quando o código identifica todos os campos obrigatórios, a agente chama a planejadora (`PLANNER_MODEL`, padrão `gemini-4-carbon`). São obrigatórios:
   - destino geocodificado;
   - quando: dias e mês/época, ou datas;
   - quem vai, com idade das crianças;
   - ritmo (`slow`, `balanced`, `intense`);
   - de onde saem;
   - orçamento (`economic`, `moderate`, `comfortable`, `luxury`);
   - o que querem ver (interesses);
   - tipo de hospedagem e preferência de café da manhã;
   - se alguém vai dirigir.

   A planejadora propõe **bases** (onde dormir e noites), **trechos** entre elas (trem, ônibus, carro, avião, balsa), **voo** de ida e volta, **2–3 bairros por base com hotéis reais**, uso de **carro por base** e **orçamento parcial** somado pelo código. A pessoa pode trocar bairro, hotel ou voo direto no cartão e aprovar para liberar **"Montar roteiro"**.
4. **Montar roteiro (`/trip/new`)** — Construído sobre o esqueleto aprovado com progresso em streaming (`NDJSON`):
   1. atrações por base, com as mais conhecidas primeiro;
   2. clima típico;
   3. dias: 1–3 atrações principais por dia conforme o ritmo, bate-voltas, deslocamentos e meio dia livre;
   4. refeições encaixadas pelo código a até 800 m das atrações;
   5. conferência no servidor (qualquer lugar fora da lista real vira "tempo livre" e os minutos a pé são calculados pela distância).
5. **Roteiro (`/trip/[id]`)** — Seção **Logística** (voo, trechos, hospedagem e carro), dias com base e hotel, atrações em destaque com fotos, linha do tempo clicável (aproxima o mapa na parada), troca de atividade, adição de parada, refino por dia ou viagem inteira, **Visão geral** (onde ficar, como chegar, clima, orçamento e dicas antes de ir), link de compartilhamento e exportação em PDF.

---

<a id="comecar-localmente"></a>
## Começar localmente

### Pré-requisitos

- **Node.js 24+** (compatível com `node:sqlite` usado pela camada de autenticação)
- Chave da API do Google AI Studio (`GOOGLE_GENERATIVE_AI_API_KEY`)

### Passo a passo

```bash
npm install
cp .env.example .env.local   # no Windows PowerShell: Copy-Item .env.example .env.local
# cole sua chave do Google AI Studio em GOOGLE_GENERATIVE_AI_API_KEY
npm run dev
```

Abra [http://localhost:3000](http://localhost:3000).

> **Primeiro acesso:** o sistema de contas por convite vem ativo por padrão fora dos testes (`AUTH_ENABLED`). Na primeira execução, acesse `/setup` para criar o administrador (ou defina `ADMIN_EMAIL`, `ADMIN_PASSWORD` e `ADMIN_NAME` no `.env.local`). Para testar localmente sem login, adicione `AUTH_ENABLED=false` no `.env.local`.

### Comandos

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento (executa antes `copy-maplibre-worker.mjs`) |
| `npm test` | Testes unitários e de integração com Vitest — sem chave nem internet |
| `npm run typecheck` | Checagem estrita de tipos TypeScript (`tsc --noEmit`) |
| `npm run lint` | Verificação de lint com ESLint |
| `npm run build` | Build de produção (`output: "standalone"`) |

---

## Contas, convites & monitoramento de tokens

Fora do ambiente de testes (`NODE_ENV !== "test"`), o acesso é protegido por sessões em SQLite nativo (`node:sqlite`, armazenado em `DATA_DIR/travelagent.sqlite` ou `.data/travelagent.sqlite`):

- **`/setup`** — Cria a primeira conta administradora quando o banco ainda está vazio (também pode ser criada via variáveis `ADMIN_*`).
- **`/login` e `/invite/[token]`** — Login por sessão em cookie `HttpOnly` (`ta_session`) e cadastro exclusivo por link de convite.
- **`/admin`** — Painel administrativo para gerar/revogar convites e acompanhar o consumo de tokens (requisições, entrada, saída, raciocínio, cache e total mensal) por usuário.
- **Links públicos (`?share=...`)** — Viagens compartilhadas podem ser lidas em modo somente leitura sem login quando possuem `shareToken` válido.
- **Variáveis de ambiente:** `AUTH_ENABLED` (`true`/`false`), `COOKIE_SECURE` (`false` apenas para acesso LAN/HTTP sem HTTPS) e `DATA_DIR`.

---

## Fontes de dados & Reservas sem chave

Com `SERP_API_API_KEY` configurada, voos, hotéis, atrações, restaurantes e tempos de trajeto vêm do Google via [SerpApi](https://serpapi.com) (plano gratuito com 250 buscas/mês).

- **Cache:** respostas armazenadas por 6 h em `.data/serp-cache/` (ou `DATA_DIR/serp-cache/`).
- **Teto de buscas por etapa:** 20 para propor o esqueleto, 6 por ajuste e 12 para montar o roteiro.
- **Uso do mês:** exibido em tempo real no rodapé do chat (`/api/usage`).
- **Reserva automática:** sem chave, sem cota ou em caso de falha, cada fonte cai automaticamente para as reservas sem chave abaixo.
- **Origem visível:** cada preço e dado informa sua fonte (`GOOGLE · data` ou `ESTIMATIVA`).

| O quê | Fonte sem chave / reserva |
|---|---|
| Destino e coordenadas | [Open-Meteo Geocoding](https://open-meteo.com/) (GeoNames) |
| Clima típico do mês | [Open-Meteo Archive](https://open-meteo.com/) (médias dos últimos 3 anos, ERA5) |
| Restaurantes, cafés, bares, atrações, museus, parques e mirantes | Overpass API (OpenStreetMap), tentando `OVERPASS_URLS` em ordem (padrão: `overpass.openstreetmap.fr`, `overpass-api.de`, `overpass.private.coffee`; servidor com falha fica 5 min em quarentena) |
| Mapa da cidade | [OpenFreeMap](https://openfreemap.org/) (OpenStreetMap / OpenMapTiles) |
| Rota rodoviária entre bases | [OSRM](https://project-osrm.org/) via `/api/route` |
| Voos, hospedagem e eventos | Links de busca já preenchidos (Google Flights, Booking, Google) com preços em faixa estimada |
| Texto e curadoria do roteiro | Gemini (planejadora), restrito aos lugares reais retornados para os bairros escolhidos |

---

## Modelos de IA

Dois papéis distintos, configuráveis via variáveis de ambiente (veja `.env.example`):

| Papel | Modelo padrão | Variáveis | Responsabilidade |
|---|---|---|---|
| **Entrevistadora** | `gemini-4-neon` → reservas `gemini-4-carbon`, `gemini-4-hydrogen` | `CHAT_MODEL`, `CHAT_FALLBACK_MODELS` | Conversa, perfil, anotações, geocode, clima e atalhos de resposta |
| **Planejadora** | `gemini-4-carbon` → reservas `gemini-4-neon`, `gemini-4-hydrogen` | `PLANNER_MODEL`, `PLANNER_FALLBACK_MODELS` | Sugestão de destinos, escolha de bairros, esqueleto, montagem e refinos |

### Orçamento de pedidos por interação

| Momento | Pedidos | Modelo |
|---|---|---|
| Cada mensagem na conversa | 2 | Entrevistadora |
| Pessoa sem destino pede sugestões | +1 | Planejadora |
| Montar roteiro | 2 (bairros → roteiro) | Planejadora |
| Trocar atividade | 1 | Entrevistadora |

Destinos podem ser cidades, regiões ou países (`kind` vindo do geocode): para países, a planejadora escolhe cidades distribuídas pelo território. Veja também [`docs/archive/ANALISE-MODELOS.md`](docs/archive/ANALISE-MODELOS.md).

---

<a id="deploy--self-hosting"></a>
## Deploy & Self-hosting

O repositório inclui configuração pronta para produção em servidor próprio com Docker e Cloudflare Tunnel:

- **`Dockerfile`** — Build multi-stage sobre `node:24-slim` (`output: "standalone"`), rodando como usuário `node` (UID/GID `1000`) com volume persistente em `/app/data` e `HEALTHCHECK` em `/api/health`.
- **`docker-compose.yml`** — Sobe `travelagent` e `cloudflared` em rede Docker isolada (`172.29.0.0/24`), sem publicar portas no host.
- **`scripts/deploy.sh`** — Atualiza via `git pull`, gera imagem tagueada pelo SHA do commit, valida `/api/health` e mantém apenas as 3 versões mais recentes.
- **Backups noturnos (`scripts/server/`)** — Timer `systemd` (`travelagent-backup.timer`) executando `VACUUM INTO` no SQLite + snapshot de viagens e uso da SerpApi via Restic.

Guia completo de implantação e restauração: [`docs/DEPLOY-HOME-SERVER.md`](docs/DEPLOY-HOME-SERVER.md).

---

<a id="como-esta-organizado"></a>
## Como está organizado

```text
src/
  app/
    page.tsx                      Tela inicial ("Where to?" + viagens salvas)
    chat/page.tsx                 Conversa com a entrevistadora + Caderno + Esqueleto
    trip/new/page.tsx             Montagem do roteiro em tempo real
    trip/[id]/page.tsx            Roteiro salvo (edição ou leitura via ?share=)
    login/ | setup/ | invite/     Fluxo de autenticação por convite
    admin/page.tsx                Gestão de convites e consumo de tokens
    manifest.ts                   Manifesto PWA instalável
    api/
      auth/                       setup, login, logout, me, invites
      chat/route.ts               Agente conversacional (streaming)
      trips/route.ts              Monta e lista viagens (NDJSON de progresso)
      trips/[id]/                 GET/PATCH/POST/DELETE, places, refine, share, swap
      route/route.ts              Geometria rodoviária OSRM entre bases
      usage/route.ts              Uso mensal da SerpApi
      health/route.ts             Healthcheck (ping no SQLite)
  components/
    Hero, Concierge, ProfileCard, Markdown, PlacePhoto, RouteDots, SiteHeader, ThemeToggle
    auth/                         LoginForm, SetupForm, InviteForm, AccountMenu, AdminPanel
    frame/                        FrameCard, UsageFooter
    map/                          MapStage, MapMode
    trip/                         TripBuilder, TripView, Logistics, ItemRow, SwapPanel, RefineDrawer, AddStopForm
  lib/
    agent/                        Prompt, ferramentas, loop, cadeia de fallback e tracking de tokens
    auth/                         Banco SQLite (usuários, sessões, convites, uso), senhas e guardas
    chat/                         Funil de prontidão, notas de fonte, sanitização, sessão e handoff
    frame/                        Esqueleto: schema, orçamento parcial, regras, propor, ajustar, mapa
    map/                          Estilo claro/escuro, geometria do horizonte, câmera, pinos e OSRM
    sources/                      SerpApi (cache, cota, uso), voos, hotéis, atrações, imagens, trajetos
    tools/                        geocode (Open-Meteo), climate (ERA5), places (Overpass/OSM)
    trip/                         Schema, acesso, montagem, refino, troca, edição, links, store e NDJSON
    profile.ts / profile-rows.ts  Perfil do viajante (Zod) e exibição no caderno
    data-dir.ts / ratelimit.ts    Diretório de dados e limite por IP
scripts/
  copy-maplibre-worker.mjs        Copia o worker do MapLibre 6 para public/maplibre/
  deploy.sh                       Deploy automatizado em servidor com rollback por SHA
  icons/                          Ícone SVG fonte e gerador dos ícones PWA
  server/                         Serviço, timer e instalador de backup Restic
```

---

## Decisões de arquitetura

- **Modelo trocável:** construído sobre o Vercel AI SDK. `CHAT_MODEL` / `CHAT_FALLBACK_MODELS` e `PLANNER_MODEL` / `PLANNER_FALLBACK_MODELS` permitem trocar modelos ou contornar indisponibilidade sem alterar código.
- **Preços sempre como estimativa somada em código:** voos (por pessoa, ida e volta), hospedagem (por noite) e atividades aparecem em faixa mínimo–máximo com origem explícita, na moeda do perfil (padrão `BRL`). O total é calculado pelo código, nunca pelo LLM.
- **Nada inventado:** notas, horários e lugares só aparecem quando vêm de uma fonte real (horários do OpenStreetMap exibem aviso para conferir).
- **Movimento respeitoso:** uma sequência de entrada na tela inicial; o restante responde diretamente às ações e respeita `prefers-reduced-motion`.
- **Tema Kyoto Dusk claro/escuro:** segue a preferência do sistema até a escolha manual no cabeçalho.
- **Fontes locais (`@fontsource`):** o build funciona offline sem depender do Google Fonts.

## Documentação adicional

| Documento | Conteúdo |
|---|---|
| [`docs/archive/ANALISE-RECOMECO.md`](docs/archive/ANALISE-RECOMECO.md) | Diagnóstico do protótipo inicial, especificação e plano por fases |
| [`docs/archive/ANALISE-MODELOS.md`](docs/archive/ANALISE-MODELOS.md) | Análise de modelos, latência e custos por papel |
| [`docs/DEPLOY-HOME-SERVER.md`](docs/DEPLOY-HOME-SERVER.md) | Deploy completo em Ubuntu com Docker, Cloudflare Tunnel e backup Restic |
| [`docs/archive/specs/2026-10-05-entrevistadora-e-planejadora.md`](docs/archive/specs/2026-10-05-entrevistadora-e-planejadora.md) | Arquitetura de dois papéis e orçamento de chamadas |
| [`docs/archive/specs/2026-10-05-mapa-do-dia-e-correcoes.md`](docs/archive/specs/2026-10-05-mapa-do-dia-e-correcoes.md) | Mapa contínuo, traçado do dia e correções de UX |
| [`docs/archive/specs/2026-10-06-precos-funil-e-robustez.md`](docs/archive/specs/2026-10-06-precos-funil-e-robustez.md) | Preços estimados, funil de perguntas e resiliência |
| [`docs/archive/specs/2026-10-07-esqueleto-da-viagem.md`](docs/archive/specs/2026-10-07-esqueleto-da-viagem.md) | Esqueleto da viagem (bases, voo, hospedagem e dados do Google) |
