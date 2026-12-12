# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**Pessoa principal: quem quer viajar, mas não sabe planejar.** Tem a vontade e talvez o destino, e trava na pesquisa: muitas abas, muitas opções, medo de errar. Quer ser conduzida e confiar no resultado, sem perder o direito de mexer nele.

Ela usa o app em duas situações diferentes:

- **Planejando, no computador.** Sessão longa: conversa, aprova o esqueleto, compara dias e mapa, ajusta.
- **Viajando, no celular, na rua.** Consultas curtas, com pressa. Precisa saber o que vem agora, mudar o resto do dia, achar hotel, trechos e endereços, ver mais opções perto de onde está e tirar dúvidas pontuais.

Também existem: quem recebe o link de uma viagem e só lê, e o administrador que cuida de convites e uso.

## Product Purpose

Transformar uma vontade vaga de viajar num plano em que dá para confiar, e continuar útil durante a viagem. O app pergunta antes de sugerir, propõe um esqueleto para aprovação, monta os dias com lugares reais e revisa o conjunto.

Deu certo quando a pessoa chega ao fim sem ter feito a pesquisa sozinha, entende por que o plano é assim e viaja com ele.

## Positioning

**Pensa como quem viaja.** O que o viajante pede vira regra, válida em toda etapa e em toda edição. A viagem inteira é revisada, e os erros aparecem antes de virarem problema na rua: hotel sem estacionamento para quem vai de carro, atração fechada naquele dia.

**O plano é vivo.** O resultado não é um texto: é uma viagem com mapa, que se ajusta conversando ou mexendo direto. Um chat de IA genérico entrega uma resposta; aqui fica um plano que continua coerente depois de cada mudança.

## Operating Context

- **Caminho atual:** início → conversa (com o caderno da viagem se preenchendo) → esqueleto para aprovar → montagem → roteiro com logística, dias, visão geral e chat da viagem.
- **Revisão:** achados chegam depois que a viagem aparece. Alguns são perguntas, outros são avisos; podem ser resolvidos, ignorados ou reabertos.
- **Para fora do app:** link somente leitura e PDF pela impressão. Voos, hotéis e eventos abrem em sites de busca; o app não vende nem reserva.

## Capabilities and Constraints

**Existe hoje**
- Português (padrão) e inglês, na interface, na agente e nas viagens novas. Viagens salvas ficam no idioma em que foram escritas.
- Tema claro e escuro: segue o sistema até a pessoa escolher.
- Instalável como PWA, com conta por convite.
- Regras e fatos do viajante são guardados por viagem, não na conta.

**Não existe hoje; decidido como direção**
- Modo durante a viagem: "o que vem agora", ajuste rápido do dia, informações à mão.
- Sugestões perto de onde a pessoa está. Não há uso de localização do aparelho no código; exigirá pedir permissão e funcionar bem quando ela for negada.
- Abertura ao público. Hoje não há cadastro aberto nem página que explique o produto a quem nunca ouviu falar dele.

**Limites**
- Preço é sempre estimativa em faixa, somada por código, com a origem visível.
- As fontes têm cota e podem falhar. Espera, dado ausente e fonte reserva são estados normais.
- Gerar e revisar demora; o progresso exibido precisa ser o real.

**Em aberto**
- Uso sem internet: não foi escolhido como necessidade.
- Modelo de negócio, preço e data da abertura ao público.

## Brand Commitments

- **Nome:** TravelAgent.
- **Voz: um amigo que viaja muito.** Direto, caloroso e com opinião. Recomenda e explica o porquê em uma frase: "Eu ficaria em Brera, dá pra fazer tudo a pé". Não despeja dez opções, não fala como folheto e não finge certeza que não tem.

## Evidence on Hand

- Telas reais em `docs/images/`; ícone em `public/icons/` e `scripts/icons/`.
- Não há depoimentos, número de usuários, imprensa ou parceiros. Nenhuma tela pode sugerir que existam.

## Product Principles

1. **Conduzir sem prender.** Há sempre um próximo passo recomendado, e sempre dá para mudar, desfazer ou discordar.
2. **Opinião com motivo.** Uma recomendação clara e o porquê valem mais que uma lista de opções.
3. **A palavra do viajante é regra.** Se não der para cumprir, o app diz e oferece saídas; nunca quebra a regra em silêncio.
4. **Nada inventado.** Lugar, preço, nota e horário vêm de fonte ou são marcados como estimativa.
5. **Planejar e viajar são momentos diferentes.** No computador, visão do conjunto; na rua, o agora primeiro.

## Accessibility & Inclusion

- Foco visível, contraste adequado e respeito a `prefers-reduced-motion` já são regra do projeto.
- Nível formal (por exemplo, WCAG 2.2 AA) ainda não foi decidido.
- A pessoa principal não domina termos de viagem. Jargão (ZTL, open jaw, "base") precisa ser explicado ou trocado por palavras comuns.
