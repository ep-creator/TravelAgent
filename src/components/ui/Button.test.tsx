import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHost, propsOf, type HostNode } from "../trip/__fixtures__/react-host";
import { Button, ButtonLink, IconButton } from "./Button";

const html = renderToStaticMarkup;
/** As classes do primeiro elemento. */
const cls = (markup: string) => /class="([^"]*)"/.exec(markup)![1].split(" ");
const icon = <svg aria-hidden="true" />;

describe("Button: aparência", () => {
  it.each([
    ["primary", ["bg-ink", "text-bg"]],
    ["secondary", ["border-line-strong", "text-ink"]],
    ["quiet", ["border-transparent", "text-ink-2"]],
    ["danger", ["border-transparent", "text-danger"]],
    ["danger-confirm", ["bg-danger", "text-bg"]],
  ] as const)("%s tem a cor do papel dela", (variant, colors) => {
    expect(cls(html(<Button variant={variant}>Salvar</Button>))).toEqual(expect.arrayContaining([...colors]));
  });

  it("todas têm 44 px, pílula e letra de rótulo", () => {
    for (const variant of ["primary", "secondary", "quiet", "danger", "danger-confirm"] as const)
      expect(cls(html(<Button variant={variant}>Salvar</Button>))).toEqual(expect.arrayContaining(["min-h-11", "rounded-full", "text-label", "btn-press"]));
  });

  it("não envia o formulário sem querer", () => {
    expect(html(<Button variant="quiet">Fechar</Button>)).toContain('type="button"');
    expect(html(<Button variant="primary" type="submit">Salvar</Button>)).toContain('type="submit"');
  });

  it("desativado troca a cor, não a transparência", () => {
    const off = html(<Button variant="primary" disabled>Salvar</Button>);
    expect(off).toContain('disabled=""');
    expect(cls(off)).toEqual(expect.arrayContaining(["bg-soft", "text-muted"]));
    expect(cls(off)).not.toContain("bg-ink");
    expect(off).not.toContain("opacity");
  });
});

describe("Button: ocupado", () => {
  const busy = (extra = {}) => html(<Button variant="primary" busy busyLabel="Copiando…" {...extra}>Copiar link</Button>);

  it("troca o rótulo e avisa o leitor de tela", () => {
    expect(busy()).toMatch(/<button[^>]*aria-busy="true"[^>]*>.*Copiando….*<\/button>/);
    expect(busy()).toMatch(/<span role="status"[^>]*>Copiando…<\/span>/);
    expect(busy()).not.toMatch(/>Copiar link</);
  });

  it("guarda o lugar do outro rótulo, para a largura não mudar", () => {
    expect(busy()).toContain('data-other="Copiar link"');
    expect(html(<Button variant="primary" busy={false} busyLabel="Copiando…">Copiar link</Button>)).toContain('data-other="Copiando…"');
  });

  it("em repouso, a região de aviso já existe e está vazia", () => {
    expect(html(<Button variant="primary" busy={false} busyLabel="Copiando…">Copiar link</Button>)).toMatch(/<span role="status"[^>]*><\/span>/);
    expect(html(<Button variant="primary">Copiar link</Button>)).not.toContain("status");
  });

  it("não usa `disabled`, que derrubaria o foco do teclado, nem quando a tela também o desativa", () => {
    for (const markup of [busy(), busy({ disabled: true })]) {
      expect(markup).not.toMatch(/ disabled=/);
      expect(markup).toContain('aria-disabled="true"');
      expect(cls(markup)).toContain("bg-ink");
    }
  });

  it("sem rótulo de ocupado, fica com a cor de desativado", () => {
    const markup = html(<Button variant="primary" busy>Gerar convite</Button>);
    expect(cls(markup)).toEqual(expect.arrayContaining(["bg-soft", "text-muted"]));
    expect(markup).toContain(">Gerar convite<");
    expect(markup).not.toMatch(/ disabled=/);
  });
});

describe("Button: clique", () => {
  let host: Awaited<ReturnType<typeof createHost>>;
  afterEach(async () => {
    await host.unmount();
    vi.unstubAllGlobals();
  });
  const button = () => host.container.findAll((n) => n.nodeName === "BUTTON")[0];
  const click = (node: HostNode) => {
    const event = { preventDefault: vi.fn() };
    (propsOf(node).onClick as ((e: unknown) => void) | undefined)?.(event);
    return event;
  };

  it("ocupado não chama a ação nem envia o formulário; em repouso, chama, no mesmo elemento", async () => {
    host = await createHost(vi.stubGlobal);
    const onClick = vi.fn();
    const render = (busy: boolean) =>
      host.render(
        <Button variant="primary" type="submit" busy={busy} busyLabel="Salvando…" onClick={onClick}>
          Salvar
        </Button>,
      );
    await render(false);
    const before = button();
    expect(click(before).preventDefault).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
    await render(true);
    expect(button()).toBe(before);
    expect(click(button()).preventDefault).toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("ButtonLink e IconButton", () => {
  it("o link tem a mesma aparência e continua sendo link", () => {
    const link = html(<ButtonLink variant="secondary" href="/chat">Nova viagem</ButtonLink>);
    expect(link).toMatch(/^<a [^>]*href="\/chat"/);
    expect(cls(link)).toEqual(cls(html(<Button variant="secondary">Nova viagem</Button>)));
  });

  it("o botão só com ícone tem nome para o leitor de tela e área de 44 por 44 px", () => {
    const markup = html(<IconButton variant="quiet" label="Fechar">{icon}</IconButton>);
    expect(markup).toContain('aria-label="Fechar"');
    expect(cls(markup)).toEqual(expect.arrayContaining(["h-11", "w-11", "text-ink-2"]));
  });

  it("sem nome, o botão só com ícone não compila", () => {
    // @ts-expect-error `label` é obrigatório
    const semNome = <IconButton variant="quiet">{icon}</IconButton>;
    expect(semNome).toBeTruthy();
  });
});
