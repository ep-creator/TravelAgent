# Reorganização do código

**Objetivo:** deixar o código fácil de achar, ler e mudar, sem mudar comportamento, visual nem formato dos dados salvos.

Base medida em 12/12/2026, na `dev` (`52402d1`): 1.314 testes passando, 11 arquivos acima de 400 linhas, 30 arquivos soltos em `src/lib/trip`.

## Como usar

- Cada grupo abaixo é um chat. Dentro dele, uma entrega por vez, na ordem, cada uma na sua branch. A entrega seguinte só começa com a anterior na `dev` e com o ok do dono.
- Antes de começar, confira se as dependências já estão na `dev`. Os números de linhas são de 12/12/2026: confira de novo.
- Marque a caixinha no último commit da própria entrega. Ela vale quando a branch entra na `dev`.
- Merge e push só com o ok do dono.
- Dois chats ao mesmo tempo só em pastas de trabalho (worktrees) separadas, e nunca em entregas que dependem uma da outra.

**Conferência comum a todas:** `npm test`, `npm run typecheck` e `npm run lint` com 0 erros; `npm run build` se mexeu em página, rota, componente ou configuração. A linha "Como conferir" traz o que vai além disso.

**Depois da entrega 1:** quem divide um arquivo grande baixa o teto dele em `eslint.config.mjs` para o tamanho novo, ou apaga a linha se ele ficou com até 400.

**Entregas de tela:** compare capturas antes e depois, no computador e no celular, usando uma cópia dos dados (`DATA_DIR`), nunca `.data/`.

## Chat A: proteger e limpar (1 e 2)

- [x] **1. O lint cobra sozinho as regras do AGENTS.md** · `chore/lint-regras`
  - Ignorar `.claude/`; limite de 400 linhas, com teto no tamanho atual para os 11 arquivos que já passam; imports proibidos em componente; `store.save` só onde já existe. Corrigir a linha do AGENTS.md sobre `npm run lint`.
  - Ganho: `npm run lint` cai de 650 erros para 0 e barra recaídas.
  - Risco: baixo, só configuração. O lint só vê imports diretos, não os indiretos.
  - Como conferir: violar cada regra num arquivo temporário e ver o erro.
  - Depende de: nada.
- [x] **2. Tirar do repositório os pacotes antigos** · `chore/remover-arquivos-antigos`
  - `travelagent-esqueleto.tar.gz`: **não apagar**. Mover para `C:\Antigravity\backups`, fora do repositório. Não está no git, e cerca de 60 dos 156 arquivos dele têm versões que não estão no histórico.
  - `docs/backup-alteracoes-antigravity.tgz`: remover do repositório; continua recuperável pelo histórico do git.
  - Tirar do `.gitignore` a linha do esqueleto.
  - Ganho: menos lixo no repositório.
  - Risco: baixo, desde que a cópia seja conferida antes de tirar o original.
  - Como conferir: mesmo SHA-256 e mesmo tamanho na origem e no destino, e o pacote abre e lista 156 arquivos; nenhuma referência restante aos dois nomes fora deste plano.
  - Depende de: nada.

## Chat B: juntar repetições (3 a 6)

- [x] **3. Uma função só para tirar acentos** · `refactor/limpar-acentos`
  - Juntar 13 das 15 cópias de `normalize("NFD")`. As de `sources/attractions.ts` (`\p{M}`) e `agent/tools.ts` (`\p{Diacritic}`) usam regra diferente e ficam. O lint passa a barrar cópias novas.
  - Ganho: um lugar para corrigir a comparação de nomes.
  - Risco: baixo; nem todas cortam espaços ou trocam hífens, e isso precisa continuar igual.
  - Como conferir: comparar o resultado antigo e o novo, lugar por lugar, com nomes acentuados, espaços nas pontas e texto vazio.
  - Depende de: 1.
- [x] **4. Juntar valores e contas repetidos em `src/lib`** · `refactor/repeticoes-lib`
  - Meses, dias da semana, ritmo a pé, nota de qualidade, contas de faixa (`times`, `plus`), `FINAL_STATES` e `USER_AGENT`.
  - Não juntar o que só parece igual: `scaleRange` de `stays.ts` arredonda; `MAX_DISMISSED`, `OSM_RADIUS_M`, `monthOf` e `formatDist` são coisas diferentes com o mesmo nome.
  - Ganho: um lugar para cada valor.
  - Risco: baixo.
  - Como conferir: os testes atuais, sem alterar nenhum.
  - Depende de: 3 (mexe nos mesmos arquivos).
