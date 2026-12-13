# Motor de edição único e conversa única da viagem — Design

**Data:** 2026-12-09
**Status:** rascunho para aprovação
**Branch:** `refactor/viajante-experiente` (toda a refatoração fica nele; o viajante decide no fim se substitui a `main`)
**Relacionados:**
- `docs/superpowers/specs/2026-12-08-cerebro-do-viajante-design.md` (cérebro do viajante; este é o "Projeto 1" de que ele depende)
- Plano do outro agente: worktree `fix_text_box_skeleton`, `docs/plans/2026-12-08-architecture-restructure-plan.md` (diagnóstico de "dois mundos" e mesa de raio de impacto)

---

## 1. Intenção e porquê

Depois que a viagem é gerada, ela "congela": o esqueleto (cidades, noites, bairro, hotel, carro, voo, datas) não muda mais, e as edições que existem não conversam entre si. O caso concreto (viagem `_d084G4rRd`, Suíça): pedir no "Ajustar viagem" para trocar o hotel para o Hotel Luganodante reescreveu o texto do Dia 1 ("check-in no Hotel Luganodante"), mas a Logística, o cabeçalho do dia, o pin `H`, o café da manhã e o orçamento continuaram no Hotel Splendide Royal.

O viajante quer planejar **tão fluido quanto conversar com uma IA genérica**, com a vantagem estrutural que uma IA genérica não tem: **um estado único da viagem, sempre coerente**, que pode ser mudado a qualquer momento — pelo chat ou por botões diretos — sem recriar a viagem.

Diretriz explícita do viajante: **nada de remendo por cima de falha de base** — reestruturar de verdade.

## 2. Como funciona hoje

- **Dois mundos.** No `/chat`, um agente com ferramentas (`runAgent`) monta e ajusta o esqueleto com operações tipadas (`adjustFrame` em `src/lib/frame/adjust.ts`: `nights`, `removeBase`, `addBase`, `chooseArea`, `chooseStay`, `stayType`, `car`, `chooseFlight`, `dates`, `cheaper`, `custom`). Em `/trip/new` o esqueleto aprovado vira uma viagem (`buildTrip`), e o agente é descartado.
- **A conversa vive no navegador** (`src/lib/chat/session.ts`, sessionStorage); o cliente manda as últimas 40 mensagens + perfil + esqueleto a cada pedido.
- **Na viagem salva há vários donos da verdade:** `PATCH /api/trips/[id]` (edições de item, em `src/lib/trip/edit.ts`), `/swap` (trocar parada), `/refine` (IA reescreve dias, **nunca** toca `trip.frame`) e, no worktree do outro agente (sem commit), `/frame` com `updateTripBases` (muda bases/noites e regenera só os dias afetados — bom ponto de partida).
- **O que já é derivado do esqueleto:** cabeçalho do dia, pin `H` e hotel da Logística (`chosenOf` em `src/lib/trip/display/dayview.ts`). O que fica velho quando o esqueleto muda: texto dos dias que cita o hotel, café da manhã (`BREAKFAST_TITLES` em `meals.ts`), orçamento.
- **Desfazer** (`restore` em `edit.ts`) só devolve `days` e `places`; esqueleto e regras ficam de fora.
- **Armazenamento:** um JSON por viagem (`src/lib/trip/store.ts`), validado por `TripSchema` (que exige `days.min(1)`).
- **Checagens** (`src/lib/trip/rules/checks.ts`) e **regras** (`src/lib/trip/rules/traveler-rules.ts`) já existem no branch (entrega 2a/2b do cérebro).

## 3. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- Qualquer parte da viagem pode mudar a qualquer momento, sem recriar a viagem.
- **Um único lugar altera a viagem** (o motor); botões, chat e IA passam por ele.
- Depois de qualquer mudança, texto, cabeçalhos, mapa, café, orçamento e Logística estão coerentes.
- Mudança de esqueleto refaz **só** o que ela afeta (raio de impacto, seção 5.3).
- Desfazer volta a viagem inteira (esqueleto, dias, regras).
- **Uma conversa só por viagem**, da entrevista ao roteiro, salva no servidor.
- Trocar hotel por um dos sugeridos **ou** buscar/fixar qualquer hotel pelo nome (ex.: "Hotel Luganodante") — decisão já tomada pelo viajante.

