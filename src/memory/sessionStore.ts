import { ChatSession, ChatTurn } from "../types";

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = Date.now()): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function sanitizeTurn(input: unknown, now: number): ChatTurn | undefined {
  if (!input || typeof input !== "object") return undefined;
  const row = input as Partial<ChatTurn>;
  const role = row.role === "assistant" ? "assistant" : row.role === "user" ? "user" : undefined;
  const content = asString(row.content).trim();
  if (!role || !content) return undefined;
  return {
    id: asString(row.id, `t-${now}-${Math.random().toString(36).slice(2, 8)}`),
    role,
    content,
  };
}

function sanitizeSession(input: unknown, now: number, maxTurns: number): ChatSession | undefined {
  if (!input || typeof input !== "object") return undefined;
  const row = input as Partial<ChatSession>;
  const turns = Array.isArray(row.turns)
    ? row.turns.map((t) => sanitizeTurn(t, now)).filter((t): t is ChatTurn => Boolean(t))
    : [];
  if (!turns.length) return undefined;

  return {
    id: asString(row.id, `s-${now}-${Math.random().toString(36).slice(2, 8)}`),
    title: asString(row.title, turns[0]?.content.slice(0, 48) || "New Session"),
    turns: turns.slice(-Math.max(1, maxTurns)),
    createdAt: asNumber(row.createdAt, now),
    updatedAt: asNumber(row.updatedAt, now),
  };
}

export function sanitizeSessions(input: unknown, maxSessions = 50, maxTurns = 200): ChatSession[] {
  const now = Date.now();
  if (!Array.isArray(input)) return [];
  return input
    .map((s) => sanitizeSession(s, now, maxTurns))
    .filter((s): s is ChatSession => Boolean(s))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, Math.max(1, maxSessions));
}
