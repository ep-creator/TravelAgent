/** Stream de eventos JSON, um por linha (NDJSON): progresso da montagem do roteiro. */

export function ndjsonStream(
  run: (send: (event: unknown) => void) => Promise<void>,
  errorMessage: (error: unknown) => string = () => "Algo deu errado.",
  keepAliveMs = 15_000,
): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(enc.encode(JSON.stringify(event) + "\n"));
      // Linha vazia a cada 15 s: o Cloudflare corta a conexão após 100 s sem bytes. O leitor ignora linhas vazias.
      const keepAlive = setInterval(() => {
        try {
          controller.enqueue(enc.encode("\n"));
        } catch {
          /* stream já fechado */
        }
      }, keepAliveMs);
      try {
        await run(send);
      } catch (error) {
        send({ type: "error", message: errorMessage(error) });
      } finally {
        clearInterval(keepAlive);
        controller.close();
      }
    },
  });
}

export async function readNdjson(stream: ReadableStream<Uint8Array>, onEvent: (event: unknown) => void) {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const flush = (line: string) => {
    if (line.trim()) onEvent(JSON.parse(line));
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      flush(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
    }
  }
  flush(buf + dec.decode());
}