**Não-objetivos (agora)**
- Redesenhar a primeira experiência / juntar entrevista e viagem numa tela só (Fase 3).
- Revisor com IA + pesquisa na web (entrega 2c do cérebro) — vem depois, em cima deste motor.
- Edição simultânea em tempo real entre pessoas.
- Reservar/comprar de verdade.

**Anti-objetivos**
- Texto, logística, mapa e orçamento divergirem depois de uma edição.
- O chat dizer que mudou algo que não mudou (a resposta só pode se basear no resultado das operações).
- Perder edições manuais de dias que a mudança não precisava tocar.
- Quebrar viagens existentes (sem conversa, sem versões, com texto antigo citando hotel).
- Uma segunda via de edição fora do motor.

## 4. Abordagens consideradas

| | Abordagem | Prós | Contras |
|---|---|---|---|
| A | **Remendar**: juntar `/frame` às rotas atuais e ensinar `/refine` a mexer no esqueleto | Rápido | Continua com vários donos da verdade — é o remendo que o viajante recusou |
| **B** | **Motor único de operações tipadas**: um módulo aplica operações; cada uma sabe o que recalcular; versão salva a cada mudança | Um dono da verdade, coerência garantida, desfazer completo, reaproveita `adjustFrame` e `updateTripBases` | Trabalho grande, mexe em muitas rotas |
| C | **Histórico de eventos** (a viagem é a lista de operações) | Histórico/colaboração "de graça" | Pesado; migração; operações com IA não se repetem igual, então o resultado teria de ser guardado de qualquer jeito |

**Escolhida: B** (o viajante deixou o "como" com o Claude).

## 5. Design

### 5.1 Ciclo de vida da viagem (conversa única)

- A viagem **nasce como rascunho na primeira mensagem da entrevista**. Ela tem um estágio:
  - `interview` — perfil sendo montado; sem esqueleto, sem dias;
  - `frame` — esqueleto existe (rascunho ou aprovado), sem dias;
  - `ready` — dias gerados.
  Viagens antigas (sem o campo) contam como `ready`.
- `TripSchema` passa a aceitar `days` vazio quando o estágio não é `ready` (regra condicional), mantendo `min(1)` para `ready`.
- Rascunhos aparecem em "Minhas viagens" com selo "rascunho". Quem pode editar a viagem (`canEditTrip`) usa a mesma conversa.
- **Gerar os dias** não cria outra viagem: preenche os dias da mesma viagem e muda o estágio para `ready`.
- `/chat` vira a tela da viagem no estágio de entrevista/esqueleto (lê e grava a conversa no servidor); `/trip/[id]` é a tela no estágio `ready`, com a conversa numa gaveta lateral.

### 5.2 O motor

Módulo `src/lib/trip/engine/` (nome final a critério de quem construir). Entrada: viagem atual + lista de operações + contexto (modelo, buscas, idioma, sinal de parada). Saída: viagem nova + lista do que mudou (para a conversa e a tela) + achados de `checkTrip`.

**Catálogo de operações** (forma indicativa; agrupadas por custo):

| Grupo | Operações | Custo |
|---|---|---|
| Esqueleto, instantâneas | `setHotel` (um dos buscados), `setArea`, `setCar`, `setFlight`, `addRule`/`removeRule` | sem IA; `setArea` pode buscar hotéis do bairro |
| Esqueleto, com busca | `searchHotels` (só lê: opções da base com datas reais, grupo, filtros de estacionamento/café, ou por nome), `pinHotel` (fixa hotel pelo nome: busca no Google Hotels com as datas; sem resultado, geocodifica e fixa sem preço, marcado como estimativa), `setDates`, `setStayType`, `cheaper` | SerpApi/OSM |
| Esqueleto, estruturais | `setNights`, `addBase`, `removeBase`, `replaceBase`, `frameCustom` (pedido livre ao esqueleto, reaproveita `adjustFrame` `custom`) | planejadora + buscas + dias novos |
| Dias | `generateDays` (todos, ou de uma base), `refineDay` (pedido livre num dia), `swapStop`, `addStop`, `editItem`, `moveItem`, `removeItem`, `swapDays`, `renameTrip` | IA só em `generateDays`, `refineDay`, sugestões de `swapStop` |

