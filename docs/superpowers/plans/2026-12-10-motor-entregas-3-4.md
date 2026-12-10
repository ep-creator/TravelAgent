# Conversa única da viagem — Entregas 3 e 4 — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uma conversa só por viagem, salva no servidor, da entrevista ao roteiro: a viagem nasce como rascunho na primeira mensagem, o agente muda a viagem pelo motor (com desfazer), e na página da viagem a conversa vira uma gaveta lateral que substitui o "Ajustar viagem".

**Architecture:** A viagem ganha um estágio (`interview` → `frame` → `ready`). A conversa fica num arquivo por viagem (`chat store`). Uma rota única (`/api/trips/[id]/chat`) carrega o histórico do servidor, roda o agente com ferramentas que dependem do estágio e grava as mensagens; toda mudança de conteúdo feita pelo agente passa por `runOps` (operações internas novas para perfil, esqueleto e dias). O `/chat` passa a ser `/chat/[id]`; a página da viagem ganha a gaveta; as rotas antigas de edição saem.

**Tech Stack:** Next.js 16 (App Router), React 19, AI SDK v7 (`useChat`, `streamText`, `UIMessage`), TypeScript, zod 4, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-motor-de-edicao-e-conversa-design.md` — entregas 3 e 4 (seção 6), ciclo de vida (5.1), rotas (5.5), conversa (5.6), telas (5.7), regras (6.1). Entregas 1 e 2 já estão no branch.

## Global Constraints

- Branch `refactor/viajante-experiente`; nada vai para a `main`.
- **Um único caminho muda conteúdo da viagem:** `runOps` (lote atômico, `baseVersion`, conflito 409, versões e desfazer). O agente nunca grava a viagem por outro caminho.
- **O servidor é a fonte da conversa:** o cliente manda só a mensagem nova; histórico, perfil e esqueleto vêm do servidor (o cliente não pode forjar resultados de ferramenta, perfil ou esqueleto).
- Operações internas (perfil, esqueleto inteiro, dias inteiros) **não** são aceitas pela rota pública `/ops`.
- **O agente só descreve mudanças a partir do resultado das operações**; falha → resultado com `ok: false` e a mensagem, nada muda.
- Estágios: `interview` (perfil; sem esqueleto, sem dias), `frame` (esqueleto rascunho ou aprovado, sem dias), `ready` (dias). Viagem sem o campo = `ready`. `days` pode ser vazio fora de `ready`.
- Rascunhos seguem as regras de dono/acesso atuais (`ownerId`, `canEditTrip`, `includeUnowned`); aparecem em "Minhas viagens" com selo "rascunho"; sem expiração.
- Conversas antigas do navegador (sessionStorage) são descartadas; viagens antigas abrem a gaveta vazia com uma frase de boas-vindas.
- Mudanças feitas pelos botões entram na conversa como uma linha de registro.
- pt e en mudam juntos; erros de API com tradução (`i18n/api.ts` + módulos `*.text.ts` puros).
- Componentes cliente não importam módulos de servidor; `npm run build` passa.
- Ler o guia relevante em `node_modules/next/dist/docs/` antes de mexer em `src/app/**` ou componentes.
- Sem dependências novas. `npm test`, `npm run typecheck`, `npm run lint` (0 erros), `npm run build`.

## Review Focus

1. **Cliente forjando histórico:** pedido com mensagens antigas/ferramentas inventadas no corpo → ignorado; só a última mensagem de usuário é aceita → teste na Task 3.
2. **Agente "mudou" algo que falhou:** operação rejeitada (conflito, erro de motor) → resultado da ferramenta `ok: false` com a mensagem; viagem intacta → teste na Task 4.
3. **Viagem antiga (sem estágio, sem conversa)** → abre como `ready`; `GET` da conversa devolve lista vazia; gaveta mostra boas-vindas → testes nas Tasks 3 e 6.
4. **Rascunho abandonado** → aparece em "Minhas viagens" com selo; abrir retoma a entrevista com o histórico → testes nas Tasks 1 e 5.
5. **Duas abas / botão durante resposta do agente** → a operação do agente com versão velha vira `ok: false` (conflito) e a tela recarrega; nada sobrescrito → teste na Task 4.

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `src/lib/trip/schema.ts`, `store.ts` | `stage`, dias vazios fora de `ready`, resumo da lista |
| `src/app/api/trips/draft/route.ts` (novo) | cria rascunho |
| `src/lib/chat/store.ts` (novo) | conversa por viagem no servidor |
| `src/lib/trip/engine/ops.ts`, `apply.ts` | operações internas (`setProfile`, `setOutline`, `setDays`); `PublicTripOpSchema` |
| `src/app/api/trips/[id]/chat/route.ts` (novo) | GET histórico, POST mensagem (agente) |
| `src/lib/agent/tools.ts`, `run.ts`, `prompt.ts`, `prompt.en.ts` | ferramentas por estágio, persistência pelo motor |
| `src/app/api/trips/[id]/build/route.ts` (novo) | gera os dias na mesma viagem |
| `src/app/chat/[id]/page.tsx` (novo), `src/app/chat/page.tsx`, `src/components/Concierge.tsx`, `TripBuilder.tsx` | `/chat` ligado à viagem |
| `src/components/trip/TripChat.tsx` (novo), `TripView.tsx` | gaveta da conversa |
| rotas/arquivos antigos | remoção na Task 7 |

---

### Task 1: Estágio da viagem e rascunho

**Files:**
- Modify: `src/lib/trip/schema.ts`, `src/lib/trip/store.ts`, componentes da lista de viagens (`src/components/Hero.tsx` e onde `TripSummary` é exibido), dicts
- Create: `src/app/api/trips/draft/route.ts`
- Test: `src/lib/trip/store.test.ts`, `src/app/api/trips/draft/route.test.ts`

**Interfaces:**
- Produces:
  - `TripSchema.stage: z.enum(["interview", "frame", "ready"]).optional()`; `tripStage(trip): "interview" | "frame" | "ready"` (ausente = `ready`). `days` aceita vazio quando `tripStage !== "ready"` (`superRefine`); `ready` continua exigindo ≥ 1.
  - `TripSummary.stage` (mesma regra) e contagem de dias 0 sem erro; capa ausente sem erro.
  - `POST /api/trips/draft` corpo `{}` → 201 `{ id }`: viagem `{ stage: "interview", profile: emptyProfile(), days: [], places: [], climate: null, overview: { why: "", neighborhoods: [], checklist: [] }, createdAt, version: 0, ownerId }` (dono como em `POST /api/trips`), idioma da tela em `lang` quando `en`. Limite: `tripLimiter`.
  - Lista de viagens mostra selo `trips.draft` (pt "rascunho" / en "draft") e o link de um rascunho vai para `/chat/<id>`.

- [ ] **Step 1: Testes que falham:** parse de viagem `stage: "interview"` com `days: []` passa; `ready` com `days: []` falha; sem `stage` com `days: []` falha (viagem antiga = pronta); `store.list` devolve rascunho com `stage: "interview"`, `days: 0`; rota cria rascunho com dono e devolve id; usuário não logado (auth ligado) → 401 como as outras.
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** → PASS; `npm test`, `typecheck`, `lint`.
- [ ] **Step 5: Commit** — `feat(trip): trips start as drafts with a stage`

---

### Task 2: Conversa no servidor e operações internas

**Files:**
- Create: `src/lib/chat/store.ts`
- Modify: `src/lib/trip/engine/ops.ts`, `src/lib/trip/engine/apply.ts`, `src/app/api/trips/[id]/ops/route.ts`
- Test: `src/lib/chat/store.test.ts`, `src/lib/trip/engine/apply.test.ts`, `src/app/api/trips/[id]/ops/route.test.ts`

**Interfaces:**
- Produces (`chat/store.ts`):
  ```ts
  export const MAX_CHAT_MESSAGES = 200;
  export function createChatStore(dir: string): {
    get(tripId: string): Promise<UIMessage[]>;                 // vazio se não existe ou corrompido
    append(tripId: string, messages: UIMessage[]): Promise<void>; // guarda as 200 mais recentes; gravação atômica; trava própria por viagem ("chat:<id>")
    remove(tripId: string): Promise<void>;
  };
  export const defaultChatStore: () => ReturnType<typeof createChatStore>;  // dataPath("trips", "chats")
  ```
  `store.remove(tripId)` da viagem também apaga a conversa.
- Produces (operações **internas**, no `TripOpSchema` mas fora do `PublicTripOpSchema`):
  - `{ kind: "setProfile", patch: ProfilePatch }` → `mergeProfile`; se o destino/origem/grupo/datas mudarem com esqueleto existente em estágio `frame`, o esqueleto é descartado (mesma regra de `frameInputs` em `tools.ts`) e o estágio volta a `interview`.
  - `{ kind: "setOutline", frame: TripFrame }` → grava o esqueleto (rascunho ou aprovado) e põe `stage: "frame"` (só permitido fora de `ready`; em `ready` → `TripOpError`).
  - `{ kind: "setDays", days: Day[], places: Place[], overview, costs?, climate, title?, coverImage? }` → grava o roteiro gerado e põe `stage: "ready"` (só a partir de `frame` com esqueleto aprovado; senão `TripOpError`).
  - Rótulos pt/en.
  - `export const PublicTripOpSchema` = `TripOpSchema` sem as três; a rota `/ops` passa a validar com ele (corpo com `setOutline` → 400).

- [ ] **Step 1: Testes que falham:** chat store guarda/lê/limita a 200/ignora arquivo corrompido/apaga junto com a viagem; `setProfile` mescla; mudança de destino com esqueleto em `frame` descarta o esqueleto; `setOutline` em `ready` → `TripOpError`; `setDays` sem esqueleto aprovado → `TripOpError`; `/ops` com `setOutline` → 400.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** — `feat(chat): server-side conversation store and internal trip operations`

---

### Task 3: Rota da conversa

**Files:**
- Create: `src/app/api/trips/[id]/chat/route.ts`
- Modify: `src/lib/agent/run.ts`, `src/lib/agent/tools.ts` (assinatura), `src/app/api/chat/route.ts` (passa a responder 410 com mensagem de "conversa antiga; recomece")
- Test: `src/app/api/trips/[id]/chat/route.test.ts`

**Interfaces:**
- Consumes: `defaultChatStore`, `defaultTripStore`, `runOps`, `runAgent`, `chatModel`, `plannerModel`, `chatLimiter`, `canEditTrip`, `userTextsOf`.
- Produces:
  - `GET /api/trips/[id]/chat` → `{ messages: UIMessage[] }` (acesso de edição; viagem antiga → `[]`).
  - `POST /api/trips/[id]/chat` corpo `{ message: UIMessage }` (só a mensagem nova, papel `user`, texto ≤ 2000) → stream de mensagem de UI do AI SDK. O servidor: carrega histórico (últimas 40 para o modelo) e a viagem; roda `runAgent` com `{ trip, store, … }`; ao terminar (`onFinish` do stream de UI), grava a mensagem do usuário e as respostas no chat store. Qualquer campo extra do corpo (histórico, perfil, esqueleto) é ignorado.
  - `runAgent` passa a receber o contexto da viagem: `runAgent({ model, planner, trip, messages, tripStore, signal, locale })`; `buildTools` recebe `{ trip, tripStore }` e lê perfil/esqueleto da viagem (não do cliente).

- [ ] **Step 1: Testes que falham** (modelo simulado com o mock do AI SDK, como `run.test.ts`): `GET` de viagem sem conversa → `[]`; `POST` grava pergunta + resposta no chat store; corpo com `messages` forjadas além de `message` → só `message` entra (Review Focus 1); sem acesso → 404; texto > 2000 → 413; `/api/chat` antigo → 410.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** — `feat(chat): per-trip conversation route; the server owns history`

---

### Task 4: Ferramentas do agente por estágio, pelo motor

**Files:**
- Modify: `src/lib/agent/tools.ts`, `src/lib/agent/prompt.ts`, `src/lib/agent/prompt.en.ts`, `src/lib/i18n/descriptions.ts`
- Test: `src/lib/agent/tools.test.ts`, `src/lib/agent/prompt.test.ts`

**Interfaces:**
- Consumes: `runOps` (com `source: "chat"`, `baseVersion` = versão da viagem que a ferramenta leu), `undoTrip`, `searchHotels`, `PublicTripOpSchema`, `tripStage`.
- Produces (ferramentas por estágio; as que mudam a viagem chamam `runOps` e devolvem `{ ok: true, changes, findings }` ou `{ ok: false, error }`; depois de cada mudança a ferramenta passa a usar a viagem nova para as próximas chamadas do mesmo turno):
  - **`interview`:** `geocode`, `getClimate`, `searchPlaces`, `suggestDestinations`, `suggestReplies`, `updateTravelerProfile` (→ `setProfile`), `proposeFrame` (→ `setOutline`).
  - **`frame`:** as de cima + `adjustFrame` (→ `setOutline` com o resultado do `adjustFrame` atual), `approveFrame` (→ `setOutline` aprovado). Gerar os dias é pelo botão (Task 5), não ferramenta.
  - **`ready`:** `geocode`, `getClimate`, `searchPlaces`, `suggestReplies`, `updateTravelerProfile` (→ `setProfile`; só regras/notas/comida/interesses — mudanças que exigiriam refazer o esqueleto passam por `applyTripOps`), `searchHotels` (só lê), `applyTripOps { ops: PublicTripOp[] (1..10) }`, `undoLastChange` (→ `undoTrip`).
  - Prompt por estágio (pt/en): no `ready`, explica as operações e que **toda mudança vem do resultado de `applyTripOps`**; "nunca diga que mudou algo que a ferramenta não confirmou"; resumo atual da viagem (bases, noites, hotel escolhido, voo, dias com títulos) + regras em vigor com ids + achados de `checkTrip`.
  - Descrições `.describe()` novas com entrada en em `descriptions.ts`.

- [ ] **Step 1: Testes que falham:** estágio `interview` não expõe `applyTripOps`; `ready` não expõe `proposeFrame`; `applyTripOps` com `setHotel` válido → `ok: true` e versão +1 no store, fonte `chat` no histórico; `applyTripOps` com versão velha (viagem mudou entre leitura e chamada) → `ok: false` com a mensagem de conflito, store intacto (Review Focus 2 e 5); `undoLastChange` → volta a viagem; `updateTravelerProfile` em `interview` grava via `setProfile`; prompt `ready` contém a regra de só descrever resultados (pt "Só diga que mudou" / en "Only say something changed").
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; `npm test`.
- [ ] **Step 5: Commit** — `feat(agent): stage-aware tools that change the trip only through the engine`

---

### Task 5: `/chat/[id]`, rascunho na primeira mensagem e roteiro na mesma viagem

**Files:**
- Create: `src/app/chat/[id]/page.tsx`, `src/app/api/trips/[id]/build/route.ts`
- Modify: `src/app/chat/page.tsx`, `src/components/Concierge.tsx`, `src/components/trip/TripBuilder.tsx`, `src/app/trip/new/page.tsx`, `src/lib/chat/session.ts`, `src/lib/chat/handoff.ts`, dicts
- Test: `src/app/api/trips/[id]/build/route.test.ts`; verificação no navegador

**Interfaces:**
- Produces:
  - `/chat` (com ou sem `?q=`): cria um rascunho (`POST /api/trips/draft`) e redireciona para `/chat/<id>` (levando `q` como primeira mensagem). `/chat/[id]` carrega viagem + conversa no servidor (acesso de edição; viagem `ready` → redireciona para `/trip/<id>`) e passa ao `Concierge` `{ tripId, initialMessages, initialQuery }`.
  - `Concierge` usa `DefaultChatTransport({ api: "/api/trips/<id>/chat", prepareSendMessagesRequest })` mandando **só a última mensagem**; não usa mais sessionStorage (remove `session.ts` e `handoff.ts` e o que só eles usavam; limpa as chaves antigas na primeira carga). Perfil/esqueleto exibidos continuam derivados das mensagens (resultados das ferramentas) — ou de um `GET` da viagem depois de cada resposta; escolha o mais simples e coerente.
  - "Montar o roteiro": `POST /api/trips/[id]/build` (ndjson como hoje: progresso + `done { trip }`) roda `buildTrip` com `trip.profile`, `trip.frame` aprovado e as falas do usuário vindas do chat store, e grava com `runOps([{ kind: "setDays", … }])`; ao terminar, vai para `/trip/<id>`. `TripBuilder` recebe `tripId` em vez do handoff; `/trip/new?trip=<id>` (ou equivalente) mostra o progresso.
  - Limite: `tripLimiter`. Viagem fora de `frame` aprovado → 400 com mensagem traduzida.

- [ ] **Step 1: Testes que falham** (rota build): sem esqueleto aprovado → 400; com esqueleto aprovado (buildTrip simulado) → `done` com `stage: "ready"`, mesma `id`, versão +1, histórico 1.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; `npm test`, `typecheck`, `lint`, `build`.
- [ ] **Step 5: Verificar no app** (`npm run dev`; viagens de teste criadas pelo próprio fluxo e apagadas no fim): da tela inicial, uma pergunta → URL vira `/chat/<id>`; recarregar a página → conversa continua; "Minhas viagens" mostra o rascunho com selo; fechar e reabrir o rascunho → retoma (Review Focus 4); com esqueleto aprovado, "Montar roteiro" → a mesma viagem vira pronta.
- [ ] **Step 6: Commit** — `feat(chat): /chat is bound to a draft trip; the itinerary is built into the same trip`

---

### Task 6: Gaveta da conversa na página da viagem

**Files:**
- Create: `src/components/trip/TripChat.tsx`
- Modify: `src/components/trip/TripView.tsx`, dicts
- Test: verificação no navegador; `typecheck`, `lint`, `build`

**Interfaces:**
- Consumes: `GET/POST /api/trips/[id]/chat`, a trava de escrita e o recarregamento de `TripView`.
- Produces:
  - Botão "Conversa" na página da viagem abre uma gaveta lateral (desktop à direita; celular em tela cheia) com `useChat` ligado a `/api/trips/<id>/chat` (só a última mensagem vai no corpo), histórico carregado do `GET`. Sem histórico → frase de boas-vindas (pt "Peça qualquer mudança: trocar hotel, mudar noites, refazer um dia…" / en "Ask for any change: swap the hotel, change nights, redo a day…") (Review Focus 3).
  - Quando uma resposta do agente trouxe resultado `ok: true` de `applyTripOps`/`undoLastChange`, a viagem é recarregada (mesmo caminho do recarregamento por conflito) e o aviso oferece "desfazer" (servidor).
  - Enquanto o agente responde, os controles de edição da página ficam desabilitados (mesma trava de escrita) e vice-versa (a caixa de mensagem fica desabilitada durante uma operação da página).
  - Oculta em `readOnly` e na impressão.

- [ ] **Step 1:** Ler o guia de componentes cliente.
- [ ] **Step 2:** Implementar.
- [ ] **Step 3:** `npm run typecheck`, `lint`, `npm test`, `npm run build`.
- [ ] **Step 4: Verificar no app** (cópia de uma viagem local, apagada no fim, com a conversa): pedir "troca o hotel de <base> pelo segundo da lista" → hotel muda na Logística, pin e check-in mudam; "desfaz" → volta; viagem antiga abre a gaveta com boas-vindas; link compartilhado sem botão "Conversa".
- [ ] **Step 5: Commit** — `feat(trip): conversation drawer on the trip page`

---

### Task 7: Registro dos botões na conversa e saída das rotas antigas

**Files:**
- Modify: `src/app/api/trips/[id]/ops/route.ts`, `src/app/api/trips/[id]/undo/route.ts`, `src/components/trip/TripView.tsx`, `src/components/trip/SwapPanel.tsx`, `src/components/Hero.tsx`, `src/components/trip/TripChat.tsx`
- Delete: `src/app/api/trips/[id]/refine/route.ts` (+ teste), `src/components/trip/RefineDrawer.tsx`, o `PATCH` de `src/app/api/trips/[id]/route.ts` (fica `GET`/`DELETE`), o `PUT` de `/swap` (fica o `POST` de sugestões, que só lê e guarda lugares)
- Test: rotas afetadas

**Interfaces:**
- Produces:
  - Depois de um `/ops` ou `/undo` bem-sucedido vindo da tela (`source: "ui"`), o servidor acrescenta ao chat store uma mensagem `role: "user"` com `metadata: { log: true }` e texto pt `(Mudança feita na tela) ${rótulos}` / en `(Change made on screen) ${labels}` (rótulos das `changes`, ou "desfeito" / "undone"). A gaveta mostra essas mensagens como uma linha discreta, não como fala do viajante.
  - `SwapPanel` aplica a troca por `/ops` (`swapStop`); `Hero` renomeia por `/ops` (`renameTrip`); o refinamento de dia passa a ser pedido na conversa (o botão "Ajustar" some).
  - Testes das rotas removidas saem; testes novos: `/ops` bem-sucedido grava a linha de registro; `/ops` que falha não grava; `PATCH` → 405.

- [ ] **Step 1: Testes que falham** (registro na conversa; `PATCH` 405).
- [ ] **Step 2:** → FAIL. **Step 3:** implementar e remover. **Step 4:** `npm test`, `typecheck`, `lint`, `build` → PASS.
- [ ] **Step 5: Verificar no app:** trocar hotel pela Logística → a gaveta mostra a linha de registro; trocar uma parada pelo painel → funciona; renomear na tela inicial → funciona.
- [ ] **Step 6: Commit** — `feat(trip): screen changes are logged in the conversation; old edit routes removed`

---

## Fora deste plano

- Revisor com IA + pesquisa na web (entrega 2c do cérebro) — próximo projeto, em cima deste.
- Atualizar a visão geral (`overview`) da viagem depois de mudanças estruturais — pode ser pedido ao agente; não automático.
