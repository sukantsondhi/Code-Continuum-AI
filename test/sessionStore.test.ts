import { describe, expect, it } from "vitest";
import { sanitizeSessions } from "../src/memory/sessionStore";

describe("session store sanitization", () => {
  it("keeps only valid user/assistant turns", () => {
    const input = [
      {
        id: "s1",
        title: "Session",
        createdAt: 1,
        updatedAt: 2,
        turns: [
          { id: "u1", role: "user", content: "hello" },
          { id: "x1", role: "system", content: "drop me" },
          { id: "a1", role: "assistant", content: "hi" },
          { id: "empty", role: "assistant", content: "   " },
        ],
      },
    ];

    const out = sanitizeSessions(input, 50, 200);
    expect(out).toHaveLength(1);
    expect(out[0].turns).toHaveLength(2);
    expect(out[0].turns[0].role).toBe("user");
    expect(out[0].turns[1].role).toBe("assistant");
  });

  it("sorts by updatedAt and enforces max session count", () => {
    const input = [
      { id: "old", title: "Old", createdAt: 1, updatedAt: 1, turns: [{ id: "t1", role: "user", content: "a" }] },
      { id: "new", title: "New", createdAt: 2, updatedAt: 3, turns: [{ id: "t2", role: "user", content: "b" }] },
    ];

    const out = sanitizeSessions(input, 1, 200);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("new");
  });
});
