/**
 * Geometria do modo "horizonte": o globo fica grande e baixo, mostrando só o arco de cima.
 * O centro do mapa é o centro do container, então o container é alto o bastante para
 * o centro do globo ficar abaixo da dobra; só a parte de cima aparece na tela.
 */
export type HorizonGeometry = { top: number; height: number; zoom: number; radius: number };

export const TILE_SIZE = 512;
/**
 * A câmera do globo tem perspectiva: a borda visível fica menor que o raio "teórico"
 * (worldSize / 2π). Fator medido no MapLibre 6 com a câmera sem inclinação.
 */
export const LIMB_FACTOR = 0.84;

/** Zoom em que a borda visível do globo tem o raio pedido, em pixels CSS. */
export function zoomForRadius(radiusPx: number) {
  return Math.log2((2 * Math.PI * radiusPx) / (TILE_SIZE * LIMB_FACTOR));
}

/** Espaço para a atmosfera acima do arco: o topo do globo fica em `g.top + ATMOSPHERE_MARGIN`. */
export const ATMOSPHERE_MARGIN = 90;

export function horizonGeometry(width: number, height: number): HorizonGeometry {
  const radius = Math.min(Math.max(width * 0.62, 560), 1500);
  // topo do globo um pouco abaixo dos atalhos da tela inicial
  // no celular o texto ocupa quase a tela toda: o globo vira só um horizonte no rodapé
  const globeTop = width < 640 ? Math.max(height * 0.88, 640) : Math.max(height * 0.64, 590);
  return {
    top: globeTop - ATMOSPHERE_MARGIN,
    height: 2 * (radius + ATMOSPHERE_MARGIN),
    zoom: zoomForRadius(radius),
    radius,
  };
}

// ---------- espiar um lugar ----------

/** Centro do globo em repouso na tela inicial (o giro ocioso só muda a longitude). */
export const HORIZON_CENTER: [number, number] = [-30, 18];
/** Ao espiar, o ponto fica a 35% da altura visível do arco, contando do topo do globo. */
export const PEEK_FRACTION = 0.35;
const MAX_LAT = 80;
/** Campo de visão vertical padrão da câmera do MapLibre (graus). */
const CAMERA_FOV = 36.87;

type LatLng = { latitude: number; longitude: number };
export type PeekCamera = { center: [number, number]; bearing: 0 | 180 };

const RAD = Math.PI / 180;
const clampLat = (lat: number) => Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));

/**
 * Esfera vista pela câmera do MapLibre, em px. O globo é o da tela inicial em repouso
 * (zoom do horizonte com o centro em HORIZON_CENTER); ao espiar, `peekZoom` mantém esse
 * tamanho. `d`: distância da câmera ao ponto do centro; `r`: raio da esfera.
 * O MapLibre faz o raio = worldSize / 2π / cos(lat do centro).
 */
function sphere(g: HorizonGeometry) {
  const d = g.height / (2 * Math.tan((CAMERA_FOV / 2) * RAD));
  const r = g.radius / (LIMB_FACTOR * Math.cos(HORIZON_CENTER[1] * RAD));
  return { d, r };
}

/** Quanto um ponto a θ graus do centro (no mesmo meridiano) aparece acima do centro do globo, em perspectiva. */
function riseAt(thetaDeg: number, g: HorizonGeometry) {
  const { d, r } = sphere(g);
  const t = thetaDeg * RAD;
  return (d * r * Math.sin(t)) / (d + r * (1 - Math.cos(t)));
}

/** Quanto a borda visível do globo sobe acima do centro dele: r·√(d/(d+2r)). */
function maxRise(g: HorizonGeometry) {
  const { d, r } = sphere(g);
  return r * Math.sqrt(d / (d + 2 * r));
}

/** y (px da janela) da borda que se vê de fato no topo do globo, já com a perspectiva. */
export function visibleLimbY(g: HorizonGeometry): number {
  return g.top + ATMOSPHERE_MARGIN + g.radius - maxRise(g);
}

/** Folga mínima entre o ponto espiado e o pé da tela. */
const PEEK_SAFE_BOTTOM = 32;
/** O ponto nunca sobe mais que 85% da altura da borda: perto dela o globo achata e o ponto some. */
const PEEK_MAX_RISE_SHARE = 0.85;

/**
 * Câmera para o ponto aparecer na faixa visível do arco, a PEEK_FRACTION da altura entre o
 * topo do globo (`g.top + ATMOSPHERE_MARGIN`) e o pé da tela. Limites, nesta ordem:
 * - o ponto não sobe mais que 85% da altura da borda real (não fica colado no horizonte);
 * - o ponto não desce além de `viewportH − 32` (fica dentro da tela);
 * - se não sobra faixa entre a borda real e `viewportH − 32` (telas baixas), devolve null:
 *   o espiar fica desligado.
 * O centro fica na mesma longitude, θ graus ao sul do ponto. Se o centro passar de −80°
 * (destinos bem ao sul), o globo vira de cabeça para baixo (bearing 180) e o centro vai
 * para o norte do ponto.
 *
 * θ sai do modelo em perspectiva da câmera do MapLibre (o ortográfico, R·sen θ, erra por
 * até ~80 px perto da borda): d·r·sen θ / (d + r(1 − cos θ)) = subida, em forma fechada.
 */
export function peekCamera(target: LatLng, g: HorizonGeometry, viewportH: number): PeekCamera | null {
  const globeTop = g.top + ATMOSPHERE_MARGIN;
  const centerY = globeTop + g.radius;
  const top = maxRise(g);
  const want = globeTop + PEEK_FRACTION * (viewportH - globeTop);
  // subida do ponto acima do centro do globo, com os limites
  let rise = Math.min(centerY - want, PEEK_MAX_RISE_SHARE * top);
  rise = Math.max(rise, centerY - (viewportH - PEEK_SAFE_BOTTOM), 0);
  if (!(rise < top)) return null; // sem faixa visível (ou números inválidos)

  const { d, r } = sphere(g);
  // d·r·sen θ + rise·r·cos θ = rise·(d + r)
  const a = d * r;
  const b = rise * r;
  const k = Math.max(-1, Math.min(1, (rise * (d + r)) / Math.hypot(a, b)));
  const limb = Math.acos(r / (d + r)) / RAD; // além disso o ponto fica atrás do globo
  const theta = Math.max(0, Math.min(limb, (Math.asin(k) - Math.atan2(b, a)) / RAD));
  if (!Number.isFinite(theta)) return null;
  const south = target.latitude - theta;
  if (south >= -MAX_LAT) return { center: [target.longitude, south], bearing: 0 };
  return { center: [target.longitude, clampLat(target.latitude + theta)], bearing: 180 };
}

/** Posição vertical (px da janela) do ponto com a câmera dada. */
export function peekScreenY(target: LatLng, cam: PeekCamera, g: HorizonGeometry): number {
  const globeCenterY = g.top + ATMOSPHERE_MARGIN + g.radius; // centro do container
  // ângulo do centro até o ponto, positivo para o lado que aparece em cima da tela
  const up = cam.bearing === 0 ? target.latitude - cam.center[1] : cam.center[1] - target.latitude;
  return globeCenterY - riseAt(up, g);
}

/**
 * Zoom para espiar sem mudar o tamanho do globo: o MapLibre aumenta o raio em 1/cos(lat do
 * centro), então compensa em relação ao centro de repouso.
 */
export function peekZoom(g: HorizonGeometry, center: [number, number]): number {
  return g.zoom + Math.log2(Math.cos(center[1] * RAD) / Math.cos(HORIZON_CENTER[1] * RAD));
}
