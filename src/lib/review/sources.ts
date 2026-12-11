/** Host dos links temporários que a busca do Google devolve como fonte (expiram; o título é só o domínio). */
export const REDIRECT_HOST = "vertexaisearch.cloud.google.com";

export type Source = { url: string; title: string };

const MAX_CONCURRENT = 8;
const DEFAULT_TIMEOUT_MS = 3000;
const DEFAULT_TOTAL_MS = 8000;

const hostName = (u: URL) => u.hostname.toLowerCase().replace(/\.+$/, "");

/** A URL é um link temporário da busca (hostname exatamente igual ao host de redirecionamento; vale só para filtrar/gravar). */
export function isRedirectUrl(url: string): boolean {
  try {
    return hostName(new URL(url)) === REDIRECT_HOST;
  } catch {
    return false;
  }
}

/** Só estas URLs recebem pedido: host exato, https, sem usuário/senha e sem porta. */
export function isFetchable(url: string): boolean {
  try {
    const u = new URL(url);
    return hostName(u) === REDIRECT_HOST && u.protocol === "https:" && !u.username && !u.password && u.port === "";
  } catch {
    return false;
  }
}

/** Destino aceito: http(s), sem usuário/senha, e não o próprio host de redirecionamento. Senão, null. */
function acceptTarget(location: string, base: string): string | null {
  try {
    const u = new URL(location, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    if (hostName(u) === REDIRECT_HOST) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Um pedido ao link temporário, sem seguir o destino: devolve o Location de uma resposta 3xx, ou null. */
async function peek(fetchFn: typeof fetch, method: "HEAD" | "GET", url: string, timeoutMs: number, outer: AbortSignal): Promise<{ status: number; location: string | null } | null> {
  const ctl = new AbortController();
  const onOuter = () => ctl.abort();
  let onAborted: (() => void) | undefined;
  if (outer.aborted) return null;
  outer.addEventListener("abort", onOuter, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        ctl.abort();
        resolve(null);
      }, timeoutMs);
    });
    const aborted = new Promise<null>((resolve) => {
      onAborted = () => resolve(null);
      outer.addEventListener("abort", onAborted, { once: true });
    });
    let started: Promise<Response>;
    try {
      started = fetchFn(url, { method, redirect: "manual", signal: ctl.signal });
    } catch {
      return null;
    }
    const req = started.then(
      (r) => {
        // não lemos o corpo: solta a conexão
        void r.body?.cancel?.().catch(() => {});
        return { status: r.status, location: r.headers.get("location") };
      },
      () => null,
    );
    return await Promise.race([req, timeout, aborted]);
  } finally {
    if (timer) clearTimeout(timer);
    outer.removeEventListener("abort", onOuter);
    // o sinal de fora vive o pedido inteiro: sem isto, cada pedido deixaria um ouvinte pendurado nele
    if (onAborted) outer.removeEventListener("abort", onAborted);
  }
}

async function resolveOne(fetchFn: typeof fetch, url: string, timeoutMs: number, outer: AbortSignal): Promise<string | null> {
  let r = await peek(fetchFn, "HEAD", url, timeoutMs, outer);
  const is3xx = (x: typeof r) => !!x && x.status >= 300 && x.status < 400 && !!x.location;
  if (r && !is3xx(r) && (r.status === 405 || !r.location)) r = await peek(fetchFn, "GET", url, timeoutMs, outer);
  if (!r || !is3xx(r)) return null;
  return acceptTarget(r.location as string, url);
}

/**
 * Troca os links temporários da busca pelo destino legível (lido no `Location` do redirecionamento, sem segui-lo).
 * Só o host de redirecionamento recebe pedido (nunca o destino nem outro host: sem SSRF). Fonte que já era legível
 * passa como está; redirecionamento que não resolveu fica fora. `resolved` guarda redirect → destino.
 */
export async function resolveSources(
  sources: Source[],
  opts: { fetch?: typeof fetch; timeoutMs?: number; totalMs?: number; signal?: AbortSignal } = {},
): Promise<{ sources: Source[]; resolved: Map<string, string> }> {
  const fetchFn = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const outerCtl = new AbortController();
  let totalTimer: ReturnType<typeof setTimeout> | undefined;
  const totalLimit = new Promise<void>((resolve) => {
    totalTimer = setTimeout(() => {
      outerCtl.abort();
      resolve();
    }, opts.totalMs ?? DEFAULT_TOTAL_MS);
  });
  const onExt = () => outerCtl.abort();
  if (opts.signal?.aborted) outerCtl.abort();
  else opts.signal?.addEventListener("abort", onExt, { once: true });
  const resolved = new Map<string, string>();
  try {
    const todo = [...new Set(sources.filter((s) => isFetchable(s.url)).map((s) => s.url))];
    let next = 0;
    const worker = async () => {
      while (next < todo.length && !outerCtl.signal.aborted) {
        const url = todo[next++];
        const dest = await resolveOne(fetchFn, url, timeoutMs, outerCtl.signal);
        if (dest) resolved.set(url, dest);
      }
    };
    await Promise.race([Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT, todo.length) }, worker)), totalLimit]);
  } finally {
    clearTimeout(totalTimer);
    opts.signal?.removeEventListener("abort", onExt);
  }
  const out: Source[] = [];
  const seen = new Set<string>();
  const snapshot = new Map(resolved);
  for (const s of sources) {
    const url = isRedirectUrl(s.url) ? snapshot.get(s.url) : s.url;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(isRedirectUrl(s.url) ? { url, title: new URL(url).hostname.replace(/^www\./, "") } : { url, title: s.title });
  }
  return { sources: out, resolved: snapshot };
}
