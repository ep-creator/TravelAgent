import { Fragment, type ReactNode } from "react";

/**
 * Markdown mínimo para as respostas da agente: parágrafos, listas (- ou 1.), **destaque** e *ênfase*.
 * Os dois saem em itálico: a serifa da agente só tem peso 400, e o negrito seria desenhado pelo navegador. O destaque
 * continua `<strong>` para o leitor de tela.
 * Sem HTML cru: tudo vira elementos React, então não há risco de injeção.
 */

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**")) out.push(<strong key={`${key}-${i++}`} className="font-normal italic">{tok.slice(2, -2)}</strong>);
    else out.push(<em key={`${key}-${i++}`}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block = { type: "p"; lines: string[] } | { type: "ul" | "ol"; items: string[] };

export function parseBlocks(src: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of src.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd();
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const last = blocks.at(-1);
    if (ul || ol) {
      const type = ul ? "ul" : "ol";
      const item = (ul ?? ol)![1];
      if (last && last.type === type) last.items.push(item);
      else blocks.push({ type, items: [item] });
    } else if (!line.trim()) {
      blocks.push({ type: "p", lines: [] }); // separador
    } else {
      const text = line.replace(/^#{1,6}\s+/, ""); // títulos viram texto normal
      if (last && last.type === "p" && last.lines.length) last.lines.push(text);
      else blocks.push({ type: "p", lines: [text] });
    }
  }
  return blocks.filter((b) => (b.type === "p" ? b.lines.length > 0 : b.items.length > 0));
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-3">
      {parseBlocks(text).map((b, bi) => {
        if (b.type === "p")
          return (
            <p key={bi}>
              {b.lines.map((l, li) => (
                <Fragment key={li}>
                  {li > 0 && <br />}
                  {inline(l, `${bi}-${li}`)}
                </Fragment>
              ))}
            </p>
          );
        const List = b.type;
        return (
          <List key={bi} className={`flex flex-col gap-1.5 pl-5 ${b.type === "ul" ? "list-disc" : "list-decimal"} marker:text-muted`}>
            {b.items.map((it, ii) => (
              <li key={ii}>{inline(it, `${bi}-${ii}`)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
