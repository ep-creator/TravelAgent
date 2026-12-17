# Design e usabilidade

**Objetivo:** deixar todas as telas dentro do [DESIGN.md](../../../DESIGN.md) e consertar os defeitos de uso da lista de [pendências](../../design-pendencias.md), começando pelas peças compartilhadas.

Os códigos `P1`, `P2`… são os da lista de pendências, que traz o que acontece hoje, os arquivos e o alvo. A regra vem sempre do DESIGN.md; este plano só diz a ordem, o limite de cada entrega e como conferir.

## Em pausa desde 17/12/2026

O dono vai repensar o fluxo do app, os botões e o desenho das telas. Até lá, **nada de tela, texto de tela, fluxo ou design anda**: as entregas 8 a 10 e 12 a 32 esperam, e este plano pode mudar.

- A entrega 8 está terminada e revisada na branch `design/campos`, fora da `dev`. Decidir se entra faz parte da volta.
- A 22 e a 32 não mudam a tela, mas só servem às entregas paradas.
- Os consertos internos da lista logo abaixo, de A a I, estão prontos.

## Como funciona

- **Um chat por entrega**, em cópia própria do projeto, com uma branch que nasce da `dev`. Esse chat não junta, não envia e não mexe na lista de pendências nem neste plano.
- **O chat coordenador** revisa código e fotos, roda as checagens antes e depois de juntar, mostra as fotos ao dono e pede o ok. Só então junta na `dev`, apaga as linhas resolvidas das pendências e marca a caixinha aqui.
- **Entregas ao mesmo tempo** só quando nenhuma depende da outra e nenhum arquivo se repete. `dict/pt.ts`, `dict/en.ts` e `globals.css` contam como arquivo: só uma entrega por vez mexe neles.
- **Nada de função nova.** O cartão do agora fica para outra fase.

**Conferência comum:** `npm test`, `npm run typecheck`, `npm run lint` e `npm run build`. Conserto começa por um teste que falha.

**Entrega de tela, além disso:**
- Fotos antes e depois em 390, 820 e 1440 px, em claro e escuro, em PT e EN, com dados fictícios. Nunca `.data/`, `.env` ou cota real.
- O caminho principal da tela feito só com o teclado, sem erro no console e sem rolagem lateral até 320 px.
- A tela inteira sai no padrão: tamanhos de texto (P6), espaços (P8), altura dos controles (P10), sombra (P12), raios (P13), botões (P14) e caixa normal (P24).

**Cuidados que valem para todas:** viagem antiga, sem plano ou sem datas, continua abrindo; o link compartilhado não ganha botão de edição; o texto em inglês, que muda de tamanho, também cabe; `TripView.tsx` está no teto do lint (413 linhas) e só pode diminuir.

## Etapa 1: o que faz perder trabalho ou falha calado

Independentes do visual. Podem andar junto com o começo da etapa 2.

- [x] **1. Salvar a atividade grava tudo o que a pessoa mudou** · `fix/salvar-texto-e-dia`
  - P40 e P41. Texto e dia vão juntos, numa mudança só, que um "Desfazer" reverte inteira. Horário ou duração que não servem são avisados no formulário.
  - Mexe em: `ItemEditForm`, `item-edit.ts`, a ligação em `TripView`, dicionários.
  - Como conferir: mudar texto e dia ao mesmo tempo; só um deles; duração "3" e "abc"; falha ao salvar mantém o que foi escrito.
  - Depende de: nada.
- [x] **2. "Deixar mais barato" usa o bairro novo ou avisa que não deu** · `fix/pedido-mais-barato`
  - P34. Mexe em: `src/lib/frame/adjust`.
  - Como conferir: testes com bairro novo, bairro sem hotel e busca que falha, sempre com a busca simulada. A regra do viajante continua valendo.
  - Depende de: nada.
- [x] **3. Parar interrompe também a sugestão de destinos** · `fix/parar-sugestao`
  - P35. Mexe em: `src/lib/agent/search-tools.ts`.
  - Como conferir: teste em que o cancelamento chega à chamada da IA simulada.
  - Depende de: nada.
- [x] **4. O login não revela quem tem conta** · `fix/login-mesmo-tempo`
  - P33. Mexe em: `src/lib/auth/db-users.ts`.
  - Como conferir: teste de que a senha é calculada também com e-mail inexistente; entrar e errar a senha continuam iguais.
  - Depende de: nada.

Consertos internos, sem mudança de tela ou fluxo:

