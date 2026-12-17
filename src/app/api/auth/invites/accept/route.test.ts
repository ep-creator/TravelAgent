import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultAuthStore } from "@/lib/auth/db";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { POST } from "./route";

const setCookie = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: async () => ({ set: setCookie }) }));

const PASSWORD = "segredo-super-forte";
let dir: string;
let adminId: string;
let token: string;
let ip = 0;

// uma pasta para o arquivo todo: o app guarda a conexão aberta de um teste para o outro
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "invite-accept-"));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("AUTH_ENABLED", "true");
  adminId = defaultAuthStore().createFirstAdmin({ email: "admin@a.com", name: "Admin", password: PASSWORD }).id;
});

beforeEach(() => {
  setCookie.mockClear();
  token = defaultAuthStore().createInvite({ createdBy: adminId }).token;
});

afterAll(() => {
  defaultAuthStore().close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

/** Cada pedido vem de um endereço diferente. */
const accept = async (email: string, lang = "pt-BR") => {
  const res = await POST(
    new Request("http://localhost/api/auth/invites/accept", {
      method: "POST",
      headers: { "x-forwarded-for": `10.9.0.${++ip}`, "accept-language": lang },
      body: JSON.stringify({ token, email, name: "Maria", password: PASSWORD }),
    }),
  );
  return { status: res.status, headers: [...res.headers], body: await res.json() };
};

describe("POST /api/auth/invites/accept", () => {
  it("cria a conta e já entra, mesmo depois de um e-mail que já tem conta", async () => {
    expect(await accept("admin@a.com")).toMatchObject({ status: 409, body: { error: "Já existe uma conta com este e-mail." } });
    expect(await accept("maria@a.com")).toMatchObject({ status: 201, body: { user: { email: "maria@a.com", role: "user" } } });
    expect(setCookie).toHaveBeenCalledWith(SESSION_COOKIE, expect.any(String), expect.anything());
  });

  it("trocar de endereço não escapa da pausa, e a resposta é a mesma com ou sem conta", async () => {
    for (let i = 0; i < 3; i++) expect((await accept("admin@a.com")).status).toBe(409);
    const taken = await accept("admin@a.com");
    expect(taken).toMatchObject({ status: 429, body: { error: "Muitas tentativas com este convite. Tente de novo daqui a uma hora." } });
    expect(await accept("livre@a.com")).toEqual(taken);
    expect((await accept("livre@a.com", "en")).body).toEqual({ error: "Too many attempts with this invite. Try again in an hour." });
    expect(setCookie).not.toHaveBeenCalled();
  });
});
