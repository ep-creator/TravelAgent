import { builtinModules } from "node:module";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Regras do AGENTS.md que o lint cobra sozinho.

const MAX_LINES = 400;
const maxLines = (max) => ({ "max-lines": ["error", { max }] });

/** Arquivos que já passavam do limite: o teto é o tamanho de hoje. Só diminui; com até 400 linhas, apague a entrada. */
const OVERSIZED = {
  "src/components/frame/FrameCard.tsx": 464,
  "src/components/map/MapStage.tsx": 651,
  "src/components/trip/ItemRow.tsx": 435,
  "src/components/trip/Logistics.tsx": 446,
  "src/components/trip/TripView.tsx": 1642,
  "src/lib/agent/tools.ts": 730,
  "src/lib/auth/db.ts": 480,
  "src/lib/frame/adjust.ts": 643,
  "src/lib/profile.ts": 451,
  "src/lib/review/run.ts": 482,
  "src/lib/trip/build/build.ts": 623,
};

const TESTS = ["**/*.test.{ts,tsx}", "**/__fixtures__/**"];

/** O que só roda no servidor: módulos do Node e os nossos que os usam. Vale para import direto; o indireto o lint não vê. */
const SERVER_ONLY = [
  `^(node:.*|${builtinModules.filter((m) => !m.startsWith("_")).join("|")})$`,
  "(^|/)lib/(sources/.+|data-dir|(trip|chat)/store|auth/(db|password|session))$",
].join("|");

/** Um bloco mais abaixo troca a lista inteira desta regra, não soma: por isso cada um monta a sua. */
const restrictedSyntax = (...selectors) => ({ "no-restricted-syntax": ["error", ...selectors] });

const NO_STORE_SAVE = {
  selector: "CallExpression[callee.property.name='save']",
  message: "Viagem salva só muda por `runOps`; revisão e compartilhamento, por `updateTripMeta` (src/lib/trip/engine/service.ts).",
};

const NO_ACCENT_COPY = {
  selector: "CallExpression[callee.property.name='normalize']",
  message: "Para tirar acentos ou comparar nomes, use `stripAccents`, `fold` ou `same` (src/lib/text.ts).",
};

/** O motor, o próprio armazenamento e a criação do rascunho. */
const MAY_SAVE = ["src/lib/trip/engine/service.ts", "src/lib/trip/store.ts", "src/lib/trip/draft.ts"];

/** A função única e os dois lugares que tiram mais sinais do que ela. */
const MAY_NORMALIZE = ["src/lib/text.ts", "src/lib/sources/attractions.ts", "src/lib/agent/tools.ts"];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".agents/**",
    // cópias do repositório (worktrees)
    ".claude/**",
    "public/maplibre/**",
  ]),
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [...TESTS, "src/lib/i18n/dict/**"],
    rules: maxLines(MAX_LINES),
  },
  ...Object.entries(OVERSIZED).map(([file, max]) => ({ files: [file], rules: maxLines(max) })),
  {
    files: ["src/components/**/*.{ts,tsx}"],
    ignores: TESTS,
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: SERVER_ONLY,
              allowTypeImports: true,
              message: "Componente não importa módulo que usa Node; use `import type` ou uma rota de API.",
            },
          ],
        },
      ],
    },
  },
  { files: ["src/**/*.{ts,tsx}"], ignores: TESTS, rules: restrictedSyntax(NO_STORE_SAVE, NO_ACCENT_COPY) },
  { files: MAY_SAVE, rules: restrictedSyntax(NO_ACCENT_COPY) },
  { files: MAY_NORMALIZE, rules: restrictedSyntax(NO_STORE_SAVE) },
]);

export default eslintConfig;