- [x] **A. A busca do bairro principal vem antes da dos outros** · `fix/busca-do-bairro-principal`
  - Com poucas buscas restantes, um bairro secundário pode gastar a do principal, que fica sem o preço do Google. Mexe em: `src/lib/frame/build.ts` e `src/lib/sources/serpapi.ts`.
  - Como conferir: teste que falha sempre sem o conserto, com a busca simulada.
  - Depende de: nada.
- [x] **B. Os testes não falham porque o computador está ocupado** · `test/limite-de-tempo`
  - O primeiro teste de cada tela carrega a tela inteira e passa às vezes dos 5 segundos. Mexe em: `vitest.config.ts` e limites de tempo de alguns testes. Nenhum teste fica mais frouxo.
  - Como conferir: várias rodadas inteiras seguidas, com o computador ocupado.
  - Depende de: nada.
- [x] **C. O orçamento sem moeda usa a mesma moeda da conta** · `fix/moeda-do-orcamento`
  - P56. Mexe em: `src/lib/profile-rows.ts`.
  - Como conferir: orçamento sem moeda, com código e com texto que não é código, em PT e EN, igual ao cálculo da viagem.
  - Depende de: nada.
- [x] **D. O histórico só diz "mais barato" quando baixou** · `fix/historico-mais-barato`
  - P52. Mexe em: `src/lib/trip/engine`.
  - Como conferir: pedido que baixa, que não muda nada e que não tem como comparar.
  - Depende de: nada.
- [x] **E. O erro de conferência do plano sai no idioma da viagem** · `fix/erro-nos-dois-idiomas`
  - P28. Mexe em: `src/lib/frame/adjust`.
  - Como conferir: o mesmo erro em viagem em PT e em EN.
  - Depende de: nada.
- [x] **F. "US$" no orçamento vale dólar na conta** · `fix/dolar-na-conta`
  - Em viagem em português, "US$" é aceito no perfil e a conta o trata como real. Mexe em: `src/lib/trip/budget.ts`, `src/lib/frame/budget.ts`.
  - Como conferir: a conta nunca compara valores de moedas diferentes; viagem antiga abre.
  - Depende de: C.
- [x] **G. Parar interrompe também a busca de cidade e a de clima** · `fix/parar-cidade-e-clima`
  - Mexe em: `src/lib/tools/geocode.ts`, `src/lib/tools/climate.ts`, `src/lib/agent/search-tools.ts`.
  - Como conferir: teste em que o cancelamento chega ao pedido simulado.
  - Depende de: nada.
- [x] **H. Voo sem duração diz que ela não foi informada** · `fix/voo-sem-duracao`
  - Mexe em: `src/lib/frame/client.ts` e nos três pontos que escrevem a duração do voo.
  - Como conferir: voo do Google sem duração, no plano, na Logística e no resumo, em PT e EN.
  - Depende de: nada.
- [x] **I. Um convite não serve para descobrir quem tem conta** · `fix/convite-nao-revela-conta`
  - Mexe em: `src/lib/auth` e na rota de aceitar convite.
  - Como conferir: várias tentativas com o mesmo convite; o convidado de verdade continua entrando.
  - Depende de: nada.

## Etapa 2: peças compartilhadas

Em ordem, uma por vez: quase todas tocam muitos arquivos. As peças novas ficam em `src/components/ui/`.

- [x] **5. Cada cor tem um significado só** · `design/cores`
  - P2, P3, P5 e P21. Cria `--route` e `--danger`, corrige `--warn` e `--muted`, fixa as cores sobre foto e as dos créditos do mapa.
  - Mexe em: `globals.css`, `lib/map/style.ts`, `Hero`, `TripMenu`, `AdminPanel`, `SwapPanel`, `ItemRow`, `DayTimeline`, `Overview`.
  - Como conferir: medir os contrastes nos dois temas; excluir em vermelho, aviso em terracota.
  - Depende de: nada.
- [x] **6. Sete tamanhos de letra e um título de seção** · `design/letras`
  - P7 e a base de P6 e P24. Cria os tamanhos com nome e o título de seção, usado em `Block` e `CardSection`. A ênfase da agente vira itálico. As outras telas mudam na vez delas.
  - Depende de: 5.
- [x] **7. Um botão só, com as quatro variantes** · `design/botoes`
  - P1 e a base de P14, P10 e P17. Cria o botão (principal, secundário, discreto, excluir, com ocupado e desativado) e o atalho selecionável. Troca os oito botões azuis. Os outros mudam na vez da tela.
  - Como conferir: fotos das telas dos oito botões; cada estado nos dois temas.
  - Depende de: 6.
