"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/client";
import { mountMap } from "./mount-map";

/**
 * Um único mapa MapLibre para o app todo (fica no layout e sobrevive à navegação).
 * - Na tela inicial, é o arco do globo girando no horizonte.
 * - Nas outras telas, desliza até o elemento `#slot` que a página reservou e, de lá,
 *   mergulha até o destino, mostra pinos e desenha a rota do dia.
 * O mapa em si é montado por `mountMap`, com uma peça para cada parte do comportamento.
 */
export function MapStage() {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const locale = useLocale();
  const t = useT();
  // o mapa é criado uma vez (no layout); o idioma dos rótulos vem desta ref e muda via restyleRef
  const localeRef = useRef(locale);
  const restyleRef = useRef<() => void>(() => {});

  useEffect(() => {
    const box = boxRef.current;
    const canvasBox = canvasRef.current;
    if (!box || !canvasBox) return;
    const { restyle, dispose } = mountMap({ box, canvasBox, getLocale: () => localeRef.current, onFail: () => setFailed(true) });
    restyleRef.current = restyle;
    return dispose;
  }, []);

  // trocar o idioma (botão PT/EN) refaz o estilo com os rótulos no outro idioma
  useEffect(() => {
    if (localeRef.current === locale) return;
    localeRef.current = locale;
    restyleRef.current();
  }, [locale]);

  if (failed) return null;
  return (
    <div ref={boxRef} className="map-stage" aria-label={t.map.label} role="region">
      <div ref={canvasRef} style={{ position: "absolute", inset: 0 }} />
    </div>
  );
}
