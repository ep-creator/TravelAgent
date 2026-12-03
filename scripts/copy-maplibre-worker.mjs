// Copia o worker do MapLibre (e o módulo compartilhado que ele importa) para public/maplibre.
// O bundler do Next não resolve o `new URL("./maplibre-gl-worker.mjs", import.meta.url)` do MapLibre 6,
// então o worker é servido como arquivo estático e apontado com setWorkerUrl().
import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
let dist;
try {
  dist = join(dirname(require.resolve("maplibre-gl/package.json")), "dist");
} catch {
  console.warn("[copy-maplibre-worker] maplibre-gl não instalado; pulando.");
  process.exit(0);
}
const out = join(root, "public", "maplibre");
mkdirSync(out, { recursive: true });
for (const f of ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"]) {
  const src = join(dist, f);
  if (!existsSync(src)) throw new Error(`[copy-maplibre-worker] não achei ${src}`);
  copyFileSync(src, join(out, f));
}
console.log("[copy-maplibre-worker] worker copiado para public/maplibre/");