- [ ] **8. Campos com rótulo, unidade e erro à vista** · `design/campos`
  - P42. Cria o campo, a lista de escolha, o liga/desliga e o mais/menos. Estreia no formulário da atividade.
  - Depende de: 1 e 7.
- [ ] **9. Avisos, menus e gavetas se comportam igual** · `design/avisos-e-menus`
  - P30, P51 e, da P43, desfazer e salvar uma atividade. Cria o aviso temporário, o menu e a gaveta, com as regras de tempo, Esc e volta do foco. Estreia no aviso da viagem, na gaveta de troca e na da conversa.
  - Mexe em: `TripView` (que diminui), `SwapPanel`, `TripChat`, `ItemEditForm`, `useTripWrites`, `globals.css`.
  - Como conferir: aviso longo inteiro em 390 px, em PT e EN; desfazer pelo teclado sem perder o lugar.
  - Depende de: 7.
- [ ] **10. Todo erro é dito em português simples, ou em inglês simples** · `fix/mensagens-de-erro`
  - P27. Um lugar só traduz falha de rede, de servidor e de IA. Nome de chave, código e mensagem do navegador não chegam à tela.
  - Como conferir: simular rede caída, resposta inválida e falta de chave em cada arquivo listado na P27.
  - Depende de: 9.
- [x] **11. Duração, dinheiro, data e aeroporto escritos de um jeito só** · `fix/formatos`
  - P19, P29, P46 e os aeroportos da P22. Mexe em: `profile-rows.ts`, `duration.ts`, `dayview.ts`, `ItemRow`, `FlightBlock`, `LegsBlock`, `FlightsSection`, `RouteSection`.
  - Como conferir: o mesmo voo igual no plano e na Logística; "~" só em estimativa.
  - Depende de: 5.
- [ ] **12. A tela diz "plano da viagem" e "cidade"** · `design/nomes-na-tela`
  - P22 e P31. Interface, erros, avisos e "Para onde?". Os nomes no código e nos dados salvos não mudam.
  - Como conferir: busca por "esqueleto", "base", "outline" nos textos em PT e EN; viagem e conversa antigas abrem.
  - Depende de: 10 e 11.
- [ ] **13. A agente e o revisor usam os mesmos nomes** · `design/nomes-na-conversa`
  - O resto da P22 e as durações da P53 nos textos de `trip`: prompts, ferramentas e textos de `agent`, `frame`, `review` e `trip`, em PT e EN.
  - Como conferir: testes dos prompts. Uma conversa real gasta cota, então só com o ok do dono.
  - Depende de: 2, 3 e 12.

## Etapa 3: antes da viagem pronta

- [ ] **14. Entrar, convite, primeiro acesso e administração no padrão** · `design/contas`
  - P55 e a data da P53 em `AdminPanel`. Telas em `src/components/auth` e as páginas delas.
  - Depende de: 8, 10.
- [ ] **15. O início avisa quando algo falha e cabe no celular** · `design/inicio`
  - P18 e P32. Mexe em: `Hero` (dividir se passar do limite), `SiteHeader`.
  - Como conferir: renomear, duplicar e excluir com a rede caída.
  - Depende de: 9, 10 e 12.
- [ ] **16. Página de "não encontrado" com saída** · `design/pagina-nao-encontrada`
  - P23. Mexe em: `src/app`. Endereço errado e viagem que não existe, nos dois idiomas e temas.
  - Depende de: 7.
- [ ] **17. A conversa tem espaço para as mensagens** · `design/conversa`
  - P11, P16 e P38. Mexe em: `Concierge`, `ChatMessages`, `ProfileCard`, `UsageFooter`.
  - Como conferir: com teclado do celular simulado; mensagens com dois terços da tela; crédito do mapa livre.
  - Depende de: 10 e 12.
- [ ] **18. O plano da viagem se lê e se escolhe bem no celular** · `design/plano-da-viagem`
  - P36, P37 e a P17 do plano. Mexe em: `src/components/frame`.
  - Como conferir: escolher bairro e hotel só com o teclado; nome longo de hotel em 390 px.
  - Depende de: 11 e 12.
- [ ] **19. A montagem mostra o erro onde a pessoa está olhando** · `design/montagem`
  - P39. Mexe em: `TripBuilder`.
  - Depende de: 10 e 12.

## Etapa 4: a viagem

