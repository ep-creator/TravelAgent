import Link from "next/link";
import type { ComponentProps, MouseEvent, ReactNode } from "react";

/**
 * Botões do DESIGN.md. Escolha a variante; a cor, a altura e os estados já vêm prontos.
 *
 *   primary         a ação principal: no máximo uma por região de decisão
 *   secondary       as outras ações
 *   quiet           editar, mover, fechar
 *   danger          apagar algo sem volta, em repouso
 *   danger-confirm  o "sim" da confirmação de apagar
 */
export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger" | "danger-confirm";

/** A forma de tudo o que se toca. O foco (2 px em `accent`, afastado 2 px) é o da página inteira, em `globals.css`. */
export const TOUCH = "btn-press inline-flex min-h-11 items-center justify-center rounded-full border text-label";
/** Desativado é cor, não transparência: o texto continua legível. */
export const OFF = "cursor-not-allowed border-transparent bg-soft text-muted";

const LOOK: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-ink text-bg hover:bg-ink-2",
  secondary: "border-line-strong text-ink hover:bg-soft",
  quiet: "border-transparent text-ink-2 hover:bg-soft hover:text-ink",
  danger: "border-transparent text-danger hover:bg-soft",
  "danger-confirm": "border-transparent bg-danger text-bg",
};
const PAD: Record<ButtonVariant, string> = { primary: "px-5", secondary: "px-4", quiet: "px-3", danger: "px-3", "danger-confirm": "px-5" };

/** `place`: só a posição do botão na tela (margem, `flex-none`…), nunca cor, altura ou letra. */
const look = (variant: ButtonVariant, off: boolean | undefined, place = "", size = PAD[variant]) =>
  [TOUCH, size, off ? OFF : LOOK[variant], place].filter(Boolean).join(" ");

type Base = Omit<ComponentProps<"button">, "children"> & { variant: ButtonVariant };

const ignore = (e: MouseEvent) => e.preventDefault();

/**
 * `busy`: esta ação está em andamento. O botão não aceita outro clique, mas continua com o foco; por isso vence `disabled`.
 * `busyLabel`: o que está acontecendo ("Copiando…"). Passe sempre, não só quando ocupado: é ele que reserva a largura.
 */
export function Button({ variant, busy, busyLabel, disabled, type = "button", className, onClick, children, ...rest }: Base & { busy?: boolean; busyLabel?: string; children: ReactNode }) {
  const label = busy && busyLabel ? busyLabel : children;
  const other = busy ? children : busyLabel;
  return (
    <>
      <button
        {...rest}
        type={type}
        disabled={disabled && !busy}
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
        onClick={busy ? ignore : onClick}
        className={look(variant, busy ? !busyLabel : disabled, className)}
      >
        {/* o rótulo que não aparece ocupa a largura dele, sem altura e sem ser lido */}
        {busyLabel ? (
          <span data-other={typeof other === "string" ? other : undefined} className="after:invisible after:block after:h-0 after:overflow-hidden after:content-[attr(data-other)]">
            {label}
          </span>
        ) : (
          label
        )}
      </button>
      {/* `fixed`: dentro de uma lista que rola, a posição absoluta do `sr-only` esticaria a página */}
      {busyLabel && (
        <span role="status" className="sr-only fixed!">
          {busy ? busyLabel : ""}
        </span>
      )}
    </>
  );
}

/** Um link com cara de botão. */
export function ButtonLink({ variant, className, ...rest }: ComponentProps<typeof Link> & { variant: ButtonVariant }) {
  return <Link {...rest} className={look(variant, false, className)} />;
}

/** Um botão só com ícone. `label`: o nome dele para o leitor de tela. */
export function IconButton({ variant, label, type = "button", className, children, ...rest }: Omit<Base, "aria-label"> & { label: string; children: ReactNode }) {
  return (
    <button {...rest} type={type} aria-label={label} className={look(variant, rest.disabled, className, "h-11 w-11 flex-none")}>
      {children}
    </button>
  );
}
