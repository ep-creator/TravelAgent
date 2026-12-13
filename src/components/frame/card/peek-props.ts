import { keepsPeek, type FramePeek } from "@/lib/frame/map";

/** O mapa espia o bairro ou hotel sob o mouse (ou o foco do teclado); null volta às bases. */
export type OnPeek = (point: FramePeek | null) => void;

/** Mouse e foco do teclado espiam igual. O bloco do bairro leva `data-area-block`: trocar o foco dentro dele não desfaz. */
export const peekProps = (point: FramePeek, onPeek: OnPeek) => ({
  onMouseEnter: () => onPeek(point),
  onMouseLeave: () => onPeek(null),
  onFocus: () => onPeek(point),
  onBlur: (e: React.FocusEvent<HTMLElement>) => {
    if (!keepsPeek(e.currentTarget.closest("[data-area-block]"), e.relatedTarget)) onPeek(null);
  },
});
