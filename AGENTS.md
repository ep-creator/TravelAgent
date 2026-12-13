<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# TravelAgent

Agente de viagem para quem quer viajar e não sabe planejar: conversa, propõe um esqueleto, monta o roteiro com lugares reais e revisa o conjunto.
Next.js 16, React 19, AI SDK com Gemini e SQLite (contas); viagens em arquivos JSON. Roda num servidor próprio.

## O que os nomes não dizem

- `src/lib/frame` é o **esqueleto** (cidades, trechos, voo, hospedagem), aprovado antes do roteiro. `src/lib/trip` é o **roteiro** dia a dia.
- `src/lib/trip/engine` é o caminho único para mudar uma viagem, pela tela ou pela conversa.
- `src/lib/review` é o revisor com IA; `policy.ts` decide o que ele corrige sozinho. `src/lib/trip/rules/checks.ts` são as checagens sem IA.
- `src/lib/sources` usa a SerpApi, com cota e reserva gratuita. `src/lib/tools` são as fontes sem chave.

## Comandos

| Comando | Quando |
|---|---|
| `npx vitest run src/lib/trip` (a pasta em que mexeu) | Durante o trabalho |
| `npm test` e `npm run typecheck` | Antes de dizer que terminou qualquer mudança de código |
| `npm run lint` | Antes do commit; 0 erros. Também cobra tamanho de arquivo, imports de componente e `store.save` |
| `npm run build` | Se mexeu em página, rota, componente, configuração ou dependência |

Os testes não precisam de chave. Mudança só em documentação não precisa de nenhum deles.
Ao terminar, diga o que mudou, o que rodou e o resultado, e o que ficou pendente ou sem conferir.

## Regras fixas

1. **Nada inventado.** Lugar, hotel, nota e horário vêm de uma fonte real. Preço estimado é sempre faixa, marcada como estimativa; totais são somados por código, nunca pelo modelo. Sem dado, a tela diz que não tem.
2. **Regra do viajante é obrigatória**, não preferência. Leia as regras com `effectiveRules` (`src/lib/trip/rules/traveler-rules.ts`), que inclui as automáticas. Se não der para cumprir, o app avisa; nunca quebra em silêncio.
3. **Todo texto em PT e EN, na mesma mudança.**
   - Interface: `src/lib/i18n/dict/pt.ts` e `en.ts`.
   - Erros de API: `src/lib/i18n/api.ts`.
   - Textos de um módulo: tabela `{ pt, en }` com `satisfies Record<Locale, …>`, no arquivo ou em um `.text.ts` ao lado.
   - Prompt do agente: `prompt.ts` e `prompt.en.ts`. Campo novo com `.describe()`: tradução em `i18n/descriptions.ts`.

## Tarefas e branches

- **Uma entrega pequena por vez:** objetivo que cabe em uma frase, funciona sozinha e dá para revisar de uma vez.
- **Pedido grande: não comece a programar.** Se junta vários objetivos ou mexe em várias pastas de `src/lib`, proponha as entregas em ordem. Depois do ok, faça só a primeira.
- **Uma branch por entrega**, `tipo/assunto-curto`, como `feat/cartao-do-agora`. Tipos: `feat`, `fix`, `refactor`, `design`, `docs`, `test`, `perf`, `chore`.
- **Antes de criar a branch, rode `git status`.** Se houver mudança que não é sua (fora `.claude/`), pare e pergunte: pode haver outro chat na mesma pasta.
- A branch nasce da `dev` e volta para a `dev`. A `main` é a versão publicada e só muda por decisão do dono.
- **Um assunto por commit:** `tipo(área): o que mudou`. Merge, push e apagar branch, só quando pedirem.
- Faça só o que foi pedido. Problema ou assunto novo no meio do trabalho: avise e deixe para outra branch.

## Código

- **Busque antes de criar.** Procure função, componente ou texto parecido em `src` e reaproveite.
- **Um componente, uma responsabilidade.** Se a descrição precisa de "e", são dois.
- **Não aumente arquivo grande** (mais de 400 linhas, fora testes e dicionários). Parte nova vai para arquivo próprio.
- **Arquivo novo vai na pasta do assunto.** Se a pasta passar de uns 15 arquivos de código soltos, proponha agrupar. Mover arquivo é uma entrega só disso: muda o lugar e os imports, nada mais.
- **Refatorar não muda comportamento.** Os testes continuam verificando o mesmo. Termine apagando o que foi substituído, sem deixar duas versões.
- **Não crie camada ou opção para um uso só.** Extraia quando houver repetição real ou quando o arquivo ficar mais fácil de entender.
- **Conteúdo de viagem salva só muda por `runOps`**; revisão e compartilhamento, por `updateTripMeta` (`src/lib/trip/engine/service.ts`). Não chame `store.save` em código novo.
- **Componente não importa módulo que usa Node** (`node:fs`, SerpApi), a não ser com `import type`.
- Teste fica ao lado do arquivo (`x.ts`, `x.test.ts`) e entra na mesma mudança.

## Limites

- **Pergunte antes:** dependência nova, deploy, ou mudança no formato dos dados salvos (viagem antiga precisa continuar abrindo).
- **Nunca:** commitar segredo ou `.env`; apagar `.data/` (contas e viagens); gastar cota real em teste (simule o `fetch`); afrouxar um teste só para ele passar.

## Leia só quando precisar

| Documento | Quando |
|---|---|
| `DESIGN.md` | Vai criar ou mudar tela |
| `docs/design-pendencias.md` | Vai corrigir um item `[P…]` ou tocar uma tela listada lá |
| `PRODUCT.md` | Decisão de produto: público, voz, o que entra ou não |
| `docs/README.md` | Achar a spec que ainda vale; `docs/archive/` é só histórico |
| `docs/DEPLOY-HOME-SERVER.md` | Deploy, servidor ou backup |
| `README.md` | Instalação, variáveis de ambiente e fontes de dados |

## Economia

- Busque dentro de `src` antes de abrir arquivo grande e leia só o trecho necessário.
- Não leia `package-lock.json`, `.next` nem `.claude/worktrees` (cópias do repositório).