- As operações de esqueleto **reaproveitam** `adjustFrame` (que já valida e refaz orçamento/trechos) e, para bases/noites, a lógica de `updateTripBases` do worktree do outro agente.
- As operações de dia **absorvem** `edit.ts`, `swap.ts` e `refine.ts` (`refineDay` passa a ser só de um dia; pedido que mexe no esqueleto vira operação de esqueleto, nunca texto).
- Todas as operações revalidam as regras do viajante (`effectiveRules`) no escopo afetado e respeitam os filtros de hospedagem já existentes.

### 5.3 Reconciliação esqueleto → dias (raio de impacto)

| Mudança | O que se recalcula | IA? |
|---|---|---|
| Hotel / bairro | Itens de hospedagem dos dias da base (check-in, café), tempos a pé, orçamento | Não |
| Carro / voo | Trecho, orçamento | Não |
| Noites | Dias acrescentados ou cortados **no fim da estadia daquela base**; o resto fica | Só para dias novos |
| Remover base | Dias da base saem; noites redistribuídas como `adjustFrame` já faz; trechos vizinhos | Só para dias novos |
| Adicionar / trocar base | Dias daquela base gerados; trechos vizinhos | Sim, só daquela base |
| Datas / duração | Datas de voo e hotel; dias acrescentados/cortados nas pontas | Só para dias novos |
| Dia / parada | Só aquele dia + tempos a pé | Só em refazer/trocar |

- **Hospedagem gerada pelo código.** Check-in, check-out e café da manhã no hotel viram itens com papel próprio (ex.: `role: "lodging"`), gerados a partir do esqueleto. Os prompts dos dias deixam de citar o nome do hotel no texto. Assim uma troca de hotel nunca deixa texto velho.
- Viagens antigas: texto antigo que cita hotel não é reescrito; a próxima operação de hotel numa base dessas troca os itens de café gerados (pelo título conhecido `BREAKFAST_TITLES`) e o motor não tenta reescrever prosa livre.
- Dias de bases não afetadas e edições manuais neles **nunca** são tocados.

### 5.4 Versões e desfazer

- A cada operação aplicada, o motor guarda a versão anterior da viagem inteira, com: número da versão, quando, origem (`ui` | `chat` | `auto`), e um rótulo curto do que mudou.
- Guarda as últimas versões (sugestão: 20) por viagem, ao lado do JSON da viagem.
- **Desfazer** = restaurar a versão anterior inteira (esqueleto, dias, lugares, regras). Substitui o `restore` atual.
- A viagem ganha um número de versão; cada pedido de operação informa a versão em que se baseou. Versão desatualizada (duas abas, dois editores) → conflito, a tela recarrega.

### 5.5 Rotas

- `POST /api/trips/[id]/ops` — aplica operações; resposta em fluxo (ndjson, padrão já usado) com progresso nas operações longas; fim com a viagem nova, o que mudou e os achados.
- `POST /api/trips/[id]/undo` — volta uma versão.
- `POST /api/trips/[id]/chat` — envia uma mensagem da conversa; o servidor carrega o histórico salvo, roda o agente e grava as mensagens novas.
- `POST /api/trips` — cria o rascunho (primeira mensagem da entrevista).
- `PATCH /api/trips/[id]`, `/swap`, `/refine` deixam de existir como caminhos próprios: viram operações do motor (podem sobrar como invólucros finos até a tela migrar). A rota `/frame` do worktree não entra.

### 5.6 A conversa

