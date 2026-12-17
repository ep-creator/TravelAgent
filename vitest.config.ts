import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // O limite só existe para pegar teste travado. Com a máquina ocupada, um teste são já levou 27 s:
    // o relógio também conta o carregamento da tela e a espera pela vez no processador.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Com um processo por núcleo, todos disputam a vez e se atrasam juntos.
    maxWorkers: 4,
  },
});
