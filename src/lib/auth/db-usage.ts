import type { DatabaseSync } from "node:sqlite";
import { toPublicUser, type PublicUser, type Role } from "./db-account";
import { randomToken } from "./password";

export type UserTokenUsage = {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
  totalTokens: number;
  monthTotalTokens: number;
  monthRequests: number;
  lastUsedAt: string | null;
};

export type UserWithUsage = PublicUser & {
  usage: UserTokenUsage;
};

export function usageMethods(db: DatabaseSync) {
  const insertUsageStmt = db.prepare(
    "INSERT INTO token_usage (id, user_id, model, input_tokens, output_tokens, reasoning_tokens, cached_tokens, total_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const listUsersWithUsageStmt = db.prepare(`
    SELECT
      u.id, u.email, u.name, u.role, u.created_at,
      COUNT(t.id) AS requests,
      COALESCE(SUM(t.input_tokens), 0) AS input_tokens,
      COALESCE(SUM(t.output_tokens), 0) AS output_tokens,
      COALESCE(SUM(t.reasoning_tokens), 0) AS reasoning_tokens,
      COALESCE(SUM(t.cached_tokens), 0) AS cached_tokens,
      COALESCE(SUM(t.total_tokens), 0) AS total_tokens,
      COALESCE(SUM(CASE WHEN t.created_at LIKE ? THEN t.total_tokens ELSE 0 END), 0) AS month_total_tokens,
      COALESCE(SUM(CASE WHEN t.created_at LIKE ? THEN 1 ELSE 0 END), 0) AS month_requests,
      MAX(t.created_at) AS last_used_at
    FROM users u
    LEFT JOIN token_usage t ON t.user_id = u.id
    GROUP BY u.id
    ORDER BY u.created_at ASC
  `);

  return {
    recordTokenUsage(input: {
      userId: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
      reasoningTokens?: number;
      cachedTokens?: number;
      createdAt?: string;
    }): void {
      const cleanInt = (v: number | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
      const inp = cleanInt(input.inputTokens);
      const out = cleanInt(input.outputTokens);
      const reason = cleanInt(input.reasoningTokens);
      const cached = cleanInt(input.cachedTokens);
      const total = inp + out;
      const createdAt = input.createdAt ?? new Date().toISOString();
      insertUsageStmt.run(randomToken(9), input.userId, input.model.slice(0, 120), inp, out, reason, cached, total, createdAt);
    },

    listUsersWithUsage(now: Date = new Date()): UserWithUsage[] {
      const monthLike = `${now.toISOString().slice(0, 7)}%`;
      const rows = listUsersWithUsageStmt.all(monthLike, monthLike) as Array<{
        id: string;
        email: string;
        name: string;
        role: Role;
        created_at: string;
        requests: number;
        input_tokens: number;
        output_tokens: number;
        reasoning_tokens: number;
        cached_tokens: number;
        total_tokens: number;
        month_total_tokens: number;
        month_requests: number;
        last_used_at: string | null;
      }>;
      return rows.map((r) => ({
        ...toPublicUser(r),
        usage: {
          requests: Number(r.requests ?? 0),
          inputTokens: Number(r.input_tokens ?? 0),
          outputTokens: Number(r.output_tokens ?? 0),
          reasoningTokens: Number(r.reasoning_tokens ?? 0),
          cachedTokens: Number(r.cached_tokens ?? 0),
          totalTokens: Number(r.total_tokens ?? 0),
          monthTotalTokens: Number(r.month_total_tokens ?? 0),
          monthRequests: Number(r.month_requests ?? 0),
          lastUsedAt: r.last_used_at ?? null,
        },
      }));
    },
  };
}
