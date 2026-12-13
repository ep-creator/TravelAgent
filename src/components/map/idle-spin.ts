import { getMapView, type MapView } from "@/lib/map/view";
import type { Stage } from "./stage";

const SPIN_DEG_PER_SEC = 2.5;
const ORBIT_DEG_PER_SEC = 10;
/** Quem mexe no mapa para o giro por este tempo. */
const PAUSE_MS = 4000;

/**
 * O movimento que o mapa faz sozinho: o globo girando devagar enquanto não há nada para mostrar e, no 3D, a volta em
 * torno da parada. Só pede quadros ao navegador quando há o que girar.
 */
export function createIdleSpin(stage: Stage) {
  const { reduced } = stage;
  let raf = 0;
  let lastFrame = 0;
  let pausedUntil = 0;
  let pauseTimer: ReturnType<typeof setTimeout> | undefined;
  let orbiting = false;
  let orbitGen = 0;

  const shouldSpin = () => {
    const v = getMapView();
    if (reduced) return false;
    if (v.mode === "horizon") return !v.peek;
    return !v.focus && !v.points?.length;
  };

  const inOrbit = () => orbiting && stage.applied?.mode === "panel" && !!stage.applied.view3d;

  const needsLoop = () => !stage.disposed && !document.hidden && !reduced && (inOrbit() || shouldSpin());

  const stop = () => {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    lastFrame = 0;
  };

  const startAfterPause = (now: number) => {
    clearTimeout(pauseTimer);
    pauseTimer = setTimeout(start, Math.max(0, pausedUntil - now) + 20);
  };

  const start = () => {
    if (raf || !stage.map || !needsLoop()) return;
    const now = performance.now();
    if (now < pausedUntil) return startAfterPause(now);
    lastFrame = now;
    raf = requestAnimationFrame(spin);
  };

  const spin = (t: number) => {
    raf = 0;
    const { map } = stage;
    if (!map || !needsLoop()) return;
    if (t < pausedUntil) return startAfterPause(t);
    const dt = lastFrame ? Math.min(t - lastFrame, 100) / 1000 : 0;
    lastFrame = t;
    if (!map.isMoving()) {
      // `needsLoop` garante um dos dois: a volta na parada ou o giro do globo
      if (inOrbit()) {
        map.setBearing((map.getBearing() + ORBIT_DEG_PER_SEC * dt) % 360);
      } else {
        const c = map.getCenter();
        map.setCenter([c.lng + SPIN_DEG_PER_SEC * dt, c.lat]);
      }
    }
    raf = requestAnimationFrame(spin);
  };

  return {
    start,
    stop,
    /** A pessoa mexeu no mapa: para de girar por um tempo e desfaz a órbita. */
    pause() {
      pausedUntil = performance.now() + PAUSE_MS;
      orbiting = false;
      stop();
      if (needsLoop()) {
        clearTimeout(pauseTimer);
        pauseTimer = setTimeout(start, PAUSE_MS + 20);
      }
    },
    /** A visão mudou: a órbita acaba, e a que esperava o voo terminar não começa mais. */
    cancelOrbit() {
      orbiting = false;
      orbitGen++;
    },
    /** O que chamar quando o voo até a parada terminar: gira em volta dela, se a visão não mudou nem mexeram no mapa no caminho. */
    orbitWhenThere(v: MapView) {
      const gen = ++orbitGen;
      return () => {
        if (orbitGen !== gen || stage.applied !== v || reduced || performance.now() < pausedUntil) return;
        orbiting = true;
        start();
      };
    },
    dispose() {
      stop();
      clearTimeout(pauseTimer);
    },
  };
}

export type IdleSpin = ReturnType<typeof createIdleSpin>;
