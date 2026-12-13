import { findSlot, isUsableRect } from "@/lib/map/slot";
import type { Stage } from "./stage";

/** Quanto o quadro leva para deslizar de um lugar a outro (o mesmo tempo está em `.map-stage.is-gliding`, em globals.css). */
export const GLIDE_MS = 480;

type Rect = { top: number; left: number; width: number; height: number };

const rectOf = (el: HTMLElement): Rect => {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
};

/**
 * O quadro do mapa na página: onde ele fica e de que tamanho.
 * O quadro é `fixed`; o slot mora na página. Ao rolar, redimensionar, cruzar o ponto de quebra (painel ↔ faixa do
 * celular) ou trocar de página com o mesmo slot, `track` procura de novo o slot visível e reposiciona o quadro.
 * Um caminho só para todos esses casos.
 */
export function createFrame(stage: Stage) {
  const { box, reduced } = stage;
  let glideTimer: ReturnType<typeof setTimeout> | undefined;
  let slotWait = 0;
  let trackRaf = 0;
  let watched: HTMLElement | null = null;
  let slotObserver: ResizeObserver | null = null;
  let boxObserver: ResizeObserver | null = null;

  // só redimensiona o canvas com o quadro num tamanho utilizável (0×0 quebra o globo)
  const safeResize = () => {
    if (stage.map && isUsableRect(box.getBoundingClientRect())) stage.map.resize();
  };

  const setRect = (r: Rect, animate: boolean) => {
    if (!isUsableRect(r)) return;
    box.classList.toggle("is-gliding", animate && !reduced);
    Object.assign(box.style, { top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` });
    clearTimeout(glideTimer);
    glideTimer = setTimeout(() => box.classList.remove("is-gliding"), GLIDE_MS + 50);
    // sem deslize, o canvas precisa do tamanho novo AGORA: a câmera enquadra logo em seguida
    if (!animate || reduced) safeResize();
  };

  const track = () => {
    cancelAnimationFrame(trackRaf);
    trackRaf = requestAnimationFrame(() => {
      const v = stage.applied;
      if (!stage.map || !v || v.mode !== "panel") return;
      const el = findSlot(v.slot, document);
      if (!el) return; // escondido por enquanto (aba em segundo plano, impressão): mantém onde está
      if (el !== watched) watchSlot(el);
      setRect(rectOf(el), false);
    });
  };

  const unwatchSlot = () => {
    slotObserver?.disconnect();
    slotObserver = null;
  };

  const watchSlot = (el: HTMLElement) => {
    unwatchSlot();
    watched = el;
    slotObserver = new ResizeObserver(track);
    slotObserver.observe(el);
  };

  return {
    setRect,
    track,
    unwatchSlot,
    /** Leva o quadro até o slot e passa a acompanhá-lo. */
    goTo(el: HTMLElement, animate: boolean) {
      setRect(rectOf(el), animate);
      watchSlot(el);
    },
    /**
     * Espera a página montar o elemento do slot (a navegação acontece depois do setMapView).
     * `slot` pode listar vários ids separados por espaço: vale o primeiro visível
     * (ex.: o painel lateral no computador, a faixa do topo no celular).
     */
    withSlot(slot: string, cb: (el: HTMLElement) => void) {
      cancelAnimationFrame(slotWait);
      let tries = 0;
      const look = () => {
        const el = findSlot(slot, document);
        if (el) return cb(el);
        if (++tries < 180) slotWait = requestAnimationFrame(look);
      };
      look();
    },
    /** O quadro muda de tamanho durante o deslize: o canvas acompanha. */
    followBox() {
      let resizeRaf = 0;
      boxObserver = new ResizeObserver(() => {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(safeResize);
      });
      boxObserver.observe(box);
    },
    dispose() {
      cancelAnimationFrame(slotWait);
      clearTimeout(glideTimer);
      unwatchSlot();
      boxObserver?.disconnect();
      cancelAnimationFrame(trackRaf);
    },
  };
}

export type Frame = ReturnType<typeof createFrame>;
