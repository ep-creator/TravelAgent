/**
 * O mínimo para o React de verdade (react-dom) montar uma tela no Node, sem navegador: nós que só guardam filhos,
 * atributos e texto. Não é um navegador: não há layout, seletor nem evento; do foco, só se guarda quem o recebeu. O que se testa é o estado e os
 * efeitos do React; clique, foco e aparência se conferem no navegador.
 * Método do DOM que falte aqui derruba o teste com erro, nunca o deixa passar calado.
 */
import { act, type ReactElement } from "react";
import type { Root } from "react-dom/client";

export class HostNode {
  parentNode: HostNode | null = null;
  childNodes: HostNode[] = [];
  attributes = new Map<string, string>();
  style = { setProperty() {}, removeProperty() {} };
  namespaceURI = "http://www.w3.org/1999/xhtml";
  nodeValue = "";
  /** O que o navegador acha do que foi digitado num campo: o teste diz (`badInput` = incompleto, o valor chega vazio). */
  validity = { badInput: false };
  /** No documento: o último elemento que recebeu o foco. */
  focused: HostNode | null = null;
  constructor(
    readonly nodeType: 1 | 3 | 9,
    readonly nodeName: string,
    readonly ownerDocument: HostNode | null,
  ) {}
  get tagName() {
    return this.nodeName;
  }
  get firstChild(): HostNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): HostNode | null {
    return this.childNodes.at(-1) ?? null;
  }
  /** As opções de um `<select>` (o React marca nelas a escolhida). */
  get options() {
    return this.findAll((n) => n.nodeName === "OPTION");
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(text: string) {
    this.childNodes = [];
    if (text) this.appendChild(this.ownerDocument!.createTextNode(text));
  }
  createElement(tag: string) {
    return new HostNode(1, tag.toUpperCase(), this);
  }
  /** Ícones (`<svg>`). */
  createElementNS(_ns: string, tag: string) {
    return this.createElement(tag);
  }
  createTextNode(text: string) {
    const node = new HostNode(3, "#text", this);
    node.nodeValue = text;
    return node;
  }
  appendChild(child: HostNode) {
    return this.insertBefore(child, null);
  }
  insertBefore(child: HostNode, before: HostNode | null) {
    child.parentNode?.removeChild(child);
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    if (at < 0) throw new Error("insertBefore: o nó de referência não é filho deste");
    this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: HostNode) {
    const at = this.childNodes.indexOf(child);
    if (at < 0) throw new Error("removeChild: o nó não é filho deste");
    this.childNodes.splice(at, 1);
    child.parentNode = null;
    return child;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  focus() {
    this.ownerDocument!.focused = this;
  }
  // o React só registra os eventos dele na raiz; aqui ninguém os dispara
  addEventListener() {}
  removeEventListener() {}
  /** Os elementos desta árvore que atendem ao filtro, na ordem da tela. */
  findAll(match: (node: HostNode) => boolean): HostNode[] {
    return this.childNodes.flatMap((c) => [...(c.nodeType === 1 && match(c) ? [c] : []), ...c.findAll(match)]);
  }
}

/** As props que o React pôs num elemento (ex.: o `onClick` de um botão). */
export function propsOf(node: HostNode): Record<string, unknown> {
  const key = Object.keys(node).find((k) => k.startsWith("__reactProps$"));
  if (!key) throw new Error("elemento sem props do React");
  return (node as unknown as Record<string, Record<string, unknown>>)[key];
}

/**
 * Cria a raiz. Chame antes de importar qualquer coisa do `react-dom`: ele olha para `window` ao carregar.
 * `stub` é o `vi.stubGlobal` do teste (que desfaz tudo no fim).
 */
export async function createHost(stub: (name: string, value: unknown) => void) {
  const doc = new HostNode(9, "#document", null);
  stub("IS_REACT_ACT_ENVIRONMENT", true);
  stub("document", doc);
  stub("window", { document: doc, addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
  const container = doc.createElement("div");
  const { createRoot } = await import("react-dom/client");
  const root: Root = createRoot(container as unknown as HTMLElement);
  return {
    container,
    render: (ui: ReactElement) => act(async () => root.render(ui)),
    unmount: () => act(async () => root.unmount()),
  };
}