- Guardada no servidor, por viagem, ao lado do JSON da viagem; o modelo recebe as mensagens mais recentes (como hoje, 40) e o estado atual da viagem (resumo do esqueleto, dias, regras em vigor com ids, achados das checagens).
- **Um agente só**, com ferramentas que dependem do estágio:
  - `interview`: registrar perfil/regras, geocode, clima, lugares, sugerir destinos (as de hoje);
  - `frame`: propor esqueleto, operações de esqueleto do motor, aprovar, gerar dias;
  - `ready`: todas as operações do motor (esqueleto e dias), desfazer.
- **Pedido explícito é executado na hora**, com desfazer; quando a escolha é do viajante (entre opções), o agente pergunta — política mista já combinada.
- O agente só descreve mudanças a partir do resultado das operações (anti-objetivo: dizer que mudou sem mudar).
- **Mudanças pelos botões** entram na conversa como uma linha de registro ("você trocou o hotel de Lugano para …"), para o agente saber.
- Viagens antigas sem conversa: a gaveta abre vazia, com uma frase de boas-vindas. Conversas antigas do navegador (sessionStorage) são descartadas.

### 5.7 Telas

- **Página da viagem:** gaveta lateral da conversa substitui o `RefineDrawer` ("Ajustar viagem"):
  ```
  ┌ Viagem: Suíça ─────────────────────┬─ Conversa ─────────────────┐
  │ Logística | Dia 1 | Dia 2 | …      │ você: troca o hotel em     │
  │                                    │ Lugano pelo Luganodante    │
  │  (mapa e dias como hoje)           │ agente: Troquei. Pin, café │
  │                                    │ e orçamento atualizados.   │
  │                                    │ [desfazer]                 │
  │                                    │ ________________ [enviar]  │
  └────────────────────────────────────┴────────────────────────────┘
  ```
- **Logística com controles diretos (sem esperar IA):** escolher hotel entre os buscados; buscar/fixar hotel pelo nome (com indicação de estacionamento quando há carro); trocar bairro; ligar/desligar carro por base; mudar noites; escolher voo. Cada ação mostra "desfazer".
- **`/chat`:** a mesma conversa, lida do servidor, para os estágios de entrevista e esqueleto; o botão de montar o roteiro gera os dias na mesma viagem e leva para `/trip/[id]`.

## 6. Entregas (no mesmo branch, nesta ordem)

1. **Motor + versões + hospedagem gerada pelo código.** Rotas `ops` e `undo`; operações de dia migradas (`edit`/`swap`/`refine` de um dia); operações de esqueleto instantâneas e com busca; reconciliação de hotel/bairro/carro/voo; itens de hospedagem gerados.
2. **Operações estruturais e controles diretos na Logística.** Noites, adicionar/remover/trocar base, datas (raio de impacto); controles da Logística.
3. **Conversa única no servidor.** Rascunho desde a entrevista; estágios; agente com ferramentas por estágio; `/chat` lendo do servidor; gerar dias na mesma viagem.
4. **Gaveta da conversa na viagem.** Substitui `RefineDrawer`; registro das ações dos botões na conversa; remoção das rotas antigas.

Cada entrega tem seu próprio plano de implementação.

## 6.1 Regras de funcionamento (respostas à revisão do construtor — escolhas do Claude)