- [x] **5. Juntar peças de tela repetidas** · `refactor/repeticoes-tela`
  - `Price` (em `FrameCard` e `logistics/Price`) e a cor de severidade (em `Logistics` e `FindingCard`). Os botões "escolher" diferem quando desativados e ficam como estão.
  - Ganho: uma peça em vez de duas.
  - Risco: baixo.
  - Como conferir: capturas do esqueleto e da Logística antes e depois.
  - Depende de: 1.
- [x] **6. Apagar código sem uso** · `chore/codigo-morto`
  - Sem nenhum uso: `MapMode`, `SLOT_LABEL`, `currencyFmt`. Usados só em teste, para avaliar um a um: `FRAME_REQUIRED_HINT`, `NOTHING_TO_BUILD`, `partitionDays`, `sameRoute`, `peekScreenY`. Auxiliares de teste (`resetUsageCache`, `resetServerHealth`, `clearRoadRouteCache`) ficam.
  - Ganho: menos código para ler.
  - Risco: baixo.
  - Como conferir: buscar cada nome em `src` antes de apagar; um teste só sai junto com o código que ele testava.
  - Depende de: 4 e 5.

## Chat C: agrupar `src/lib/trip` (7 a 9)

Estas três só movem arquivos (com o teste ao lado) e ajustam imports. Ficam 12 arquivos soltos: `access`, `areas`, `body`, `budget`, `days`, `draft`, `edit`, `lodging`, `ndjson`, `range`, `schema`, `store`.

- Ganho: achar o arquivo pelo assunto; as partes novas do chat D já nascem no lugar certo.
- Risco: baixo a médio. O typecheck pode não pegar caminhos escritos em `vi.mock`, e `engine/labels.test.ts` confere imports pelo texto.
- Como conferir: o git mostra só renomeações e linhas de import; o número de testes é o mesmo de antes; buscar os caminhos antigos em `src`, `AGENTS.md`, `docs/superpowers/specs` e `eslint.config.mjs`.

- [x] **7. Pasta `rules/`** · `refactor/trip-pasta-rules`
  - `traveler-rules`, `traveler-facts`, `checks`, `car-free`, `parking`, `night-limits`. Atualizar os caminhos no AGENTS.md.
  - Depende de: 3, 4 e 6.
- [x] **8. Pasta `display/`** · `refactor/trip-pasta-display`
  - `view`, `dayview`, `insights`, `links`, `zoom`.
  - Depende de: 7.
- [x] **9. Pasta `build/`** · `refactor/trip-pasta-build`
  - `build`, `build.text`, `brief`, `meals`, `refine`, `swap`, `search-places`.
  - Depende de: 8.

## Chat D: dividir `build.ts`, 907 linhas (10 a 12)

- [x] **10. Tirar o prompt do roteiro** · `refactor/build-prompt`
  - Ganho: prompt legível sozinho.
  - Risco: baixo.
  - Como conferir: o texto do prompt é idêntico antes e depois, em PT e EN.
  - Depende de: 9.
- [x] **11. Separar as buscas de atrações e de comida** · `refactor/build-buscas`
  - Ganho: começa a quebrar `runDays`, de cerca de 510 linhas.
  - Risco: médio; a cota da SerpApi e os prazos são divididos entre as etapas.
  - Como conferir: com `fetch` simulado, as mesmas buscas, na mesma ordem e com os mesmos limites.
  - Depende de: 10.
- [x] **12. Separar o plano do modelo e a conferência dos dias** · `refactor/build-dias`
  - Ganho: `build.ts` abaixo de 400 linhas.
  - Risco: médio; a ordem das passadas decide quais lugares entram em cada dia.
  - Como conferir: com modelo e `fetch` simulados, a mesma viagem gerada antes e depois.
  - Depende de: 11.

## Chat E: dividir `agent/tools.ts`, 730 linhas (13 e 14)