- [ ] **20. O topo tem duas ações e um menu** · `design/topo-da-viagem`
  - P15, P45 e P49. Ficam à vista Conversa e Compartilhar; Duplicar, Baixar PDF e, no fim, Excluir vão para o menu. Mexe em: `trip/header`.
  - Como conferir: 320, 360, 390 e 820 px; menu abre por cima e o mapa não deixa vazio; link compartilhado.
  - Depende de: 9 e 12.
- [ ] **21. A viagem abre no dia certo** · `design/abertura-da-viagem`
  - P9. Mexe em: `TripView`, `DayList` e uma função nova, com teste, que escolhe o dia.
  - Como conferir: antes, durante, depois, sem datas, sem plano, e perto da meia-noite, pelo dia do aparelho. Em 390 × 844, a primeira parada aparece sem rolar.
  - Depende de: 20.
- [ ] **22. As peças da revisão ganham pasta própria** · `refactor/pasta-da-revisao`
  - `trip/logistics` está no limite de 15 arquivos. Só move `ReviewFindings`, `FindingCard`, `ChecksBlock` e `SeverityDot` para `trip/review/`.
  - Como conferir: o git mostra só mudança de lugar e imports.
  - Depende de: 9, 10.
- [ ] **23. Uma lista só de pontos para conferir** · `feat/para-conferir-lista`
  - Primeira parte da P4. Junta alertas e pontos da revisão numa gaveta, aberta pela linha no topo da viagem, com as ações que já existem. A Logística deixa de mostrar os dois blocos.
  - Como conferir: só alertas; só revisão; os dois; nenhum; revisão chegando com a tela aberta; link compartilhado sem a linha. O que é checado não muda.
  - Depende de: 21 e 22.
- [ ] **24. As marcas dos dias levam à mesma lista** · `feat/para-conferir-marcas`
  - Resto da P4. Mexe em: `DayList`, `DayTimeline`, `LodgingBase`, `TripChat`.
  - Como conferir: a soma das marcas bate com a lista; o toque abre no ponto daquele dia.
  - Depende de: 23.
- [ ] **25. O dia e as paradas no padrão** · `design/dia`
  - P47. Completar em `DayTimeline` o tipo de `onMoveDay`, que já recebe o texto da atividade. Mexe em: `DayTimeline`, `DayItems`, `ItemRow`, `DayList`.
  - Como conferir: dia cheio, vazio e de deslocamento; parada sem horário; mover e remover só com o teclado.
  - Depende de: 8, 11 e 24.
- [ ] **26. Adicionar e trocar lugar no padrão, com nova tentativa** · `design/adicionar-e-trocar`
  - P48, P54 e a duração da P53 em `SwapPanel`. Mexe em: `AddStopForm`, `SwapPanel`.
  - Depende de: 8, 9 e 10.
- [ ] **27. A Logística no padrão, sem perder o lugar do teclado** · `design/logistica`
  - O resto da P43. Mexe em: `Logistics` e `trip/logistics`.
  - Como conferir: noites, hotel, carro, regra e desfazer, só com o teclado, em 390 e 1440 px.
  - Depende de: 8 e 24.
- [ ] **28. A Visão geral no padrão** · `design/visao-geral`
  - Mexe em: `Overview`.
  - Depende de: 12.
- [ ] **29. A conversa da viagem no padrão** · `design/gaveta-da-conversa`
  - Mexe em: `TripChat`, `trip/review`.
  - Depende de: 17 e 24.
- [ ] **30. O mapa só se move quando a pessoa pede** · `fix/mapa-parado`
  - P20 e P44. Mexe em: `src/components/map` e a ligação em `TripView`.
  - Como conferir: registrar o zoom antes e depois de Editar; com as ruas carregadas, pino e nome da cidade.
  - Depende de: 21.

## Etapa 5: fechamento

- [ ] **31. O PDF sai legível em qualquer tema** · `fix/pdf`
  - P50. Mexe em: `globals.css` e a parte de impressão da viagem.
  - Como conferir: gerar o PDF nos dois temas, com e sem fundo; nenhuma página quase vazia.
  - Depende de: 25, 27 e 28.
- [ ] **32. O lint barra a volta do que foi padronizado** · `chore/trava-do-padrao`
  - Fecha P6, P8, P10, P12, P13, P14 e P24: corrige o que sobrou e proíbe tamanho, cor e raio escritos à mão nos componentes.
  - Como conferir: violar cada regra num arquivo temporário e ver o erro; refazer as fotos de todas as telas.
  - Depende de: todas.

No fim, o dono confere num celular de verdade. Leitor de tela, Safari e Firefox seguem sem conferência até lá.
