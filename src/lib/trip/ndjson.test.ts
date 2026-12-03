import { describe, expect, it } from "vitest";
import { ndjsonStream, readNdjson } from "./ndjson";

async function collect(stream: ReadableStream<Uint8Array>) {
  const events: unknown[] = [];
  await readNdjson(stream, (e) => events.push(e));
  return events;
}

describe("ndjson", () => {
  it("escreve um objeto JSON por linha e lê de volta", async () => {
    const stream = ndjsonStream(async (send) => {
      send({ type: "progress", step: "climate" });
      send({ type: "done", id: "abcdefghij" });
    });
    expect(await collect(stream)).toEqual([
      { type: "progress", step: "climate" },
      { type: "done", id: "abcdefghij" },
    ]);
  });

  it("um erro dentro da tarefa vira um evento de erro, sem quebrar o stream", async () => {
    const stream = ndjsonStream(async (send) => {
      send({ type: "progress" });
      throw new Error("falhou");
    }, () => "mensagem amigável");
    expect(await collect(stream)).toEqual([{ type: "progress" }, { type: "error", message: "mensagem amigável" }]);
  });

  it("lê linhas quebradas entre pedaços do stream", async () => {
    const enc = new TextEncoder();
    const chunks = ['{"a":1}\n{"b"', ':2}\n', '{"c":3}'];
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        chunks.forEach((x) => c.enqueue(enc.encode(x)));
        c.close();
      },
    });
    expect(await collect(stream)).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }]);
  });
});