- [x] **13. Levar os textos para `tools.text.ts`** · `refactor/tools-textos`
  - Ganho: cerca de 120 linhas a menos.
  - Risco: baixo.
  - Como conferir: textos idênticos, em PT e EN.
  - Depende de: 9.
- [x] **14. Separar as ferramentas por grupo** · `refactor/tools-grupos`
  - Busca, esqueleto e viagem.
  - Ganho: `tools.ts` abaixo de 400 linhas.
  - Risco: médio a alto; as ferramentas dividem o estado do turno (viagem corrente, fila, conflito, limites).
  - Como conferir: os testes de conflito, fila e limites passam sem alteração.
  - Depende de: 13.

## Chat F: dividir `TripView.tsx`, 1.646 linhas (15 a 17)

- [x] **15. Tirar `DayTimeline` e `Overview`** · `refactor/tripview-dia-e-visao`
  - Ganho: cai para cerca de 1.070 linhas.
  - Risco: baixo; já são funções separadas.
  - Como conferir: capturas do dia, da visão geral e da impressão.
  - Depende de: 5 e 9.
- [x] **16. Tirar o cabeçalho** · `refactor/tripview-cabecalho`
  - Menu, compartilhar e título, cada um na sua peça.
  - Ganho: cerca de 300 linhas a menos.
  - Risco: médio; cada ação tem estado próprio e versão de celular.
  - Como conferir: renomear, compartilhar, duplicar e apagar numa viagem de teste; capturas.
  - Depende de: 15.
- [x] **17. Tirar a lista lateral de dias** · `refactor/tripview-lista-de-dias`
  - Ganho: cerca de 100 linhas a menos.
  - Risco: baixo.
  - Como conferir: trocar de dia e abrir a Logística no computador e no celular; capturas.
  - Depende de: 16.

## Chat G: escritas da viagem (18)

- [x] **18. Levar salvar, desfazer e conflito de versão para um hook** · `refactor/tripview-escritas`
  - **Antes de mover:** escrever testes para salvar, desfazer e conflito de versão, e vê-los passar com o código atual. Só então mover, sem alterar os testes. Vão num commit anterior ao da mudança.
  - Não há biblioteca de teste de componente instalada. Se os testes precisarem de uma, perguntar antes: é dependência nova.
  - Ganho: a lógica mais delicada da tela fica isolada e testada; `TripView.tsx` perto de 400 linhas.
  - Risco: médio a alto.
  - Como conferir: os testes novos, e no navegador editar, desfazer e forçar um conflito com duas abas.
  - Depende de: 17.

## Chat H: dicas do dia (19)

- [x] **19. Escrever as dicas do dia em tabela `{ pt, en }`** · `refactor/dicas-do-dia-textos`
  - Em `insights.ts`, o inglês é extraído da frase em português por regex.
  - Ganho: mudar o português deixa de poder quebrar o inglês.
  - Risco: baixo. Nomes de lugar com " e " podem sair diferentes em inglês; mostrar os casos ao dono antes do merge.
  - Como conferir: comparar todas as dicas antes e depois, nos dois idiomas.
  - Depende de: 8.

## Adiadas (20 a 27)

Só quando outra mudança passar pelo arquivo. Até lá, o teto do lint impede que cresçam.

| # | Arquivo | Linhas | Feita |
|---|---|---|---|
| 20 | `src/lib/frame/adjust.ts` | 643 | [x] partes em `src/lib/frame/adjust/` |
| 21 | `src/lib/review/run.ts` | 483 | [x] `run.text.ts`, `cite.ts`, `salvage.ts` e `clean-ops.ts` ao lado |
| 22 | `src/lib/auth/db.ts` | 480 | [x] partes `db-*.ts` ao lado, em `src/lib/auth/` |
| 23 | `src/lib/profile.ts` | 452 | [x] partes em `src/lib/profile/` |
| 24 | `src/components/frame/FrameCard.tsx` | 476 | [x] seções em `src/components/frame/card/` |
| 25 | `src/components/trip/Logistics.tsx` | 448 | [x] blocos em `src/components/trip/logistics/` |
| 26 | `src/components/trip/ItemRow.tsx` | 435 | [x] resolvida por `fix/texto-perdido-ao-salvar`: 268 linhas |
| 27 | `src/components/map/MapStage.tsx` | 651 | [x] peças em `src/components/map/` |