- **Código do outro agente.** `bases.ts`/`updateTripBases` e a rota `/frame` do worktree `fix_text_box_skeleton` **não** são commitados nem alterados lá. Na entrega 2, a lógica é copiada para este branch como referência, adaptada ao motor e revisada como código novo. O worktree fica intacto.
- **Rascunhos e acesso.** Rascunhos seguem exatamente as regras de dono e acesso das viagens de hoje (`ownerId`, `canEditTrip`, `includeUnowned` quando o login está desligado). Aparecem em "Minhas viagens" com selo "rascunho" e podem ser apagados como qualquer viagem. Sem expiração automática. Resumo da lista (`TripSummary`) e capa lidam com viagem sem dias.
- **Concorrência.** O app roda num processo só (servidor de casa). O motor serializa as operações **por viagem** (fila em memória). Toda resposta de viagem traz o número da versão; toda operação manda a versão em que se baseou. Versão desatualizada → conflito e a tela recarrega. Enquanto uma operação longa roda (IA gerando dias), a tela mostra "aplicando…" e desabilita os botões de edição daquela viagem; uma operação que chegue mesmo assim espera na fila e é conferida contra a versão nova.
- **Lote atômico.** Uma chamada de operações é atômica: ou todas valem e viram **uma** versão, ou nada é salvo (erro de IA/busca no meio desfaz o lote inteiro). Parar no meio de uma operação longa não salva nada. Cada chamada do agente ao motor é uma chamada separada, logo uma versão separada; o "desfazer" da conversa volta a última versão.
- **Itens de hospedagem.** `role` ganha o valor opcional `"lodging"` (viagens antigas continuam válidas). São itens derivados: a tela não permite editá-los (só remover); trocar o hotel os regenera. Em viagens antigas, o café é reconhecido pelo título conhecido (`BREAKFAST_TITLES`, pt e en) e o resto do texto antigo não é tocado.
- **Quem decide se um pedido livre mexe no esqueleto.** O agente, escolhendo a ferramenta. Não há classificador. O "Ajustar viagem" atual continua funcionando como hoje até a entrega 4, quando é substituído pela gaveta (que é o agente).
- **Custo e limites.** Operações com busca usam os tetos e limitadores que já existem (`SearchBudget`, limitadores por usuário). Teto atingido → a operação falha com mensagem amigável e nada muda (nunca uma versão pela metade).
- **Migração das rotas.** Na entrega 1 a lógica de `edit`/`swap`/`refine` passa para o motor; as rotas antigas viram invólucros finos que chamam o motor, e seus testes continuam valendo até a entrega 4, quando as rotas saem. Nenhuma entrega quebra a tela atual.

## 7. Decidido pelo viajante

- Uma conversa só, do começo ao fim, salva no servidor (opção B).
- A viagem nasce como rascunho na entrevista; ferramentas crescem com a viagem; pedido explícito executa na hora com desfazer; escolha do viajante vira pergunta.
- Chat como gaveta lateral substituindo o "Ajustar viagem".
- Desfazer volta a viagem inteira.
- Botões da Logística usam o mesmo caminho do chat, sem IA, e ficam registrados na conversa.
- Hotel: escolher entre os sugeridos **e** buscar/fixar qualquer hotel pelo nome.
- Trocar hotel mantém os dias (hospedagem gerada pelo código); trocar cidade refaz só os dias dela; noites acrescentam/cortam no fim da estadia.
- Tudo neste branch; a decisão sobre a `main` fica para o fim.

## 8. Escolhas do Claude (corrigíveis)

- Abordagem B (motor único de operações).
- Estágios `interview` / `frame` / `ready`; viagens antigas = `ready`.
- Itens de hospedagem com papel próprio e prompts sem nome de hotel.
- Últimas 20 versões; conflito de versão recarrega a tela.
- Rotas `ops`, `undo`, `chat`; `PATCH`/`swap`/`refine` absorvidos; `/frame` do worktree não entra (sua lógica é reaproveitada).
- Conversas antigas do navegador descartadas; viagens antigas abrem a gaveta vazia.
- Quatro entregas na ordem da seção 6.
- Tudo da seção 6.1 (código do worktree copiado e revisado; rascunhos com as regras de acesso de hoje e sem expiração; fila por viagem; lote atômico; itens de hospedagem não editáveis; o agente decide o roteamento; teto atingido = nada muda; rotas antigas como invólucros até a entrega 4).

## 9. Deixado para quem construir

- Nomes e forma exata dos schemas das operações, das versões e da conversa; onde ficam os arquivos.
- Como reaproveitar `updateTripBases` do worktree (copiar e adaptar, revisado).
- Limites numéricos (versões guardadas, mensagens enviadas ao modelo, tetos de busca por operação).
- Como resumir o estado da viagem para o agente sem estourar o contexto.
- Quais operações rodam em fluxo com progresso e quais respondem direto.
