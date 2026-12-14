import { expect, test } from "bun:test";
import { createNewSessions } from "./new-session";
import { chatState, emptyChat } from "./app.test-helpers";

const old = { agent: "agy", sessionId: "old" } as const;
const next = { agent: "agy", sessionId: "next" } as const;
const history = {
  ...emptyChat,
  messages: [{ id: "old:0", role: "user" as const, text: "previous", at: 1 }],
  context: { tokens: 100, window: 200 },
};

test.each(["agy", "codex", "opencode"] as const)(
  "%s keeps the conversation empty until the deferred session changes",
  (agent) => {
    let now = 0;
    const resets = createNewSessions(() => now);
    const source = { ...old, agent };
    resets.sent("p1", source, "/new", 0);
    now = 600_000;
    expect(resets.apply("p1", source, history)).toMatchObject({
      etag: "etag-1+new",
      messages: [],
      context: null,
    });
    expect(resets.apply("p2", source, history)).toEqual(history);
    const fresh = { ...next, agent };
    expect(resets.apply("p1", fresh, history)).toEqual(history);
    expect(resets.apply("p1", source, history)).toEqual(history);
  },
);

test("a follow-up without a new session eventually restores the source conversation", () => {
  let now = 0;
  const resets = createNewSessions(() => now);
  resets.sent("p1", old, "/new", 0);
  now = 100_000;
  resets.sent("p1", old, "hello", 0);
  now = 159_999;
  resets.sent("p1", old, "another message", 0);
  expect(resets.apply("p1", old, history).messages).toEqual([]);
  now = 160_000;
  expect(resets.apply("p1", old, history)).toEqual(history);
});

test("only a bare, unattached new command starts a reset", () => {
  const resets = createNewSessions();
  for (const [text, attachments] of [
    ["/new hello", 0],
    ["/new", 1],
    ["hello", 0],
  ] as const) {
    resets.sent("p1", old, text, attachments);
    expect(resets.apply("p1", old, history)).toEqual(history);
  }
  const pi = { agent: "pi", path: "/tmp/session.jsonl" } as const;
  resets.sent("p1", pi, "/new", 0);
  expect(resets.apply("p1", pi, history)).toEqual(history);
  const opencode = { agent: "opencode", sessionId: "old" } as const;
  resets.sent("p1", opencode, " /new", 0);
  expect(resets.apply("p1", opencode, history)).toEqual(history);
});

test("a reset is discarded when its pane is gone or its agent changes", () => {
  const resets = createNewSessions();
  resets.sent("w1:p1", old, "/new", 0);
  resets.retain(chatState);
  expect(resets.apply("w1:p1", old, history)).toEqual(history);
});

test("looking at the wait for another session does not end it", () => {
  const resets = createNewSessions(() => 0);
  resets.sent("p1", next, "/new", 0);

  expect(resets.waiting("p1", old)).toBe(false);
  expect(resets.waiting("p1", next)).toBe(true);
  expect(resets.apply("p1", next, history).messages).toEqual([]);
});
