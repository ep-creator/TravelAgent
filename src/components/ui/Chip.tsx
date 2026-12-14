import type { ComponentProps } from "react";
import { OFF, TOUCH } from "./Button";

/**
 * O atalho: uma resposta sugerida (sem `selected`) ou uma opção que fica marcada (`selected` verdadeiro ou falso).
 * Com `role="tab"`, o estado é dito como aba; sem ele, como botão apertado.
 */
export function Chip({ selected, className, ...rest }: ComponentProps<"button"> & { selected?: boolean }) {
  const state = rest.role === "tab" ? { "aria-selected": selected } : { "aria-pressed": selected };
  const color = rest.disabled ? OFF : selected ? "border-ink bg-soft text-ink" : "border-line-strong text-ink hover:bg-soft";
  return <button type="button" {...rest} {...state} className={[TOUCH, "px-4 font-medium", color, className].filter(Boolean).join(" ")} />;
}
