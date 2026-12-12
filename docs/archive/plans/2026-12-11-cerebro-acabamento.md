# Cérebro — acabamento (fontes legíveis, fatos do viajante, revisor no chat)

**Goal:** fechar o que a spec do cérebro (`docs/superpowers/specs/2026-12-08-cerebro-do-viajante-design.md`, 5.3 e 5.5) pede e o plano do revisor deixou de fora: links de fonte que não expiram, fatos do viajante guardados na viagem, achados do revisor no chat com botões e indicador por dia/base.

**Base:** branch `refactor/viajante-experiente` (revisor completo, commit 58a620c). Nada vai para a `main`.

**Regras gerais:** toda mudança de conteúdo da viagem passa por `runOps`; metadados do revisor por `updateTripMeta`; componentes cliente só importam tipos ou módulos puros; pt e en juntos; testes junto com cada mudança; `npm test`, `npm run typecheck`, `npm run lint` (0 erros) e `npm run build` antes do último commit; commits com a linha Co-Authored-By.

---

## Task 1: Fontes legíveis

**Problema:** as fontes da pesquisa do Google (passo 1 de `runReview`, `src/lib/review/run.ts`) vêm como `https://vertexaisearch.cloud.google.com/grounding-api-redirect/...`, que expiram; o título é só o domínio. Hoje 6 de 7 achados com fonte guardam esse link.

**Faça:**
- Novo módulo `src/lib/review/sources.ts` com `resolveSources(sources, {fetch?, timeoutMs?})`: para cada URL cujo hostname é exatamente `vertexaisearch.cloud.google.com`, faz um pedido com `redirect: "manual"` (HEAD; se 405/sem Location, GET) e lê o `Location` de uma resposta 3xx. Aceita o destino só se for http(s), sem usuário/senha, e não for o próprio host de redirecionamento. Em paralelo (no máximo 8 ao mesmo tempo), tempo limite por pedido (padrão 3 s) e tempo total (padrão 8 s). Nunca segue o destino (sem segundo pedido); nunca busca URL de outro host (evita SSRF).
- `runReview` resolve as fontes antes do passo 2 e passa ao modelo só as URLs legíveis (título = domínio do destino). Redirecionamento que não resolveu: fica fora da lista. A regra atual de aceitar URL das notas cujo domínio bate com uma fonte continua.
- Ao gravar, um achado nunca leva URL do host de redirecionamento (filtro final na validação de `source`).
- Testes com `fetch` falso: resolve 302, ignora destino não-http, ignora host diferente (não faz pedido), respeita tempo limite, cai para GET em 405, nunca grava URL de redirecionamento.

## Task 2: Fatos do viajante por viagem

**Spec 5.5:** respostas a perguntas viram fatos guardados no perfil da viagem (só valem nela), por exemplo nacionalidade do passaporte, "tenho carteira internacional", "já comprei ingresso da Última Ceia", para não perguntar de novo. Uma resposta pode também criar uma regra. Spec 5.3: o revisor recebe os fatos já conhecidos.

**Faça (espelhando como as regras do viajante já funcionam de ponta a ponta — siga o mesmo caminho do código de `rules`):**
- `profile.facts: {id, text (1–200), at}[]`, no máximo 30, opcional (viagens antigas carregam).
- Patch do perfil com `addFacts` (texto) e `removeFacts` (id), aceito também na etapa pronta (como `addRules`/`removeRules` em `READY_PROFILE_KEYS`), e ops públicas `addFact {text}` / `removeFact {id}` com rótulos pt/en, para a página e o agente; `addFact` deduplica texto igual (sem diferença de maiúsculas/espaços).
- Agente (prompt pt/en e descrição da ferramenta): quando o viajante responde algo factual sobre si ou sobre o que já tem (documento, carteira, ingresso comprado, reserva feita, restrição de saúde/mobilidade), registre como fato; se for imperativo, como regra. Não pergunte de novo o que está nos fatos.
- Resumo da viagem para o agente e entrada do revisor (`reviewTripSummary`): seção de fatos dentro do bloco de dados, achatada com `line()`. Checklist do revisor: não levante achado já respondido por um fato.
- Política do revisor: `addFact`/`removeFact` proibidos em correções do revisor (como removeRule).
- Logística: os fatos aparecem junto das regras ("O que sei de você nesta viagem" / "What I know about you on this trip"), cada um com remover (op `removeFact`, pela mesma trava/undo de `patchTrip`). Escondido em readOnly/compartilhado/impressão como as regras.
- Testes: schema (limite, antigo carrega), ops (add dedup, remove, rótulos), prompt/summary (dentro do bloco, achatado), política (proibido), ferramenta na etapa pronta.

## Task 3: Achados do revisor no chat e indicador por dia/base

**Spec 5.5:** achados `ask` chegam no chat da viagem como mensagens com botões (aceitar a correção / outra opção / ignorar); `auto` aparecem como uma linha "corrigi: …" com desfazer. Na página, indicador compacto por dia/base (Logística, linha do tempo) que abre o achado no chat.

**Faça:**
- Ao terminar uma revisão com achados novos ou correções automáticas, o servidor (`reviewTrip` em `src/lib/review/service.ts`) acrescenta à conversa da viagem (store do chat, `src/lib/chat/store.ts`) uma mensagem da assistente com `metadata.review = { version, ids }` (ids dos achados abertos daquela revisão) e um texto curto pt/en de resumo ("Revisei a viagem: 2 perguntas, 3 avisos."); se houve correção automática, `metadata.review.applied` com os rótulos. Sem achados e sem correção: nada é acrescentado. Use o mesmo caminho das linhas de registro de tela (`metadata.log`) para não quebrar o histórico nem o limite de mensagens.
- O modelo nunca vê o conteúdo dos cartões como instrução: na conversão para o modelo, a mensagem de revisão vira só o texto curto de resumo (os achados já vão no bloco de dados do prompt). Teste.
- `TripChat` renderiza essas mensagens como cartões: para cada id ainda aberto (estado vivo vindo do mesmo hook `useTripReview`, levantado para `TripView` e compartilhado com `ReviewFindings`), mostra mensagem, fonte, e botões "Aplicar" / opções / "Ignorar" (dispensar) com as mesmas regras de versão e desatualização (`stale.ts`) e os mesmos rótulos do motor (`describeOps`). Achado já resolvido/dispensado aparece apagado com "resolvido" / "ignorado". Linha "Corrigi sozinho: …" com desfazer só enquanto `appliedVersion === trip.version`.
- Não duplique lógica: extraia o cartão de achado de `ReviewFindings.tsx` num componente compartilhado usado pela Logística e pelo chat.
- Indicador: na linha do tempo, cada dia com achado aberto (`finding.day`) mostra um ponto pequeno com a contagem (rótulo acessível "2 pontos da revisão neste dia"); na Logística, cada base com achado aberto (`finding.baseId`) idem. Clicar abre a gaveta do chat e rola até o cartão do achado (destaque breve). Escondido em readOnly/compartilhado/impressão.
- Testes: serviço acrescenta a mensagem certa (e nada quando vazio), conversão para o modelo, lógica pura de contagem por dia/base.
- Verificação no navegador numa cópia de viagem pronta: cartões no chat, Aplicar (use uma revisão gravada à mão na cópia com um achado `ask` cuja correção seja válida, para não depender do modelo), desatualização dos outros, desfazer, ignorar, indicador por dia abrindo o cartão. Apague a cópia (e `versions/`, `chats/`) e pare o servidor ao fim.
