import { describe, expect, it } from "vitest";
import {
  ATMOSPHERE_MARGIN,
  HORIZON_CENTER,
  horizonGeometry,
  PEEK_FRACTION,
  peekCamera,
  peekScreenY,
  peekZoom,
  visibleLimbY,
  type PeekCamera,
} from "./geometry";

const quioto = { latitude: 35.01, longitude: 135.77 };
const recife = { latitude: -8.05, longitude: -34.88 };
const lisboa = { latitude: 38.72, longitude: -9.14 };
const ushuaia = { latitude: -54.8, longitude: -68.3 };
const alvos = [
  ["Quioto", quioto],
  ["Recife", recife],
  ["Lisboa", lisboa],
  ["Ushuaia", ushuaia],
] as const;

/** Telas em que o arco aparece e o espiar tem de funcionar. */
const telas: [number, number][] = [
  [1440, 900],
  [563, 777],
  [390, 844],
];
/** Telas baixas: o ponto fica dentro da tela ou o espiar desliga (null). */
const telasBaixas: [number, number][] = [
  [1280, 600],
  [844, 390],
  [375, 667],
];

const SAFE_BOTTOM = 32;
const MAX_RISE_SHARE = 0.85;

function camOk(cam: PeekCamera | null): PeekCamera {
  expect(cam).not.toBeNull();
  return cam!;
}

describe("peekCamera", () => {
  it("é 35% da faixa visível do arco", () => {
    expect(PEEK_FRACTION).toBe(0.35);
  });

  for (const [w, h] of [...telas, ...telasBaixas]) {
    const g = horizonGeometry(w, h);
    const globeTop = g.top + ATMOSPHERE_MARGIN;
    const centerY = globeTop + g.radius;
    const limb = visibleLimbY(g);
    const maxRise = centerY - limb;
    const want = globeTop + PEEK_FRACTION * (h - globeTop);

    describe(`tela ${w}×${h}`, () => {
      for (const [nome, alvo] of alvos) {
        it(`${nome}: o ponto fica entre a borda real e o pé da tela (ou o espiar desliga)`, () => {
          const cam = peekCamera(alvo, g, h);
          if (!cam) {
            // só desliga quando não sobra faixa visível
            expect(h - SAFE_BOTTOM).toBeLessThanOrEqual(limb);
            return;
          }
          const y = peekScreenY(alvo, cam, g);
          expect(Number.isFinite(y)).toBe(true);
          expect(cam.center.every(Number.isFinite)).toBe(true);
          expect(y).toBeGreaterThan(limb);
          expect(y).toBeGreaterThan(globeTop);
          expect(y).toBeLessThanOrEqual(h - SAFE_BOTTOM + 0.5);
          // nunca acima do ponto de 35%, e nunca colado na borda (a não ser para caber na tela)
          expect(y).toBeGreaterThanOrEqual(want - 0.5);
          if (centerY - y > MAX_RISE_SHARE * maxRise + 0.5) expect(y).toBeCloseTo(h - SAFE_BOTTOM, 0);
          // o lugar exato: o mais alto dentre o ponto de 35% e o limite de 85% da borda, sem passar do pé
          const expected = Math.min(h - SAFE_BOTTOM, Math.max(want, centerY - MAX_RISE_SHARE * maxRise));
          expect(y).toBeCloseTo(expected, 0);
        });

        it(`${nome}: mantém a longitude e o centro dentro de ±80°`, () => {
          const cam = peekCamera(alvo, g, h);
          if (!cam) return;
          expect(cam.center[0]).toBe(alvo.longitude);
          expect(Math.abs(cam.center[1])).toBeLessThanOrEqual(80);
        });
      }

      it("Quioto, Recife e Lisboa ficam com o norte para cima; Ushuaia de cabeça para baixo", () => {
        for (const alvo of [quioto, recife, lisboa]) {
          const cam = peekCamera(alvo, g, h);
          if (cam) expect(cam.bearing).toBe(0);
        }
        const cam = peekCamera(ushuaia, g, h);
        if (cam) {
          expect(cam.bearing).toBe(180);
          expect(cam.center[1]).toBeGreaterThan(ushuaia.latitude);
        }
      });
    });
  }

  for (const [w, h] of telas) {
    it(`tela ${w}×${h}: o espiar funciona`, () => {
      const g = horizonGeometry(w, h);
      for (const [, alvo] of alvos) camOk(peekCamera(alvo, g, h));
      expect(camOk(peekCamera(quioto, g, h)).center[1]).toBeLessThan(quioto.latitude);
    });
  }

  it("telas em que o arco fica abaixo da tela desligam o espiar", () => {
    expect(peekCamera(recife, horizonGeometry(1280, 600), 600)).toBeNull();
    expect(peekCamera(recife, horizonGeometry(844, 390), 390)).toBeNull();
  });

  it("no 1440×900 o ponto fica no lugar de 35% ou mais baixo, nunca fora da tela", () => {
    const g = horizonGeometry(1440, 900);
    const y = peekScreenY(recife, camOk(peekCamera(recife, g, 900)), g);
    expect(y).toBeGreaterThan(visibleLimbY(g));
    expect(y).toBeLessThan(900 - SAFE_BOTTOM);
  });
});

describe("visibleLimbY", () => {
  it("bate com a borda medida no MapLibre (o máximo do arco medido)", () => {
    // borda medida: ~641 px em 1440×900 e ~770 px em 390×844
    expect(Math.abs(visibleLimbY(horizonGeometry(1440, 900)) - 641)).toBeLessThan(4);
    expect(Math.abs(visibleLimbY(horizonGeometry(390, 844)) - 769)).toBeLessThan(4);
  });
});

describe("peekScreenY bate com o MapLibre 6.12 de verdade", () => {
  // Medido com map.project() no navegador, globo em repouso (zoom do horizonte, centro em 18°N):
  // y na janela de um ponto θ graus ao norte do centro, no mesmo meridiano.
  const medidas: { tela: [number, number]; pts: [number, number][] }[] = [
    { tela: [1440, 900], pts: [[0, 1483], [10, 1290], [20, 1109], [30, 951], [40, 823], [50, 729], [60, 669]] },
    { tela: [390, 844], pts: [[0, 1303], [10, 1182], [20, 1068], [30, 968], [40, 887], [50, 827], [60, 788]] },
  ];
  for (const { tela, pts } of medidas) {
    it(`tela ${tela[0]}×${tela[1]}`, () => {
      const g = horizonGeometry(...tela);
      const cam = { center: [0, HORIZON_CENTER[1]] as [number, number], bearing: 0 as const };
      for (const [theta, y] of pts) {
        expect(Math.abs(peekScreenY({ latitude: HORIZON_CENTER[1] + theta, longitude: 0 }, cam, g) - y)).toBeLessThan(4);
      }
    });
  }
});

describe("peekZoom", () => {
  const g = horizonGeometry(1440, 900);
  it("no centro de repouso é o zoom do horizonte", () => {
    expect(peekZoom(g, [0, HORIZON_CENTER[1]])).toBeCloseTo(g.zoom, 6);
  });
  it("compensa a latitude do centro para o globo não mudar de tamanho", () => {
    // o MapLibre aumenta o raio do globo em 1/cos(lat do centro)
    const lat = -60;
    const raio = (z: number, l: number) => 2 ** z / Math.cos((l * Math.PI) / 180);
    expect(raio(peekZoom(g, [0, lat]), lat)).toBeCloseTo(raio(g.zoom, HORIZON_CENTER[1]), 6);
  });
});
